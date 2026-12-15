import type {
  CloudAccount,
  CloudQuotaEntry,
  CloudSearchResult,
  OfflineCacheEntry,
  StorageItem,
  StorageProviderId,
  SyncConflictItem,
  SyncHistoryEntry,
  SyncPair,
} from '../types/fileManager';
import type { DirectoryResponse } from './api';
import {
  standaloneBytesToBase64,
  standaloneDeletePath,
  standaloneGetBaseName,
  standaloneGetExtension,
  standaloneGetParentPath,
  standaloneInferMimeType,
  standaloneJoinPath,
  standaloneListDirEntries,
  standaloneMkdir,
  standaloneNormalizePath,
  standalonePathExists,
  standaloneReadBytes,
  standaloneRecordOperation,
  standaloneRenamePath,
  standaloneSha256Hex,
  standaloneStatPath,
  standaloneValidateItemName,
  standaloneWriteBytes,
} from './standaloneStorage';

import {
  deleteNativeCloudCredential,
  getNativeCloudCredential,
  hasNativeCredentialStore,
  saveNativeCloudCredential,
} from './capacitorNative';

const CLOUD_STATE_KEY = 'zmanager_standalone_cloud_v1';
const OFFLINE_CACHE_DIR = '.zmanager_offline_cache';
export const MAX_STANDALONE_WEBDAV_TRANSFER_BYTES = 100 * 1024 * 1024; // 100 MB bounded browser/WebView ceiling
const DEFAULT_WEBDAV_TIMEOUT_MS = 20_000;

export type WebDavErrorCode =
  | 'AUTH_FAILED'
  | 'NOT_FOUND'
  | 'SERVER_ERROR'
  | 'TIMEOUT'
  | 'MALFORMED_XML'
  | 'INCOMPLETE_LISTING'
  | 'PRECONDITION_FAILED'
  | 'NETWORK_ERROR'
  | 'SIZE_LIMIT'
  | 'ABORTED';

export class WebDavRequestError extends Error {
  public readonly status: number;
  public readonly code: WebDavErrorCode;

  constructor(code: WebDavErrorCode, status: number, message: string) {
    super(message);
    this.name = 'WebDavRequestError';
    this.code = code;
    this.status = status;
  }
}

export interface WebDavSyncBaselineEntry {
  localSha256: string;
  localSize: number;
  localModifiedAt: number;
  remoteEtag: string;
  remoteSize: number;
  remoteModifiedAt: number;
  verifiedAt: number;
}

export interface SyncFileStatusRecord {
  relativePath: string;
  action: 'uploaded' | 'downloaded' | 'skipped' | 'conflict' | 'failed';
  verified: boolean;
  detail: string;
}

interface StandaloneCloudAccountRecord extends CloudAccount {
  username?: string;
}

interface StandaloneCloudPersistedState {
  accounts: StandaloneCloudAccountRecord[];
  syncPairs: SyncPair[];
  syncHistory: SyncHistoryEntry[];
  offlineCache: Array<OfflineCacheEntry & { localCachePath: string }>;
  syncBaselines: Record<string, Record<string, WebDavSyncBaselineEntry>>;
}

// Security: In browser-only mode, WebDAV passwords are kept strictly in runtime memory (never persisted to localStorage or sessionStorage).
// On native Android, secrets are persisted encrypted in Android Keystore (AES-256-GCM) via NexusNative.
const runtimePasswordStore = new Map<string, string>();
const memoryFallback = new Map<string, string>();

function readCloudRaw(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(CLOUD_STATE_KEY);
    }
  } catch {
    // ignore
  }
  return memoryFallback.get(CLOUD_STATE_KEY) ?? null;
}

function writeCloudRaw(val: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(CLOUD_STATE_KEY, val);
      return;
    }
  } catch {
    // ignore
  }
  memoryFallback.set(CLOUD_STATE_KEY, val);
}

function loadCloudState(): StandaloneCloudPersistedState {
  const raw = readCloudRaw();
  if (!raw) {
    return { accounts: [], syncPairs: [], syncHistory: [], offlineCache: [], syncBaselines: {} };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StandaloneCloudPersistedState>;
    return {
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      syncPairs: Array.isArray(parsed.syncPairs) ? parsed.syncPairs : [],
      syncHistory: Array.isArray(parsed.syncHistory) ? parsed.syncHistory : [],
      offlineCache: Array.isArray(parsed.offlineCache) ? parsed.offlineCache : [],
      syncBaselines:
        parsed.syncBaselines && typeof parsed.syncBaselines === 'object' ? parsed.syncBaselines : {},
    };
  } catch {
    return { accounts: [], syncPairs: [], syncHistory: [], offlineCache: [], syncBaselines: {} };
  }
}

function saveCloudState(state: StandaloneCloudPersistedState): void {
  writeCloudRaw(JSON.stringify(state));
}

function makeCloudId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeAccountForClient(acc: StandaloneCloudAccountRecord): CloudAccount {
  return {
    id: acc.id,
    providerId: acc.providerId,
    providerName: acc.providerName,
    displayName: acc.displayName,
    accountIdentity: acc.accountIdentity,
    endpointUrl: acc.endpointUrl,
    status: acc.status,
    statusDetail: acc.statusDetail,
    isDefaultUpload: acc.isDefaultUpload,
    isEncryptedTransport: acc.isEncryptedTransport,
    allowLocalNetwork: acc.allowLocalNetwork,
    allowInsecureHttp: acc.allowInsecureHttp,
    credentialStorage: acc.credentialStorage,
    reauthRequired: Boolean(acc.reauthRequired),
    hostKeyFingerprint: acc.hostKeyFingerprint,
    lastSyncedAt: acc.lastSyncedAt,
    createdAt: acc.createdAt,
  };
}

function validateEndpointUrl(rawUrl: string, allowInsecureHttp = false): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid WebDAV endpoint URL. Provide a full https:// or http:// URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('WebDAV endpoint must use https:// or http:// protocol.');
  }
  if (parsed.protocol === 'http:' && !allowInsecureHttp) {
    throw new Error(
      'Unencrypted HTTP WebDAV is blocked by default. Use HTTPS, or explicitly opt in to unencrypted HTTP for this connection.'
    );
  }
  return parsed;
}

function persistAccountSecret(
  accountId: string,
  username: string | undefined,
  password: string | undefined
): 'android_keystore' | 'session_memory' {
  if (password !== undefined) {
    runtimePasswordStore.set(accountId, password);
  }
  if (hasNativeCredentialStore() && (username || password)) {
    const payload = JSON.stringify({ username: username || '', password: password || '' });
    const res = saveNativeCloudCredential('cloud_webdav', accountId, payload, false);
    if (!res.ok) {
      throw new Error(res.error || 'Failed to store WebDAV credentials in Android Keystore.');
    }
    return 'android_keystore';
  }
  return 'session_memory';
}

function markAccountReauthRequired(accountId: string, reason: string): void {
  runtimePasswordStore.delete(accountId);
  const state = loadCloudState();
  const target = state.accounts.find((a) => a.id === accountId);
  if (target) {
    target.status = 'error';
    target.reauthRequired = true;
    target.statusDetail = reason;
    saveCloudState(state);
  }
}

function resolveAccountCredentials(account: StandaloneCloudAccountRecord): {
  username: string;
  password: string;
} {
  const cachedPassword = runtimePasswordStore.get(account.id);
  if (cachedPassword !== undefined) {
    return { username: account.username || '', password: cachedPassword };
  }
  if (hasNativeCredentialStore()) {
    const nativeRes = getNativeCloudCredential('cloud_webdav', account.id);
    if (nativeRes.ok && typeof nativeRes.secret === 'string') {
      try {
        const parsed = JSON.parse(nativeRes.secret) as { username?: string; password?: string };
        const username = parsed.username || account.username || '';
        const password = parsed.password || '';
        runtimePasswordStore.set(account.id, password);
        return { username, password };
      } catch {
        const reason =
          'Stored WebDAV credentials could not be decoded from Android Keystore. Please re-authenticate.';
        markAccountReauthRequired(account.id, reason);
        throw new Error(reason);
      }
    }
    if (nativeRes.errorCode === 'REAUTH_REQUIRED' || nativeRes.errorCode === 'DECRYPT_FAILED') {
      const reason =
        nativeRes.error ||
        'Stored credentials were invalidated by Android Keystore. Please re-authenticate this account.';
      markAccountReauthRequired(account.id, reason);
      throw new Error(reason);
    }
  }
  return { username: account.username || '', password: '' };
}

function buildWebDavUrl(baseUrl: string, relPath: string, isDir = false): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanRel = standaloneNormalizePath(relPath);
  if (!cleanRel) return isDir ? `${cleanBase}/` : cleanBase;
  const encodedSegments = cleanRel
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return isDir ? `${cleanBase}/${encodedSegments}/` : `${cleanBase}/${encodedSegments}`;
}

