import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import ssh2, { type ConnectConfig, type SFTPWrapper } from 'ssh2';
import type { CloudAccount, StorageItem } from '../../src/types/fileManager';

const { Client: SshClient } = ssh2;
import { getAccountCredentials, getDb } from './database';
import { inferMimeType, normalizeRelPath } from './storageService';
import { redactSensitiveForLogs, validateSingleName } from './security';

const MAX_SFTP_DOWNLOAD_BYTES = 100 * 1024 * 1024; // 100 MB safety cap
const SFTP_CONNECT_TIMEOUT_MS = 12_000;

export interface SftpEndpoint {
  host: string;
  port: number;
  basePath: string;
}

export interface SftpCredentials {
  username: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
}

export class SftpHostKeyError extends Error {
  public readonly code: 'HOST_KEY_UNTRUSTED' | 'HOST_KEY_MISMATCH';
  public readonly receivedFingerprint: string;
  public readonly expectedFingerprint?: string;
  public readonly keyType?: string;

  constructor(params: {
    code: 'HOST_KEY_UNTRUSTED' | 'HOST_KEY_MISMATCH';
    receivedFingerprint: string;
    expectedFingerprint?: string;
    keyType?: string;
    message: string;
  }) {
    super(params.message);
    this.name = 'SftpHostKeyError';
    this.code = params.code;
    this.receivedFingerprint = params.receivedFingerprint;
    this.expectedFingerprint = params.expectedFingerprint;
    this.keyType = params.keyType;
  }
}

export function formatSshHostKeyFingerprint(keyBuffer: Buffer): string {
  const hash = crypto.createHash('sha256').update(keyBuffer).digest('base64').replace(/=+$/, '');
  return `SHA256:${hash}`;
}

export function parseSftpEndpoint(rawEndpoint: string): SftpEndpoint {
  const trimmed = String(rawEndpoint || '').trim();
  if (!trimmed) {
    throw new Error('SFTP host/endpoint is required (e.g. sftp://files.example.com:22/home/user).');
  }
  const normalized = /^sftp:\/\//i.test(trimmed) ? trimmed : `sftp://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Invalid SFTP endpoint format. Use sftp://host:port/path or host:port.');
  }
  if (parsed.protocol !== 'sftp:') {
    throw new Error('SFTP endpoint must use sftp:// protocol.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').trim();
  if (!host) {
    throw new Error('SFTP hostname is required.');
  }
  const port = parsed.port ? Number(parsed.port) : 22;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SFTP port must be between 1 and 65535.');
  }
  const basePath = (parsed.pathname || '/').replace(/\/+$/, '') || '/';
  return { host, port, basePath };
}

function isPrivateOrRestrictedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  if (ip === '::1' || ip === '::' || ip.toLowerCase().startsWith('fe80:') || ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd')) {
    return true;
  }
  const mapped = ip.toLowerCase().startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = mapped.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

async function assertSftpHostAllowed(host: string, allowLocalNetwork: boolean): Promise<void> {
  if (allowLocalNetwork) return;
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    throw new Error(
      `Local SFTP host "${host}" is blocked by default. Enable "Allow Local Network" explicitly if connecting to a trusted LAN SSH server.`
    );
  }
  if (net.isIP(host)) {
    if (isPrivateOrRestrictedIp(host)) {
      throw new Error(
        `Private/loopback SFTP IP "${host}" is blocked by default. Enable "Allow Local Network" explicitly to connect.`
      );
    }
    return;
  }
  const resolved = await dns.lookup(host, { all: true });
  for (const addr of resolved) {
    if (isPrivateOrRestrictedIp(addr.address)) {
      throw new Error(
        `SFTP host "${host}" resolved to private IP ${addr.address}. Enable "Allow Local Network" explicitly if intended.`
      );
    }
  }
}

export function joinSftpRemotePath(basePath: string, relPath: string): string {
  const cleanBase = basePath === '/' ? '' : basePath.replace(/\/+$/, '');
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) return cleanBase || '/';
  return `${cleanBase}/${cleanRel}`.replace(/\/+/g, '/');
}

function constantTimeFingerprintEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a.trim(), 'utf8');
  const bufB = Buffer.from(b.trim(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Probes an SSH server solely to retrieve its SHA-256 host key fingerprint for explicit user review
 * BEFORE sending credentials or trusting the host.
 */
export async function probeSftpHostKey(params: {
  endpointUrl: string;
  allowLocalNetwork?: boolean;
}): Promise<{ host: string; port: number; fingerprint: string; keyType: string }> {
  const endpoint = parseSftpEndpoint(params.endpointUrl);
  await assertSftpHostAllowed(endpoint.host, Boolean(params.allowLocalNetwork));

  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    let capturedFingerprint: string | null = null;
    let capturedKeyType = 'ssh';
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      try {
        conn.end();
        conn.destroy();
      } catch {
        // ignore
      }
      fn();
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error(`Timed out connecting to SFTP host ${endpoint.host}:${endpoint.port}.`)));
    }, SFTP_CONNECT_TIMEOUT_MS);

    conn.on('error', (err) => {
      clearTimeout(timer);
      if (capturedFingerprint) {
        finish(() =>
          resolve({
            host: endpoint.host,
            port: endpoint.port,
            fingerprint: capturedFingerprint!,
            keyType: capturedKeyType,
          })
        );
        return;
      }
      finish(() => reject(new Error(redactSensitiveForLogs(err.message))));
    });

    conn.connect({
      host: endpoint.host,
      port: endpoint.port,
      username: 'probe',
      readyTimeout: SFTP_CONNECT_TIMEOUT_MS,
      hostVerifier: (key: Buffer | string) => {
        const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(key, 'binary');
        capturedFingerprint = formatSshHostKeyFingerprint(keyBuf);
        try {
          if (keyBuf.length >= 4) {
            const typeLen = keyBuf.readUInt32BE(0);
            if (typeLen > 0 && typeLen <= 64 && 4 + typeLen <= keyBuf.length) {
              capturedKeyType = keyBuf.subarray(4, 4 + typeLen).toString('ascii');
            }
          }
        } catch {
          capturedKeyType = 'ssh';
        }
        // Reject immediately after capturing host key — never attempt auth during probe
        clearTimeout(timer);
        finish(() =>
          resolve({
            host: endpoint.host,
            port: endpoint.port,
            fingerprint: capturedFingerprint!,
            keyType: capturedKeyType,
          })
        );
        return false;
      },
    });
  });
}

