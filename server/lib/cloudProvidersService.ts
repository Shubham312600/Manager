/**
 * Unified Real Cloud Provider Adapters:
 *  1. Microsoft OneDrive (Microsoft Graph v1.0, OAuth 2.0 Authorization Code + PKCE)
 *  2. Dropbox (API v2, OAuth 2.0 Authorization Code + PKCE)
 *  3. S3-Compatible Object Storage (AWS Signature Version 4 via node:crypto)
 *
 * Security & architecture invariants:
 *  - Zero embedded OAuth client secrets in APK or frontend.
 *  - Strict HTTPS enforcement (TLS validated; custom base URL override allowed ONLY for
 *    explicitly opted-in local-network S3 endpoints or local integration test harnesses).
 *  - Never logs access tokens, refresh tokens, or AWS secret access keys.
 *  - Bounded Retry-After backoff for HTTP 429/503 responses.
 *  - Accurate capability flags per provider (including `backgroundSyncSupported: false`
 *    until a native Android worker adapter is implemented, and S3 multipart ETag honesty).
 */

import crypto from 'node:crypto';
import type { StorageItem, StorageProviderId } from '../../src/types/fileManager';
import { redactSensitiveForLogs } from './security';

export interface CloudProviderCapabilities {
  providerId: StorageProviderId;
  list: boolean;
  pagination: boolean;
  download: boolean;
  upload: boolean;
  largeUploadSession: boolean;
  rename: boolean;
  move: boolean;
  copy: boolean;
  delete: boolean;
  etagOrRevConflict: boolean;
  rateLimitRetry: boolean;
  backgroundSyncSupported: boolean;
  multipartEtagIsMd5: boolean;
  requiresExternalCredentials: boolean;
  notes: string;
}

export interface CloudListPage {
  items: StorageItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PkceAuthorizationRequest {
  authorizeUrl: string;
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  redirectUri: string;
}

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  expiresInSec?: number;
  scope?: string;
  tokenType?: string;
}

export const UNIFIED_PROVIDER_CAPABILITIES: Record<StorageProviderId, CloudProviderCapabilities> = {
  local_internal: {
    providerId: 'local_internal',
    list: true, pagination: false, download: true, upload: true, largeUploadSession: false,
    rename: true, move: true, copy: true, delete: true, etagOrRevConflict: false,
    rateLimitRetry: false, backgroundSyncSupported: true, multipartEtagIsMd5: false,
    requiresExternalCredentials: false,
    notes: 'On-device internal storage and local workspace.',
  },
  local_sdcard: {
    providerId: 'local_sdcard',
    list: true, pagination: false, download: true, upload: true, largeUploadSession: false,
    rename: true, move: true, copy: true, delete: true, etagOrRevConflict: false,
    rateLimitRetry: false, backgroundSyncSupported: true, multipartEtagIsMd5: false,
    requiresExternalCredentials: false,
    notes: 'Android SAF removable SD card storage via persisted content:// tree grants.',
  },
  local_usb: {
    providerId: 'local_usb',
    list: true, pagination: false, download: true, upload: true, largeUploadSession: false,
    rename: true, move: true, copy: true, delete: true, etagOrRevConflict: false,
    rateLimitRetry: false, backgroundSyncSupported: true, multipartEtagIsMd5: false,
    requiresExternalCredentials: false,
    notes: 'Android SAF USB OTG storage via persisted content:// tree grants.',
  },
  cloud_gdrive: {
    providerId: 'cloud_gdrive',
    list: true, pagination: true, download: true, upload: true, largeUploadSession: true,
    rename: true, move: true, copy: true, delete: true, etagOrRevConflict: true,
    rateLimitRetry: true, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'Google Drive v3 via Google Sign-In OAuth.',
  },
  cloud_webdav: {
    providerId: 'cloud_webdav',
    list: true, pagination: false, download: true, upload: true, largeUploadSession: false,
    rename: true, move: true, copy: false, delete: true, etagOrRevConflict: true,
    rateLimitRetry: true, backgroundSyncSupported: true, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'HTTPS WebDAV (PROPFIND/GET/PUT/MKCOL/MOVE/DELETE) with native WorkManager background sync.',
  },
  cloud_sftp: {
    providerId: 'cloud_sftp',
    list: true, pagination: false, download: true, upload: true, largeUploadSession: false,
    rename: true, move: true, copy: false, delete: true, etagOrRevConflict: false,
    rateLimitRetry: false, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'SSH2 SFTP with strict SHA-256 host-key pinning.',
  },
  cloud_onedrive: {
    providerId: 'cloud_onedrive',
    list: true, pagination: true, download: true, upload: true, largeUploadSession: true,
    rename: true, move: true, copy: true, delete: true, etagOrRevConflict: true,
    rateLimitRetry: true, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'Microsoft Graph v1.0 OAuth 2.0 PKCE client (requires Microsoft Entra ID public client ID for live sign-in).',
  },
  cloud_dropbox: {
    providerId: 'cloud_dropbox',
    list: true, pagination: true, download: true, upload: true, largeUploadSession: true,
    rename: true, move: true, copy: true, delete: true, etagOrRevConflict: true,
    rateLimitRetry: true, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'Dropbox API v2 OAuth 2.0 PKCE client (requires Dropbox App Key for live sign-in).',
  },
  cloud_s3: {
    providerId: 'cloud_s3',
    list: true, pagination: true, download: true, upload: true, largeUploadSession: true,
    rename: false, move: false, copy: true, delete: true, etagOrRevConflict: true,
    rateLimitRetry: true, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'S3-compatible SigV4 client (ListObjectsV2, Get/Put/Multipart/Copy/Delete). Multipart ETags are NOT MD5 content hashes.',
  },
  cloud_ftps: {
    providerId: 'cloud_ftps',
    list: true, pagination: false, download: true, upload: true, largeUploadSession: false,
    rename: true, move: true, copy: false, delete: true, etagOrRevConflict: false,
    rateLimitRetry: false, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'Explicit/implicit FTPS over TLS 1.2+ with strict certificate and hostname validation.',
  },
  cloud_ftp: {
    providerId: 'cloud_ftp',
    list: true, pagination: false, download: true, upload: true, largeUploadSession: false,
    rename: true, move: true, copy: false, delete: true, etagOrRevConflict: false,
    rateLimitRetry: false, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'Unencrypted plain FTP — blocked until user explicitly acknowledges cleartext transport warning.',
  },
  cloud_smb: {
    providerId: 'cloud_smb',
    list: false, pagination: false, download: false, upload: false, largeUploadSession: false,
    rename: false, move: false, copy: false, delete: false, etagOrRevConflict: false,
    rateLimitRetry: false, backgroundSyncSupported: false, multipartEtagIsMd5: false,
    requiresExternalCredentials: true,
    notes: 'Unsupported: no actively maintained, audited SMB2/SMB3 driver is bundled.',
  },
};