function encodeBasicAuth(username: string, password: string): string {
  const raw = `${username}:${password}`;
  if (typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(raw);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return `Basic ${btoa(bin)}`;
  }
  return `Basic ${Buffer.from(raw, 'utf8').toString('base64')}`;
}

function buildAuthHeadersForAccount(account: StandaloneCloudAccountRecord): Record<string, string> {
  const headers: Record<string, string> = {};
  const creds = resolveAccountCredentials(account);
  if (creds.username) {
    headers['Authorization'] = encodeBasicAuth(creds.username, creds.password);
  }
  return headers;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractXmlTag(block: string, localTagName: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTagName}>`,
    'i'
  );
  const m = block.match(regex);
  return m ? decodeXmlEntities(m[1].trim()) : null;
}

export function parseWebDavMultiStatusXml(
  xml: string,
  baseEndpointUrl: string,
  requestedDirRel: string,
  accountId: string
): {
  items: StorageItem[];
  etagsByPath: Record<string, string>;
  quotaUsedBytes: number | null;
  quotaAvailableBytes: number | null;
} {
  const trimmedXml = (xml || '').trim();
  if (!trimmedXml) {
    throw new WebDavRequestError(
      'MALFORMED_XML',
      207,
      'WebDAV server returned an empty PROPFIND body. Sync aborted to prevent data loss.'
    );
  }
  const hasOpenMultistatus = /<(?:[a-zA-Z0-9_-]+:)?multistatus\b[^>]*>/i.test(trimmedXml);
  const hasCloseMultistatus = /<\/(?:[a-zA-Z0-9_-]+:)?multistatus\s*>/i.test(trimmedXml);
  if (!hasOpenMultistatus || !hasCloseMultistatus) {
    throw new WebDavRequestError(
      'MALFORMED_XML',
      207,
      'WebDAV PROPFIND response is truncated or not a valid DAV:multistatus XML document.'
    );
  }

  const openRespCount = (trimmedXml.match(/<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>/gi) || []).length;
  const closeRespCount = (trimmedXml.match(/<\/(?:[a-zA-Z0-9_-]+:)?response\s*>/gi) || []).length;
  if (openRespCount !== closeRespCount) {
    throw new WebDavRequestError(
      'INCOMPLETE_LISTING',
      207,
      'WebDAV PROPFIND listing contains unclosed <response> elements (truncated response).'
    );
  }

  const base = new URL(baseEndpointUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  const cleanReqDir = standaloneNormalizePath(requestedDirRel);
  const selfFullPath = cleanReqDir ? `${basePath}/${cleanReqDir}` : basePath;

  const responseRegex = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi;
  const items: StorageItem[] = [];
  const etagsByPath: Record<string, string> = {};
  let quotaUsedBytes: number | null = null;
  let quotaAvailableBytes: number | null = null;
  let responseCount = 0;

  let match: RegExpExecArray | null;
  while ((match = responseRegex.exec(trimmedXml)) !== null) {
    responseCount += 1;
    const block = match[1];
    // Reject response-level error statuses outside <propstat> (signals incomplete listing)
    const blockWithoutPropstat = block.replace(
      /<(?:[a-zA-Z0-9_-]+:)?propstat\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?propstat>/gi,
      ''
    );
    const responseLevelStatus = extractXmlTag(blockWithoutPropstat, 'status');
    if (
      responseLevelStatus &&
      !/\b(200|207)\b/.test(responseLevelStatus)
    ) {
      throw new WebDavRequestError(
        'INCOMPLETE_LISTING',
        207,
        `WebDAV listing included a non-OK response status (${responseLevelStatus}). Aborting to protect remote files.`
      );
    }

    const hrefRaw = extractXmlTag(block, 'href');
    if (!hrefRaw) {
      throw new WebDavRequestError(
        'MALFORMED_XML',
        207,
        'WebDAV PROPFIND response entry is missing <href>.'
      );
    }

    // Extract quota if present on the directory response
    const usedRaw = extractXmlTag(block, 'quota-used-bytes');
    const availRaw = extractXmlTag(block, 'quota-available-bytes');
    if (usedRaw && /^\d+$/.test(usedRaw) && quotaUsedBytes === null) {
      quotaUsedBytes = Number(usedRaw);
    }
    if (availRaw && /^\d+$/.test(availRaw) && quotaAvailableBytes === null) {
      quotaAvailableBytes = Number(availRaw);
    }

    const trimmedHref = hrefRaw.trim();
    if (
      !trimmedHref ||
      trimmedHref.includes('\0') ||
      trimmedHref.includes('\r') ||
      trimmedHref.includes('\n')
    ) {
      throw new WebDavRequestError(
        'MALFORMED_XML',
        207,
        'WebDAV PROPFIND <href> contains invalid control characters.'
      );
    }

    let pathname = trimmedHref;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedHref) || trimmedHref.startsWith('//')) {
      let parsedHref: URL;
      try {
        parsedHref = new URL(trimmedHref.startsWith('//') ? `${base.protocol}${trimmedHref}` : trimmedHref);
      } catch {
        throw new WebDavRequestError(
          'MALFORMED_XML',
          207,
          'WebDAV PROPFIND <href> contains an unparseable URL.'
        );
      }
      if (parsedHref.origin !== base.origin) {
        throw new WebDavRequestError(
          'MALFORMED_XML',
          207,
          `WebDAV PROPFIND <href> origin (${parsedHref.origin}) does not match configured endpoint origin (${base.origin}).`
        );
      }
      pathname = parsedHref.pathname;
    }

    const decodedSegments = pathname.split('/').map((s) => safeDecodeURIComponent(s));
    if (decodedSegments.some((s) => s === '..' || s.includes('\\') || s.includes('\0'))) {
      throw new WebDavRequestError(
        'MALFORMED_XML',
        207,
        'WebDAV PROPFIND <href> contains illegal path traversal segments.'
      );
    }
    const decodedPathname = decodedSegments.join('/').replace(/\/+$/, '');
    const normalizedSelf = selfFullPath.replace(/\/+$/, '');

    if (basePath && decodedPathname !== basePath && !decodedPathname.startsWith(`${basePath}/`)) {
      throw new WebDavRequestError(
        'MALFORMED_XML',
        207,
        `WebDAV PROPFIND <href> path escaped configured base folder (${basePath}).`
      );
    }

    if (decodedPathname === normalizedSelf) {
      continue;
    }

    let relPath = basePath ? decodedPathname.slice(basePath.length) : decodedPathname;
    relPath = standaloneNormalizePath(relPath);
    if (!relPath || relPath === cleanReqDir) continue;

    const isCollection = /<(?:[a-zA-Z0-9_-]+:)?collection\b[^>]*\/?>/i.test(block);
    const lenStr = extractXmlTag(block, 'getcontentlength');
    const lastModStr = extractXmlTag(block, 'getlastmodified');
    const contentType = extractXmlTag(block, 'getcontenttype');
    const etag = (extractXmlTag(block, 'getetag') || '').trim();
    const name = standaloneGetBaseName(relPath);
    const modifiedAt = lastModStr ? Date.parse(lastModStr) || Date.now() : Date.now();
    const size = !isCollection && lenStr && /^\d+$/.test(lenStr) ? Number(lenStr) : 0;

    if (etag) {
      etagsByPath[relPath] = etag;
    }

    items.push({
      id: relPath,
      name,
      path: relPath,
      parentId: standaloneGetParentPath(relPath),
      storageProviderId: 'cloud_webdav',
      accountId,
      isDirectory: isCollection,
      size,
      modifiedAt,
      createdAt: modifiedAt,
      extension: isCollection ? '' : standaloneGetExtension(name),
      mimeType: contentType || standaloneInferMimeType(name, isCollection),
      isHidden: name.startsWith('.'),
      isReadOnly: false,
      syncState: 'cloud_only',
      isFavorite: false,
      isBookmarked: false,
    });
  }

  if (responseCount === 0) {
    throw new WebDavRequestError(
      'INCOMPLETE_LISTING',
      207,
      'WebDAV PROPFIND multistatus contained zero <response> entries; refusing to treat as an empty folder.'
    );
  }

  return { items, etagsByPath, quotaUsedBytes, quotaAvailableBytes };
}

function getAccountOrThrow(accountId: string | null): StandaloneCloudAccountRecord {
  const state = loadCloudState();
  const found = accountId
    ? state.accounts.find((a) => a.id === accountId)
    : state.accounts.find((a) => a.isDefaultUpload) || state.accounts[0];
  if (!found) {
    throw new Error('Connected WebDAV account not found. Please add or select a WebDAV account first.');
  }
  if (!found.endpointUrl) {
    throw new Error(`Account "${found.displayName}" has no endpoint URL configured.`);
  }
  return found;
}

async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback for environments without SubtleCrypto
  return standaloneSha256Hex(standaloneBytesToBase64(bytes));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_WEBDAV_TIMEOUT_MS,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new WebDavRequestError('ABORTED', 0, 'WebDAV operation was cancelled.');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new WebDavRequestError('TIMEOUT', 0, `WebDAV request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    if (externalSignal?.aborted) {
      throw new WebDavRequestError('ABORTED', 0, 'WebDAV operation was cancelled.');
    }
    if (err instanceof WebDavRequestError) throw err;
    throw new WebDavRequestError(
      'NETWORK_ERROR',
      0,
      err instanceof Error ? err.message : 'Network error contacting WebDAV server.'
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function readResponseBytesBounded(
  res: Response,
  maxBytes = MAX_STANDALONE_WEBDAV_TRANSFER_BYTES,
  signal?: AbortSignal,
  onProgress?: (loadedBytes: number, totalBytes: number | null) => void
): Promise<Uint8Array> {
  const declaredLenHeader = res.headers?.get?.('content-length');
  const declaredLen = declaredLenHeader && /^\d+$/.test(declaredLenHeader) ? Number(declaredLenHeader) : null;
  if (declaredLen !== null && declaredLen > maxBytes) {
    throw new WebDavRequestError(
      'SIZE_LIMIT',
      413,
      `Remote file (${Math.round(declaredLen / (1024 * 1024))} MB) exceeds the ${Math.round(
        maxBytes / (1024 * 1024)
      )} MB bounded transfer limit.`
    );
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new WebDavRequestError('ABORTED', 0, 'Download cancelled by user.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new WebDavRequestError(
              'SIZE_LIMIT',
              413,
              `Download stream exceeded the ${Math.round(maxBytes / (1024 * 1024))} MB bounded memory limit.`
            );
          }
          chunks.push(value);
          onProgress?.(total, declaredLen);
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
    if (declaredLen !== null && total !== declaredLen) {
      throw new WebDavRequestError(
        'INCOMPLETE_LISTING',
        res.status,
        `Incomplete WebDAV download: received ${total} of ${declaredLen} expected bytes.`
      );
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  // Fallback for synthetic test Response objects without ReadableStream body
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    throw new WebDavRequestError(
      'SIZE_LIMIT',
      413,
      `Response payload exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB bounded transfer limit.`
    );
  }
  onProgress?.(buf.byteLength, declaredLen ?? buf.byteLength);
  return buf;
}

async function webDavPropfind(
  account: StandaloneCloudAccountRecord,
  relPath: string,
  depth: '0' | '1' = '1',
  signal?: AbortSignal
): Promise<{
  status: number;
  items: StorageItem[];
  etagsByPath: Record<string, string>;
  quotaUsedBytes: number | null;
  quotaAvailableBytes: number | null;
}> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, true);
  const propfindBody =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<D:propfind xmlns:D="DAV:"><D:prop>' +
    '<D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getcontenttype/><D:getetag/>' +
    '<D:quota-used-bytes/><D:quota-available-bytes/>' +
    '</D:prop></D:propfind>';

  const res = await fetchWithTimeout(
    url,
    {
      method: 'PROPFIND',
      headers: {
        ...buildAuthHeadersForAccount(account),
        Depth: depth,
        'Content-Type': 'application/xml; charset=utf-8',
      },
      body: propfindBody,
    },
    DEFAULT_WEBDAV_TIMEOUT_MS,
    signal
  );

  if (res.status === 401 || res.status === 403) {
    throw new WebDavRequestError(
      'AUTH_FAILED',
      res.status,
      `WebDAV authentication failed (HTTP ${res.status}). Re-enter credentials for "${account.displayName}".`
    );
  }
  if (res.status === 404) {
    throw new WebDavRequestError(
      'NOT_FOUND',
      404,
      `WebDAV directory "${relPath || '/'}" not found (HTTP 404).`
    );
  }
  if (res.status >= 500 || res.status === 408 || res.status === 429) {
    throw new WebDavRequestError(
      'SERVER_ERROR',
      res.status,
      `WebDAV server unavailable (HTTP ${res.status}) for "${relPath || '/'}".`
    );
  }
  if (!res.ok && res.status !== 207) {
    throw new WebDavRequestError(
      'INCOMPLETE_LISTING',
      res.status,
      `WebDAV server responded with unexpected HTTP ${res.status} for "${relPath || '/'}".`
    );
  }

  const xmlBytes = await readResponseBytesBounded(res, 8 * 1024 * 1024, signal);
  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  const parsed = parseWebDavMultiStatusXml(xml, account.endpointUrl!, relPath, account.id);
  return { status: res.status, ...parsed };
}