async function withSftpSession<T>(
  params: {
    endpointUrl: string;
    allowLocalNetwork?: boolean;
    expectedHostKeyFingerprint?: string | null;
    credentials: SftpCredentials;
  },
  task: (sftp: SFTPWrapper, endpoint: SftpEndpoint, verifiedFingerprint: string) => Promise<T>
): Promise<T> {
  const endpoint = parseSftpEndpoint(params.endpointUrl);
  await assertSftpHostAllowed(endpoint.host, Boolean(params.allowLocalNetwork));

  if (!params.credentials.username?.trim()) {
    throw new Error('SFTP username is required.');
  }
  if (!params.credentials.password && !params.credentials.privateKey) {
    throw new Error('SFTP password or SSH private key is required.');
  }

  return new Promise<T>((resolve, reject) => {
    const conn = new SshClient();
    let settled = false;
    let hostKeyError: SftpHostKeyError | null = null;
    let verifiedFingerprint = '';

    const cleanup = () => {
      try {
        conn.end();
      } catch {
        // ignore
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (val: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const connectConfig: ConnectConfig = {
      host: endpoint.host,
      port: endpoint.port,
      username: params.credentials.username.trim(),
      readyTimeout: SFTP_CONNECT_TIMEOUT_MS,
      ...(params.credentials.privateKey
        ? {
            privateKey: params.credentials.privateKey,
            ...(params.credentials.passphrase ? { passphrase: params.credentials.passphrase } : {}),
          }
        : {
            password: params.credentials.password,
          }),
      hostVerifier: (key: Buffer | string) => {
        const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(key, 'binary');
        const receivedFp = formatSshHostKeyFingerprint(keyBuf);
        let keyType = 'ssh';
        try {
          if (keyBuf.length >= 4) {
            const len = keyBuf.readUInt32BE(0);
            if (len > 0 && len <= 64 && 4 + len <= keyBuf.length) {
              keyType = keyBuf.subarray(4, 4 + len).toString('ascii');
            }
          }
        } catch {
          keyType = 'ssh';
        }

        const expectedFp = params.expectedHostKeyFingerprint?.trim() || '';
        if (!expectedFp) {
          hostKeyError = new SftpHostKeyError({
            code: 'HOST_KEY_UNTRUSTED',
            receivedFingerprint: receivedFp,
            keyType,
            message: `Unverified SSH host key (${keyType} ${receivedFp}). Review and explicitly trust this host fingerprint before connecting.`,
          });
          return false;
        }
        if (!constantTimeFingerprintEquals(expectedFp, receivedFp)) {
          hostKeyError = new SftpHostKeyError({
            code: 'HOST_KEY_MISMATCH',
            receivedFingerprint: receivedFp,
            expectedFingerprint: expectedFp,
            keyType,
            message: `SSH HOST KEY MISMATCH for ${endpoint.host}:${endpoint.port}! Expected ${expectedFp} but server presented ${receivedFp}. Connection blocked to prevent MITM interception.`,
          });
          return false;
        }
        verifiedFingerprint = receivedFp;
        return true;
      },
    };

    conn.on('ready', () => {
      conn.sftp((sftpErr, sftp) => {
        if (sftpErr || !sftp) {
          fail(new Error(redactSensitiveForLogs(sftpErr?.message || 'Failed to open SFTP subsystem.')));
          return;
        }
        task(sftp, endpoint, verifiedFingerprint)
          .then(succeed)
          .catch((err) => fail(new Error(redactSensitiveForLogs(err instanceof Error ? err.message : String(err)))));
      });
    });

    conn.on('error', (err) => {
      if (hostKeyError) {
        fail(hostKeyError);
        return;
      }
      fail(new Error(redactSensitiveForLogs(err.message)));
    });

    conn.connect(connectConfig);
  });
}

function getSftpAccountCredentials(account: CloudAccount): SftpCredentials {
  const db = getDb();
  const raw = getAccountCredentials(db, account.id) as
    | { username?: string; password?: string; privateKey?: string; passphrase?: string }
    | null;
  if (!raw || !raw.username) {
    throw new Error('Stored SFTP credentials are missing. Re-authenticate this SFTP connection.');
  }
  return {
    username: raw.username,
    password: raw.password,
    privateKey: raw.privateKey,
    passphrase: raw.passphrase,
  };
}

export async function testSftpConnectionDirect(params: {
  endpointUrl: string;
  allowLocalNetwork?: boolean;
  expectedHostKeyFingerprint?: string | null;
  credentials: SftpCredentials;
}): Promise<{ ok: boolean; hostKeyFingerprint: string; entryCount: number }> {
  return withSftpSession(params, async (sftp, endpoint, verifiedFp) => {
    const entries = await new Promise<Array<{ filename: string }>>((resolve, reject) => {
      sftp.readdir(endpoint.basePath, (err, list) => {
        if (err) reject(err);
        else resolve(list || []);
      });
    });
    return {
      ok: true,
      hostKeyFingerprint: verifiedFp,
      entryCount: entries.length,
    };
  });
}

export async function listSftpDirectory(
  account: CloudAccount,
  relPath: string
): Promise<StorageItem[]> {
  const creds = getSftpAccountCredentials(account);
  return withSftpSession(
    {
      endpointUrl: account.endpointUrl || '',
      allowLocalNetwork: Boolean(account.allowLocalNetwork),
      expectedHostKeyFingerprint: account.hostKeyFingerprint,
      credentials: creds,
    },
    async (sftp, endpoint) => {
      const cleanRel = normalizeRelPath(relPath);
      const targetDir = joinSftpRemotePath(endpoint.basePath, cleanRel);
      const list = await new Promise<import('ssh2').FileEntryWithStats[]>((resolve, reject) => {
        sftp.readdir(targetDir, (err, entries) => {
          if (err) reject(err);
          else resolve(entries || []);
        });
      });

      const items: StorageItem[] = [];
      for (const entry of list) {
        if (!entry.filename || entry.filename === '.' || entry.filename === '..') continue;
        const isDir = entry.attrs.isDirectory();
        const itemRel = cleanRel ? `${cleanRel}/${entry.filename}` : entry.filename;
        const ext = isDir ? '' : path.posix.extname(entry.filename).replace(/^\./, '').toLowerCase();
        const mtimeMs = (entry.attrs.mtime || Math.floor(Date.now() / 1000)) * 1000;
        items.push({
          id: `cloud_sftp:${account.id}:${itemRel}`,
          name: entry.filename,
          path: itemRel,
          parentId: cleanRel,
          storageProviderId: 'cloud_sftp',
          accountId: account.id,
          isDirectory: isDir,
          size: isDir ? 0 : Math.max(0, entry.attrs.size || 0),
          modifiedAt: mtimeMs,
          createdAt: mtimeMs,
          extension: ext,
          mimeType: isDir ? 'inode/directory' : inferMimeType(entry.filename),
          isHidden: entry.filename.startsWith('.'),
          isReadOnly: false,
          syncState: 'cloud_only',
        });
      }
      return items;
    }
  );
}

export async function downloadSftpFile(
  account: CloudAccount,
  relPath: string
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) throw new Error('File path is required for SFTP download.');
  const creds = getSftpAccountCredentials(account);
  return withSftpSession(
    {
      endpointUrl: account.endpointUrl || '',
      allowLocalNetwork: Boolean(account.allowLocalNetwork),
      expectedHostKeyFingerprint: account.hostKeyFingerprint,
      credentials: creds,
    },
    async (sftp, endpoint) => {
      const remoteFull = joinSftpRemotePath(endpoint.basePath, cleanRel);
      const stat = await new Promise<import('ssh2').Stats>((resolve, reject) => {
        sftp.stat(remoteFull, (err, st) => (err ? reject(err) : resolve(st)));
      });
      if (stat.isDirectory()) {
        throw new Error('Cannot download a directory directly over SFTP.');
      }
      if (stat.size > MAX_SFTP_DOWNLOAD_BYTES) {
        throw new Error(
          `Remote SFTP file exceeds maximum download size (${Math.round(MAX_SFTP_DOWNLOAD_BYTES / (1024 * 1024))} MB).`
        );
      }

      const chunks: Buffer[] = [];
      let total = 0;
      await new Promise<void>((resolve, reject) => {
        const rs = sftp.createReadStream(remoteFull);
        rs.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_SFTP_DOWNLOAD_BYTES) {
            rs.destroy(new Error('Remote SFTP file exceeded maximum download size limit.'));
            return;
          }
          chunks.push(Buffer.from(chunk));
        });
        rs.on('error', reject);
        rs.on('end', () => resolve());
      });

      const filename = path.posix.basename(cleanRel);
      return {
        buffer: Buffer.concat(chunks, total),
        contentType: inferMimeType(filename),
        filename,
      };
    }
  );
}

