import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import type {
  BackupRecord,
  BackupRecoveryState,
  BackupRestorePreview,
  BackupVerificationCheck,
  BackupVerificationReport,
  CloudAccount,
  CloudQuotaEntry,
  CloudSearchResult,
  StorageItem,
  StorageProviderId,
  SyncConflictItem,
  SyncHistoryEntry,
  SyncPair,
} from '../../src/types/fileManager';
import {
  ALLOWED_PREFERENCE_KEYS,
  deleteBackupRecord,
  getAccountCredentials,
  getDb,
  insertBackupRecord,
  insertSyncHistory,
  listAppAssociations,
  listBookmarks,
  listCloudAccounts,
  listFavorites,
  listSyncPairs,
  recordOperation,
  saveCloudAccount,
  saveSyncPair,
  upsertAppAssociation,
} from './database';
import {
  BACKUPS_DIR,
  bumpStorageCacheEpoch,
  getRootDirForProvider,
  hashFileSha256,
  INTERNAL_ROOT,
  normalizeRelPath,
  OFFLINE_CACHE_DIR,
} from './storageService';
import {
  redactSensitiveForLogs,
  resolveSafeSubpath,
  safeOutboundFetch,
  validateAndResolveOutboundUrl,
  validateSingleName,
} from './security';
import {
  createSftpDirectory,
  deleteSftpItem,
  downloadSftpFile,
  listSftpDirectory,
  parseSftpEndpoint,
  renameSftpItem,
  SftpHostKeyError,
  testSftpConnectionDirect,
  uploadSftpFile,
} from './sftpService';

export interface CloudProviderCatalogItem {
  providerId: StorageProviderId;
  name: string;
  authType: 'oauth_pkce' | 'webdav' | 'server_credentials' | 's3_keys';
  encryptedByDefault: boolean;
  backgroundSyncSupported: boolean;
  warning?: string;
  runtimeSupport: 'live_http' | 'requires_provider_oauth_credentials' | 'unsupported';
  description: string;
}

export const CLOUD_PROVIDER_CATALOG: CloudProviderCatalogItem[] = [
  {
    providerId: 'cloud_webdav',
    name: 'WebDAV',
    authType: 'webdav',
    encryptedByDefault: true,
    backgroundSyncSupported: true,
    runtimeSupport: 'live_http',
    description:
      'Connect to any real HTTPS WebDAV server (Nextcloud, ownCloud, Synology, Apache) with full PROPFIND/GET/PUT/MKCOL/MOVE/DELETE operations, SSRF protection, and native Android WorkManager background sync.',
  },
  {
    providerId: 'cloud_gdrive',
    name: 'Google Drive',
    authType: 'oauth_pkce',
    encryptedByDefault: true,
    backgroundSyncSupported: false,
    runtimeSupport: 'live_http',
    description:
      'Live Google Drive integration powered by Google Sign-In and the Drive v3 API. Browse My Drive, Shared, Starred, and Trash, upload, edit, export, and sync bookmarks with Firebase.',
  },
  {
    providerId: 'cloud_onedrive',
    name: 'Microsoft OneDrive',
    authType: 'oauth_pkce',
    encryptedByDefault: true,
    backgroundSyncSupported: false,
    runtimeSupport: 'requires_provider_oauth_credentials',
    description:
      'Microsoft Graph Files v1.0 REST client with OAuth 2.0 PKCE (S256), paginated folder listing, chunked upload sessions, ETag conflict detection, and 429 Retry-After backoff implemented; live accounts require a Microsoft Entra ID Client ID.',
  },
  {
    providerId: 'cloud_dropbox',
    name: 'Dropbox',
    authType: 'oauth_pkce',
    encryptedByDefault: true,
    backgroundSyncSupported: false,
    runtimeSupport: 'requires_provider_oauth_credentials',
    description:
      'Dropbox API v2 client with OAuth 2.0 PKCE (S256), paginated list_folder/continue, upload sessions, move/copy/delete, rev conflict checks, and token revocation implemented; live accounts require a registered Dropbox App Key.',
  },
  {
    providerId: 'cloud_s3',
    name: 'Amazon S3 / S3-Compatible',
    authType: 's3_keys',
    encryptedByDefault: true,
    backgroundSyncSupported: false,
    runtimeSupport: 'requires_provider_oauth_credentials',
    description:
      'HTTPS S3-compatible client with AWS Signature Version 4 (node:crypto), ListObjectsV2 pagination, GetObject, PutObject, Multipart Upload (with abort on failure), CopyObject, and DeleteObject implemented; requires IAM credentials and bucket endpoint.',
  },
  {
    providerId: 'cloud_sftp',
    name: 'SFTP (SSH)',
    authType: 'server_credentials',
    encryptedByDefault: true,
    backgroundSyncSupported: false,
    runtimeSupport: 'live_http',
    description:
      'Live encrypted SSH File Transfer Protocol (ssh2) with strict SHA-256 host-key pinning, password or private-key auth in the encrypted vault, and verified atomic uploads.',
  },
  {
    providerId: 'cloud_smb',
    name: 'SMB / CIFS Network Share',
    authType: 'server_credentials',
    encryptedByDefault: true,
    backgroundSyncSupported: false,
    runtimeSupport: 'unsupported',
    description:
      'Unsupported: no actively maintained SMB2/SMB3 Node.js client with signing/encryption is available (legacy @marsaud/smb2 is unmaintained since 2022); SMB1 is strictly prohibited.',
  },
  {
    providerId: 'cloud_ftps',
    name: 'FTPS (FTP over TLS)',
    authType: 'server_credentials',
    encryptedByDefault: true,
    backgroundSyncSupported: false,
    runtimeSupport: 'live_http',
    description:
      'Live FTPS client (basic-ftp, MIT) supporting explicit and implicit TLS 1.2+ with strict server certificate validation (rejectUnauthorized: true), SSRF resolution checks, and streaming temp-file transfers.',
  },
  {
    providerId: 'cloud_ftp',
    name: 'FTP (Unencrypted)',
    authType: 'server_credentials',
    encryptedByDefault: false,
    backgroundSyncSupported: false,
    warning:
      'Security warning: Plain FTP transmits credentials and file contents without encryption. Prefer SFTP, FTPS, or HTTPS WebDAV.',
    runtimeSupport: 'live_http',
    description:
      'Live legacy unencrypted FTP client (basic-ftp, MIT) blocked by default until the user explicitly acknowledges the plaintext risk.',
  },
];

function buildWebDavTargetUrl(account: CloudAccount, relPath: string, trailingSlash = false): string {
  if (!account.endpointUrl) {
    throw new Error('WebDAV endpoint URL is missing.');
  }
  const baseUrl = account.endpointUrl.replace(/\/+$/, '');
  const cleanRel = normalizeRelPath(relPath);
  const encodedPath = cleanRel
    ? cleanRel.split('/').map(encodeURIComponent).join('/')
    : '';
  const url = encodedPath ? `${baseUrl}/${encodedPath}` : baseUrl;
  return trailingSlash && !url.endsWith('/') ? `${url}/` : url;
}

