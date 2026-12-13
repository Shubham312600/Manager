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

interface StandaloneCloudAccountRecord extends CloudAccount {
  username?: string;
}

interface StandaloneCloudPersistedState {
  accounts: StandaloneCloudAccountRecord[];
  syncPairs: SyncPair[];
  syncHistory: SyncHistoryEntry[];
  offlineCache: Array<OfflineCacheEntry & { localCachePath: string }>;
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
    return { accounts: [], syncPairs: [], syncHistory: [], offlineCache: [] };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StandaloneCloudPersistedState>;
    return {
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      syncPairs: Array.isArray(parsed.syncPairs) ? parsed.syncPairs : [],
      syncHistory: Array.isArray(parsed.syncHistory) ? parsed.syncHistory : [],
      offlineCache: Array.isArray(parsed.offlineCache) ? parsed.offlineCache : [],
    };
  } catch {
    return { accounts: [], syncPairs: [], syncHistory: [], offlineCache: [] };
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
  quotaUsedBytes: number | null;
  quotaAvailableBytes: number | null;
} {
  const base = new URL(baseEndpointUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  const cleanReqDir = standaloneNormalizePath(requestedDirRel);
  const selfFullPath = cleanReqDir ? `${basePath}/${cleanReqDir}` : basePath;

  const responseRegex = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi;
  const items: StorageItem[] = [];
  let quotaUsedBytes: number | null = null;
  let quotaAvailableBytes: number | null = null;

  let match: RegExpExecArray | null;
  while ((match = responseRegex.exec(xml)) !== null) {
    const block = match[1];
    const hrefRaw = extractXmlTag(block, 'href');
    if (!hrefRaw) continue;

    // Extract quota if present on the directory response
    const usedRaw = extractXmlTag(block, 'quota-used-bytes');
    const availRaw = extractXmlTag(block, 'quota-available-bytes');
    if (usedRaw && /^\d+$/.test(usedRaw) && quotaUsedBytes === null) {
      quotaUsedBytes = Number(usedRaw);
    }
    if (availRaw && /^\d+$/.test(availRaw) && quotaAvailableBytes === null) {
      quotaAvailableBytes = Number(availRaw);
    }

    let pathname = hrefRaw;
    if (/^https?:\/\//i.test(hrefRaw)) {
      try {
        pathname = new URL(hrefRaw).pathname;
      } catch {
        pathname = hrefRaw;
      }
    }
    const decodedPathname = pathname
      .split('/')
      .map((s) => safeDecodeURIComponent(s))
      .join('/')
      .replace(/\/+$/, '');

    if (decodedPathname === selfFullPath.replace(/\/+$/, '')) {
      continue;
    }

    let relPath = decodedPathname;
    if (basePath && relPath.startsWith(basePath)) {
      relPath = relPath.slice(basePath.length);
    }
    relPath = standaloneNormalizePath(relPath);
    if (!relPath || relPath === cleanReqDir) continue;

    const isCollection = /<(?:[a-zA-Z0-9_-]+:)?collection\b[^>]*\/?>/i.test(block);
    const lenStr = extractXmlTag(block, 'getcontentlength');
    const lastModStr = extractXmlTag(block, 'getlastmodified');
    const contentType = extractXmlTag(block, 'getcontenttype');
    const name = standaloneGetBaseName(relPath);
    const modifiedAt = lastModStr ? Date.parse(lastModStr) || Date.now() : Date.now();
    const size = !isCollection && lenStr && /^\d+$/.test(lenStr) ? Number(lenStr) : 0;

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

  return { items, quotaUsedBytes, quotaAvailableBytes };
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

async function webDavPropfind(
  account: StandaloneCloudAccountRecord,
  relPath: string,
  depth: '0' | '1' = '1'
): Promise<{
  status: number;
  items: StorageItem[];
  quotaUsedBytes: number | null;
  quotaAvailableBytes: number | null;
}> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, true);
  const propfindBody =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<D:propfind xmlns:D="DAV:"><D:prop>' +
    '<D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getcontenttype/>' +
    '<D:quota-used-bytes/><D:quota-available-bytes/>' +
    '</D:prop></D:propfind>';

  const res = await fetch(url, {
    method: 'PROPFIND',
    headers: {
      ...buildAuthHeadersForAccount(account),
      Depth: depth,
      'Content-Type': 'application/xml; charset=utf-8',
    },
    body: propfindBody,
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `WebDAV authentication failed (HTTP ${res.status}). Re-enter credentials for "${account.displayName}".`
    );
  }
  if (!res.ok && res.status !== 207) {
    throw new Error(`WebDAV server responded with HTTP ${res.status} for "${relPath || '/'}".`);
  }

  const xml = await res.text();
  const parsed = parseWebDavMultiStatusXml(xml, account.endpointUrl!, relPath, account.id);
  return { status: res.status, ...parsed };
}

async function webDavGetBytes(account: StandaloneCloudAccountRecord, relPath: string): Promise<Uint8Array> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, false);
  const res = await fetch(url, {
    method: 'GET',
    headers: buildAuthHeadersForAccount(account),
  });
  if (!res.ok) {
    throw new Error(`Failed to download "${relPath}" from WebDAV (HTTP ${res.status}).`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function webDavPutBytes(
  account: StandaloneCloudAccountRecord,
  relPath: string,
  bytes: Uint8Array,
  contentType = 'application/octet-stream'
): Promise<void> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, false);
  const bodyCopy = new Uint8Array(bytes.byteLength);
  bodyCopy.set(bytes);
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      ...buildAuthHeadersForAccount(account),
      'Content-Type': contentType,
    },
    body: bodyCopy,
  });
  if (!res.ok && res.status !== 201 && res.status !== 204) {
    throw new Error(`Failed to upload "${relPath}" to WebDAV (HTTP ${res.status}).`);
  }
}