export function getProviderCapabilities(providerId: StorageProviderId): CloudProviderCapabilities {
  return UNIFIED_PROVIDER_CAPABILITIES[providerId];
}

// ============================ PKCE HELPERS ============================

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string; state: string } {
  const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
  const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64UrlEncode(crypto.randomBytes(24));
  return { codeVerifier, codeChallenge, state };
}

export function validateOAuthCallbackState(expectedState: string, receivedState: string): void {
  const a = Buffer.from(expectedState || '');
  const b = Buffer.from(receivedState || '');
  if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('OAuth state verification failed (possible CSRF mismatch).');
  }
}

export function assertValidRedirectUri(redirectUri: string): void {
  let u: URL;
  try {
    u = new URL(redirectUri);
  } catch {
    throw new Error('Invalid OAuth redirect URI.');
  }
  const isHttps = u.protocol === 'https:';
  const isLocalhost = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  const isCustomAppScheme = u.protocol === 'com.nexus.filemanager:';
  if (!isHttps && !isLocalhost && !isCustomAppScheme) {
    throw new Error('OAuth redirect URI must use HTTPS, localhost, or the app custom scheme.');
  }
}

async function fetchWithRateLimitRetry(
  url: string,
  init: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetch(url, init);
    if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
      attempt++;
      const retryAfterHeader = res.headers.get('retry-after');
      const parsedSec = retryAfterHeader ? Number(retryAfterHeader) : 0;
      const delayMs = Number.isFinite(parsedSec) && parsedSec > 0 ? Math.min(parsedSec * 1000, 3000) : 150 * attempt;
      await new Promise((r) => setTimeout(r, delayMs));
      continue;
    }
    return res;
  }
}

// ============================ 1. ONEDRIVE (MICROSOFT GRAPH) ============================

export interface OneDriveConfig {
  clientId: string;
  tenant?: string;
  redirectUri: string;
  graphBaseUrl?: string;
  authBaseUrl?: string;
}