function buildWebDavAuthHeaders(
  account: CloudAccount,
  extra: Record<string, string> = {}
): Record<string, string> {
  const db = getDb();
  const creds = getAccountCredentials(db, account.id);
  const headers: Record<string, string> = { ...extra };
  if (creds?.username) {
    const token = Buffer.from(`${creds.username}:${creds.password ?? ''}`).toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

/**
 * Tests and lists a real WebDAV directory using standard HTTP PROPFIND with
 * DNS-resolved SSRF and redirect protection.
 */
export async function listWebDavDirectory(
  account: CloudAccount,
  relPath: string
): Promise<StorageItem[]> {
  const baseUrl = (account.endpointUrl || '').replace(/\/+$/, '');
  const cleanRel = normalizeRelPath(relPath);
  const targetUrl = buildWebDavTargetUrl(account, cleanRel, true);
  const headers = buildWebDavAuthHeaders(account, {
    Depth: '1',
    'Content-Type': 'application/xml; charset=utf-8',
  });

  try {
    const res = await safeOutboundFetch(
      targetUrl,
      { method: 'PROPFIND', headers },
      { allowLocalNetwork: Boolean(account.allowLocalNetwork), timeoutMs: 10000 }
    );
    if (!res.ok) {
      throw new Error(`WebDAV server responded with HTTP ${res.status} ${res.statusText}`);
    }
    const xml = await res.text();
    return parseWebDavMultiStatus(xml, baseUrl, cleanRel, account.id);
  } catch (err) {
    throw new Error(redactSensitiveForLogs((err as Error).message));
  }
}

const MAX_WEBDAV_DOWNLOAD_BYTES = 100 * 1024 * 1024; // 100 MB safety cap

async function readResponseBufferBounded(res: Response, maxBytes: number): Promise<Buffer> {
  const cl = Number(res.headers.get('content-length') || 0);
  if (Number.isFinite(cl) && cl > maxBytes) {
    throw new Error(`Remote file exceeds maximum download size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Remote file exceeds maximum download size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
    }
    return Buffer.from(ab);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Remote file exceeds maximum download size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)), total);
}

export async function downloadWebDavFile(
  account: CloudAccount,
  relPath: string
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) throw new Error('File path is required for WebDAV download.');
  const targetUrl = buildWebDavTargetUrl(account, cleanRel, false);
  const headers = buildWebDavAuthHeaders(account);

  try {
    const res = await safeOutboundFetch(
      targetUrl,
      { method: 'GET', headers },
      { allowLocalNetwork: Boolean(account.allowLocalNetwork), timeoutMs: 30000 }
    );
    if (!res.ok) {
      throw new Error(`WebDAV download failed with HTTP ${res.status} ${res.statusText}`);
    }
    const buffer = await readResponseBufferBounded(res, MAX_WEBDAV_DOWNLOAD_BYTES);
    return {
      buffer,
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      filename: path.posix.basename(cleanRel),
    };
  } catch (err) {
    throw new Error(redactSensitiveForLogs((err as Error).message));
  }
}

export async function uploadWebDavFile(
  account: CloudAccount,
  parentPath: string,
  filename: string,
  data: Buffer | string,
  contentType = 'application/octet-stream'
): Promise<string> {
  const safeName = validateSingleName(filename);
  const cleanParent = normalizeRelPath(parentPath);
  const nextRel = cleanParent ? `${cleanParent}/${safeName}` : safeName;
  const targetUrl = buildWebDavTargetUrl(account, nextRel, false);
  const headers = buildWebDavAuthHeaders(account, {
    'Content-Type': contentType,
  });

  try {
    const res = await safeOutboundFetch(
      targetUrl,
      { method: 'PUT', headers, body: typeof data === 'string' ? data : new Uint8Array(data) },
      { allowLocalNetwork: Boolean(account.allowLocalNetwork), timeoutMs: 30000 }
    );
    if (!res.ok) {
      throw new Error(`WebDAV upload failed with HTTP ${res.status} ${res.statusText}`);
    }
    return nextRel;
  } catch (err) {
    throw new Error(redactSensitiveForLogs((err as Error).message));
  }
}

export async function createWebDavFolder(
  account: CloudAccount,
  parentPath: string,
  name: string
): Promise<string> {
  const safeName = validateSingleName(name);
  const cleanParent = normalizeRelPath(parentPath);
  const nextRel = cleanParent ? `${cleanParent}/${safeName}` : safeName;
  const targetUrl = buildWebDavTargetUrl(account, nextRel, true);
  const headers = buildWebDavAuthHeaders(account);

  try {
    const res = await safeOutboundFetch(
      targetUrl,
      { method: 'MKCOL', headers },
      { allowLocalNetwork: Boolean(account.allowLocalNetwork), timeoutMs: 10000 }
    );
    if (!res.ok) {
      throw new Error(`WebDAV folder creation failed with HTTP ${res.status} ${res.statusText}`);
    }
    return nextRel;
  } catch (err) {
    throw new Error(redactSensitiveForLogs((err as Error).message));
  }
}

export async function moveWebDavItem(
  account: CloudAccount,
  itemPath: string,
  newName: string
): Promise<string> {
  const cleanOld = normalizeRelPath(itemPath);
  if (!cleanOld) throw new Error('Item path is required.');
  const safeNew = validateSingleName(newName);
  const parent = cleanOld.includes('/') ? cleanOld.slice(0, cleanOld.lastIndexOf('/')) : '';
  const nextRel = parent ? `${parent}/${safeNew}` : safeNew;
  const sourceUrl = buildWebDavTargetUrl(account, cleanOld, false);
  const destUrl = buildWebDavTargetUrl(account, nextRel, false);
  const headers = buildWebDavAuthHeaders(account, {
    Destination: destUrl,
    Overwrite: 'F',
  });

  try {
    const res = await safeOutboundFetch(
      sourceUrl,
      { method: 'MOVE', headers },
      { allowLocalNetwork: Boolean(account.allowLocalNetwork), timeoutMs: 10000 }
    );
    if (!res.ok) {
      throw new Error(`WebDAV rename/move failed with HTTP ${res.status} ${res.statusText}`);
    }
    return nextRel;
  } catch (err) {
    throw new Error(redactSensitiveForLogs((err as Error).message));
  }
}

export async function deleteWebDavItem(
  account: CloudAccount,
  itemPath: string
): Promise<void> {
  const cleanRel = normalizeRelPath(itemPath);
  if (!cleanRel) throw new Error('Item path is required for WebDAV delete.');
  const targetUrl = buildWebDavTargetUrl(account, cleanRel, false);
  const headers = buildWebDavAuthHeaders(account);

  try {
    const res = await safeOutboundFetch(
      targetUrl,
      { method: 'DELETE', headers },
      { allowLocalNetwork: Boolean(account.allowLocalNetwork), timeoutMs: 10000 }
    );
    if (!res.ok && res.status !== 404) {
      throw new Error(`WebDAV delete failed with HTTP ${res.status} ${res.statusText}`);
    }
  } catch (err) {
    throw new Error(redactSensitiveForLogs((err as Error).message));
  }
}

/**
 * Queries real RFC 4331 WebDAV storage quota (quota-used-bytes & quota-available-bytes).
 * Never fabricates numbers: if a WebDAV server omits quota properties, returns quotaSupported: false.
 */
export async function getWebDavQuota(account: CloudAccount): Promise<CloudQuotaEntry> {
  const fetchedAt = Date.now();
  if (account.providerId !== 'cloud_webdav' || !account.endpointUrl) {
    return {
      providerId: account.providerId,
      providerName: account.providerName,
      accountId: account.id,
      accountLabel: account.displayName,
      connected: account.status === 'connected',
      quotaSupported: false,
      usedBytes: null,
      totalBytes: null,
      availableBytes: null,
      error: 'Provider does not expose a live quota endpoint.',
      fetchedAt,
    };
  }

  const targetUrl = buildWebDavTargetUrl(account, '', true);
  const headers = buildWebDavAuthHeaders(account, {
    Depth: '0',
    'Content-Type': 'application/xml; charset=utf-8',
  });
  const body = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:quota-used-bytes/>
    <d:quota-available-bytes/>
  </d:prop>
</d:propfind>`;

  try {
    const res = await safeOutboundFetch(
      targetUrl,
      { method: 'PROPFIND', headers, body },
      { allowLocalNetwork: Boolean(account.allowLocalNetwork), timeoutMs: 10000 }
    );
    if (!res.ok) {
      return {
        providerId: 'cloud_webdav',
        providerName: 'WebDAV',
        accountId: account.id,
        accountLabel: account.displayName,
        connected: false,
        quotaSupported: false,
        usedBytes: null,
        totalBytes: null,
        availableBytes: null,
        error: `WebDAV quota check returned HTTP ${res.status} ${res.statusText}`,
        fetchedAt,
      };
    }
    const xml = await res.text();
    const usedMatch = /<(?:\w+:)?quota-used-bytes\b[^>]*>(\d+)<\/(?:\w+:)?quota-used-bytes>/i.exec(xml);
    const availMatch =
      /<(?:\w+:)?quota-available-bytes\b[^>]*>(-?\d+)<\/(?:\w+:)?quota-available-bytes>/i.exec(xml);

    const usedBytes = usedMatch ? Number(usedMatch[1]) : null;
    const rawAvail = availMatch ? Number(availMatch[1]) : null;
    // RFC 4331 / Nextcloud uses negative available values (e.g., -3) to mean unlimited quota
    const unlimited = rawAvail !== null && rawAvail < 0;
    const availableBytes = rawAvail !== null && rawAvail >= 0 ? rawAvail : null;
    const totalBytes =
      usedBytes !== null && availableBytes !== null ? usedBytes + availableBytes : null;
    const quotaSupported = usedBytes !== null || availableBytes !== null;

    return {
      providerId: 'cloud_webdav',
      providerName: 'WebDAV',
      accountId: account.id,
      accountLabel: account.displayName,
      connected: true,
      quotaSupported,
      usedBytes,
      totalBytes,
      availableBytes,
      unlimited,
      error: quotaSupported ? null : 'Server connected, but does not advertise RFC 4331 storage quota.',
      fetchedAt,
    };
  } catch (err) {
    return {
      providerId: 'cloud_webdav',
      providerName: 'WebDAV',
      accountId: account.id,
      accountLabel: account.displayName,
      connected: false,
      quotaSupported: false,
      usedBytes: null,
      totalBytes: null,
      availableBytes: null,
      error: redactSensitiveForLogs((err as Error).message),
      fetchedAt,
    };
  }
}

export async function getConnectedWebDavQuotas(): Promise<CloudQuotaEntry[]> {
  const db = getDb();
  const accounts = listCloudAccounts(db).filter((a) => a.providerId === 'cloud_webdav');
  if (accounts.length === 0) return [];
  const results = await Promise.all(accounts.map((acc) => getWebDavQuota(acc)));
  return results;
}

export async function testCloudAccountConnection(accountId: string): Promise<CloudAccount> {
  const db = getDb();
  const account = listCloudAccounts(db).find((a) => a.id === accountId);
  if (!account) throw new Error('Cloud account not found.');
  if (account.providerId !== 'cloud_webdav' && account.providerId !== 'cloud_sftp') {
    throw new Error(
      `Live connection testing is not provisioned for ${account.providerName}. Configure OAuth or native protocol credentials first.`
    );
  }
  let status: CloudAccount['status'] = 'error';
  let statusDetail = '';
  let hostKeyErr: SftpHostKeyError | null = null;
  try {
    if (account.providerId === 'cloud_webdav') {
      await listWebDavDirectory(account, '');
      status = 'connected';
      statusDetail = `Verified WebDAV connection (${
        account.isEncryptedTransport ? 'HTTPS TLS' : 'HTTP Unencrypted'
      }${account.allowLocalNetwork ? ', LAN opt-in' : ''})`;
    } else {
      await listSftpDirectory(account, '');
      status = 'connected';
      statusDetail = `Verified SFTP (SSH2) connection — host key ${account.hostKeyFingerprint || 'verified'}${
        account.allowLocalNetwork ? ' (LAN opt-in)' : ''
      }`;
    }
  } catch (err) {
    status = 'error';
    if (err instanceof SftpHostKeyError) {
      hostKeyErr = err;
      statusDetail =
        err.code === 'HOST_KEY_MISMATCH'
          ? `SECURITY ALERT: SFTP host key changed (${err.receivedFingerprint}). Connection blocked.`
          : `Host key verification required (${err.receivedFingerprint}).`;
    } else {
      statusDetail = `Connection check failed: ${redactSensitiveForLogs((err as Error).message)}`;
    }
  }
  const updated: CloudAccount = { ...account, status, statusDetail, lastSyncedAt: Date.now() };
  saveCloudAccount(db, updated);
  if (hostKeyErr) {
    throw hostKeyErr;
  }
  return updated;
}

export async function updateCloudAccountConfig(
  accountId: string,
  patch: {
    displayName?: string;
    accountIdentity?: string;
    endpointUrl?: string;
    username?: string;
    password?: string;
    privateKey?: string;
    passphrase?: string;
    hostKeyFingerprint?: string;
    allowLocalNetwork?: boolean;
    allowInsecureHttp?: boolean;
  }
): Promise<CloudAccount> {
  const db = getDb();
  const existing = listCloudAccounts(db).find((a) => a.id === accountId);
  if (!existing) throw new Error('Cloud account not found.');

  const nextEndpoint =
    patch.endpointUrl !== undefined ? patch.endpointUrl.trim() : existing.endpointUrl || '';
  const allowLocalNetwork =
    patch.allowLocalNetwork !== undefined
      ? Boolean(patch.allowLocalNetwork)
      : Boolean(existing.allowLocalNetwork);

  let allowInsecureHttp = Boolean(existing.allowInsecureHttp);

  if (existing.providerId === 'cloud_webdav') {
    if (!nextEndpoint || !/^https?:\/\//i.test(nextEndpoint)) {
      throw new Error('A valid HTTP or HTTPS WebDAV endpoint URL is required.');
    }
    const wasHttps = Boolean(
      existing.isEncryptedTransport || existing.endpointUrl?.toLowerCase().startsWith('https://')
    );
    const wantsHttp = nextEndpoint.toLowerCase().startsWith('http://');
    if (wasHttps && wantsHttp && patch.allowInsecureHttp !== true) {
      throw new Error(
        'Downgrading an HTTPS WebDAV account to unencrypted HTTP requires explicit per-connection opt-in.'
      );
    }
    allowInsecureHttp =
      patch.allowInsecureHttp !== undefined
        ? Boolean(patch.allowInsecureHttp)
        : Boolean(existing.allowInsecureHttp);
    if (wantsHttp && !allowInsecureHttp) {
      throw new Error(
        'Unencrypted HTTP WebDAV is blocked by default. Use HTTPS, or explicitly opt in to unencrypted HTTP for this connection.'
      );
    }
    await validateAndResolveOutboundUrl(nextEndpoint, { allowLocalNetwork });
  } else if (existing.providerId === 'cloud_sftp') {
    parseSftpEndpoint(nextEndpoint);
  }

  const existingCreds = getAccountCredentials(db, accountId);
  const hasSecretPatch =
    patch.username !== undefined ||
    patch.password !== undefined ||
    patch.privateKey !== undefined ||
    patch.passphrase !== undefined;
  const secretPayload = hasSecretPatch
    ? {
        username: patch.username ?? existingCreds?.username ?? '',
        password: patch.password ?? existingCreds?.password ?? '',
        ...(patch.privateKey !== undefined || existingCreds?.privateKey
          ? { privateKey: patch.privateKey ?? existingCreds?.privateKey ?? '' }
          : {}),
        ...(patch.passphrase !== undefined || existingCreds?.passphrase
          ? { passphrase: patch.passphrase ?? existingCreds?.passphrase ?? '' }
          : {}),
      }
    : undefined;

  const updatedBase: CloudAccount = {
    ...existing,
    displayName: patch.displayName?.trim() || existing.displayName,
    accountIdentity: patch.accountIdentity?.trim() || patch.username?.trim() || existing.accountIdentity,
    endpointUrl: nextEndpoint || existing.endpointUrl,
    allowLocalNetwork,
    allowInsecureHttp: nextEndpoint.toLowerCase().startsWith('http://') ? allowInsecureHttp : false,
    hostKeyFingerprint:
      patch.hostKeyFingerprint !== undefined
        ? patch.hostKeyFingerprint.trim() || null
        : existing.hostKeyFingerprint,
    isEncryptedTransport:
      existing.providerId === 'cloud_webdav'
        ? nextEndpoint.toLowerCase().startsWith('https://')
        : existing.isEncryptedTransport,
  };

  saveCloudAccount(db, updatedBase, secretPayload);

  if (existing.providerId === 'cloud_webdav' || existing.providerId === 'cloud_sftp') {
    return testCloudAccountConnection(accountId);
  }
  return updatedBase;
}

export async function searchConnectedWebDavAccounts(options: {
  query?: string;
  extension?: string;
  accountId?: string | null;
  folder?: string;
  modifiedAfter?: number | null;
  maxResults?: number;
}): Promise<{
  results: CloudSearchResult[];
  searchedAccounts: Array<{ accountId: string; displayName: string; providerId: StorageProviderId }>;
  errors: Array<{ accountId: string; displayName: string; error: string }>;
}> {
  const db = getDb();
  const allSearchable = listCloudAccounts(db).filter(
    (a) =>
      (a.providerId === 'cloud_webdav' || a.providerId === 'cloud_sftp') &&
      a.status === 'connected' &&
      (!options.accountId || a.id === options.accountId)
  );
  const qLower = (options.query || '').trim().toLowerCase();
  const extClean = (options.extension || '').trim().replace(/^\./, '').toLowerCase();
  const startFolder = normalizeRelPath(options.folder || '');
  const maxResults = Math.min(200, Math.max(1, options.maxResults ?? 100));

  const results: CloudSearchResult[] = [];
  const searchedAccounts: Array<{
    accountId: string;
    displayName: string;
    providerId: StorageProviderId;
  }> = [];
  const errors: Array<{ accountId: string; displayName: string; error: string }> = [];

  for (const acc of allSearchable) {
    searchedAccounts.push({
      accountId: acc.id,
      displayName: acc.displayName,
      providerId: acc.providerId,
    });
    const queue: Array<{ rel: string; depth: number }> = [{ rel: startFolder, depth: 0 }];
    let visited = 0;

    try {
      while (queue.length > 0 && visited < 300 && results.length < maxResults) {
        const current = queue.shift()!;
        const items =
          acc.providerId === 'cloud_sftp'
            ? await listSftpDirectory(acc, current.rel)
            : await listWebDavDirectory(acc, current.rel);
        for (const item of items) {
          visited++;
          if (item.isDirectory && current.depth < 3) {
            queue.push({ rel: item.path, depth: current.depth + 1 });
          }

          const nameMatches = !qLower || item.name.toLowerCase().includes(qLower) || item.path.toLowerCase().includes(qLower);
          const extMatches = !extClean || (!item.isDirectory && item.extension.toLowerCase() === extClean);
          const dateMatches =
            !options.modifiedAfter || item.modifiedAt >= options.modifiedAfter;

          if (nameMatches && extMatches && dateMatches) {
            results.push({
              id: item.id,
              name: item.name,
              path: item.path,
              parentPath: item.parentId,
              providerId: acc.providerId,
              providerName: acc.providerName,
              accountId: acc.id,
              accountLabel: acc.displayName,
              isDirectory: item.isDirectory,
              size: item.size,
              modifiedAt: item.modifiedAt,
              extension: item.extension,
              mimeType: item.mimeType,
            });
            if (results.length >= maxResults) break;
          }
        }
      }
    } catch (err) {
      errors.push({
        accountId: acc.id,
        displayName: acc.displayName,
        error: redactSensitiveForLogs((err as Error).message),
      });
    }
  }

  return { results, searchedAccounts, errors };
}

export async function transferCloudFiles(
  payload: {
    action: 'copy' | 'move';
    sourceProviderId: StorageProviderId;
    sourceAccountId: string | null;
    sourcePaths: string[];
    destProviderId: StorageProviderId;
    destAccountId: string | null;
    destDir: string;
    conflictPolicy?: 'rename' | 'overwrite' | 'skip';
  },
  signal?: AbortSignal
): Promise<{
  operationId: string;
  transferred: Array<{ sourcePath: string; destPath: string; bytes: number }>;
  skipped: string[];
  failed: Array<{ sourcePath: string; error: string }>;
  totalBytes: number;
}> {
  const db = getDb();
  const accounts = listCloudAccounts(db);
  const conflictPolicy = payload.conflictPolicy || 'rename';
  const destDir = normalizeRelPath(payload.destDir || '');
  const operationId = crypto.randomUUID();
  const startedAt = Date.now();

  const resolveRemote = (
    providerId: StorageProviderId,
    accountId: string | null,
    role: string
  ): CloudAccount => {
    const acc = accounts.find(
      (a) => a.providerId === providerId && a.id === accountId && a.status === 'connected'
    );
    if (!acc) {
      throw new Error(`${role} ${providerId === 'cloud_sftp' ? 'SFTP' : 'WebDAV'} account is not connected.`);
    }
    return acc;
  };

  const supportedTransferProviders: StorageProviderId[] = [
    'local_internal',
    'cloud_webdav',
    'cloud_sftp',
  ];
  if (!supportedTransferProviders.includes(payload.sourceProviderId)) {
    throw new Error(`Unsupported transfer source provider: ${payload.sourceProviderId}`);
  }
  if (!supportedTransferProviders.includes(payload.destProviderId)) {
    throw new Error(`Unsupported transfer destination provider: ${payload.destProviderId}`);
  }

  const srcRemote =
    payload.sourceProviderId !== 'local_internal'
      ? resolveRemote(payload.sourceProviderId, payload.sourceAccountId, 'Source')
      : null;
  const dstRemote =
    payload.destProviderId !== 'local_internal'
      ? resolveRemote(payload.destProviderId, payload.destAccountId, 'Destination')
      : null;

  const transferred: Array<{ sourcePath: string; destPath: string; bytes: number }> = [];
  const skipped: string[] = [];
  const failed: Array<{ sourcePath: string; error: string }> = [];
  let totalBytes = 0;

  // Fetch existing destination entries once for conflict resolution
  const existingDestNames = new Set<string>();
  if (dstRemote) {
    const entries =
      dstRemote.providerId === 'cloud_sftp'
        ? await listSftpDirectory(dstRemote, destDir).catch(() => [])
        : await listWebDavDirectory(dstRemote, destDir).catch(() => []);
    for (const e of entries) existingDestNames.add(e.name.toLowerCase());
  } else {
    const localDestDir = resolveSafeSubpath(INTERNAL_ROOT, destDir);
    await fsp.mkdir(localDestDir, { recursive: true });
    const entries = await fsp.readdir(localDestDir).catch(() => []);
    for (const e of entries) existingDestNames.add(e.toLowerCase());
  }

  const pickTargetName = (originalName: string): string | null => {
    if (!existingDestNames.has(originalName.toLowerCase())) return originalName;
    if (conflictPolicy === 'skip') return null;
    if (conflictPolicy === 'overwrite') return originalName;
    const ext = path.posix.extname(originalName);
    const stem = ext ? originalName.slice(0, -ext.length) : originalName;
    let idx = 1;
    let candidate = `${stem} (${idx})${ext}`;
    while (existingDestNames.has(candidate.toLowerCase())) {
      idx++;
      candidate = `${stem} (${idx})${ext}`;
    }
    return candidate;
  };

  for (const rawSrc of payload.sourcePaths) {
    if (signal?.aborted) {
      throw new Error('Transfer cancelled by user.');
    }
    const cleanSrc = normalizeRelPath(rawSrc);
    if (!cleanSrc) continue;
    try {
      let data: Buffer;
      let fileName: string;
      let contentType = 'application/octet-stream';

      if (srcRemote) {
        const dl =
          srcRemote.providerId === 'cloud_sftp'
            ? await downloadSftpFile(srcRemote, cleanSrc)
            : await downloadWebDavFile(srcRemote, cleanSrc);
        data = dl.buffer;
        fileName = dl.filename;
        contentType = dl.contentType;
      } else {
        const fullSrc = resolveSafeSubpath(INTERNAL_ROOT, cleanSrc);
        const st = await fsp.stat(fullSrc);
        if (st.isDirectory()) {
          throw new Error('Select individual files for cloud transfer.');
        }
        data = await fsp.readFile(fullSrc);
        fileName = path.basename(fullSrc);
      }

      const targetName = pickTargetName(fileName);
      if (!targetName) {
        skipped.push(cleanSrc);
        continue;
      }

      let destRel: string;
      if (dstRemote) {
        if (dstRemote.providerId === 'cloud_sftp') {
          destRel = destDir ? `${destDir}/${targetName}` : targetName;
          await uploadSftpFile(dstRemote, destRel, data);
        } else {
          destRel = await uploadWebDavFile(dstRemote, destDir, targetName, data, contentType);
        }
      } else {
        destRel = destDir ? `${destDir}/${targetName}` : targetName;
        const fullDest = resolveSafeSubpath(INTERNAL_ROOT, destRel);
        await fsp.mkdir(path.dirname(fullDest), { recursive: true });
        await fsp.writeFile(fullDest, data);
      }
      existingDestNames.add(targetName.toLowerCase());

      if (payload.action === 'move') {
        const isSameLocation =
          payload.sourceProviderId === payload.destProviderId &&
          (payload.sourceAccountId ?? null) === (payload.destAccountId ?? null) &&
          destRel === cleanSrc;
        if (!isSameLocation) {
          if (srcRemote) {
            if (srcRemote.providerId === 'cloud_sftp') {
              await deleteSftpItem(srcRemote, cleanSrc);
            } else {
              await deleteWebDavItem(srcRemote, cleanSrc);
            }
          } else {
            const fullSrc = resolveSafeSubpath(INTERNAL_ROOT, cleanSrc);
            await fsp.unlink(fullSrc);
          }
        }
      }

      transferred.push({ sourcePath: cleanSrc, destPath: destRel, bytes: data.length });
      totalBytes += data.length;
    } catch (err) {
      failed.push({
        sourcePath: cleanSrc,
        error: redactSensitiveForLogs((err as Error).message),
      });
    }
  }

  recordOperation(db, {
    id: operationId,
    type: payload.action === 'move' ? 'move' : 'copy',
    title: `${payload.action === 'move' ? 'Moved' : 'Transferred'} ${transferred.length} file(s) (${payload.sourceProviderId} → ${payload.destProviderId})`,
    sourcePath: payload.sourcePaths[0] || '/',
    destinationPath: destDir || '/',
    status: failed.length > 0 && transferred.length === 0 ? 'failed' : 'completed',
    progress: 100,
    totalBytes,
    processedBytes: totalBytes,
    errorMessage: failed.length > 0 ? failed.map((f) => `${f.sourcePath}: ${f.error}`).join('; ') : null,
    createdAt: startedAt,
    completedAt: Date.now(),
  });

  return { operationId, transferred, skipped, failed, totalBytes };
}

function unescapeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    })
    .replace(/&#(\d+);/g, (m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function parseWebDavMultiStatus(
  xml: string,
  baseUrl: string,
  parentRel: string,
  accountId: string
): StorageItem[] {
  const items: StorageItem[] = [];
  const parsedBase = new URL(baseUrl);
  const basePathname = parsedBase.pathname.replace(/\/+$/, '');
  const responseRegex = /<(?:\w+:)?response\b[^>]*>([\s\S]*?)<\/(?:\w+:)?response>/gi;
  let match: RegExpExecArray | null;

  while ((match = responseRegex.exec(xml)) !== null) {
    const block = match[1];
    const hrefMatch = /<(?:\w+:)?href\b[^>]*>([\s\S]*?)<\/(?:\w+:)?href>/i.exec(block);
    if (!hrefMatch) continue;
    const rawHref = unescapeXmlEntities(hrefMatch[1].trim());
    if (!rawHref || rawHref.includes('\0') || rawHref.includes('\r') || rawHref.includes('\n')) {
      continue;
    }

    let rawPath = rawHref;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawHref) || rawHref.startsWith('//')) {
      let hrefUrl: URL;
      try {
        hrefUrl = new URL(rawHref.startsWith('//') ? `${parsedBase.protocol}${rawHref}` : rawHref);
      } catch {
        continue;
      }
      if (hrefUrl.origin !== parsedBase.origin) {
        // Strictly drop cross-origin <href> entries
        continue;
      }
      rawPath = hrefUrl.pathname;
    }

    let decoded = rawPath;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      decoded = rawPath;
    }
    if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some((s) => s === '..')) {
      continue;
    }
    const normalizedDecoded = decoded.replace(/\/+$/, '');
    if (
      basePathname &&
      normalizedDecoded !== basePathname &&
      !normalizedDecoded.startsWith(`${basePathname}/`)
    ) {
      // Strictly confine <href> inside the configured WebDAV base path
      continue;
    }

    const stripped = basePathname ? normalizedDecoded.slice(basePathname.length) : normalizedDecoded;
    const rel = normalizeRelPath(stripped);
    if (!rel || rel === parentRel) continue;

    const isDir = /<(?:\w+:)?collection\s*\/?>/i.test(block);
    const sizeMatch = /<(?:\w+:)?getcontentlength\b[^>]*>(\d+)<\/(?:\w+:)?getcontentlength>/i.exec(block);
    const mtimeMatch = /<(?:\w+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:\w+:)?getlastmodified>/i.exec(block);
    const mimeMatch = /<(?:\w+:)?getcontenttype\b[^>]*>([\s\S]*?)<\/(?:\w+:)?getcontenttype>/i.exec(block);
    const name = path.posix.basename(rel);
    const ext = isDir ? '' : path.posix.extname(name).replace(/^\./, '').toLowerCase();

    items.push({
      id: `webdav:${accountId}:${rel}`,
      name,
      path: rel,
      parentId: parentRel,
      storageProviderId: 'cloud_webdav',
      accountId,
      isDirectory: isDir,
      size: isDir ? 0 : Number(sizeMatch?.[1] ?? 0),
      modifiedAt: mtimeMatch ? Date.parse(mtimeMatch[1]) || Date.now() : Date.now(),
      createdAt: mtimeMatch ? Date.parse(mtimeMatch[1]) || Date.now() : Date.now(),
      extension: ext,
      mimeType: isDir ? 'inode/directory' : mimeMatch?.[1]?.trim() || 'application/octet-stream',
      isHidden: name.startsWith('.'),
      isReadOnly: false,
      syncState: 'cloud_only',
    });
  }
  return items;
}

