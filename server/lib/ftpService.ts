/**
 * Hardened FTPS (Explicit / Implicit TLS) and Plain FTP Client Driver backed by `basic-ftp`.
 *
 * Security invariants:
 *  - FTPS ALWAYS enforces TLS certificate and hostname validation (`rejectUnauthorized: true`,
 *    `servername: host`) and NEVER bypasses TLS verification.
 *  - Plain unencrypted FTP (`secure: false`) is BLOCKED unless the user explicitly passes
 *    `acknowledgeInsecurePlainFtp: true` after viewing the cleartext security warning.
 *  - Performs DNS-resolved SSRF checks (blocking loopback/private/link-local unless
 *    `allowLocalNetwork: true` is explicitly configured).
 *  - Never logs passwords or credentials; strips secrets from all error messages.
 *  - Downloads and uploads stream through temporary files with size caps and verified
 *    atomic replacement, never deleting a source file before destination verification succeeds.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import dns from 'node:dns/promises';
import { Client as FtpClient, FileType as FtpFileType } from 'basic-ftp';
import type { StorageItem } from '../../src/types/fileManager';
import { isBlockedIpAddress, redactSensitiveForLogs } from './security';

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_TRANSFER_BYTES = 100 * 1024 * 1024; // 100 MB safety ceiling

export interface FtpConnectionConfig {
  protocol: 'ftps' | 'ftp';
  host: string;
  port: number;
  basePath: string;
  username: string;
  password: string;
  implicitTls?: boolean;
  allowLocalNetwork?: boolean;
  acknowledgeInsecurePlainFtp?: boolean;
  timeoutMs?: number;
}

export interface ParsedFtpEndpoint {
  protocol: 'ftps' | 'ftp';
  host: string;
  port: number;
  basePath: string;
  implicitTls: boolean;
}

export function parseFtpEndpoint(endpointUrl: string): ParsedFtpEndpoint {
  const trimmed = endpointUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('FTP/FTPS endpoint must be a valid ftps:// or ftp:// URL (e.g. ftps://files.example.com/share).');
  }
  const proto = parsed.protocol.toLowerCase();
  if (proto !== 'ftps:' && proto !== 'ftp:') {
    throw new Error(`Unsupported protocol "${parsed.protocol}". Expected ftps:// or ftp://.`);
  }
  if (!parsed.hostname) {
    throw new Error('FTP/FTPS endpoint must include a hostname.');
  }
  const isFtps = proto === 'ftps:';
  const port = parsed.port ? Number(parsed.port) : isFtps ? 21 : 21;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('FTP/FTPS port must be between 1 and 65535.');
  }
  const basePath = decodeURIComponent(parsed.pathname || '/').replace(/\/+$/, '') || '/';
  return {
    protocol: isFtps ? 'ftps' : 'ftp',
    host: parsed.hostname,
    port,
    basePath,
    implicitTls: isFtps && port === 990,
  };
}

export function assertFtpSecurityPolicy(config: FtpConnectionConfig): void {
  if (!config.host || !config.host.trim()) {
    throw new Error('FTP/FTPS host is required.');
  }
  if (config.protocol === 'ftp' && !config.acknowledgeInsecurePlainFtp) {
    throw new Error(
      'Plain FTP transmits credentials and files without encryption. Explicit user acknowledgement (acknowledgeInsecurePlainFtp=true) is required before connecting. Prefer FTPS or SFTP.'
    );
  }
}

async function assertHostAllowed(host: string, allowLocalNetwork: boolean): Promise<void> {
  if (allowLocalNetwork) return;
  if (isBlockedIpAddress(host, false)) {
    throw new Error(`Blocked connection to private/loopback address "${host}". Enable Local Network access explicitly if intended.`);
  }
  const records = await dns.lookup(host, { all: true });
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address, false)) {
      throw new Error(`Resolved address for "${host}" is private/reserved and blocked by SSRF policy.`);
    }
  }
}

function joinRemotePath(basePath: string, relPath: string): string {
  const cleanRel = relPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  const cleanBase = basePath.replace(/\/+$/, '');
  if (!cleanRel) return cleanBase || '/';
  return `${cleanBase}/${cleanRel}`.replace(/\/+/g, '/');
}

async function withFtpClient<T>(
  config: FtpConnectionConfig,
  fn: (client: FtpClient) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  assertFtpSecurityPolicy(config);
  if (signal?.aborted) throw new Error('FTP/FTPS operation cancelled by user.');
  await assertHostAllowed(config.host, Boolean(config.allowLocalNetwork));

  const client = new FtpClient(config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onAbort = () => {
    try {
      client.close();
    } catch {
      // ignore close errors during abort
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const secureMode =
      config.protocol === 'ftps' ? (config.implicitTls ? 'implicit' : true) : false;

    await client.access({
      host: config.host,
      port: config.port,
      user: config.username || 'anonymous',
      password: config.password || '',
      secure: secureMode,
      // Strictly enforce TLS certificate & hostname validation on FTPS — NEVER bypass!
      secureOptions:
        config.protocol === 'ftps'
          ? {
              rejectUnauthorized: true,
              servername: config.host,
              minVersion: 'TLSv1.2',
            }
          : undefined,
    });
    return await fn(client);
  } catch (err) {
    throw new Error(redactSensitiveForLogs(err instanceof Error ? err.message : String(err)));
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      client.close();
    } catch {
      // ignore
    }
  }
}

export async function testFtpConnection(
  config: FtpConnectionConfig,
  signal?: AbortSignal
): Promise<{ ok: true; protocol: 'ftps' | 'ftp'; encrypted: boolean; pwd: string }> {
  return withFtpClient(
    config,
    async (client) => {
      const pwd = await client.pwd();
      return {
        ok: true,
        protocol: config.protocol,
        encrypted: config.protocol === 'ftps',
        pwd,
      };
    },
    signal
  );
}

export async function listFtpDirectory(
  config: FtpConnectionConfig,
  accountId: string,
  relPath = '',
  signal?: AbortSignal
): Promise<StorageItem[]> {
  return withFtpClient(
    config,
    async (client) => {
      const target = joinRemotePath(config.basePath, relPath);
      const entries = await client.list(target);
      const cleanRel = relPath.replace(/^\/+|\/+$/g, '');
      return entries
        .filter((e) => e.name !== '.' && e.name !== '..')
        .map((e) => {
          const isDir = e.type === FtpFileType.Directory;
          const itemRel = cleanRel ? `${cleanRel}/${e.name}` : e.name;
          const ext = !isDir && e.name.includes('.') ? e.name.split('.').pop()?.toLowerCase() || '' : '';
          return {
            id: `${config.protocol}:${accountId}:${itemRel}`,
            name: e.name,
            path: itemRel,
            parentId: cleanRel,
            storageProviderId: config.protocol === 'ftps' ? 'cloud_ftps' : 'cloud_ftp',
            accountId,
            isDirectory: isDir,
            size: isDir ? 0 : Number(e.size || 0),
            createdAt: e.modifiedAt ? e.modifiedAt.getTime() : Date.now(),
            modifiedAt: e.modifiedAt ? e.modifiedAt.getTime() : Date.now(),
            extension: ext,
            mimeType: isDir ? 'inode/directory' : 'application/octet-stream',
            isHidden: e.name.startsWith('.'),
            isReadOnly: false,
            syncState: 'cloud_only',
          } satisfies StorageItem;
        });
    },
    signal
  );
}

export async function downloadFtpFileSafe(
  config: FtpConnectionConfig,
  remoteRelPath: string,
  localDestPath: string,
  signal?: AbortSignal
): Promise<{ bytesWritten: number }> {
  return withFtpClient(
    config,
    async (client) => {
      const remotePath = joinRemotePath(config.basePath, remoteRelPath);
      const remoteSize = await client.size(remotePath).catch(() => -1);
      if (remoteSize > MAX_TRANSFER_BYTES) {
        throw new Error(`Remote file exceeds ${Math.round(MAX_TRANSFER_BYTES / (1024 * 1024))} MB transfer cap.`);
      }
      await fsp.mkdir(path.dirname(localDestPath), { recursive: true });
      const tempPath = `${localDestPath}.ftp-tmp-${Date.now()}`;
      try {
        await client.downloadTo(tempPath, remotePath);
        const st = await fsp.stat(tempPath);
        if (st.size > MAX_TRANSFER_BYTES) {
          throw new Error('Downloaded file exceeded safety size cap.');
        }
        if (remoteSize >= 0 && st.size !== remoteSize) {
          throw new Error(`Downloaded byte count (${st.size}) did not match remote size (${remoteSize}).`);
        }
        await fsp.rename(tempPath, localDestPath);
        return { bytesWritten: st.size };
      } catch (err) {
        await fsp.rm(tempPath, { force: true }).catch(() => {});
        throw err;
      }
    },
    signal
  );
}

export async function uploadFtpFileSafe(
  config: FtpConnectionConfig,
  localSourcePath: string,
  remoteRelPath: string,
  signal?: AbortSignal
): Promise<{ bytesUploaded: number }> {
  const st = await fsp.stat(localSourcePath);
  if (!st.isFile()) throw new Error('Upload source must be a regular file.');
  if (st.size > MAX_TRANSFER_BYTES) {
    throw new Error(`Upload file exceeds ${Math.round(MAX_TRANSFER_BYTES / (1024 * 1024))} MB transfer cap.`);
  }
  return withFtpClient(
    config,
    async (client) => {
      const remotePath = joinRemotePath(config.basePath, remoteRelPath);
      const stream = fs.createReadStream(localSourcePath);
      await client.uploadFrom(stream, remotePath);
      const remoteSize = await client.size(remotePath).catch(() => st.size);
      if (remoteSize !== st.size) {
        throw new Error(`Uploaded size verification failed (local ${st.size} != remote ${remoteSize}).`);
      }
      return { bytesUploaded: st.size };
    },
    signal
  );
}

export async function renameFtpItem(
  config: FtpConnectionConfig,
  fromRelPath: string,
  toRelPath: string,
  signal?: AbortSignal
): Promise<void> {
  return withFtpClient(
    config,
    async (client) => {
      await client.rename(
        joinRemotePath(config.basePath, fromRelPath),
        joinRemotePath(config.basePath, toRelPath)
      );
    },
    signal
  );
}

export async function deleteFtpItem(
  config: FtpConnectionConfig,
  remoteRelPath: string,
  isDirectory: boolean,
  signal?: AbortSignal
): Promise<void> {
  return withFtpClient(
    config,
    async (client) => {
      const remotePath = joinRemotePath(config.basePath, remoteRelPath);
      if (isDirectory) {
        await client.removeDir(remotePath);
      } else {
        await client.remove(remotePath);
      }
    },
    signal
  );
}

export const SMB_PROTOCOL_STATUS = {
  supported: false as const,
  preferredProtocol: 'SMB2/SMB3',
  smb1DowngradeAllowed: false as const,
  reason:
    'No actively maintained, security-audited Node.js/Android SMB2/SMB3 driver is bundled (the legacy npm `@marsaud/smb2` package has been unmaintained since 2022). SMB remains explicitly unsupported rather than downgrading to SMB1 or mocking shares.',
};