async function webDavMkcol(account: StandaloneCloudAccountRecord, relPath: string): Promise<void> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, true);
  const res = await fetch(url, {
    method: 'MKCOL',
    headers: buildAuthHeadersForAccount(account),
  });
  if (!res.ok && res.status !== 201 && res.status !== 405) {
    throw new Error(`Failed to create WebDAV folder "${relPath}" (HTTP ${res.status}).`);
  }
}

async function webDavDelete(account: StandaloneCloudAccountRecord, relPath: string): Promise<void> {
  const url = buildWebDavUrl(account.endpointUrl!, relPath, false);
  const res = await fetch(url, {
    method: 'DELETE',
    headers: buildAuthHeadersForAccount(account),
  });
  if (!res.ok && res.status !== 204 && res.status !== 404) {
    throw new Error(`Failed to delete "${relPath}" on WebDAV (HTTP ${res.status}).`);
  }
}

async function webDavMove(
  account: StandaloneCloudAccountRecord,
  fromRel: string,
  toRel: string
): Promise<void> {
  const fromUrl = buildWebDavUrl(account.endpointUrl!, fromRel, false);
  const destUrl = buildWebDavUrl(account.endpointUrl!, toRel, false);
  const res = await fetch(fromUrl, {
    method: 'MOVE',
    headers: {
      ...buildAuthHeadersForAccount(account),
      Destination: destUrl,
      Overwrite: 'F',
    },
  });
  if (!res.ok && res.status !== 201 && res.status !== 204) {
    throw new Error(`Failed to rename/move "${fromRel}" on WebDAV (HTTP ${res.status}).`);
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
      const bytes = new Uint8Array(await file.arrayBuffer());
      await webDavPutBytes(acc, target, bytes, file.type || standaloneInferMimeType(safeName, false));
      uploaded.push(target);
      totalBytes += bytes.byteLength;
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
    const bytes = await webDavGetBytes(acc, clean);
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
    const bytes = await webDavGetBytes(acc, clean);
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
            ? await webDavGetBytes(srcAcc, src)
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
          await standaloneWriteBytes(destPath, bytes);
        }

        if (payload.action === 'move') {
          if (payload.sourceProviderId === 'cloud_webdav' && srcAcc) {
            await webDavDelete(srcAcc, src);
          } else {
            const { standaloneDeletePath } = await import('./standaloneStorage');
            await standaloneDeletePath(src);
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

  async runSyncPair(id: string): Promise<{ history: SyncHistoryEntry; conflicts: SyncConflictItem[] }> {
    const state = loadCloudState();
    const pair = state.syncPairs.find((p) => p.id === id);
    if (!pair) throw new Error('Sync pair not found.');
    const acc = getAccountOrThrow(pair.remoteAccountId);

    const startedAt = Date.now();
    let uploadedCount = 0;
    let downloadedCount = 0;
    const conflicts: SyncConflictItem[] = [];

    await standaloneMkdir(pair.localPath);
    const [localEntries, remoteRes] = await Promise.all([
      standaloneListDirEntries(pair.localPath, false),
      webDavPropfind(acc, pair.remotePath, '1').catch(async () => {
        await webDavMkcol(acc, pair.remotePath).catch(() => {});
        return { status: 207, items: [] as StorageItem[], quotaUsedBytes: null, quotaAvailableBytes: null };
      }),
    ]);

    const localFiles = new Map(localEntries.filter((e) => !e.isDirectory).map((e) => [e.name, e]));
    const remoteFiles = new Map(remoteRes.items.filter((e) => !e.isDirectory).map((e) => [e.name, e]));
    const allNames = new Set([...localFiles.keys(), ...remoteFiles.keys()]);

    for (const fileName of allNames) {
      const loc = localFiles.get(fileName);
      const rem = remoteFiles.get(fileName);
      const localFilePath = standaloneJoinPath(pair.localPath, fileName);
      const remoteFilePath = standaloneJoinPath(pair.remotePath, fileName);

      if (loc && !rem) {
        if (pair.direction === 'upload' || pair.direction === 'two_way') {
          const bytes = await standaloneReadBytes(loc.path);
          await webDavPutBytes(acc, remoteFilePath, bytes, standaloneInferMimeType(fileName, false));
          uploadedCount += 1;
        }
      } else if (!loc && rem) {
        if (pair.direction === 'download' || pair.direction === 'two_way') {
          const bytes = await webDavGetBytes(acc, rem.path);
          await standaloneWriteBytes(localFilePath, bytes);
          downloadedCount += 1;
        }
      } else if (loc && rem && loc.size !== rem.size) {
        if (pair.conflictPolicy === 'keep_local') {
          const bytes = await standaloneReadBytes(loc.path);
          await webDavPutBytes(acc, remoteFilePath, bytes, standaloneInferMimeType(fileName, false));
          uploadedCount += 1;
        } else if (pair.conflictPolicy === 'keep_remote') {
          const bytes = await webDavGetBytes(acc, rem.path);
          await standaloneWriteBytes(localFilePath, bytes);
          downloadedCount += 1;
        } else if (pair.conflictPolicy === 'keep_both') {
          const bytes = await webDavGetBytes(acc, rem.path);
          const dot = fileName.lastIndexOf('.');
          const base = dot > 0 ? fileName.slice(0, dot) : fileName;
          const ext = dot > 0 ? fileName.slice(dot) : '';
          await standaloneWriteBytes(
            standaloneJoinPath(pair.localPath, `${base}_remote_${Date.now()}${ext}`),
            bytes
          );
          downloadedCount += 1;
        } else {
          conflicts.push({
            relativePath: fileName,
            localSize: loc.size,
            localModifiedAt: loc.modifiedAt,
            remoteSize: rem.size,
            remoteModifiedAt: rem.modifiedAt,
            reason: 'File size differs between local folder and remote WebDAV folder.',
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
    saveCloudState(state);
    standaloneRecordOperation('sync', `Synced ${pair.name}`, pair.localPath, pair.remotePath);
    return { history, conflicts };
  },

  async deleteSyncPair(id: string): Promise<{ ok: boolean }> {
    const state = loadCloudState();
    state.syncPairs = state.syncPairs.filter((p) => p.id !== id);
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
      bytes = await webDavGetBytes(acc, cleanRemote);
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
    saveCloudState({ accounts: [], syncPairs: [], syncHistory: [], offlineCache: [] });
  },
};