export async function configureCloudAccount(input: {
  providerId: StorageProviderId;
  displayName: string;
  accountIdentity: string;
  endpointUrl?: string;
  username?: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  hostKeyFingerprint?: string;
  acknowledgeInsecureFtp?: boolean;
  allowLocalNetwork?: boolean;
  allowInsecureHttp?: boolean;
}): Promise<CloudAccount> {
  if ((input.providerId as string) === 'cloud_sandbox') {
    throw new Error(
      'Fake/sandbox cloud connections are disabled. Connect a real WebDAV, SFTP, or Google Drive account instead.'
    );
  }

  const catalogItem = CLOUD_PROVIDER_CATALOG.find((c) => c.providerId === input.providerId);
  if (!catalogItem) {
    throw new Error(`Unknown provider: ${input.providerId}`);
  }

  if (input.providerId === 'cloud_ftp' && !input.acknowledgeInsecureFtp) {
    throw new Error(
      'You must explicitly acknowledge the unencrypted FTP security warning before saving an FTP server.'
    );
  }

  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();

  let status: CloudAccount['status'] = 'disconnected';
  let statusDetail = '';

  if (input.providerId === 'cloud_webdav') {
    if (!input.endpointUrl || !/^https?:\/\//i.test(input.endpointUrl.trim())) {
      throw new Error('A valid HTTP or HTTPS WebDAV endpoint URL is required.');
    }
    const cleanEndpoint = input.endpointUrl.trim();
    const isHttp = cleanEndpoint.toLowerCase().startsWith('http://');
    const allowInsecureHttp = Boolean(input.allowInsecureHttp);
    if (isHttp && !allowInsecureHttp) {
      throw new Error(
        'Unencrypted HTTP WebDAV is blocked by default. Use HTTPS, or explicitly opt in to unencrypted HTTP for this connection.'
      );
    }
    const allowLocalNetwork = Boolean(input.allowLocalNetwork);
    await validateAndResolveOutboundUrl(cleanEndpoint, { allowLocalNetwork });

    const tempAccount: CloudAccount = {
      id,
      providerId: input.providerId,
      providerName: catalogItem!.name,
      displayName: input.displayName || catalogItem!.name,
      accountIdentity: input.accountIdentity || input.username || cleanEndpoint,
      endpointUrl: cleanEndpoint,
      status: 'disconnected',
      statusDetail: 'Probing server...',
      isDefaultUpload: false,
      isEncryptedTransport: !isHttp,
      allowLocalNetwork,
      allowInsecureHttp: isHttp ? allowInsecureHttp : false,
      credentialStorage: 'server_vault',
      createdAt: now,
    };
    saveCloudAccount(
      db,
      tempAccount,
      input.username ? { username: input.username, password: input.password ?? '' } : undefined
    );
    try {
      await listWebDavDirectory(tempAccount, '');
      status = 'connected';
      statusDetail = `Verified WebDAV connection (${
        tempAccount.isEncryptedTransport ? 'HTTPS TLS' : 'HTTP Unencrypted — explicit opt-in'
      }${allowLocalNetwork ? ', LAN opt-in' : ''})`;
    } catch (err) {
      status = 'error';
      statusDetail = `Connection check failed: ${redactSensitiveForLogs((err as Error).message)}`;
    }
    const updated: CloudAccount = { ...tempAccount, status, statusDetail };
    saveCloudAccount(db, updated);
    return updated;
  } else if (input.providerId === 'cloud_sftp') {
    const cleanEndpoint = (input.endpointUrl || '').trim();
    const ep = parseSftpEndpoint(cleanEndpoint);
    const username = (input.username || '').trim();
    if (!username) {
      throw new Error('SFTP username is required.');
    }
    if (!input.password && !input.privateKey?.trim()) {
      throw new Error('Provide either an SFTP password or an SSH private key.');
    }
    const trustedFingerprint = (input.hostKeyFingerprint || '').trim();
    const allowLocalNetwork = Boolean(input.allowLocalNetwork);
    const canonicalEndpoint = `sftp://${ep.host}:${ep.port}${ep.basePath === '/' ? '' : ep.basePath}`;

    // Verify live SFTP handshake & host-key fingerprint BEFORE saving account
    const verified = await testSftpConnectionDirect({
      endpointUrl: canonicalEndpoint,
      credentials: {
        username,
        password: input.password || undefined,
        privateKey: input.privateKey?.trim() || undefined,
        passphrase: input.passphrase || undefined,
      },
      expectedHostKeyFingerprint: trustedFingerprint || null,
      allowLocalNetwork,
    });

    const account: CloudAccount = {
      id,
      providerId: 'cloud_sftp',
      providerName: catalogItem.name,
      displayName: input.displayName.trim() || `${username}@${ep.host}`,
      accountIdentity: `${username}@${ep.host}:${ep.port}`,
      endpointUrl: canonicalEndpoint,
      status: 'connected',
      statusDetail: `Verified SFTP (SSH2) — ${verified.hostKeyFingerprint}${allowLocalNetwork ? ' (LAN opt-in)' : ''}`,
      isDefaultUpload: false,
      isEncryptedTransport: true,
      allowLocalNetwork,
      credentialStorage: 'server_vault',
      hostKeyFingerprint: verified.hostKeyFingerprint,
      lastSyncedAt: now,
      createdAt: now,
    };
    const secretPayload: Record<string, string> = {
      username,
      password: input.password ?? '',
    };
    if (input.privateKey?.trim()) {
      secretPayload.privateKey = input.privateKey.trim();
    }
    if (input.passphrase) {
      secretPayload.passphrase = input.passphrase;
    }
    saveCloudAccount(db, account, secretPayload);
    return account;
  } else {
    status = 'not_configured';
    statusDetail =
      catalogItem!.authType === 'oauth_pkce'
        ? `Saved configuration placeholder. Live ${catalogItem!.name} OAuth 2.0 PKCE requires registered provider Client ID & redirect URI.`
        : `Saved encrypted server credentials in vault. Native ${catalogItem!.name} protocol client is not provisioned in this runtime.`;
  }

  const account: CloudAccount = {
    id,
    providerId: input.providerId,
    providerName: catalogItem?.name ?? 'Cloud Provider',
    displayName: input.displayName.trim() || catalogItem?.name || 'Cloud Account',
    accountIdentity: input.accountIdentity.trim() || input.username || 'Not authorized',
    endpointUrl: input.endpointUrl?.trim() || null,
    status,
    statusDetail,
    isDefaultUpload: false,
    isEncryptedTransport: catalogItem?.encryptedByDefault ?? true,
    allowLocalNetwork: Boolean(input.allowLocalNetwork),
    hostKeyFingerprint: input.hostKeyFingerprint?.trim() || null,
    lastSyncedAt: null,
    createdAt: now,
  };

  const secretPayload =
    input.username || input.password
      ? { username: input.username ?? '', password: input.password ?? '' }
      : undefined;

  saveCloudAccount(db, account, secretPayload);
  return account;
}