/**
 * Safe SFTP upload: writes to temporary remote file, verifies size, then atomically renames to target.
 */
export async function uploadSftpFile(
  account: CloudAccount,
  relPath: string,
  content: Buffer
): Promise<void> {
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) throw new Error('Target SFTP file path is required.');
  const creds = getSftpAccountCredentials(account);

  await withSftpSession(
    {
      endpointUrl: account.endpointUrl || '',
      allowLocalNetwork: Boolean(account.allowLocalNetwork),
      expectedHostKeyFingerprint: account.hostKeyFingerprint,
      credentials: creds,
    },
    async (sftp, endpoint) => {
      const finalRemote = joinSftpRemotePath(endpoint.basePath, cleanRel);
      const remoteDir = path.posix.dirname(finalRemote);
      const baseName = path.posix.basename(finalRemote);
      const tempRemote = `${remoteDir === '/' ? '' : remoteDir}/.zm_sftp_tmp_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 8)}_${baseName}`;

      try {
        await new Promise<void>((resolve, reject) => {
          const ws = sftp.createWriteStream(tempRemote);
          ws.on('error', reject);
          ws.on('close', () => resolve());
          ws.end(content);
        });

        const st = await new Promise<import('ssh2').Stats>((resolve, reject) => {
          sftp.stat(tempRemote, (err, stats) => (err ? reject(err) : resolve(stats)));
        });
        if (st.size !== content.length) {
          throw new Error(
            `SFTP upload verification failed: expected ${content.length} bytes, remote received ${st.size} bytes.`
          );
        }

        // Remove existing target if server rejects overwriting rename
        await new Promise<void>((resolve) => {
          sftp.unlink(finalRemote, () => resolve());
        });
        await new Promise<void>((resolve, reject) => {
          sftp.rename(tempRemote, finalRemote, (err) => (err ? reject(err) : resolve()));
        });
      } catch (err) {
        await new Promise<void>((resolve) => {
          sftp.unlink(tempRemote, () => resolve());
        });
        throw err;
      }
    }
  );
}