async function webDavGetBytes(
  account: StandaloneCloudAccountRecord,
  relPath: string,
  signal?: AbortSignal
): Promise<{ bytes: Uint8Array; etag: string }> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, false);
  const res = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: buildAuthHeadersForAccount(account),
    },
    DEFAULT_WEBDAV_TIMEOUT_MS,
    signal
  );
  if (res.status === 401 || res.status === 403) {
    throw new WebDavRequestError(
      'AUTH_FAILED',
      res.status,
      `WebDAV authentication failed downloading "${relPath}" (HTTP ${res.status}).`
    );
  }
  if (res.status === 404) {
    throw new WebDavRequestError('NOT_FOUND', 404, `Remote file "${relPath}" not found (HTTP 404).`);
  }
  if (!res.ok) {
    throw new WebDavRequestError(
      res.status >= 500 ? 'SERVER_ERROR' : 'NETWORK_ERROR',
      res.status,
      `Failed to download "${relPath}" from WebDAV (HTTP ${res.status}).`
    );
  }
  const bytes = await readResponseBytesBounded(res, MAX_STANDALONE_WEBDAV_TRANSFER_BYTES, signal);
  const etag = (res.headers?.get?.('etag') || '').trim();
  return { bytes, etag };
}

async function webDavPutBytes(
  account: StandaloneCloudAccountRecord,
  relPath: string,
  bytesOrBlob: Uint8Array | Blob,
  contentType = 'application/octet-stream',
  options?: { ifMatch?: string; ifNoneMatch?: string; signal?: AbortSignal }
): Promise<{ etag: string; status: number }> {
  const byteSize = bytesOrBlob instanceof Blob ? bytesOrBlob.size : bytesOrBlob.byteLength;
  if (byteSize > MAX_STANDALONE_WEBDAV_TRANSFER_BYTES) {
    throw new WebDavRequestError(
      'SIZE_LIMIT',
      413,
      `Upload file "${relPath}" (${Math.round(byteSize / (1024 * 1024))} MB) exceeds the ${Math.round(
        MAX_STANDALONE_WEBDAV_TRANSFER_BYTES / (1024 * 1024)
      )} MB bounded transfer limit.`
    );
  }
  const url = buildWebDavUrl(account.endpointUrl!, relPath, false);
  const headers: Record<string, string> = {
    ...buildAuthHeadersForAccount(account),
    'Content-Type': contentType,
  };
  if (options?.ifNoneMatch) {
    headers['If-None-Match'] = options.ifNoneMatch;
  } else if (options?.ifMatch) {
    headers['If-Match'] = options.ifMatch;
  }

  let body: BodyInit;
  if (bytesOrBlob instanceof Blob) {
    // Pass File/Blob directly so fetch streams without full-file ArrayBuffer duplication
    body = bytesOrBlob;
  } else {
    const bodyCopy = new Uint8Array(bytesOrBlob.byteLength);
    bodyCopy.set(bytesOrBlob);
    body = bodyCopy;
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'PUT',
      headers,
      body,
    },
    DEFAULT_WEBDAV_TIMEOUT_MS,
    options?.signal
  );

  if (res.status === 412) {
    throw new WebDavRequestError(
      'PRECONDITION_FAILED',
      412,
      `Conditional WebDAV write rejected for "${relPath}" (HTTP 412 Precondition Failed — remote version changed concurrently).`
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new WebDavRequestError(
      'AUTH_FAILED',
      res.status,
      `WebDAV authentication failed uploading "${relPath}" (HTTP ${res.status}).`
    );
  }
  if (!res.ok && res.status !== 201 && res.status !== 204) {
    throw new WebDavRequestError(
      res.status >= 500 ? 'SERVER_ERROR' : 'NETWORK_ERROR',
      res.status,
      `Failed to upload "${relPath}" to WebDAV (HTTP ${res.status}).`
    );
  }
  return {
    etag: (res.headers?.get?.('etag') || '').trim(),
    status: res.status,
  };
}

async function writeLocalFileStagedVerified(
  targetPath: string,
  bytes: Uint8Array,
  expectedSha256?: string
): Promise<string> {
  const expectedSha = expectedSha256 || (await computeBytesSha256Hex(bytes));
  const parentDir = standaloneGetParentPath(targetPath);
  if (parentDir) {
    await standaloneMkdir(parentDir);
  }
  const tempPath = standaloneJoinPath(
    parentDir,
    `.zm_sync_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tmp`
  );
  let committed = false;
  try {
    await standaloneWriteBytes(tempPath, bytes);
    const written = await standaloneReadBytes(tempPath);
    if (written.byteLength !== bytes.byteLength) {
      throw new Error('Staged local file write failed length verification.');
    }
    const writtenSha = await computeBytesSha256Hex(written);
    if (writtenSha !== expectedSha) {
      throw new Error('Staged local file write failed SHA-256 verification.');
    }
    if (await standalonePathExists(targetPath)) {
      await standaloneDeletePath(targetPath, false);
    }
    await standaloneRenamePath(tempPath, targetPath);
    committed = true;
    return expectedSha;
  } finally {
    if (!committed) {
      await standaloneDeletePath(tempPath, false).catch(() => {});
    }
  }
}