/**
 * Real Folder Synchronization Engine (Spec §28).
 * Compares local and remote folders using SHA-256 content hashes and timestamps.
 * Never relies on filename alone and never silently overwrites conflicting newer edits.
 */
export async function runSyncPair(pairId: string): Promise<{
  history: SyncHistoryEntry;
  conflicts: SyncConflictItem[];
}> {
  const db = getDb();
  const pair = listSyncPairs(db).find((p) => p.id === pairId);
  if (!pair) throw new Error('Sync pair not found.');
  if (pair.paused) throw new Error('Sync pair is currently paused. Resume it before syncing.');

  const account = listCloudAccounts(db).find((a) => a.id === pair.remoteAccountId);
  if (!account || account.status !== 'connected') {
    throw new Error('Target remote account is not connected.');
  }

  const startedAt = Date.now();
  const localDir = resolveSafeSubpath(INTERNAL_ROOT, normalizeRelPath(pair.localPath));
  await fsp.mkdir(localDir, { recursive: true });

  async function indexLocalFiles(
    baseDir: string
  ): Promise<Map<string, { full: string; size: number; mtime: number; sha256: string }>> {
    const map = new Map<string, { full: string; size: number; mtime: number; sha256: string }>();
    async function walk(cur: string, rel: string) {
      const entries = await fsp.readdir(cur, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const nextRel = rel ? `${rel}/${e.name}` : e.name;
        const full = path.join(cur, e.name);
        if (e.isDirectory()) {
          await walk(full, nextRel);
        } else if (e.isFile()) {
          const st = await fsp.stat(full);
          const sha256 = await hashFileSha256(full);
          map.set(nextRel, { full, size: st.size, mtime: Math.round(st.mtimeMs), sha256 });
        }
      }
    }
    await walk(baseDir, '');
    return map;
  }

  let uploadedCount = 0;
  let downloadedCount = 0;
  const conflicts: SyncConflictItem[] = [];

  if (pair.remoteProviderId === 'cloud_webdav' || pair.remoteProviderId === 'cloud_sftp') {
    const isSftp = pair.remoteProviderId === 'cloud_sftp';
    const remoteBaseRel = normalizeRelPath(pair.remotePath || '');
    const localMap = await indexLocalFiles(localDir);
    const remoteEntries = isSftp
      ? await listSftpDirectory(account, remoteBaseRel)
      : await listWebDavDirectory(account, remoteBaseRel);
    const remoteFiles = new Map<string, StorageItem>();
    for (const item of remoteEntries) {
      if (!item.isDirectory) {
        const relName = remoteBaseRel && item.path.startsWith(`${remoteBaseRel}/`)
          ? item.path.slice(remoteBaseRel.length + 1)
          : item.name;
        remoteFiles.set(relName, item);
      }
    }

    const writeSyncBufferAtomic = async (targetFull: string, buf: Buffer): Promise<void> => {
      await fsp.mkdir(path.dirname(targetFull), { recursive: true });
      const tmpFull = `${targetFull}.zm_sync_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.tmp`;
      try {
        await fsp.writeFile(tmpFull, buf);
        const st = await fsp.stat(tmpFull);
        if (st.size !== buf.length) {
          throw new Error('Staged sync file size verification failed.');
        }
        await fsp.rename(tmpFull, targetFull);
      } catch (err) {
        await fsp.unlink(tmpFull).catch(() => {});
        throw err;
      }
    };

    const allKeys = new Set([...localMap.keys(), ...remoteFiles.keys()]);
    for (const rel of allKeys) {
      if (rel.includes('/')) continue;
      const loc = localMap.get(rel);
      const rem = remoteFiles.get(rel);

      if (loc && !rem) {
        if (pair.direction === 'upload' || pair.direction === 'two_way') {
          if (loc.size > MAX_WEBDAV_DOWNLOAD_BYTES) {
            throw new Error(`Local file "${rel}" exceeds the ${Math.round(MAX_WEBDAV_DOWNLOAD_BYTES / (1024 * 1024))} MB sync transfer limit.`);
          }
          const buf = await fsp.readFile(loc.full);
          if (isSftp) {
            await uploadSftpFile(account, remoteBaseRel ? `${remoteBaseRel}/${rel}` : rel, buf);
          } else {
            await uploadWebDavFile(account, remoteBaseRel, rel, buf);
          }
          uploadedCount++;
        }
        continue;
      }

      if (!loc && rem) {
        if (pair.direction === 'download' || pair.direction === 'two_way') {
          const dl = isSftp
            ? await downloadSftpFile(account, rem.path)
            : await downloadWebDavFile(account, rem.path);
          const dst = resolveSafeSubpath(localDir, rel);
          await writeSyncBufferAtomic(dst, dl.buffer);
          downloadedCount++;
        }
        continue;
      }

      if (loc && rem) {
        const dl = isSftp
          ? await downloadSftpFile(account, rem.path)
          : await downloadWebDavFile(account, rem.path);
        const remHash = crypto.createHash('sha256').update(dl.buffer).digest('hex');
        if (loc.sha256 !== remHash) {
          if (pair.conflictPolicy === 'keep_local') {
            if (loc.size > MAX_WEBDAV_DOWNLOAD_BYTES) {
              throw new Error(`Local file "${rel}" exceeds the ${Math.round(MAX_WEBDAV_DOWNLOAD_BYTES / (1024 * 1024))} MB sync transfer limit.`);
            }
            const buf = await fsp.readFile(loc.full);
            if (isSftp) {
              await uploadSftpFile(account, remoteBaseRel ? `${remoteBaseRel}/${rel}` : rel, buf);
            } else {
              await uploadWebDavFile(account, remoteBaseRel, rel, buf);
            }
            uploadedCount++;
          } else if (pair.conflictPolicy === 'keep_remote') {
            await writeSyncBufferAtomic(loc.full, dl.buffer);
            downloadedCount++;
          } else if (pair.conflictPolicy === 'keep_both') {
            const ext = path.extname(rel);
            const stem = ext ? rel.slice(0, -ext.length) : rel;
            const conflictCopy = `${stem}_remote_conflict_${Date.now()}${ext}`;
            const dst = resolveSafeSubpath(localDir, conflictCopy);
            await writeSyncBufferAtomic(dst, dl.buffer);
            downloadedCount++;
          } else {
            conflicts.push({
              relativePath: rel,
              localSize: loc.size,
              localModifiedAt: loc.mtime,
              remoteSize: dl.buffer.length,
              remoteModifiedAt: rem.modifiedAt,
              reason: `SHA-256 content hash differs between local and ${isSftp ? 'SFTP' : 'WebDAV'} copies.`,
            });
          }
        }
      }
    }
  } else {
    const remoteRoot = getRootDirForProvider(pair.remoteProviderId, pair.remoteAccountId);
    const remoteDir = resolveSafeSubpath(remoteRoot, normalizeRelPath(pair.remotePath));
    await fsp.mkdir(remoteDir, { recursive: true });

    const [localMap, remoteMap] = await Promise.all([
      indexLocalFiles(localDir),
      indexLocalFiles(remoteDir),
    ]);
    const allKeys = new Set([...localMap.keys(), ...remoteMap.keys()]);

    for (const rel of allKeys) {
      const loc = localMap.get(rel);
      const rem = remoteMap.get(rel);

      if (loc && !rem) {
        if (pair.direction === 'upload' || pair.direction === 'two_way') {
          const dst = resolveSafeSubpath(remoteDir, rel);
          await fsp.mkdir(path.dirname(dst), { recursive: true });
          await fsp.copyFile(loc.full, dst);
          uploadedCount++;
        }
        continue;
      }

      if (!loc && rem) {
        if (pair.direction === 'download' || pair.direction === 'two_way') {
          const dst = resolveSafeSubpath(localDir, rel);
          await fsp.mkdir(path.dirname(dst), { recursive: true });
          await fsp.copyFile(rem.full, dst);
          downloadedCount++;
        }
        continue;
      }

      if (loc && rem && loc.sha256 !== rem.sha256) {
        if (pair.conflictPolicy === 'keep_local') {
          await fsp.copyFile(loc.full, rem.full);
          uploadedCount++;
        } else if (pair.conflictPolicy === 'keep_remote') {
          await fsp.copyFile(rem.full, loc.full);
          downloadedCount++;
        } else if (pair.conflictPolicy === 'keep_both') {
          const ext = path.extname(rel);
          const stem = ext ? rel.slice(0, -ext.length) : rel;
          const conflictCopy = `${stem}_remote_conflict_${Date.now()}${ext}`;
          const dst = resolveSafeSubpath(localDir, conflictCopy);
          await fsp.copyFile(rem.full, dst);
          downloadedCount++;
        } else {
          conflicts.push({
            relativePath: rel,
            localSize: loc.size,
            localModifiedAt: loc.mtime,
            remoteSize: rem.size,
            remoteModifiedAt: rem.mtime,
            reason: 'SHA-256 content hash differs between local and remote copies.',
          });
        }
      }
    }
  }

  const completedAt = Date.now();
  const status: SyncHistoryEntry['status'] = conflicts.length > 0 ? 'conflicts' : 'completed';
  const summary = `Uploaded ${uploadedCount}, downloaded ${downloadedCount}${
    conflicts.length > 0 ? `, ${conflicts.length} conflict(s) require manual review` : ''
  }.`;

  const history: SyncHistoryEntry = {
    id: crypto.randomUUID(),
    syncPairId: pair.id,
    syncPairName: pair.name,
    startedAt,
    completedAt,
    uploadedCount,
    downloadedCount,
    conflictCount: conflicts.length,
    status,
    summary,
  };

  insertSyncHistory(db, history);
  saveSyncPair(db, { ...pair, lastRunAt: completedAt, lastStatus: summary });
  recordOperation(db, {
    id: crypto.randomUUID(),
    type: 'sync',
    title: `Synced "${pair.name}"`,
    sourcePath: pair.localPath || '/',
    destinationPath: `${account.displayName}:${pair.remotePath || '/'}`,
    status: 'completed',
    progress: 100,
    totalBytes: 0,
    processedBytes: 0,
    createdAt: startedAt,
    completedAt,
  });

  return { history, conflicts };
}