export async function createSftpDirectory(
  account: CloudAccount,
  parentRelPath: string,
  folderName: string
): Promise<string> {
  const safeName = validateSingleName(folderName);
  const cleanParent = normalizeRelPath(parentRelPath);
  const targetRel = cleanParent ? `${cleanParent}/${safeName}` : safeName;
  const creds = getSftpAccountCredentials(account);

  await withSftpSession(
    {
      endpointUrl: account.endpointUrl || '',
      allowLocalNetwork: Boolean(account.allowLocalNetwork),
      expectedHostKeyFingerprint: account.hostKeyFingerprint,
      credentials: creds,
    },
    async (sftp, endpoint) => {
      const remoteDir = joinSftpRemotePath(endpoint.basePath, targetRel);
      await new Promise<void>((resolve, reject) => {
        sftp.mkdir(remoteDir, (err) => (err ? reject(err) : resolve()));
      });
    }
  );
  return targetRel;
}

export async function renameSftpItem(
  account: CloudAccount,
  relPath: string,
  newName: string
): Promise<string> {
  const safeName = validateSingleName(newName);
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) throw new Error('Cannot rename SFTP root folder.');
  const parent = path.posix.dirname(cleanRel);
  const nextRel = parent === '.' ? safeName : `${parent}/${safeName}`;
  const creds = getSftpAccountCredentials(account);

  await withSftpSession(
    {
      endpointUrl: account.endpointUrl || '',
      allowLocalNetwork: Boolean(account.allowLocalNetwork),
      expectedHostKeyFingerprint: account.hostKeyFingerprint,
      credentials: creds,
    },
    async (sftp, endpoint) => {
      const oldFull = joinSftpRemotePath(endpoint.basePath, cleanRel);
      const newFull = joinSftpRemotePath(endpoint.basePath, nextRel);
      await new Promise<void>((resolve, reject) => {
        sftp.rename(oldFull, newFull, (err) => (err ? reject(err) : resolve()));
      });
    }
  );
  return nextRel;
}

export async function deleteSftpItem(account: CloudAccount, relPath: string): Promise<void> {
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) throw new Error('Cannot delete SFTP root folder.');
  const creds = getSftpAccountCredentials(account);

  await withSftpSession(
    {
      endpointUrl: account.endpointUrl || '',
      allowLocalNetwork: Boolean(account.allowLocalNetwork),
      expectedHostKeyFingerprint: account.hostKeyFingerprint,
      credentials: creds,
    },
    async (sftp, endpoint) => {
      const full = joinSftpRemotePath(endpoint.basePath, cleanRel);
      const removeRecursive = async (target: string, depth = 0): Promise<void> => {
        if (depth > 20) throw new Error('SFTP recursive delete depth exceeded limit.');
        const st = await new Promise<import('ssh2').Stats>((resolve, reject) => {
          sftp.stat(target, (err, stats) => (err ? reject(err) : resolve(stats)));
        });
        if (st.isDirectory()) {
          const children = await new Promise<import('ssh2').FileEntryWithStats[]>((resolve, reject) => {
            sftp.readdir(target, (err, list) => (err ? reject(err) : resolve(list || [])));
          });
          for (const child of children) {
            if (child.filename === '.' || child.filename === '..') continue;
            await removeRecursive(`${target}/${child.filename}`, depth + 1);
          }
          await new Promise<void>((resolve, reject) => {
            sftp.rmdir(target, (err) => (err ? reject(err) : resolve()));
          });
        } else {
          await new Promise<void>((resolve, reject) => {
            sftp.unlink(target, (err) => (err ? reject(err) : resolve()));
          });
        }
      };
      await removeRecursive(full);
    }
  );
}