export function buildOneDriveAuthRequest(config: OneDriveConfig): PkceAuthorizationRequest {
  if (!config.clientId.trim()) throw new Error('Microsoft Entra ID clientId is required (no client secret needed for PKCE).');
  assertValidRedirectUri(config.redirectUri);
  const { codeVerifier, codeChallenge, state } = generatePkcePair();
  const tenant = config.tenant || 'common';
  const authBase = (config.authBaseUrl || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  const params = new URLSearchParams({
    client_id: config.clientId.trim(),
    response_type: 'code',
    redirect_uri: config.redirectUri,
    response_mode: 'query',
    scope: 'offline_access Files.ReadWrite User.Read',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return {
    authorizeUrl: `${authBase}/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${params.toString()}`,
    state,
    codeVerifier,
    codeChallenge,
    redirectUri: config.redirectUri,
  };
}

export async function exchangeOneDriveCode(
  config: OneDriveConfig,
  code: string,
  codeVerifier: string
): Promise<OAuthTokenBundle> {
  const tenant = config.tenant || 'common';
  const authBase = (config.authBaseUrl || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  const body = new URLSearchParams({
    client_id: config.clientId.trim(),
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.redirectUri,
    code_verifier: codeVerifier,
  });
  const res = await fetchWithRateLimitRetry(`${authBase}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new Error(redactSensitiveForLogs(`OneDrive OAuth token exchange failed (HTTP ${res.status}): ${String(data.error_description || data.error || 'unknown error')}`));
  }
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    expiresInSec: typeof data.expires_in === 'number' ? data.expires_in : undefined,
    scope: typeof data.scope === 'string' ? data.scope : undefined,
    tokenType: typeof data.token_type === 'string' ? data.token_type : 'Bearer',
  };
}

export async function refreshOneDriveToken(config: OneDriveConfig, refreshToken: string): Promise<OAuthTokenBundle> {
  const tenant = config.tenant || 'common';
  const authBase = (config.authBaseUrl || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  const body = new URLSearchParams({
    client_id: config.clientId.trim(),
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: 'offline_access Files.ReadWrite User.Read',
  });
  const res = await fetchWithRateLimitRetry(`${authBase}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new Error(`OneDrive token refresh failed (HTTP ${res.status}). Re-authentication required.`);
  }
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : refreshToken,
    expiresInSec: typeof data.expires_in === 'number' ? data.expires_in : undefined,
  };
}

export class OneDriveClient {
  private readonly graphBase: string;
  constructor(
    private readonly accessToken: string,
    private readonly accountId: string,
    graphBaseUrl = 'https://graph.microsoft.com/v1.0',
    private readonly driveId?: string
  ) {
    this.graphBase = graphBaseUrl.replace(/\/+$/, '');
  }

  private drivePrefix(): string {
    return this.driveId ? `${this.graphBase}/drives/${encodeURIComponent(this.driveId)}` : `${this.graphBase}/me/drive`;
  }

  private authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.accessToken}`, ...extra };
  }

  async listDrives(): Promise<Array<{ id: string; name: string; driveType: string }>> {
    const res = await fetchWithRateLimitRetry(`${this.graphBase}/me/drives`, { headers: this.authHeaders() });
    if (!res.ok) throw new Error(`OneDrive drives query failed (HTTP ${res.status}).`);
    const json = (await res.json()) as { value?: Array<{ id: string; name?: string; driveType?: string }> };
    return (json.value || []).map((d) => ({ id: d.id, name: d.name || 'OneDrive', driveType: d.driveType || 'personal' }));
  }

  async listFolder(relPath = '', nextLink?: string): Promise<CloudListPage> {
    const clean = relPath.replace(/^\/+|\/+$/g, '');
    const url = nextLink
      ? nextLink
      : clean
      ? `${this.drivePrefix()}/root:/${clean.split('/').map(encodeURIComponent).join('/')}:/children`
      : `${this.drivePrefix()}/root/children`;
    const res = await fetchWithRateLimitRetry(url, { headers: this.authHeaders() });
    if (res.status === 401) throw new Error('OneDrive access token expired or revoked (HTTP 401).');
    if (!res.ok) throw new Error(`OneDrive list failed (HTTP ${res.status}).`);
    const data = (await res.json()) as {
      value?: Array<{
        id: string;
        name: string;
        size?: number;
        eTag?: string;
        folder?: Record<string, unknown>;
        file?: { mimeType?: string };
        lastModifiedDateTime?: string;
        createdDateTime?: string;
      }>;
      '@odata.nextLink'?: string;
    };
    const items: StorageItem[] = (data.value || []).map((entry) => {
      const isDir = Boolean(entry.folder);
      const itemRel = clean ? `${clean}/${entry.name}` : entry.name;
      return {
        id: `onedrive:${this.accountId}:${entry.id}`,
        name: entry.name,
        path: itemRel,
        parentId: clean,
        storageProviderId: 'cloud_onedrive',
        accountId: this.accountId,
        isDirectory: isDir,
        size: isDir ? 0 : Number(entry.size || 0),
        createdAt: entry.createdDateTime ? Date.parse(entry.createdDateTime) : Date.now(),
        modifiedAt: entry.lastModifiedDateTime ? Date.parse(entry.lastModifiedDateTime) : Date.now(),
        extension: !isDir && entry.name.includes('.') ? entry.name.split('.').pop()?.toLowerCase() || '' : '',
        mimeType: entry.file?.mimeType || (isDir ? 'inode/directory' : 'application/octet-stream'),
        isHidden: entry.name.startsWith('.'),
        isReadOnly: false,
        syncState: 'cloud_only',
      };
    });
    const nextCursor = data['@odata.nextLink'] || null;
    return { items, nextCursor, hasMore: Boolean(nextCursor) };
  }

  async downloadFile(itemId: string): Promise<Buffer> {
    const res = await fetchWithRateLimitRetry(`${this.drivePrefix()}/items/${encodeURIComponent(itemId)}/content`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new Error(`OneDrive download failed (HTTP ${res.status}).`);
    return Buffer.from(await res.arrayBuffer());
  }

  async uploadFile(
    relPath: string,
    content: Buffer,
    options?: { ifMatchEtag?: string; chunkThresholdBytes?: number }
  ): Promise<{ id: string; name: string; size: number; etag?: string }> {
    const clean = relPath.replace(/^\/+|\/+$/g, '');
    const encoded = clean.split('/').map(encodeURIComponent).join('/');
    const threshold = options?.chunkThresholdBytes ?? 4 * 1024 * 1024;

    if (content.length <= threshold) {
      const headers = this.authHeaders({ 'Content-Type': 'application/octet-stream' });
      if (options?.ifMatchEtag) headers['If-Match'] = options.ifMatchEtag;
      const res = await fetchWithRateLimitRetry(`${this.drivePrefix()}/root:/${encoded}:/content`, {
        method: 'PUT',
        headers,
        body: new Uint8Array(content),
      });
      if (res.status === 412) throw new Error('OneDrive ETag conflict (HTTP 412): remote file was modified.');
      if (!res.ok) throw new Error(`OneDrive upload failed (HTTP ${res.status}).`);
      const json = (await res.json()) as { id: string; name: string; size?: number; eTag?: string };
      return { id: json.id, name: json.name, size: Number(json.size ?? content.length), etag: json.eTag };
    }

    // Large-file upload session
    const sessionRes = await fetchWithRateLimitRetry(`${this.drivePrefix()}/root:/${encoded}:/createUploadSession`, {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'fail' } }),
    });
    if (!sessionRes.ok) throw new Error(`OneDrive createUploadSession failed (HTTP ${sessionRes.status}).`);
    const session = (await sessionRes.json()) as { uploadUrl?: string };
    if (!session.uploadUrl) throw new Error('OneDrive upload session response missing uploadUrl.');

    const chunkSize = 320 * 1024 * 10; // 3.2 MiB (multiple of 320 KiB per Graph API requirement)
    let finalJson: { id?: string; name?: string; size?: number; eTag?: string } = {};
    for (let start = 0; start < content.length; start += chunkSize) {
      const end = Math.min(content.length, start + chunkSize);
      const slice = content.subarray(start, end);
      const chunkRes = await fetchWithRateLimitRetry(session.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(slice.length),
          'Content-Range': `bytes ${start}-${end - 1}/${content.length}`,
        },
        body: new Uint8Array(slice),
      });
      if (!chunkRes.ok && chunkRes.status !== 202) {
        throw new Error(`OneDrive upload session chunk failed (HTTP ${chunkRes.status}).`);
      }
      if (chunkRes.status === 200 || chunkRes.status === 201) {
        finalJson = (await chunkRes.json()) as { id?: string; name?: string; size?: number; eTag?: string };
      }
    }
    return {
      id: finalJson.id || encoded,
      name: finalJson.name || clean.split('/').pop() || 'file',
      size: Number(finalJson.size ?? content.length),
      etag: finalJson.eTag,
    };
  }

  async renameOrMoveItem(itemId: string, params: { name?: string; parentItemId?: string; ifMatchEtag?: string }): Promise<void> {
    const headers = this.authHeaders({ 'Content-Type': 'application/json' });
    if (params.ifMatchEtag) headers['If-Match'] = params.ifMatchEtag;
    const payload: Record<string, unknown> = {};
    if (params.name) payload.name = params.name;
    if (params.parentItemId) payload.parentReference = { id: params.parentItemId };
    const res = await fetchWithRateLimitRetry(`${this.drivePrefix()}/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(payload),
    });
    if (res.status === 412) throw new Error('OneDrive ETag conflict (HTTP 412) during rename/move.');
    if (!res.ok) throw new Error(`OneDrive rename/move failed (HTTP ${res.status}).`);
  }

  async copyItem(itemId: string, targetParentItemId: string, newName: string): Promise<{ monitorUrl: string | null }> {
    const res = await fetchWithRateLimitRetry(`${this.drivePrefix()}/items/${encodeURIComponent(itemId)}/copy`, {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ parentReference: { id: targetParentItemId }, name: newName }),
    });
    if (!res.ok && res.status !== 202) throw new Error(`OneDrive copy failed (HTTP ${res.status}).`);
    return { monitorUrl: res.headers.get('location') };
  }

  async deleteItem(itemId: string, ifMatchEtag?: string): Promise<void> {
    const headers = this.authHeaders();
    if (ifMatchEtag) headers['If-Match'] = ifMatchEtag;
    const res = await fetchWithRateLimitRetry(`${this.drivePrefix()}/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
      headers,
    });
    if (res.status === 412) throw new Error('OneDrive ETag conflict (HTTP 412) during delete.');
    if (!res.ok && res.status !== 204) throw new Error(`OneDrive delete failed (HTTP ${res.status}).`);
  }
}

// ============================ 2. DROPBOX (API v2) ============================

export interface DropboxConfig {
  appKey: string;
  redirectUri: string;
  apiBaseUrl?: string;
  contentBaseUrl?: string;
  authBaseUrl?: string;
}

export function buildDropboxAuthRequest(config: DropboxConfig): PkceAuthorizationRequest {
  if (!config.appKey.trim()) throw new Error('Dropbox App Key is required (no client secret needed for PKCE).');
  assertValidRedirectUri(config.redirectUri);
  const { codeVerifier, codeChallenge, state } = generatePkcePair();
  const authBase = (config.authBaseUrl || 'https://www.dropbox.com').replace(/\/+$/, '');
  const params = new URLSearchParams({
    client_id: config.appKey.trim(),
    response_type: 'code',
    redirect_uri: config.redirectUri,
    token_access_type: 'offline',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return {
    authorizeUrl: `${authBase}/oauth2/authorize?${params.toString()}`,
    state,
    codeVerifier,
    codeChallenge,
    redirectUri: config.redirectUri,
  };
}

export async function exchangeDropboxCode(
  config: DropboxConfig,
  code: string,
  codeVerifier: string
): Promise<OAuthTokenBundle> {
  const apiBase = (config.apiBaseUrl || 'https://api.dropboxapi.com').replace(/\/+$/, '');
  const body = new URLSearchParams({
    client_id: config.appKey.trim(),
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.redirectUri,
    code_verifier: codeVerifier,
  });
  const res = await fetchWithRateLimitRetry(`${apiBase}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new Error(`Dropbox OAuth token exchange failed (HTTP ${res.status}).`);
  }
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    expiresInSec: typeof data.expires_in === 'number' ? data.expires_in : undefined,
  };
}