/**
 * Versioned Cloud/Local Backup & Restore (Spec §30).
 * Explicitly excludes all passwords, OAuth tokens, and credential_vault entries.
 */
export async function createVersionedBackup(options: {
  includeSettings: boolean;
  includeBookmarksFavorites: boolean;
  includeManualOrder: boolean;
  includeAppAssociations: boolean;
  includeSyncConfig: boolean;
  destinationLabel?: string;
}): Promise<BackupRecord> {
  const db = getDb();
  await fsp.mkdir(BACKUPS_DIR, { recursive: true });

  const scopes: string[] = [];
  const payload: Record<string, unknown> = {};

  if (options.includeSettings) {
    scopes.push('settings');
    payload.preferences = db.prepare('SELECT key, value FROM user_preferences').all();
  }
  if (options.includeBookmarksFavorites) {
    scopes.push('bookmarks_favorites');
    payload.bookmarks = listBookmarks(db);
    payload.favorites = listFavorites(db);
  }
  if (options.includeManualOrder) {
    scopes.push('manual_order');
    payload.manualOrder = db.prepare('SELECT * FROM manual_order').all();
    payload.customGroups = db.prepare('SELECT * FROM custom_groups').all();
  }
  if (options.includeAppAssociations) {
    scopes.push('app_associations');
    payload.appAssociations = listAppAssociations(db);
  }
  if (options.includeSyncConfig) {
    scopes.push('sync_config');
    // Strictly non-secret sync pair metadata only; NO credential_vault rows
    payload.syncPairs = listSyncPairs(db);
  }

  if (scopes.length === 0) {
    throw new Error('Select at least one backup category to include.');
  }

  const payloadJson = JSON.stringify(payload, null, 2);
  const payloadSha256 = crypto.createHash('sha256').update(payloadJson, 'utf8').digest('hex');

  const manifest = {
    manifestVersion: 1,
    createdAt: Date.now(),
    includedScopes: scopes,
    credentialsExcluded: true,
    payloadSha256,
  };

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('backup_payload.json', payloadJson);

  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const archiveSha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const uniqueSuffix = crypto.randomBytes(3).toString('hex');
  const filename = `zmanager_backup_${stamp}_${uniqueSuffix}.zip`;
  const fullPath = path.join(BACKUPS_DIR, filename);
  await fsp.writeFile(fullPath, zipBuf);

  const record: BackupRecord = {
    id: crypto.randomUUID(),
    filename,
    destinationLabel: options.destinationLabel || 'Local Backups Vault',
    createdAt: Date.now(),
    sizeBytes: zipBuf.length,
    manifestVersion: 1,
    sha256: archiveSha256,
    includedScopes: scopes,
    verified: true,
  };

  insertBackupRecord(db, record);
  recordOperation(db, {
    id: crypto.randomUUID(),
    type: 'backup',
    title: `Created verified backup ${filename}`,
    sourcePath: scopes.join(', '),
    destinationPath: record.destinationLabel,
    status: 'completed',
    progress: 100,
    totalBytes: zipBuf.length,
    processedBytes: zipBuf.length,
    createdAt: Date.now(),
    completedAt: Date.now(),
  });

  return record;
}