async function webDavMkcol(
  account: StandaloneCloudAccountRecord,
  relPath: string,
  signal?: AbortSignal
): Promise<void> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, true);
  const res = await fetchWithTimeout(
    url,
    {
      method: 'MKCOL',
      headers: buildAuthHeadersForAccount(account),
    },
    DEFAULT_WEBDAV_TIMEOUT_MS,
    signal
  );
  if (res.status === 401 || res.status === 403) {
    throw new WebDavRequestError(
      'AUTH_FAILED',
      res.status,
      `WebDAV authentication failed creating folder "${relPath}" (HTTP ${res.status}).`
    );
  }
  if (!res.ok && res.status !== 201 && res.status !== 405) {
    throw new WebDavRequestError(
      res.status >= 500 || res.status === 429 ? 'SERVER_ERROR' : 'NETWORK_ERROR',
      res.status,
      `Failed to create WebDAV folder "${relPath}" (HTTP ${res.status}).`
    );
  }
}

async function webDavDelete(
  account: StandaloneCloudAccountRecord,
  relPath: string,
  signal?: AbortSignal
): Promise<void> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, false);
  const res = await fetchWithTimeout(
    url,
    {
      method: 'DELETE',
      headers: buildAuthHeadersForAccount(account),
    },
    DEFAULT_WEBDAV_TIMEOUT_MS,
    signal
  );
  if (res.status === 401 || res.status === 403) {
    throw new WebDavRequestError(
      'AUTH_FAILED',
      res.status,
      `WebDAV authentication failed deleting "${relPath}" (HTTP ${res.status}).`
    );
  }
  if (!res.ok && res.status !== 204 && res.status !== 404) {
    throw new WebDavRequestError(
      res.status >= 500 || res.status === 429 ? 'SERVER_ERROR' : 'NETWORK_ERROR',
      res.status,
      `Failed to delete "${relPath}" on WebDAV (HTTP ${res.status}).`
    );
  }
}

async function webDavMove(
  account: StandaloneCloudAccountRecord,
  fromRel: string,
  toRel: string,
  signal?: AbortSignal
): Promise<void> {
  const fromUrl = buildWebDavUrl(account.endpointUrl!, fromRel, false);
  const destUrl = buildWebDavUrl(account.endpointUrl!, toRel, false);
  const res = await fetchWithTimeout(
    fromUrl,
    {
      method: 'MOVE',
      headers: {
        ...buildAuthHeadersForAccount(account),
        Destination: destUrl,
        Overwrite: 'F',
      },
    },
    DEFAULT_WEBDAV_TIMEOUT_MS,
    signal
  );
  if (res.status === 401 || res.status === 403) {
    throw new WebDavRequestError(
      'AUTH_FAILED',
      res.status,
      `WebDAV authentication failed moving "${fromRel}" (HTTP ${res.status}).`
    );
  }
  if (!res.ok && res.status !== 201 && res.status !== 204) {
    throw new WebDavRequestError(
      res.status >= 500 || res.status === 429 ? 'SERVER_ERROR' : 'NETWORK_ERROR',
      res.status,
      `Failed to rename/move "${fromRel}" on WebDAV (HTTP ${res.status}).`
    );
  }
}