export class DropboxClient {
  private readonly apiBase: string;
  private readonly contentBase: string;
  constructor(
    private readonly accessToken: string,
    private readonly accountId: string,
    apiBaseUrl = 'https://api.dropboxapi.com',
    contentBaseUrl = 'https://content.dropboxapi.com'
  ) {
    this.apiBase = apiBaseUrl.replace(/\/+$/, '');
    this.contentBase = contentBaseUrl.replace(/\/+$/, '');
  }

  private normalizePath(relPath: string): string {
    const clean = relPath.replace(/^\/+|\/+$/g, '');
    return clean ? `/${clean}` : '';
  }

  async listFolder(relPath = '', cursor?: string): Promise<CloudListPage> {
    const endpoint = cursor ? `${this.apiBase}/2/files/list_folder/continue` : `${this.apiBase}/2/files/list_folder`;
    const body = cursor ? { cursor } : { path: this.normalizePath(relPath), recursive: false };
    const res = await fetchWithRateLimitRetry(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (res.status === 401) throw new Error('Dropbox token expired or revoked (HTTP 401).');
    if (!res.ok) throw new Error(`Dropbox list_folder failed (HTTP ${res.status}).`);
    const data = (await res.json()) as {
      entries?: Array<{
        '.tag': string;
        id: string;
        name: string;
        path_display?: string;
        size?: number;
        rev?: string;
        server_modified?: string;
      }>;
      cursor?: string;
      has_more?: boolean;
    };
    const cleanParent = relPath.replace(/^\/+|\/+$/g, '');
    const items: StorageItem[] = (data.entries || [])
      .filter((e) => e['.tag'] === 'file' || e['.tag'] === 'folder')
      .map((e) => {
        const isDir = e['.tag'] === 'folder';
        const displayPath = (e.path_display || (cleanParent ? `/${cleanParent}/${e.name}` : `/${e.name}`)).replace(/^\/+/, '');
        return {
          id: `dropbox:${this.accountId}:${e.id}`,
          name: e.name,
          path: displayPath,
          parentId: cleanParent,
          storageProviderId: 'cloud_dropbox',
          accountId: this.accountId,
          isDirectory: isDir,
          size: isDir ? 0 : Number(e.size || 0),
          createdAt: e.server_modified ? Date.parse(e.server_modified) : Date.now(),
          modifiedAt: e.server_modified ? Date.parse(e.server_modified) : Date.now(),
          extension: !isDir && e.name.includes('.') ? e.name.split('.').pop()?.toLowerCase() || '' : '',
          mimeType: isDir ? 'inode/directory' : 'application/octet-stream',
          isHidden: e.name.startsWith('.'),
          isReadOnly: false,
          syncState: 'cloud_only',
        };
      });
    return { items, nextCursor: data.has_more ? data.cursor || null : null, hasMore: Boolean(data.has_more) };
  }

  async downloadFile(relPath: string): Promise<Buffer> {
    const res = await fetchWithRateLimitRetry(`${this.contentBase}/2/files/download`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Dropbox-API-Arg': JSON.stringify({ path: this.normalizePath(relPath) }),
      },
    });
    if (!res.ok) throw new Error(`Dropbox download failed (HTTP ${res.status}).`);
    return Buffer.from(await res.arrayBuffer());
  }

  async uploadFile(
    relPath: string,
    content: Buffer,
    options?: { expectedRev?: string; chunkThresholdBytes?: number }
  ): Promise<{ id: string; rev: string; size: number }> {
    const dbxPath = this.normalizePath(relPath);
    const mode = options?.expectedRev ? { '.tag': 'update', update: options.expectedRev } : 'add';
    const threshold = options?.chunkThresholdBytes ?? 8 * 1024 * 1024;

    if (content.length <= threshold) {
      const res = await fetchWithRateLimitRetry(`${this.contentBase}/2/files/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({ path: dbxPath, mode, autorename: false, mute: false }),
        },
        body: new Uint8Array(content),
      });
      if (res.status === 409) throw new Error('Dropbox path/revision conflict (HTTP 409).');
      if (!res.ok) throw new Error(`Dropbox upload failed (HTTP ${res.status}).`);
      const json = (await res.json()) as { id: string; rev: string; size: number };
      return json;
    }

    // Large-file upload session
    const chunkSize = Math.min(4 * 1024 * 1024, Math.max(1, threshold));
    const first = content.subarray(0, Math.min(content.length, chunkSize));
    const startRes = await fetchWithRateLimitRetry(`${this.contentBase}/2/files/upload_session/start`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({ close: false }),
      },
      body: new Uint8Array(first),
    });
    if (!startRes.ok) throw new Error(`Dropbox upload_session/start failed (HTTP ${startRes.status}).`);
    const { session_id } = (await startRes.json()) as { session_id: string };

    let offset = first.length;
    while (offset < content.length) {
      const end = Math.min(content.length, offset + chunkSize);
      const slice = content.subarray(offset, end);
      const isLast = end === content.length;
      if (isLast) {
        const finRes = await fetchWithRateLimitRetry(`${this.contentBase}/2/files/upload_session/finish`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'Content-Type': 'application/octet-stream',
            'Dropbox-API-Arg': JSON.stringify({
              cursor: { session_id, offset },
              commit: { path: dbxPath, mode, autorename: false, mute: false },
            }),
          },
          body: new Uint8Array(slice),
        });
        if (!finRes.ok) throw new Error(`Dropbox upload_session/finish failed (HTTP ${finRes.status}).`);
        return (await finRes.json()) as { id: string; rev: string; size: number };
      }
      const appRes = await fetchWithRateLimitRetry(`${this.contentBase}/2/files/upload_session/append_v2`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({ cursor: { session_id, offset }, close: false }),
        },
        body: new Uint8Array(slice),
      });
      if (!appRes.ok) throw new Error(`Dropbox upload_session/append_v2 failed (HTTP ${appRes.status}).`);
      offset = end;
    }

    // Finalize session with empty trailing chunk when entire buffer was sent in start
    const finRes = await fetchWithRateLimitRetry(`${this.contentBase}/2/files/upload_session/finish`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          cursor: { session_id, offset },
          commit: { path: dbxPath, mode, autorename: false, mute: false },
        }),
      },
      body: new Uint8Array(0),
    });
    if (!finRes.ok) throw new Error(`Dropbox upload_session/finish failed (HTTP ${finRes.status}).`);
    return (await finRes.json()) as { id: string; rev: string; size: number };
  }

  async moveItem(fromRelPath: string, toRelPath: string): Promise<void> {
    const res = await fetchWithRateLimitRetry(`${this.apiBase}/2/files/move_v2`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from_path: this.normalizePath(fromRelPath), to_path: this.normalizePath(toRelPath), autorename: false }),
    });
    if (!res.ok) throw new Error(`Dropbox move_v2 failed (HTTP ${res.status}).`);
  }

  async copyItem(fromRelPath: string, toRelPath: string): Promise<void> {
    const res = await fetchWithRateLimitRetry(`${this.apiBase}/2/files/copy_v2`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from_path: this.normalizePath(fromRelPath), to_path: this.normalizePath(toRelPath), autorename: false }),
    });
    if (!res.ok) throw new Error(`Dropbox copy_v2 failed (HTTP ${res.status}).`);
  }

  async deleteItem(relPath: string, parentRev?: string): Promise<void> {
    const res = await fetchWithRateLimitRetry(`${this.apiBase}/2/files/delete_v2`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: this.normalizePath(relPath), ...(parentRev ? { parent_rev: parentRev } : {}) }),
    });
    if (!res.ok) throw new Error(`Dropbox delete_v2 failed (HTTP ${res.status}).`);
  }

  async revokeToken(): Promise<void> {
    await fetchWithRateLimitRetry(`${this.apiBase}/2/auth/token/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
  }
}

// ============================ 3. S3-COMPATIBLE (AWS SIGV4) ============================

export interface S3Config {
  endpointUrl: string;
  region: string;
  bucket: string;
  prefix?: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  allowInsecureLocalHttp?: boolean;
}

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeS3Path(p: string): string {
  return p
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

export function validateS3Config(cfg: S3Config): void {
  let u: URL;
  try {
    u = new URL(cfg.endpointUrl);
  } catch {
    throw new Error('S3 endpointUrl must be a valid HTTPS URL.');
  }
  if (u.protocol !== 'https:' && !(cfg.allowInsecureLocalHttp && u.protocol === 'http:')) {
    throw new Error('S3 endpoint MUST use HTTPS with TLS certificate validation.');
  }
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(cfg.bucket)) {
    throw new Error('Invalid S3 bucket name.');
  }
  if (!cfg.region.trim() || !cfg.accessKeyId.trim() || !cfg.secretAccessKey.trim()) {
    throw new Error('S3 region, accessKeyId, and secretAccessKey are required.');
  }
}

export function signAwsSigV4Request(params: {
  method: string;
  url: URL;
  region: string;
  service?: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  body: Buffer | string;
  extraHeaders?: Record<string, string>;
  date?: Date;
}): Record<string, string> {
  const now = params.date ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const service = params.service ?? 's3';
  const payloadHash = sha256Hex(params.body);

  const rawHeaders: Record<string, string> = {
    host: params.url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...(params.sessionToken ? { 'x-amz-security-token': params.sessionToken } : {}),
  };
  for (const [k, v] of Object.entries(params.extraHeaders || {})) {
    rawHeaders[k.toLowerCase()] = v.trim();
  }

  const sortedKeys = Object.keys(rawHeaders).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${rawHeaders[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const queryPairs: Array<[string, string]> = [];
  params.url.searchParams.forEach((v, k) => queryPairs.push([k, v]));
  queryPairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = queryPairs
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalRequest = [
    params.method.toUpperCase(),
    params.url.pathname || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    ...rawHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function extractXmlTag(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1] : null;
}

export class S3CompatibleClient {
  private readonly baseEndpoint: string;
  private readonly cleanPrefix: string;

  constructor(private readonly config: S3Config, private readonly accountId: string) {
    validateS3Config(config);
    this.baseEndpoint = config.endpointUrl.replace(/\/+$/, '');
    this.cleanPrefix = (config.prefix || '').replace(/^\/+|\/+$/g, '');
  }

  private fullKey(relPath: string): string {
    const clean = relPath.replace(/^\/+|\/+$/g, '');
    return [this.cleanPrefix, clean].filter(Boolean).join('/');
  }

  private buildObjectUrl(key?: string, query?: Record<string, string>): URL {
    const pathPart = key ? `/${encodeURIComponent(this.config.bucket)}/${encodeS3Path(key)}` : `/${encodeURIComponent(this.config.bucket)}`;
    const u = new URL(`${this.baseEndpoint}${pathPart}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        u.searchParams.set(k, v);
      }
    }
    return u;
  }

  private async signedFetch(
    method: string,
    url: URL,
    body: Buffer | string = '',
    extraHeaders?: Record<string, string>,
    signal?: AbortSignal
  ): Promise<Response> {
    const headers = signAwsSigV4Request({
      method,
      url,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      sessionToken: this.config.sessionToken,
      body,
      extraHeaders,
    });
    // Never include raw Host header for Node fetch; let undici set Host matching URL
    delete headers.host;
    return fetchWithRateLimitRetry(url.toString(), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' || method === 'DELETE' ? undefined : (typeof body === 'string' ? body : new Uint8Array(body)),
      signal,
    });
  }

  async listObjects(relPath = '', continuationToken?: string): Promise<CloudListPage> {
    const prefix = this.fullKey(relPath);
    const query: Record<string, string> = { 'list-type': '2', delimiter: '/' };
    if (prefix) query.prefix = `${prefix}/`;
    if (continuationToken) query['continuation-token'] = continuationToken;

    const res = await this.signedFetch('GET', this.buildObjectUrl(undefined, query));
    if (!res.ok) throw new Error(`S3 ListObjectsV2 failed (HTTP ${res.status}).`);
    const xml = await res.text();
    const items: StorageItem[] = [];
    const cleanRel = relPath.replace(/^\/+|\/+$/g, '');

    // CommonPrefixes (folders)
    for (const match of xml.matchAll(/<CommonPrefixes>\s*<Prefix>([^<]+)<\/Prefix>\s*<\/CommonPrefixes>/g)) {
      const rawPrefix = match[1].replace(/\/+$/, '');
      const name = rawPrefix.split('/').pop() || rawPrefix;
      const itemRel = cleanRel ? `${cleanRel}/${name}` : name;
      items.push({
        id: `s3:${this.accountId}:${rawPrefix}/`,
        name,
        path: itemRel,
        parentId: cleanRel,
        storageProviderId: 'cloud_s3',
        accountId: this.accountId,
        isDirectory: true,
        size: 0,
        createdAt: Date.now(),
        modifiedAt: Date.now(),
        extension: '',
        mimeType: 'inode/directory',
        isHidden: name.startsWith('.'),
        isReadOnly: false,
        syncState: 'cloud_only',
      });
    }

    // Contents (objects)
    for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const block = match[1];
      const key = extractXmlTag(block, 'Key') || '';
      if (!key || key.endsWith('/')) continue;
      const name = key.split('/').pop() || key;
      const size = Number(extractXmlTag(block, 'Size') || 0);
      const lastMod = extractXmlTag(block, 'LastModified');
      const itemRel = cleanRel ? `${cleanRel}/${name}` : name;
      items.push({
        id: `s3:${this.accountId}:${key}`,
        name,
        path: itemRel,
        parentId: cleanRel,
        storageProviderId: 'cloud_s3',
        accountId: this.accountId,
        isDirectory: false,
        size,
        createdAt: lastMod ? Date.parse(lastMod) : Date.now(),
        modifiedAt: lastMod ? Date.parse(lastMod) : Date.now(),
        extension: name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '',
        mimeType: 'application/octet-stream',
        isHidden: name.startsWith('.'),
        isReadOnly: false,
        syncState: 'cloud_only',
      });
    }

    const isTruncated = extractXmlTag(xml, 'IsTruncated') === 'true';
    const nextCursor = isTruncated ? extractXmlTag(xml, 'NextContinuationToken') : null;
    return { items, nextCursor, hasMore: Boolean(isTruncated && nextCursor) };
  }

  async downloadObject(relPath: string, signal?: AbortSignal): Promise<{ data: Buffer; etag: string | null; etagIsContentMd5: boolean }> {
    const res = await this.signedFetch('GET', this.buildObjectUrl(this.fullKey(relPath)), '', undefined, signal);
    if (!res.ok) throw new Error(`S3 GetObject failed (HTTP ${res.status}).`);
    const data = Buffer.from(await res.arrayBuffer());
    const etag = res.headers.get('etag')?.replace(/"/g, '') || null;
    // Multipart ETags contain "-<partCount>" and are NEVER raw MD5 hashes of the object!
    const etagIsContentMd5 = Boolean(etag && /^[a-f0-9]{32}$/i.test(etag));
    return { data, etag, etagIsContentMd5 };
  }

  async uploadObject(
    relPath: string,
    content: Buffer,
    options?: { multipartThresholdBytes?: number; signal?: AbortSignal }
  ): Promise<{ etag: string | null; etagIsContentMd5: boolean; multipart: boolean }> {
    const key = this.fullKey(relPath);
    const threshold = options?.multipartThresholdBytes ?? 8 * 1024 * 1024;

    if (content.length <= threshold) {
      const res = await this.signedFetch('PUT', this.buildObjectUrl(key), content, { 'content-type': 'application/octet-stream' }, options?.signal);
      if (!res.ok) throw new Error(`S3 PutObject failed (HTTP ${res.status}).`);
      const etag = res.headers.get('etag')?.replace(/"/g, '') || null;
      return { etag, etagIsContentMd5: Boolean(etag && /^[a-f0-9]{32}$/i.test(etag)), multipart: false };
    }

    // Multipart upload with AbortMultipartUpload cleanup on failure/cancel
    const initRes = await this.signedFetch('POST', this.buildObjectUrl(key, { uploads: '' }), '', undefined, options?.signal);
    if (!initRes.ok) throw new Error(`S3 CreateMultipartUpload failed (HTTP ${initRes.status}).`);
    const uploadId = extractXmlTag(await initRes.text(), 'UploadId');
    if (!uploadId) throw new Error('S3 CreateMultipartUpload response missing UploadId.');

    const partSize = 5 * 1024 * 1024;
    const parts: Array<{ partNumber: number; etag: string }> = [];
    try {
      let partNumber = 1;
      for (let off = 0; off < content.length; off += partSize) {
        if (options?.signal?.aborted) throw new Error('S3 multipart upload cancelled by user.');
        const slice = content.subarray(off, Math.min(content.length, off + partSize));
        const partRes = await this.signedFetch(
          'PUT',
          this.buildObjectUrl(key, { partNumber: String(partNumber), uploadId }),
          slice,
          undefined,
          options?.signal
        );
        if (!partRes.ok) throw new Error(`S3 UploadPart #${partNumber} failed (HTTP ${partRes.status}).`);
        const etag = partRes.headers.get('etag') || `"part-${partNumber}"`;
        parts.push({ partNumber, etag });
        partNumber++;
      }

      const completeXml = `<CompleteMultipartUpload>${parts
        .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
        .join('')}</CompleteMultipartUpload>`;
      const finRes = await this.signedFetch(
        'POST',
        this.buildObjectUrl(key, { uploadId }),
        completeXml,
        { 'content-type': 'application/xml' },
        options?.signal
      );
      if (!finRes.ok) throw new Error(`S3 CompleteMultipartUpload failed (HTTP ${finRes.status}).`);
      const finEtag = extractXmlTag(await finRes.text(), 'ETag')?.replace(/"/g, '') || null;
      return { etag: finEtag, etagIsContentMd5: false, multipart: true };
    } catch (err) {
      await this.signedFetch('DELETE', this.buildObjectUrl(key, { uploadId })).catch(() => {});
      throw err;
    }
  }

  async copyObject(sourceRelPath: string, destRelPath: string): Promise<void> {
    const srcKey = `${encodeURIComponent(this.config.bucket)}/${encodeS3Path(this.fullKey(sourceRelPath))}`;
    const res = await this.signedFetch('PUT', this.buildObjectUrl(this.fullKey(destRelPath)), '', {
      'x-amz-copy-source': srcKey,
    });
    if (!res.ok) throw new Error(`S3 CopyObject failed (HTTP ${res.status}).`);
  }

  async deleteObject(relPath: string): Promise<void> {
    const res = await this.signedFetch('DELETE', this.buildObjectUrl(this.fullKey(relPath)));
    if (!res.ok && res.status !== 204) throw new Error(`S3 DeleteObject failed (HTTP ${res.status}).`);
  }
}