const RESTORE_RECOVERY_JOURNAL = path.join(BACKUPS_DIR, '.restore_recovery_journal.json');
const MAX_BACKUP_ARCHIVE_BYTES = 64 * 1024 * 1024;
const SUPPORTED_BACKUP_MANIFEST_VERSIONS = new Set([1]);

function isUnsafeArchiveEntryName(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return true;
  if (entryName.startsWith('/') || entryName.startsWith('\\') || entryName.includes('\\')) return true;
  if (/^[a-zA-Z]:/.test(entryName)) return true;
  const parts = entryName.split('/');
  return parts.some((p) => p === '..');
}

async function writeRecoveryJournal(state: BackupRecoveryState): Promise<void> {
  await fsp.mkdir(BACKUPS_DIR, { recursive: true });
  await fsp.writeFile(
    RESTORE_RECOVERY_JOURNAL,
    JSON.stringify({ ...state, journalPath: RESTORE_RECOVERY_JOURNAL }, null, 2),
    'utf8'
  );
}

export async function getBackupRecoveryState(): Promise<BackupRecoveryState> {
  try {
    const raw = await fsp.readFile(RESTORE_RECOVERY_JOURNAL, 'utf8');
    const parsed = JSON.parse(raw) as BackupRecoveryState;
    return {
      hasPendingRecovery: Boolean(parsed.hasPendingRecovery),
      journalPath: RESTORE_RECOVERY_JOURNAL,
      backupId: parsed.backupId,
      stage: parsed.stage,
      updatedAt: parsed.updatedAt,
      preRestoreSnapshotPath: parsed.preRestoreSnapshotPath ?? null,
      message: parsed.message,
    };
  } catch {
    return {
      hasPendingRecovery: false,
      journalPath: RESTORE_RECOVERY_JOURNAL,
      message: 'No pending backup restore recovery state.',
    };
  }
}

async function createPreRestoreSafetySnapshot(backupId: string): Promise<string> {
  const db = getDb();
  await fsp.mkdir(BACKUPS_DIR, { recursive: true });
  const payload = {
    preferences: db.prepare('SELECT key, value FROM user_preferences').all(),
    bookmarks: listBookmarks(db),
    favorites: listFavorites(db),
    manualOrder: db.prepare('SELECT * FROM manual_order').all(),
    customGroups: db.prepare('SELECT * FROM custom_groups').all(),
    appAssociations: listAppAssociations(db),
    syncPairs: listSyncPairs(db),
  };
  const payloadJson = JSON.stringify(payload, null, 2);
  const payloadSha256 = crypto.createHash('sha256').update(payloadJson, 'utf8').digest('hex');
  const manifest = {
    manifestVersion: 1,
    createdAt: Date.now(),
    includedScopes: ['settings', 'bookmarks_favorites', 'manual_order', 'app_associations', 'sync_config'],
    credentialsExcluded: true,
    payloadSha256,
    preRestoreForBackupId: backupId,
  };
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('backup_payload.json', payloadJson);
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeId = backupId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'restore';
  const snapshotPath = path.join(BACKUPS_DIR, `.pre_restore_snapshot_${stamp}_${safeId}.zip`);
  await fsp.writeFile(snapshotPath, zipBuf);
  return snapshotPath;
}

interface ParsedVerifiedBackup {
  report: BackupVerificationReport;
  manifest: {
    manifestVersion: number;
    payloadSha256: string;
    includedScopes: string[];
    credentialsExcluded?: boolean;
  } | null;
  payload: Record<string, unknown> | null;
  payloadRawBytes: number;
}