export const standaloneCloudApi = {
  async getCloudAccounts(): Promise<{ accounts: CloudAccount[] }> {
    const state = loadCloudState();
    return { accounts: state.accounts.map(sanitizeAccountForClient) };
  },

  async addCloudAccount(payload: {
    providerId: StorageProviderId;
    displayName: string;
    accountIdentity: string;
    endpointUrl?: string;
    username?: string;
    password?: string;
    hostKeyFingerprint?: string;
    acknowledgeInsecureFtp?: boolean;
    allowLocalNetwork?: boolean;
    allowInsecureHttp?: boolean;
  }): Promise<{ account: CloudAccount }> {
    if ((payload.providerId as string) === 'cloud_sandbox') {
      throw new Error(
        'Legacy sandbox cloud connections are unsupported and disabled. Connect a real HTTPS WebDAV server or Google Drive account.'
      );
    }
    if (payload.providerId !== 'cloud_webdav') {
      throw new Error(
        payload.providerId === 'cloud_gdrive'
          ? 'Use the Google Drive Sign-In button to connect your Google Drive account directly.'
          : `Provider "${payload.providerId}" requires a native server proxy. Use Google Drive or WebDAV directly on-device.`
      );
    }

    const displayName = (payload.displayName || '').trim();
    if (!displayName) throw new Error('Account display name is required.');
    const allowInsecureHttp = Boolean(payload.allowInsecureHttp);
    const endpoint = validateEndpointUrl(payload.endpointUrl || '', allowInsecureHttp);
    const cleanEndpoint = endpoint.toString().replace(/\/+$/, '');
    const id = makeCloudId('acc');
    const cleanUsername = (payload.username || '').trim() || undefined;

    const credentialStorage = persistAccountSecret(id, cleanUsername, payload.password);

    const candidate: StandaloneCloudAccountRecord = {
      id,
      providerId: 'cloud_webdav',
      providerName: 'WebDAV',
      displayName,
      accountIdentity: (payload.accountIdentity || cleanUsername || endpoint.host).trim(),
      endpointUrl: cleanEndpoint,
      username: cleanUsername,
      status: 'connected',
      statusDetail:
        endpoint.protocol === 'https:'
          ? 'Connected directly via HTTPS WebDAV'
          : 'Connected via unencrypted HTTP WebDAV (explicit user opt-in)',
      isDefaultUpload: false,
      isEncryptedTransport: endpoint.protocol === 'https:',
      allowLocalNetwork: Boolean(payload.allowLocalNetwork),
      allowInsecureHttp: endpoint.protocol === 'http:' ? allowInsecureHttp : false,
      credentialStorage,
      reauthRequired: false,
      hostKeyFingerprint: payload.hostKeyFingerprint || null,
      lastSyncedAt: Date.now(),
      createdAt: Date.now(),
    };

    // Verify connectivity right away (real HTTP PROPFIND)
    try {
      await webDavPropfind(candidate, '', '0');
    } catch (err) {
      runtimePasswordStore.delete(id);
      if (hasNativeCredentialStore()) {
        deleteNativeCloudCredential('cloud_webdav', id);
      }
      throw new Error(
        err instanceof Error
          ? `Could not connect to WebDAV server: ${err.message}`
          : 'Could not connect to WebDAV server.'
      );
    }

    const state = loadCloudState();
    if (state.accounts.length === 0) {
      candidate.isDefaultUpload = true;
    }
    state.accounts.push(candidate);
    saveCloudState(state);
    standaloneRecordOperation('sync', `Connected WebDAV: ${displayName}`, cleanEndpoint);
    return { account: sanitizeAccountForClient(candidate) };
  },

  async updateCloudAccount(
    id: string,
    patch: {
      displayName?: string;
      accountIdentity?: string;
      endpointUrl?: string;
      username?: string;
      password?: string;
      allowLocalNetwork?: boolean;
      allowInsecureHttp?: boolean;
    }
  ): Promise<{ account: CloudAccount }> {
    const state = loadCloudState();
    const acc = state.accounts.find((a) => a.id === id);
    if (!acc) throw new Error('Cloud account not found.');

    if (patch.displayName !== undefined) acc.displayName = patch.displayName.trim() || acc.displayName;
    if (patch.accountIdentity !== undefined) {
      acc.accountIdentity = patch.accountIdentity.trim() || acc.accountIdentity;
    }
    if (patch.endpointUrl !== undefined) {
      const wasHttps = Boolean(acc.isEncryptedTransport || acc.endpointUrl?.toLowerCase().startsWith('https://'));
      const wantsHttp = patch.endpointUrl.trim().toLowerCase().startsWith('http://');
      if (wasHttps && wantsHttp && patch.allowInsecureHttp !== true) {
        throw new Error(
          'Downgrading an HTTPS WebDAV account to unencrypted HTTP requires explicit per-connection opt-in.'
        );
      }
      const effectiveAllowHttp =
        patch.allowInsecureHttp !== undefined ? Boolean(patch.allowInsecureHttp) : Boolean(acc.allowInsecureHttp);
      const parsed = validateEndpointUrl(patch.endpointUrl, effectiveAllowHttp);
      acc.endpointUrl = parsed.toString().replace(/\/+$/, '');
      acc.isEncryptedTransport = parsed.protocol === 'https:';
      acc.allowInsecureHttp = parsed.protocol === 'http:' ? effectiveAllowHttp : false;
    }
    if (patch.username !== undefined) acc.username = patch.username.trim() || undefined;
    if (patch.allowLocalNetwork !== undefined) acc.allowLocalNetwork = Boolean(patch.allowLocalNetwork);
    if (patch.password !== undefined && patch.password !== '') {
      acc.credentialStorage = persistAccountSecret(id, acc.username, patch.password);
      acc.reauthRequired = false;
      if (acc.status === 'error') {
        acc.status = 'connected';
        acc.statusDetail = 'Credentials updated.';
      }
    }

    saveCloudState(state);
    return { account: sanitizeAccountForClient(acc) };
  },

  async testCloudAccount(id: string): Promise<{ account: CloudAccount }> {
    const state = loadCloudState();
    const acc = state.accounts.find((a) => a.id === id);
    if (!acc) throw new Error('Cloud account not found.');
    try {
      await webDavPropfind(acc, '', '0');
      acc.status = 'connected';
      acc.reauthRequired = false;
      acc.statusDetail = `Verified WebDAV connection at ${new Date().toLocaleTimeString()}`;
      acc.lastSyncedAt = Date.now();
    } catch (err) {
      // Reload state in case Keystore marked reauthRequired
      const latestState = loadCloudState();
      const latestAcc = latestState.accounts.find((a) => a.id === id);
      if (latestAcc?.reauthRequired) {
        return { account: sanitizeAccountForClient(latestAcc) };
      }
      acc.status = 'error';
      acc.statusDetail = err instanceof Error ? err.message : 'Connection failed.';
    }
    saveCloudState(state);
    return { account: sanitizeAccountForClient(acc) };
  },

  async setDefaultCloudAccount(id: string): Promise<{ ok: boolean }> {
    const state = loadCloudState();
    state.accounts = state.accounts.map((a) => ({ ...a, isDefaultUpload: a.id === id }));
    saveCloudState(state);
    return { ok: true };
  },

  async deleteCloudAccount(id: string): Promise<{ ok: boolean }> {
    const state = loadCloudState();
    state.accounts = state.accounts.filter((a) => a.id !== id);
    state.syncPairs = state.syncPairs.filter((p) => p.remoteAccountId !== id);
    runtimePasswordStore.delete(id);
    if (hasNativeCredentialStore()) {
      deleteNativeCloudCredential('cloud_webdav', id);
    }
    saveCloudState(state);
    return { ok: true };
  },

  async getCloudQuotas(): Promise<{ quotas: CloudQuotaEntry[] }> {
    const state = loadCloudState();
    const quotas: CloudQuotaEntry[] = [];
    for (const acc of state.accounts) {
      if (acc.providerId !== 'cloud_webdav' || !acc.endpointUrl) continue;
      try {
        const res = await webDavPropfind(acc, '', '0');
        const used = res.quotaUsedBytes;
        const avail = res.quotaAvailableBytes;
        const total = used !== null && avail !== null ? used + avail : null;
        quotas.push({
          providerId: 'cloud_webdav',
          providerName: 'WebDAV',
          accountId: acc.id,
          accountLabel: acc.displayName,
          connected: true,
          quotaSupported: used !== null || avail !== null,
          usedBytes: used,
          totalBytes: total,
          availableBytes: avail,
          fetchedAt: Date.now(),
        });
      } catch (err) {
        quotas.push({
          providerId: 'cloud_webdav',
          providerName: 'WebDAV',
          accountId: acc.id,
          accountLabel: acc.displayName,
          connected: false,
          quotaSupported: false,
          usedBytes: null,
          totalBytes: null,
          availableBytes: null,
          error: err instanceof Error ? err.message : 'Unable to query quota.',
          fetchedAt: Date.now(),
        });
      }
    }
    return { quotas };
  },

  async searchCloudFiles(params: {
    q?: string;
    extension?: string;
    accountId?: string | null;
    folder?: string;
    modifiedAfter?: number | null;
  }): Promise<{
    results: CloudSearchResult[];
    searchedAccounts: Array<{ accountId: string; displayName: string; providerId: StorageProviderId }>;
    errors: Array<{ accountId: string; displayName: string; error: string }>;
  }> {
    const state = loadCloudState();
    const targets = state.accounts.filter(
      (a) => a.providerId === 'cloud_webdav' && (!params.accountId || a.id === params.accountId)
    );
    const qLower = (params.q || '').trim().toLowerCase();
    const extLower = (params.extension || '').trim().replace(/^\./, '').toLowerCase();
    const results: CloudSearchResult[] = [];
    const searchedAccounts: Array<{
      accountId: string;
      displayName: string;
      providerId: StorageProviderId;
    }> = [];
    const errors: Array<{ accountId: string; displayName: string; error: string }> = [];

    for (const acc of targets) {
      searchedAccounts.push({
        accountId: acc.id,
        displayName: acc.displayName,
        providerId: acc.providerId,
      });
      try {
        const queue: Array<{ dir: string; depth: number }> = [
          { dir: standaloneNormalizePath(params.folder || ''), depth: 0 },
        ];
        while (queue.length > 0 && results.length < 200) {
          const cur = queue.shift()!;
          const res = await webDavPropfind(acc, cur.dir, '1');
          for (const item of res.items) {
            if (item.isDirectory && cur.depth < 3) {
              queue.push({ dir: item.path, depth: cur.depth + 1 });
            }
            if (qLower && !item.name.toLowerCase().includes(qLower) && !item.path.toLowerCase().includes(qLower)) {
              continue;
            }
            if (extLower && item.extension.toLowerCase() !== extLower) {
              continue;
            }
            if (params.modifiedAfter && item.modifiedAt < params.modifiedAfter) {
              continue;
            }
            results.push({
              id: `${acc.id}:${item.path}`,
              name: item.name,
              path: item.path,
              parentPath: item.parentId,
              providerId: 'cloud_webdav',
              providerName: 'WebDAV',
              accountId: acc.id,
              accountLabel: acc.displayName,
              isDirectory: item.isDirectory,
              size: item.size,
              modifiedAt: item.modifiedAt,
              extension: item.extension,
              mimeType: item.mimeType,
            });
          }
        }
      } catch (err) {
        errors.push({
          accountId: acc.id,
          displayName: acc.displayName,
          error: err instanceof Error ? err.message : 'Search failed.',
        });
      }
    }

    return { results, searchedAccounts, errors };
  },

  /* ==================== WebDAV Direct File Operations ==================== */

  async listWebDavDirectory(
    accountId: string | null,
    dirPath: string,
    showHidden = true
  ): Promise<DirectoryResponse> {
    const acc = getAccountOrThrow(accountId);
    const cleanPath = standaloneNormalizePath(dirPath);
    const res = await webDavPropfind(acc, cleanPath, '1');
    const items = showHidden ? res.items : res.items.filter((i) => !i.isHidden);
    return {
      providerId: 'cloud_webdav',
      accountId: acc.id,
      path: cleanPath,
      items,
      manualOrder: [],
      customGroups: [],
      viewConfig: {
        orderingMode: 'auto',
        autoSortField: 'name',
        autoSortDirection: 'asc',
        foldersFirstInAuto: true,
        viewMode: 'list',
        gridColumns: 4,
      },
    };
  },

  async createWebDavFolder(
    accountId: string | null,
    parentPath: string,
    name: string
  ): Promise<{ path: string }> {
    const acc = getAccountOrThrow(accountId);
    const safeName = standaloneValidateItemName(name);
    const target = standaloneJoinPath(parentPath, safeName);
    await webDavMkcol(acc, target);
    standaloneRecordOperation('copy', `Created WebDAV folder ${safeName}`, target);
    return { path: target };
  },

  async createWebDavFile(
    accountId: string | null,
    parentPath: string,
    name: string,
    content = ''
  ): Promise<{ path: string }> {
    const acc = getAccountOrThrow(accountId);
    const safeName = standaloneValidateItemName(name);
    const target = standaloneJoinPath(parentPath, safeName);
    const bytes = new TextEncoder().encode(content);
    await webDavPutBytes(acc, target, bytes, standaloneInferMimeType(safeName, false));
    standaloneRecordOperation('upload', `Created WebDAV file ${safeName}`, target, undefined, bytes.byteLength);
    return { path: target };
  },

  async uploadWebDavFiles(
    accountId: string | null,
    parentPath: string,
    files: FileList | File[]
  ): Promise<{ uploaded: string[] }> {
    const acc = getAccountOrThrow(accountId);
    const uploaded: string[] = [];
    let totalBytes = 0;
    for (const file of Array.from(files)) {
      const safeName = standaloneValidateItemName(file.name);
      const target = standaloneJoinPath(parentPath, safeName);
      // Stream File directly via Fetch body without duplicating into an in-memory ArrayBuffer
      await webDavPutBytes(acc, target, file, file.type || standaloneInferMimeType(safeName, false));
      uploaded.push(target);
      totalBytes += file.size;
    }
    standaloneRecordOperation(
      'upload',
      `Uploaded ${uploaded.length} file(s) to ${acc.displayName}`,
      standaloneNormalizePath(parentPath),
      undefined,
      totalBytes
    );
    return { uploaded };
  },

  async renameWebDavItem(
    accountId: string | null,
    itemPath: string,
    newName: string
  ): Promise<{ path: string }> {
    const acc = getAccountOrThrow(accountId);
    const safeName = standaloneValidateItemName(newName);
    const oldPath = standaloneNormalizePath(itemPath);
    const newPath = standaloneJoinPath(standaloneGetParentPath(oldPath), safeName);
    await webDavMove(acc, oldPath, newPath);
    standaloneRecordOperation('rename', `Renamed WebDAV item to ${safeName}`, oldPath, newPath);
    return { path: newPath };
  },

  async deleteWebDavItems(
    accountId: string | null,
    paths: string[]
  ): Promise<{ deletedCount: number; recycledCount: number; entries: never[] }> {
    const acc = getAccountOrThrow(accountId);
    let deletedCount = 0;
    for (const p of paths) {
      await webDavDelete(acc, standaloneNormalizePath(p));
      deletedCount += 1;
    }
    standaloneRecordOperation('delete', `Deleted ${deletedCount} WebDAV item(s)`, paths[0] || '');
    return { deletedCount, recycledCount: 0, entries: [] };
  },

  async readWebDavText(accountId: string | null, itemPath: string) {
    const acc = getAccountOrThrow(accountId);
    const clean = standaloneNormalizePath(itemPath);
    const { bytes } = await webDavGetBytes(acc, clean);
    const content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return {
      path: clean,
      name: standaloneGetBaseName(clean),
      size: bytes.byteLength,
      modifiedAt: Date.now(),
      encoding: 'UTF-8',
      lineEnding: content.includes('\r\n') ? 'CRLF' : 'LF',
      readOnly: false,
      content,
    };
  },

  async saveWebDavText(accountId: string | null, itemPath: string, content: string) {
    const acc = getAccountOrThrow(accountId);
    const clean = standaloneNormalizePath(itemPath);
    const bytes = new TextEncoder().encode(content);
    await webDavPutBytes(acc, clean, bytes, standaloneInferMimeType(clean, false));
    return { path: clean, size: bytes.byteLength, modifiedAt: Date.now() };
  },

  async readWebDavRaw(accountId: string | null, itemPath: string) {
    const acc = getAccountOrThrow(accountId);
    const clean = standaloneNormalizePath(itemPath);
    const { bytes } = await webDavGetBytes(acc, clean);
    return {
      base64: standaloneBytesToBase64(bytes),
      mimeType: standaloneInferMimeType(clean, false),
    };
  },

  async transferCloudFiles(payload: {
    action: 'copy' | 'move';
    sourceProviderId: StorageProviderId;
    sourceAccountId: string | null;
    sourcePaths: string[];
    destProviderId: StorageProviderId;
    destAccountId: string | null;
    destDir: string;
    conflictPolicy?: 'rename' | 'overwrite' | 'skip';
  }): Promise<{
    operationId: string;
    transferred: Array<{ sourcePath: string; destPath: string; bytes: number }>;
    skipped: string[];
    failed: Array<{ sourcePath: string; error: string }>;
    totalBytes: number;
  }> {
    const operationId = makeCloudId('xfer');
    const transferred: Array<{ sourcePath: string; destPath: string; bytes: number }> = [];
    const skipped: string[] = [];
    const failed: Array<{ sourcePath: string; error: string }> = [];
    let totalBytes = 0;

    const srcAcc = payload.sourceProviderId === 'cloud_webdav' ? getAccountOrThrow(payload.sourceAccountId) : null;
    const dstAcc = payload.destProviderId === 'cloud_webdav' ? getAccountOrThrow(payload.destAccountId) : null;
    const policy = payload.conflictPolicy || 'rename';

    for (const rawSrc of payload.sourcePaths) {
      const src = standaloneNormalizePath(rawSrc);
      const name = standaloneGetBaseName(src);
      let destPath = standaloneJoinPath(payload.destDir, name);
      try {
        const bytes =
          payload.sourceProviderId === 'cloud_webdav' && srcAcc
            ? (await webDavGetBytes(srcAcc, src)).bytes
            : await standaloneReadBytes(src);

        if (payload.destProviderId === 'cloud_webdav' && dstAcc) {
          await webDavPutBytes(dstAcc, destPath, bytes, standaloneInferMimeType(name, false));
        } else {
          if (await standalonePathExists(destPath)) {
            if (policy === 'skip') {
              skipped.push(src);
              continue;
            }
            if (policy === 'rename') {
              const dot = name.lastIndexOf('.');
              const base = dot > 0 ? name.slice(0, dot) : name;
              const ext = dot > 0 ? name.slice(dot) : '';
              let i = 1;
              while (await standalonePathExists(destPath)) {
                destPath = standaloneJoinPath(payload.destDir, `${base} (${i++})${ext}`);
              }
            }
          }
          await writeLocalFileStagedVerified(destPath, bytes);
        }

        if (payload.action === 'move') {
          if (payload.sourceProviderId === 'cloud_webdav' && srcAcc) {
            await webDavDelete(srcAcc, src);
          } else {
            await standaloneDeletePath(src, false);
          }
        }

        transferred.push({ sourcePath: src, destPath, bytes: bytes.byteLength });
        totalBytes += bytes.byteLength;
      } catch (err) {
        failed.push({
          sourcePath: src,
          error: err instanceof Error ? err.message : 'Transfer failed.',
        });
      }
    }

    standaloneRecordOperation(
      payload.action,
      `${payload.action === 'move' ? 'Moved' : 'Copied'} ${transferred.length} cloud file(s)`,
      payload.sourcePaths[0] || '',
      payload.destDir,
      totalBytes
    );
    return { operationId, transferred, skipped, failed, totalBytes };
  },

  /* ==================== Sync Pairs ==================== */

  async getSyncPairs(): Promise<{ pairs: SyncPair[]; history: SyncHistoryEntry[] }> {
    const state = loadCloudState();
    return { pairs: state.syncPairs, history: state.syncHistory };
  },

  async createSyncPair(payload: {
    name: string;
    localPath: string;
    remoteProviderId: StorageProviderId;
    remoteAccountId: string;
    remotePath: string;
    direction: 'upload' | 'download' | 'two_way';
    conflictPolicy: 'keep_local' | 'keep_remote' | 'keep_both' | 'review';
    scheduleMinutes: number;
  }): Promise<{ pair: SyncPair }> {
    const name = (payload.name || '').trim();
    if (!name) throw new Error('Sync pair name is required.');
    const state = loadCloudState();
    const pair: SyncPair = {
      id: makeCloudId('sync'),
      name,
      localPath: standaloneNormalizePath(payload.localPath),
      remoteProviderId: payload.remoteProviderId,
      remoteAccountId: payload.remoteAccountId,
      remotePath: standaloneNormalizePath(payload.remotePath),
      direction: payload.direction,
      conflictPolicy: payload.conflictPolicy,
      scheduleMinutes: Math.max(5, Number(payload.scheduleMinutes) || 60),
      paused: false,
      lastRunAt: null,
      lastStatus: 'Never run',
      createdAt: Date.now(),
    };
    state.syncPairs.unshift(pair);
    saveCloudState(state);
    return { pair };
  },

  async togglePauseSyncPair(id: string, paused: boolean): Promise<{ pair: SyncPair }> {
    const state = loadCloudState();
    const pair = state.syncPairs.find((p) => p.id === id);
    if (!pair) throw new Error('Sync pair not found.');
    pair.paused = Boolean(paused);
    saveCloudState(state);
    return { pair };
  },

  async runSyncPair(
    id: string,
    options?: { signal?: AbortSignal }
  ): Promise<{
    history: SyncHistoryEntry;
    conflicts: SyncConflictItem[];
    fileResults: SyncFileStatusRecord[];
  }> {
    const state = loadCloudState();
    const pair = state.syncPairs.find((p) => p.id === id);
    if (!pair) throw new Error('Sync pair not found.');
    const acc = getAccountOrThrow(pair.remoteAccountId);

    const startedAt = Date.now();
    let uploadedCount = 0;
    let downloadedCount = 0;
    const conflicts: SyncConflictItem[] = [];
    const fileResults: SyncFileStatusRecord[] = [];

    await standaloneMkdir(pair.localPath);
    const localEntries = await standaloneListDirEntries(pair.localPath, false);

    // Phase 3 Data-Integrity Rule:
    // ONLY a confirmed HTTP 404 is treated as a missing remote directory.
    // Auth (401/403), 5xx, timeout, malformed XML, or incomplete listing MUST abort
    // immediately without ever treating the folder as empty or overwriting remote files.
    let remoteRes: {
      status: number;
      items: StorageItem[];
      etagsByPath: Record<string, string>;
      quotaUsedBytes: number | null;
      quotaAvailableBytes: number | null;
    };
    try {
      remoteRes = await webDavPropfind(acc, pair.remotePath, '1', options?.signal);
    } catch (err) {
      if (err instanceof WebDavRequestError && err.code === 'NOT_FOUND' && err.status === 404) {
        if (pair.direction === 'upload' || pair.direction === 'two_way') {
          await webDavMkcol(acc, pair.remotePath);
        }
        remoteRes = {
          status: 404,
          items: [],
          etagsByPath: {},
          quotaUsedBytes: null,
          quotaAvailableBytes: null,
        };
      } else {
        const reason = err instanceof Error ? err.message : 'Remote WebDAV listing failed.';
        const failedHistory: SyncHistoryEntry = {
          id: makeCloudId('sh'),
          syncPairId: pair.id,
          syncPairName: pair.name,
          startedAt,
          completedAt: Date.now(),
          uploadedCount: 0,
          downloadedCount: 0,
          conflictCount: 0,
          status: 'failed',
          summary: `Sync aborted safely without overwriting files: ${reason}`,
        };
        pair.lastRunAt = failedHistory.completedAt;
        pair.lastStatus = failedHistory.summary;
        state.syncHistory = [failedHistory, ...state.syncHistory].slice(0, 50);
        saveCloudState(state);
        return { history: failedHistory, conflicts: [], fileResults: [] };
      }
    }

    const pairBaseline: Record<string, WebDavSyncBaselineEntry> = {
      ...(state.syncBaselines[pair.id] || {}),
    };
    const persistBaselineCheckpoint = () => {
      state.syncBaselines[pair.id] = { ...pairBaseline };
      saveCloudState(state);
    };

    const CONFLICT_ARTIFACT_PATTERN = /_remote_conflict_\d+(?:\.[^.]+)?$/i;
    const localFiles = new Map(
      localEntries
        .filter((e) => !e.isDirectory && !CONFLICT_ARTIFACT_PATTERN.test(e.name))
        .map((e) => [e.name, e])
    );
    const remoteFiles = new Map(remoteRes.items.filter((e) => !e.isDirectory).map((e) => [e.name, e]));
    const allNames = Array.from(new Set([...localFiles.keys(), ...remoteFiles.keys()])).sort();

    for (const fileName of allNames) {
      if (options?.signal?.aborted) {
        persistBaselineCheckpoint();
        throw new WebDavRequestError('ABORTED', 0, 'Sync cancelled by user.');
      }

      const loc = localFiles.get(fileName);
      const rem = remoteFiles.get(fileName);
      const localFilePath = standaloneJoinPath(pair.localPath, fileName);
      const remoteFilePath = standaloneJoinPath(pair.remotePath, fileName);
      const remoteEtag = rem ? remoteRes.etagsByPath[rem.path] || '' : '';
      const base = pairBaseline[fileName];

      if (loc && !rem) {
        if (pair.direction === 'upload' || pair.direction === 'two_way') {
          const bytes = await standaloneReadBytes(loc.path);
          const localSha = await computeBytesSha256Hex(bytes);
          try {
            const putRes = await webDavPutBytes(
              acc,
              remoteFilePath,
              bytes,
              standaloneInferMimeType(fileName, false),
              { ifNoneMatch: '*', signal: options?.signal }
            );
            uploadedCount += 1;
            pairBaseline[fileName] = {
              localSha256: localSha,
              localSize: bytes.byteLength,
              localModifiedAt: loc.modifiedAt,
              remoteEtag: putRes.etag,
              remoteSize: bytes.byteLength,
              remoteModifiedAt: Date.now(),
              verifiedAt: Date.now(),
            };
            persistBaselineCheckpoint();
            fileResults.push({
              relativePath: fileName,
              action: 'uploaded',
              verified: true,
              detail: 'Uploaded new local file with If-None-Match protection.',
            });
          } catch (putErr) {
            if (putErr instanceof WebDavRequestError && putErr.code === 'PRECONDITION_FAILED') {
              conflicts.push({
                relativePath: fileName,
                localSize: loc.size,
                localModifiedAt: loc.modifiedAt,
                remoteSize: 0,
                remoteModifiedAt: Date.now(),
                reason: 'Remote file appeared concurrently (HTTP 412 Precondition Failed); upload aborted to preserve remote version.',
              });
              fileResults.push({
                relativePath: fileName,
                action: 'conflict',
                verified: false,
                detail: 'Concurrent remote creation detected (HTTP 412).',
              });
            } else {
              throw putErr;
            }
          }
        } else {
          fileResults.push({
            relativePath: fileName,
            action: 'skipped',
            verified: true,
            detail: 'Skipped local-only file in download-only mode.',
          });
        }
        continue;
      }

      if (!loc && rem) {
        if (pair.direction === 'download' || pair.direction === 'two_way') {
          const dl = await webDavGetBytes(acc, rem.path, options?.signal);
          const sha = await writeLocalFileStagedVerified(localFilePath, dl.bytes);
          downloadedCount += 1;
          pairBaseline[fileName] = {
            localSha256: sha,
            localSize: dl.bytes.byteLength,
            localModifiedAt: Date.now(),
            remoteEtag: dl.etag || remoteEtag,
            remoteSize: dl.bytes.byteLength,
            remoteModifiedAt: rem.modifiedAt,
            verifiedAt: Date.now(),
          };
          persistBaselineCheckpoint();
          fileResults.push({
            relativePath: fileName,
            action: 'downloaded',
            verified: true,
            detail: 'Downloaded and verified new remote file.',
          });
        } else {
          fileResults.push({
            relativePath: fileName,
            action: 'skipped',
            verified: true,
            detail: 'Skipped remote-only file in upload-only mode.',
          });
        }
        continue;
      }

      if (loc && rem) {
        const localBytes = await standaloneReadBytes(loc.path);
        const localSha = await computeBytesSha256Hex(localBytes);

        let localChanged = false;
        let remoteChanged = false;
        let prefetchedRemote: { bytes: Uint8Array; etag: string } | null = null;

        if (base) {
          localChanged = localSha !== base.localSha256 || loc.size !== base.localSize;
          if (base.remoteEtag && remoteEtag) {
            remoteChanged = remoteEtag !== base.remoteEtag || rem.size !== base.remoteSize;
          } else {
            // Without ETags, verify content via SHA-256 when size matches so same-size edits are NEVER missed
            if (rem.size !== base.remoteSize || Math.abs(rem.modifiedAt - base.remoteModifiedAt) > 2000) {
              remoteChanged = true;
            } else {
              prefetchedRemote = await webDavGetBytes(acc, rem.path, options?.signal);
              const remoteSha = await computeBytesSha256Hex(prefetchedRemote.bytes);
              remoteChanged = remoteSha !== base.localSha256;
            }
          }
        } else {
          // No prior baseline: NEVER assume equal file sizes mean equal contents!
          if (loc.size !== rem.size) {
            localChanged = true;
            remoteChanged = true;
          } else {
            prefetchedRemote = await webDavGetBytes(acc, rem.path, options?.signal);
            const remoteSha = await computeBytesSha256Hex(prefetchedRemote.bytes);
            if (remoteSha === localSha) {
              // Byte-for-byte identical — record verified baseline and skip
              pairBaseline[fileName] = {
                localSha256: localSha,
                localSize: localBytes.byteLength,
                localModifiedAt: loc.modifiedAt,
                remoteEtag: prefetchedRemote.etag || remoteEtag,
                remoteSize: prefetchedRemote.bytes.byteLength,
                remoteModifiedAt: rem.modifiedAt,
                verifiedAt: Date.now(),
              };
              persistBaselineCheckpoint();
              fileResults.push({
                relativePath: fileName,
                action: 'skipped',
                verified: true,
                detail: 'SHA-256 content matches remote copy.',
              });
              continue;
            }
            // Same size, DIFFERENT content!
            localChanged = true;
            remoteChanged = true;
          }
        }

        if (!localChanged && !remoteChanged) {
          fileResults.push({
            relativePath: fileName,
            action: 'skipped',
            verified: true,
            detail: 'Unchanged since verified baseline.',
          });
          continue;
        }

        if (localChanged && !remoteChanged && (pair.direction === 'upload' || pair.direction === 'two_way')) {
          try {
            const putRes = await webDavPutBytes(
              acc,
              remoteFilePath,
              localBytes,
              standaloneInferMimeType(fileName, false),
              { ifMatch: remoteEtag || undefined, signal: options?.signal }
            );
            uploadedCount += 1;
            pairBaseline[fileName] = {
              localSha256: localSha,
              localSize: localBytes.byteLength,
              localModifiedAt: loc.modifiedAt,
              remoteEtag: putRes.etag || remoteEtag,
              remoteSize: localBytes.byteLength,
              remoteModifiedAt: Date.now(),
              verifiedAt: Date.now(),
            };
            persistBaselineCheckpoint();
            fileResults.push({
              relativePath: fileName,
              action: 'uploaded',
              verified: true,
              detail: 'Uploaded locally modified file with conditional ETag guard.',
            });
            continue;
          } catch (putErr) {
            if (!(putErr instanceof WebDavRequestError && putErr.code === 'PRECONDITION_FAILED')) {
              throw putErr;
            }
            // Fall through into conflict handling if remote changed concurrently
            remoteChanged = true;
          }
        }

        if (!localChanged && remoteChanged && (pair.direction === 'download' || pair.direction === 'two_way')) {
          const dl = prefetchedRemote || (await webDavGetBytes(acc, rem.path, options?.signal));
          const remoteSha = await writeLocalFileStagedVerified(localFilePath, dl.bytes);
          downloadedCount += 1;
          pairBaseline[fileName] = {
            localSha256: remoteSha,
            localSize: dl.bytes.byteLength,
            localModifiedAt: Date.now(),
            remoteEtag: dl.etag || remoteEtag,
            remoteSize: dl.bytes.byteLength,
            remoteModifiedAt: rem.modifiedAt,
            verifiedAt: Date.now(),
          };
          persistBaselineCheckpoint();
          fileResults.push({
            relativePath: fileName,
            action: 'downloaded',
            verified: true,
            detail: 'Downloaded remotely modified file.',
          });
          continue;
        }

        // Genuine conflict (both modified or content diverged without baseline)
        if (pair.conflictPolicy === 'keep_local' && (pair.direction === 'upload' || pair.direction === 'two_way')) {
          const putRes = await webDavPutBytes(
            acc,
            remoteFilePath,
            localBytes,
            standaloneInferMimeType(fileName, false),
            { ifMatch: remoteEtag || undefined, signal: options?.signal }
          );
          uploadedCount += 1;
          pairBaseline[fileName] = {
            localSha256: localSha,
            localSize: localBytes.byteLength,
            localModifiedAt: loc.modifiedAt,
            remoteEtag: putRes.etag || remoteEtag,
            remoteSize: localBytes.byteLength,
            remoteModifiedAt: Date.now(),
            verifiedAt: Date.now(),
          };
          persistBaselineCheckpoint();
          fileResults.push({
            relativePath: fileName,
            action: 'uploaded',
            verified: true,
            detail: 'Conflict resolved using keep_local policy.',
          });
        } else if (pair.conflictPolicy === 'keep_remote' && (pair.direction === 'download' || pair.direction === 'two_way')) {
          const dl = prefetchedRemote || (await webDavGetBytes(acc, rem.path, options?.signal));
          const remoteSha = await writeLocalFileStagedVerified(localFilePath, dl.bytes);
          downloadedCount += 1;
          pairBaseline[fileName] = {
            localSha256: remoteSha,
            localSize: dl.bytes.byteLength,
            localModifiedAt: Date.now(),
            remoteEtag: dl.etag || remoteEtag,
            remoteSize: dl.bytes.byteLength,
            remoteModifiedAt: rem.modifiedAt,
            verifiedAt: Date.now(),
          };
          persistBaselineCheckpoint();
          fileResults.push({
            relativePath: fileName,
            action: 'downloaded',
            verified: true,
            detail: 'Conflict resolved using keep_remote policy.',
          });
        } else if (pair.conflictPolicy === 'keep_both') {
          const dl = prefetchedRemote || (await webDavGetBytes(acc, rem.path, options?.signal));
          const dot = fileName.lastIndexOf('.');
          const baseName = dot > 0 ? fileName.slice(0, dot) : fileName;
          const ext = dot > 0 ? fileName.slice(dot) : '';
          await writeLocalFileStagedVerified(
            standaloneJoinPath(pair.localPath, `${baseName}_remote_conflict_${Date.now()}${ext}`),
            dl.bytes
          );
          downloadedCount += 1;
          pairBaseline[fileName] = {
            localSha256: localSha,
            localSize: localBytes.byteLength,
            localModifiedAt: loc.modifiedAt,
            remoteEtag: dl.etag || remoteEtag,
            remoteSize: dl.bytes.byteLength,
            remoteModifiedAt: rem.modifiedAt,
            verifiedAt: Date.now(),
          };
          persistBaselineCheckpoint();
          conflicts.push({
            relativePath: fileName,
            localSize: loc.size,
            localModifiedAt: loc.modifiedAt,
            remoteSize: rem.size,
            remoteModifiedAt: rem.modifiedAt,
            reason:
              loc.size === rem.size
                ? 'Same-size files have different SHA-256 content; preserved both versions.'
                : 'Local and remote versions diverged; preserved both versions.',
          });
          fileResults.push({
            relativePath: fileName,
            action: 'conflict',
            verified: true,
            detail: 'Preserved both local and remote versions.',
          });
        } else {
          // Explicit 'ask' or unsupported direction: preserve BOTH sides without overwriting
          conflicts.push({
            relativePath: fileName,
            localSize: loc.size,
            localModifiedAt: loc.modifiedAt,
            remoteSize: rem.size,
            remoteModifiedAt: rem.modifiedAt,
            reason:
              loc.size === rem.size
                ? 'Same-size files have different SHA-256 content between local and remote WebDAV folder.'
                : 'File content differs between local folder and remote WebDAV folder.',
          });
          fileResults.push({
            relativePath: fileName,
            action: 'conflict',
            verified: true,
            detail: 'Conflict recorded without overwriting either version.',
          });
        }
      }
    }

    const completedAt = Date.now();
    const status: SyncHistoryEntry['status'] = conflicts.length > 0 ? 'conflicts' : 'completed';
    const history: SyncHistoryEntry = {
      id: makeCloudId('sh'),
      syncPairId: pair.id,
      syncPairName: pair.name,
      startedAt,
      completedAt,
      uploadedCount,
      downloadedCount,
      conflictCount: conflicts.length,
      status,
      summary: `Uploaded ${uploadedCount}, downloaded ${downloadedCount}${conflicts.length > 0 ? `, ${conflicts.length} conflict(s)` : ''}.`,
    };

    pair.lastRunAt = completedAt;
    pair.lastStatus = history.summary;
    state.syncHistory = [history, ...state.syncHistory].slice(0, 50);
    state.syncBaselines[pair.id] = pairBaseline;
    saveCloudState(state);
    standaloneRecordOperation('sync', `Synced ${pair.name}`, pair.localPath, pair.remotePath);
    return { history, conflicts, fileResults };
  },

  async deleteSyncPair(id: string): Promise<{ ok: boolean }> {
    const state = loadCloudState();
    state.syncPairs = state.syncPairs.filter((p) => p.id !== id);
    delete state.syncBaselines[id];
    saveCloudState(state);
    return { ok: true };
  },

  /* ==================== Offline Cache ==================== */

  async getOfflineCache(): Promise<{ entries: OfflineCacheEntry[]; totalBytes: number }> {
    const state = loadCloudState();
    const entries: OfflineCacheEntry[] = state.offlineCache.map(({ localCachePath: _unused, ...rest }) => rest);
    const totalBytes = entries.reduce((sum, e) => sum + (e.size || 0), 0);
    return { entries, totalBytes };
  },

  async pinOfflineCache(
    providerId: StorageProviderId,
    accountId: string,
    remotePath: string
  ): Promise<{ size: number; itemName: string }> {
    const cleanRemote = standaloneNormalizePath(remotePath);
    const itemName = standaloneGetBaseName(cleanRemote) || 'cached_file';
    let bytes: Uint8Array;
    if (providerId === 'cloud_webdav') {
      const acc = getAccountOrThrow(accountId);
      const dl = await webDavGetBytes(acc, cleanRemote);
      bytes = dl.bytes;
    } else {
      bytes = await standaloneReadBytes(cleanRemote);
    }

    const id = makeCloudId('oc');
    const hashPrefix = (await standaloneSha256Hex(`${providerId}:${accountId}:${cleanRemote}`)).slice(0, 12);
    const localCachePath = standaloneJoinPath(OFFLINE_CACHE_DIR, `${hashPrefix}_${itemName}`);
    await standaloneWriteBytes(localCachePath, bytes);

    const state = loadCloudState();
    state.offlineCache = state.offlineCache.filter(
      (e) => !(e.storageProviderId === providerId && e.accountId === accountId && e.remotePath === cleanRemote)
    );
    state.offlineCache.unshift({
      id,
      storageProviderId: providerId,
      accountId,
      remotePath: cleanRemote,
      itemName,
      size: bytes.byteLength,
      cachedAt: Date.now(),
      syncState: 'offline_cached',
      localCachePath,
    });
    saveCloudState(state);
    return { size: bytes.byteLength, itemName };
  },

  async clearOfflineCache(): Promise<{ ok: boolean }> {
    const state = loadCloudState();
    const { standaloneDeletePath } = await import('./standaloneStorage');
    for (const entry of state.offlineCache) {
      if (entry.localCachePath) {
        await standaloneDeletePath(entry.localCachePath, false).catch(() => {});
      }
    }
    state.offlineCache = [];
    saveCloudState(state);
    return { ok: true };
  },

  async getOfflineCacheTotalBytes(): Promise<number> {
    const state = loadCloudState();
    return state.offlineCache.reduce((sum, e) => sum + (e.size || 0), 0);
  },

  resetCloudStateForTests(): void {
    runtimePasswordStore.clear();
    saveCloudState({ accounts: [], syncPairs: [], syncHistory: [], offlineCache: [], syncBaselines: {} });
  },
};