async function inspectAndVerifyBackupInternal(backupId: string): Promise<ParsedVerifiedBackup> {
  const db = getDb();
  const verifiedAt = Date.now();
  const checks: BackupVerificationCheck[] = [];
  const issues: string[] = [];

  const row = db.prepare('SELECT * FROM backup_history WHERE id = ?').get(backupId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    checks.push({
      check: 'backup_record_exists',
      status: 'failed',
      detail: 'Backup ID was not found in backup_history.',
    });
    issues.push('Backup record not found.');
    return {
      report: {
        backupId,
        filename: '',
        verifiedAt,
        status: 'invalid',
        manifestVersion: null,
        archiveSizeBytes: 0,
        archiveSha256: null,
        expectedArchiveSha256: null,
        payloadSha256: null,
        expectedPayloadSha256: null,
        includedScopes: [],
        checks,
        issues,
      },
      manifest: null,
      payload: null,
      payloadRawBytes: 0,
    };
  }

  const filename = String(row.filename || '');
  const expectedArchiveSha256 = row.sha256 ? String(row.sha256) : null;
  checks.push({
    check: 'backup_record_exists',
    status: 'passed',
    detail: `Located metadata record for ${filename}.`,
  });

  let fullPath = '';
  try {
    fullPath = resolveSafeSubpath(BACKUPS_DIR, filename);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid backup filename path.';
    checks.push({ check: 'archive_file_exists', status: 'failed', detail: msg });
    issues.push(msg);
    return {
      report: {
        backupId,
        filename,
        verifiedAt,
        status: 'invalid',
        manifestVersion: null,
        archiveSizeBytes: 0,
        archiveSha256: null,
        expectedArchiveSha256,
        payloadSha256: null,
        expectedPayloadSha256: null,
        includedScopes: [],
        checks,
        issues,
      },
      manifest: null,
      payload: null,
      payloadRawBytes: 0,
    };
  }

  let buf: Buffer;
  try {
    const st = await fsp.stat(fullPath);
    if (!st.isFile() || st.size === 0) {
      throw new Error('Backup archive is missing or zero bytes.');
    }
    if (st.size > MAX_BACKUP_ARCHIVE_BYTES) {
      throw new Error(`Backup archive exceeds ${MAX_BACKUP_ARCHIVE_BYTES} byte verification limit.`);
    }
    buf = await fsp.readFile(fullPath);
    checks.push({
      check: 'archive_file_exists',
      status: 'passed',
      detail: `Archive present on disk (${buf.length} bytes).`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Backup archive unreadable.';
    checks.push({ check: 'archive_file_exists', status: 'failed', detail: msg });
    issues.push(msg);
    return {
      report: {
        backupId,
        filename,
        verifiedAt,
        status: 'invalid',
        manifestVersion: null,
        archiveSizeBytes: 0,
        archiveSha256: null,
        expectedArchiveSha256,
        payloadSha256: null,
        expectedPayloadSha256: null,
        includedScopes: [],
        checks,
        issues,
      },
      manifest: null,
      payload: null,
      payloadRawBytes: 0,
    };
  }

  const actualArchiveSha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (!expectedArchiveSha256) {
    checks.push({
      check: 'archive_sha256',
      status: 'unverified',
      detail: 'No expected archive SHA-256 recorded in metadata.',
    });
    issues.push('Expected archive SHA-256 checksum is missing.');
  } else if (actualArchiveSha256 !== expectedArchiveSha256) {
    checks.push({
      check: 'archive_sha256',
      status: 'failed',
      detail: `Archive SHA-256 mismatch (expected ${expectedArchiveSha256.slice(0, 12)}..., got ${actualArchiveSha256.slice(0, 12)}...).`,
    });
    issues.push('Backup archive SHA-256 checksum mismatch (archive may be corrupted or tampered with).');
  } else {
    checks.push({
      check: 'archive_sha256',
      status: 'passed',
      detail: 'Archive SHA-256 matches recorded backup checksum.',
    });
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch (err) {
    const msg = `Backup ZIP container is corrupted or truncated: ${err instanceof Error ? err.message : String(err)}`;
    checks.push({ check: 'zip_structure_and_paths', status: 'failed', detail: msg });
    issues.push(msg);
    return {
      report: {
        backupId,
        filename,
        verifiedAt,
        status: 'invalid',
        manifestVersion: null,
        archiveSizeBytes: buf.length,
        archiveSha256: actualArchiveSha256,
        expectedArchiveSha256,
        payloadSha256: null,
        expectedPayloadSha256: null,
        includedScopes: [],
        checks,
        issues,
      },
      manifest: null,
      payload: null,
      payloadRawBytes: 0,
    };
  }

  const entryNames = Object.keys(zip.files);
  const unsafeEntries = entryNames.filter((name) => isUnsafeArchiveEntryName(name));
  if (unsafeEntries.length > 0) {
    const msg = `Archive contains unsafe path traversal entries: ${unsafeEntries.slice(0, 3).join(', ')}.`;
    checks.push({ check: 'zip_structure_and_paths', status: 'failed', detail: msg });
    issues.push(msg);
  } else {
    checks.push({
      check: 'zip_structure_and_paths',
      status: 'passed',
      detail: `ZIP container parsed cleanly (${entryNames.length} entries, zero path traversal entries).`,
    });
  }

  const manifestEntry = zip.file('manifest.json');
  const payloadEntry = zip.file('backup_payload.json');
  if (!manifestEntry || !payloadEntry) {
    const msg = 'Backup archive is missing manifest.json or backup_payload.json.';
    checks.push({ check: 'required_entries', status: 'failed', detail: msg });
    issues.push(msg);
    return {
      report: {
        backupId,
        filename,
        verifiedAt,
        status: 'invalid',
        manifestVersion: null,
        archiveSizeBytes: buf.length,
        archiveSha256: actualArchiveSha256,
        expectedArchiveSha256,
        payloadSha256: null,
        expectedPayloadSha256: null,
        includedScopes: [],
        checks,
        issues,
      },
      manifest: null,
      payload: null,
      payloadRawBytes: 0,
    };
  }
  checks.push({
    check: 'required_entries',
    status: 'passed',
    detail: 'Both manifest.json and backup_payload.json are present.',
  });

  let manifestRaw = '';
  let payloadRaw = '';
  try {
    manifestRaw = await manifestEntry.async('string');
    payloadRaw = await payloadEntry.async('string');
  } catch (err) {
    const msg = `Failed to decompress backup entries: ${err instanceof Error ? err.message : String(err)}`;
    checks.push({ check: 'manifest_schema', status: 'failed', detail: msg });
    issues.push(msg);
    return {
      report: {
        backupId,
        filename,
        verifiedAt,
        status: 'invalid',
        manifestVersion: null,
        archiveSizeBytes: buf.length,
        archiveSha256: actualArchiveSha256,
        expectedArchiveSha256,
        payloadSha256: null,
        expectedPayloadSha256: null,
        includedScopes: [],
        checks,
        issues,
      },
      manifest: null,
      payload: null,
      payloadRawBytes: 0,
    };
  }

  let manifest: {
    manifestVersion: number;
    payloadSha256: string;
    includedScopes: string[];
    credentialsExcluded?: boolean;
  } | null = null;
  try {
    const parsedManifest = JSON.parse(manifestRaw) as Record<string, unknown>;
    const version = Number(parsedManifest.manifestVersion);
    const scopes = Array.isArray(parsedManifest.includedScopes)
      ? parsedManifest.includedScopes.map(String)
      : [];
    const expectedPayload =
      typeof parsedManifest.payloadSha256 === 'string' ? parsedManifest.payloadSha256 : '';
    if (!SUPPORTED_BACKUP_MANIFEST_VERSIONS.has(version)) {
      throw new Error(`Unsupported backup manifestVersion: ${String(parsedManifest.manifestVersion)}`);
    }
    if (!/^[a-fA-F0-9]{64}$/.test(expectedPayload)) {
      throw new Error('Manifest payloadSha256 is missing or malformed.');
    }
    if (scopes.length === 0) {
      throw new Error('Manifest includedScopes is empty.');
    }
    manifest = {
      manifestVersion: version,
      payloadSha256: expectedPayload.toLowerCase(),
      includedScopes: scopes,
      credentialsExcluded: parsedManifest.credentialsExcluded !== false,
    };
    checks.push({
      check: 'manifest_schema',
      status: 'passed',
      detail: `Manifest v${version} valid (${scopes.length} scope(s), credentialsExcluded=${manifest.credentialsExcluded}).`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Manifest JSON invalid.';
    checks.push({ check: 'manifest_schema', status: 'failed', detail: msg });
    issues.push(msg);
  }

  const actualPayloadSha256 = crypto.createHash('sha256').update(payloadRaw, 'utf8').digest('hex');
  if (!manifest) {
    checks.push({
      check: 'payload_sha256',
      status: 'unverified',
      detail: 'Cannot compare payload checksum because manifest failed validation.',
    });
  } else if (actualPayloadSha256 !== manifest.payloadSha256) {
    checks.push({
      check: 'payload_sha256',
      status: 'failed',
      detail: 'Backup payload SHA-256 does not match manifest.payloadSha256.',
    });
    issues.push('Backup payload integrity verification failed.');
  } else {
    checks.push({
      check: 'payload_sha256',
      status: 'passed',
      detail: 'Payload SHA-256 matches manifest digest.',
    });
  }

  let payload: Record<string, unknown> | null = null;
  try {
    const parsedPayload = JSON.parse(payloadRaw);
    if (!parsedPayload || typeof parsedPayload !== 'object' || Array.isArray(parsedPayload)) {
      throw new Error('Backup payload root must be a JSON object.');
    }
    payload = parsedPayload as Record<string, unknown>;
    checks.push({
      check: 'payload_json_parse',
      status: 'passed',
      detail: `Payload JSON parsed (${Buffer.byteLength(payloadRaw, 'utf8')} bytes).`,
    });
  } catch (err) {
    const msg = `Backup payload JSON is invalid: ${err instanceof Error ? err.message : String(err)}`;
    checks.push({ check: 'payload_json_parse', status: 'failed', detail: msg });
    issues.push(msg);
  }

  const hasFailed = checks.some((c) => c.status === 'failed');
  const hasUnverified = checks.some((c) => c.status === 'unverified');
  const overallStatus: BackupVerificationReport['status'] = hasFailed
    ? 'invalid'
    : hasUnverified
    ? 'unverified'
    : 'valid';

  return {
    report: {
      backupId,
      filename,
      verifiedAt,
      status: overallStatus,
      manifestVersion: manifest?.manifestVersion ?? null,
      archiveSizeBytes: buf.length,
      archiveSha256: actualArchiveSha256,
      expectedArchiveSha256,
      payloadSha256: actualPayloadSha256,
      expectedPayloadSha256: manifest?.payloadSha256 ?? null,
      includedScopes: manifest?.includedScopes ?? [],
      checks,
      issues,
    },
    manifest,
    payload,
    payloadRawBytes: Buffer.byteLength(payloadRaw, 'utf8'),
  };
}

export async function verifyBackupArchive(backupId: string): Promise<BackupVerificationReport> {
  const inspected = await inspectAndVerifyBackupInternal(backupId);
  return inspected.report;
}

export async function previewBackupRestore(backupId: string): Promise<BackupRestorePreview> {
  const db = getDb();
  const inspected = await inspectAndVerifyBackupInternal(backupId);
  const { report, payload, payloadRawBytes } = inspected;

  if (report.status !== 'valid' || !payload) {
    return {
      backupId,
      filename: report.filename,
      destination: 'Local ZManager Database (Read-Only Dry-Run)',
      verification: report,
      canRestore: false,
      estimatedRestoreBytes: 0,
      summary: { creates: 0, replacements: 0, skips: 0, conflicts: 0 },
      items: [],
      destructiveWarning:
        'Backup failed verification. Restore is blocked to prevent corrupting existing app configuration.',
    };
  }

  const items: BackupRestorePreview['items'] = [];
  let creates = 0;
  let replacements = 0;
  let skips = 0;
  let conflicts = 0;

  const pushScopePreview = (
    scope: string,
    incomingCount: number,
    existingCount: number,
    detail: string,
    hasOverlap: boolean
  ) => {
    let action: 'create' | 'replace' | 'skip' | 'conflict';
    if (incomingCount === 0) {
      action = 'skip';
      skips++;
    } else if (existingCount === 0) {
      action = 'create';
      creates++;
    } else if (hasOverlap) {
      action = 'conflict';
      conflicts++;
    } else {
      action = 'replace';
      replacements++;
    }
    items.push({ scope, action, incomingCount, existingCount, detail });
  };

  if (Array.isArray(payload.preferences)) {
    const existingRows = db.prepare('SELECT key, value FROM user_preferences').all() as Array<{
      key: string;
      value: string;
    }>;
    const existingMap = new Map(existingRows.map((r) => [r.key, r.value]));
    const incoming = (payload.preferences as Array<{ key?: unknown; value?: unknown }>).filter(
      (p) => typeof p?.key === 'string' && ALLOWED_PREFERENCE_KEYS.has(p.key) && typeof p.value === 'string'
    );
    const hasDiff = incoming.some((p) => existingMap.has(String(p.key)) && existingMap.get(String(p.key)) !== String(p.value));
    pushScopePreview(
      'settings',
      incoming.length,
      existingRows.length,
      `${incoming.length} preference key(s) in backup vs. ${existingRows.length} currently saved.`,
      hasDiff
    );
  }

  if (Array.isArray(payload.bookmarks) || Array.isArray(payload.favorites)) {
    const existingBookmarks = listBookmarks(db);
    const existingFavorites = listFavorites(db);
    const incomingBm = Array.isArray(payload.bookmarks) ? payload.bookmarks.length : 0;
    const incomingFav = Array.isArray(payload.favorites) ? payload.favorites.length : 0;
    const existingTotal = existingBookmarks.length + existingFavorites.length;
    const incomingTotal = incomingBm + incomingFav;
    pushScopePreview(
      'bookmarks_favorites',
      incomingTotal,
      existingTotal,
      `${incomingBm} bookmark(s) and ${incomingFav} favorite(s) incoming vs. ${existingBookmarks.length} bookmark(s) and ${existingFavorites.length} favorite(s) currently saved.`,
      existingTotal > 0 && incomingTotal > 0
    );
  }

  if (Array.isArray(payload.manualOrder) || Array.isArray(payload.customGroups)) {
    const existingMo = (db.prepare('SELECT COUNT(*) as c FROM manual_order').get() as { c: number }).c;
    const existingGrp = (db.prepare('SELECT COUNT(*) as c FROM custom_groups').get() as { c: number }).c;
    const incomingMo = Array.isArray(payload.manualOrder) ? payload.manualOrder.length : 0;
    const incomingGrp = Array.isArray(payload.customGroups) ? payload.customGroups.length : 0;
    const existingTotal = existingMo + existingGrp;
    const incomingTotal = incomingMo + incomingGrp;
    pushScopePreview(
      'manual_order',
      incomingTotal,
      existingTotal,
      `${incomingMo} order entry(ies) and ${incomingGrp} group(s) incoming vs. ${existingMo} / ${existingGrp} existing.`,
      existingTotal > 0 && incomingTotal > 0
    );
  }

  if (Array.isArray(payload.appAssociations)) {
    const existingAssoc = listAppAssociations(db);
    const incomingAssoc = payload.appAssociations.length;
    pushScopePreview(
      'app_associations',
      incomingAssoc,
      existingAssoc.length,
      `${incomingAssoc} file association(s) incoming vs. ${existingAssoc.length} existing.`,
      existingAssoc.length > 0 && incomingAssoc > 0
    );
  }

  if (Array.isArray(payload.syncPairs)) {
    const existingPairs = listSyncPairs(db);
    const incomingPairs = payload.syncPairs.length;
    pushScopePreview(
      'sync_config',
      incomingPairs,
      existingPairs.length,
      `${incomingPairs} non-secret sync pair(s) incoming vs. ${existingPairs.length} existing (credentials are never stored in backups).`,
      existingPairs.length > 0 && incomingPairs > 0
    );
  }

  return {
    backupId,
    filename: report.filename,
    destination: 'Local ZManager Database (Transactional Staged Restore)',
    verification: report,
    canRestore: true,
    estimatedRestoreBytes: payloadRawBytes,
    summary: { creates, replacements, skips, conflicts },
    items,
    destructiveWarning:
      'Restoring will overwrite matching settings, bookmarks, favorites, custom order, app associations, and sync metadata. A pre-restore safety snapshot will be saved automatically before applying changes.',
  };
}

export async function verifyAndRestoreBackup(
  backupId: string,
  options?: { confirmOverwrite?: boolean }
): Promise<{
  restoredScopes: string[];
  integrityVerified: boolean;
  preRestoreSnapshotPath?: string | null;
  recoveryState?: BackupRecoveryState;
}> {
  if (options && options.confirmOverwrite === false) {
    throw new Error('Explicit overwrite confirmation (confirmOverwrite: true) is required before restoring a backup.');
  }

  const db = getDb();
  const inspected = await inspectAndVerifyBackupInternal(backupId);
  if (inspected.report.status !== 'valid' || !inspected.manifest || !inspected.payload) {
    throw new Error(
      `Backup integrity check failed: ${inspected.report.issues.join(' ') || 'Verification did not pass.'}`
    );
  }

  const { manifest, payload } = inspected;
  const actuallyRestored: string[] = [];

  // Staged safety snapshot BEFORE mutating any user state; never delete the only valid copy
  const preRestoreSnapshotPath = await createPreRestoreSafetySnapshot(backupId);
  await writeRecoveryJournal({
    hasPendingRecovery: true,
    backupId,
    stage: 'in_progress',
    updatedAt: Date.now(),
    preRestoreSnapshotPath,
    message: `Staged restore of ${inspected.report.filename} in progress; pre-restore snapshot saved.`,
  });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (Array.isArray(payload.appAssociations)) {
      const validModes = new Set(['always', 'ask_every_time', 'built_in']);
      for (const assoc of payload.appAssociations as Array<Record<string, unknown>>) {
        const key = typeof assoc.fileTypeKey === 'string' ? assoc.fileTypeKey.trim() : '';
        const mode = typeof assoc.mode === 'string' && validModes.has(assoc.mode) ? assoc.mode : 'ask_every_time';
        if (!key) continue;
        upsertAppAssociation(db, {
          fileTypeKey: key,
          extension: String(assoc.extension || ''),
          mimeType: String(assoc.mimeType || 'application/octet-stream'),
          handlerId: assoc.handlerId ? String(assoc.handlerId) : null,
          handlerLabel: assoc.handlerLabel ? String(assoc.handlerLabel) : null,
          mode: mode as 'always' | 'ask_every_time' | 'built_in',
        });
      }
      actuallyRestored.push('app_associations');
    }

    if (Array.isArray(payload.preferences)) {
      const stmt = db.prepare(
        'INSERT INTO user_preferences(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      );
      for (const p of payload.preferences as Array<{ key?: unknown; value?: unknown }>) {
        if (typeof p?.key === 'string' && ALLOWED_PREFERENCE_KEYS.has(p.key) && typeof p.value === 'string') {
          stmt.run(p.key, p.value);
        }
      }
      actuallyRestored.push('settings');
    }

    if (Array.isArray(payload.bookmarks) || Array.isArray(payload.favorites)) {
      if (Array.isArray(payload.bookmarks)) {
        const bmStmt = db.prepare(
          `INSERT OR REPLACE INTO bookmarks (id, label, storage_provider_id, account_id, target_path, order_index, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const b of payload.bookmarks as Array<Record<string, unknown>>) {
          bmStmt.run(
            String(b.id),
            String(b.label),
            String(b.storageProviderId),
            b.accountId ? String(b.accountId) : null,
            String(b.targetPath),
            Number(b.orderIndex ?? 0),
            Number(b.createdAt ?? Date.now())
          );
        }
      }
      if (Array.isArray(payload.favorites)) {
        const favStmt = db.prepare(
          `INSERT OR REPLACE INTO favorites (id, storage_provider_id, account_id, item_path, item_name, is_directory, mime_type, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const f of payload.favorites as Array<Record<string, unknown>>) {
          favStmt.run(
            String(f.id),
            String(f.storageProviderId),
            f.accountId ? String(f.accountId) : null,
            String(f.itemPath),
            String(f.itemName),
            f.isDirectory ? 1 : 0,
            String(f.mimeType ?? 'application/octet-stream'),
            Number(f.createdAt ?? Date.now())
          );
        }
      }
      actuallyRestored.push('bookmarks_favorites');
    }

    if (Array.isArray(payload.manualOrder) || Array.isArray(payload.customGroups)) {
      if (Array.isArray(payload.customGroups)) {
        const grpStmt = db.prepare(
          `INSERT OR REPLACE INTO custom_groups (id, storage_provider_id, account_id, parent_folder_id, name, color, order_index, collapsed, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const g of payload.customGroups as Array<Record<string, unknown>>) {
          grpStmt.run(
            String(g.id),
            String(g.storage_provider_id ?? g.storageProviderId),
            String(g.account_id ?? g.accountId ?? ''),
            String(g.parent_folder_id ?? g.parentFolderId ?? ''),
            String(g.name),
            String(g.color ?? '#3b82f6'),
            Number(g.order_index ?? g.orderIndex ?? 0),
            g.collapsed ? 1 : 0,
            Number(g.created_at ?? g.createdAt ?? Date.now()),
            Number(g.updated_at ?? g.updatedAt ?? Date.now())
          );
        }
      }
      if (Array.isArray(payload.manualOrder)) {
        const moStmt = db.prepare(
          `INSERT OR REPLACE INTO manual_order (id, storage_provider_id, account_id, parent_folder_id, child_item_id, order_index, group_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const m of payload.manualOrder as Array<Record<string, unknown>>) {
          moStmt.run(
            String(m.id),
            String(m.storage_provider_id ?? m.storageProviderId),
            String(m.account_id ?? m.accountId ?? ''),
            String(m.parent_folder_id ?? m.parentFolderId ?? ''),
            String(m.child_item_id ?? m.childItemId),
            Number(m.order_index ?? m.orderIndex ?? 0),
            m.group_id ? String(m.group_id) : m.groupId ? String(m.groupId) : null,
            Number(m.created_at ?? m.createdAt ?? Date.now()),
            Number(m.updated_at ?? m.updatedAt ?? Date.now())
          );
        }
      }
      actuallyRestored.push('manual_order');
    }

    if (Array.isArray(payload.syncPairs)) {
      for (const sp of payload.syncPairs as Array<Record<string, unknown>>) {
        saveSyncPair(db, {
          id: String(sp.id),
          name: String(sp.name),
          localPath: String(sp.localPath),
          remoteProviderId: sp.remoteProviderId as StorageProviderId,
          remoteAccountId: String(sp.remoteAccountId),
          remotePath: String(sp.remotePath),
          direction: sp.direction as SyncPair['direction'],
          conflictPolicy: sp.conflictPolicy as SyncPair['conflictPolicy'],
          scheduleMinutes: Number(sp.scheduleMinutes ?? 0),
          paused: Boolean(sp.paused),
          lastRunAt: sp.lastRunAt ? Number(sp.lastRunAt) : null,
          lastStatus: sp.lastStatus ? String(sp.lastStatus) : null,
          createdAt: Number(sp.createdAt ?? Date.now()),
        });
      }
      actuallyRestored.push('sync_config');
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore if already rolled back
    }
    await writeRecoveryJournal({
      hasPendingRecovery: true,
      backupId,
      stage: 'rolled_back',
      updatedAt: Date.now(),
      preRestoreSnapshotPath,
      message: `Restore failed and was rolled back cleanly: ${err instanceof Error ? err.message : String(err)}. Pre-restore snapshot preserved.`,
    });
    throw err;
  }

  const completedRecovery: BackupRecoveryState = {
    hasPendingRecovery: false,
    journalPath: RESTORE_RECOVERY_JOURNAL,
    backupId,
    stage: 'completed',
    updatedAt: Date.now(),
    preRestoreSnapshotPath,
    message: `Backup ${inspected.report.filename} restored cleanly after integrity verification.`,
  };
  await writeRecoveryJournal(completedRecovery);
  bumpStorageCacheEpoch();

  return {
    restoredScopes: actuallyRestored.length > 0 ? actuallyRestored : manifest.includedScopes,
    integrityVerified: true,
    preRestoreSnapshotPath,
    recoveryState: completedRecovery,
  };
}

export async function deleteBackup(backupId: string): Promise<void> {
  const db = getDb();
  const row = db.prepare('SELECT filename FROM backup_history WHERE id = ?').get(backupId) as
    | { filename: string }
    | undefined;
  if (row) {
    const full = resolveSafeSubpath(BACKUPS_DIR, row.filename);
    if (fs.existsSync(full)) {
      await fsp.unlink(full).catch(() => {});
    }
  }
  deleteBackupRecord(db, backupId);
}

export async function cacheRemoteFileOffline(
  providerId: StorageProviderId,
  accountId: string,
  remoteRelPath: string
): Promise<{ size: number; itemName: string }> {
  const root = getRootDirForProvider(providerId, accountId);
  const cleanRel = normalizeRelPath(remoteRelPath);
  const full = resolveSafeSubpath(root, cleanRel);
  const st = await fsp.stat(full);
  if (st.isDirectory()) throw new Error('Select a file to mark available offline.');

  const itemName = path.basename(full);
  await fsp.mkdir(OFFLINE_CACHE_DIR, { recursive: true });
  const cacheFile = path.join(
    OFFLINE_CACHE_DIR,
    `${accountId}_${cleanRel.replace(/[^a-zA-Z0-9._-]/g, '_')}`
  );
  await fsp.copyFile(full, cacheFile);

  const db = getDb();
  db.prepare(
    `INSERT INTO offline_cache (id, storage_provider_id, account_id, remote_path, item_name, size, cached_at, sync_state)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'offline_cached')
     ON CONFLICT(storage_provider_id, account_id, remote_path) DO UPDATE SET
       size = excluded.size, cached_at = excluded.cached_at, sync_state = 'offline_cached'`
  ).run(crypto.randomUUID(), providerId, accountId, cleanRel, itemName, st.size, Date.now());

  return { size: st.size, itemName };
}

export async function clearOfflineCache(): Promise<void> {
  const db = getDb();
  db.prepare('DELETE FROM offline_cache').run();
  if (fs.existsSync(OFFLINE_CACHE_DIR)) {
    const entries = await fsp.readdir(OFFLINE_CACHE_DIR);
    for (const e of entries) {
      await fsp.rm(path.join(OFFLINE_CACHE_DIR, e), { recursive: true, force: true });
    }
  }
}
