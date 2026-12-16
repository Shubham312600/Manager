import { Capacitor } from '@capacitor/core';
import type {
  AppAssociationMode,
  AppAssociationRecord,
  ArchiveEntry,
  BackupRecord,
  BackupRecoveryState,
  BackupRestorePreview,
  BackupVerificationReport,
  BookmarkEntry,
  CloudAccount,
  CloudQuotaEntry,
  CloudSearchResult,
  CustomGroup,
  DeviceDiagnosticsReport,
  DuplicateScanReport,
  FavoriteEntry,
  FileCompareResult,
  FileSafetyReport,
  FolderViewConfig,
  IntegrityManifestVerificationReport,
  LanShareStatus,
  ManualOrderRecord,
  NetworkDiagnosticsReport,
  OfflineCacheEntry,
  OperationItemOutcome,
  OperationRecord,
  RecycleBinEntry,
  SmartSaveMode,
  SmartSaveResult,
  StorageAnalysisReport,
  StorageItem,
  StorageLocation,
  StorageProviderId,
  SyncConflictItem,
  SyncHistoryEntry,
  SyncPair,
  UserPreferences,
} from '../types/fileManager';
import {
  formatBackendConnectionError,
  getBackendTargetDescription,
  resolveRuntimeConfig,
} from './runtimeConfig';
import { standaloneApi, standaloneBase64ToBytes } from './standaloneStorage';
import { standaloneCloudApi } from './standaloneCloudEngine';
import { standaloneToolsApi } from './standaloneToolsEngine';
import { analyzeFileSafetyBuffer } from './fileSafetyEngine';
import {
  formatJsonIntegrityManifest,
  formatSha256SumsManifest,
  getAlgorithmSecurityWarning,
  parseIntegrityManifest,
} from './checksumManifestEngine';
import { parseHexSearchQuery, searchBytesInBuffer } from './textCodeToolsEngine';
import { getNativeDeviceDiagnostics } from './capacitorNative';

const runtimeConfig = resolveRuntimeConfig();
const API_BASE_URL = runtimeConfig.apiBaseUrl;
const useNativeDeviceStorage = runtimeConfig.useNativeDeviceStorage;

export interface BackendConnectionState {
  status: 'unknown' | 'connected' | 'unreachable';
  error: string | null;
  target: string;
  apiBaseUrl: string;
  checkedAt: number | null;
}

type BackendConnectionListener = (state: BackendConnectionState) => void;

const connectionListeners = new Set<BackendConnectionListener>();
let backendConnectionState: BackendConnectionState = {
  status: useNativeDeviceStorage ? 'connected' : 'unknown',
  error: null,
  target: getBackendTargetDescription(API_BASE_URL),
  apiBaseUrl: API_BASE_URL,
  checkedAt: null,
};

function emitConnectionState(next: BackendConnectionState): void {
  backendConnectionState = next;
  for (const listener of connectionListeners) {
    try {
      listener(next);
    } catch {
      // ignore subscriber errors
    }
  }
}

function markBackendConnected(): void {
  if (backendConnectionState.status === 'connected' && backendConnectionState.error === null) {
    return;
  }
  emitConnectionState({
    status: 'connected',
    error: null,
    target: getBackendTargetDescription(API_BASE_URL),
    apiBaseUrl: API_BASE_URL,
    checkedAt: Date.now(),
  });
}

function markBackendUnreachable(detail?: string): string {
  // In standalone Android APK mode (on-device engine), never flip the app into
  // "Local backend server is not running. Start it with 'npm run dev'".
  if (useNativeDeviceStorage) {
    markBackendConnected();
    return detail || 'On-device operation failed.';
  }
  const message = formatBackendConnectionError(detail, API_BASE_URL);
  emitConnectionState({
    status: 'unreachable',
    error: message,
    target: getBackendTargetDescription(API_BASE_URL),
    apiBaseUrl: API_BASE_URL,
    checkedAt: Date.now(),
  });
  return message;
}

export function getBackendConnectionState(): BackendConnectionState {
  return backendConnectionState;
}

export function subscribeBackendConnection(listener: BackendConnectionListener): () => void {
  connectionListeners.add(listener);
  return () => {
    connectionListeners.delete(listener);
  };
}

export class BackendUnavailableError extends Error {
  readonly target: string;
  constructor(message: string, target = getBackendTargetDescription(API_BASE_URL)) {
    super(message);
    this.name = 'BackendUnavailableError';
    this.target = target;
  }
}

export function isStandaloneMode(): boolean {
  return useNativeDeviceStorage;
}

export function resolveApiUrl(url: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

export async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.toLowerCase().includes('application/json');

  if (!isJson) {
    const detail = `Expected JSON API response but received "${contentType || 'unknown'}" (HTTP ${res.status})`;
    const message = markBackendUnreachable(detail);
    throw new BackendUnavailableError(message);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    const message = markBackendUnreachable(`Invalid JSON response (HTTP ${res.status})`);
    throw new BackendUnavailableError(message);
  }

  markBackendConnected();

  if (!res.ok) {
    const payload = (data && typeof data === 'object' ? data : {}) as { error?: string };
    const err = new Error(payload.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      payload?: unknown;
    };
    err.status = res.status;
    err.payload = data;
    throw err;
  }

  return data as T;
}

// Session bearer token held strictly in JS memory (never persisted to localStorage)
let sessionToken: string | null = null;
let sessionExpiresAt = 0;
let sessionBootstrapPromise: Promise<string | null> | null = null;

export function clearApiSessionToken(): void {
  sessionToken = null;
  sessionExpiresAt = 0;
}

export async function ensureApiSession(options?: {
  firebaseIdToken?: string;
  passcode?: string;
  forceRefresh?: boolean;
}): Promise<string | null> {
  if (
    !options?.forceRefresh &&
    !options?.firebaseIdToken &&
    !options?.passcode &&
    sessionToken &&
    Date.now() < sessionExpiresAt - 60_000
  ) {
    return sessionToken;
  }

  if (!options?.firebaseIdToken && !options?.passcode && sessionBootstrapPromise) {
    return sessionBootstrapPromise;
  }

  const promise = (async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/auth/session'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-ZManager-Client': 'web-app',
        },
        body: JSON.stringify({
          ...(options?.firebaseIdToken ? { firebaseIdToken: options.firebaseIdToken } : {}),
          ...(options?.passcode ? { passcode: options.passcode } : {}),
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        const message = markBackendUnreachable(`Auth endpoint returned non-JSON (HTTP ${res.status})`);
        throw new BackendUnavailableError(message);
      }
      markBackendConnected();
      if (!res.ok) {
        return null;
      }
      const data = (await res.json()) as { token?: string; expiresAt?: number };
      if (data.token) {
        sessionToken = data.token;
        sessionExpiresAt = data.expiresAt || Date.now() + 11 * 60 * 60 * 1000;
        return sessionToken;
      }
      return null;
    } catch (err) {
      if (err instanceof BackendUnavailableError) throw err;
      const message = markBackendUnreachable(
        err instanceof Error ? err.message : 'Network error'
      );
      throw new BackendUnavailableError(message);
    }
  })();

  if (!options?.firebaseIdToken && !options?.passcode) {
    sessionBootstrapPromise = promise;
  }
  try {
    return await promise;
  } finally {
    if (sessionBootstrapPromise === promise) {
      sessionBootstrapPromise = null;
    }
  }
}

async function buildAuthHeaders(existing?: HeadersInit, isFormData?: boolean): Promise<Headers> {
  const headers = new Headers(existing);
  if (!isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Authorization')) {
    const token = await ensureApiSession();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }
  return headers;
}

async function request<T>(url: string, options?: RequestInit, retryAuth = true): Promise<T> {
  let res: Response;
  try {
    const isFormData = options?.body instanceof FormData;
    const headers = await buildAuthHeaders(options?.headers, isFormData);
    res = await fetch(resolveApiUrl(url), {
      credentials: 'same-origin',
      ...options,
      headers,
    });
  } catch (networkErr) {
    if (networkErr instanceof BackendUnavailableError) throw networkErr;
    const message = markBackendUnreachable(
      networkErr instanceof Error ? networkErr.message : 'Network error'
    );
    throw new BackendUnavailableError(message);
  }

  if (res.status === 401 && retryAuth) {
    clearApiSessionToken();
    const refreshed = await ensureApiSession({ forceRefresh: true });
    if (refreshed) {
      return request<T>(url, options, false);
    }
  }

  return parseJsonResponse<T>(res);
}

async function withFallback<T>(remote: () => Promise<T>, local: () => Promise<T>): Promise<T> {
  // Only use native Android device storage when packaged inside Capacitor without a remote API URL.
  // In web / local development, NEVER silently fall back to browser mock storage; always surface
  // a clear BackendUnavailableError if the local backend is not running.
  if (useNativeDeviceStorage) {
    return local();
  }
  return remote();
}

export interface OverviewResponse {
  locations: StorageLocation[];
  recentFiles: StorageItem[];
  favorites: FavoriteEntry[];
  bookmarks: BookmarkEntry[];
  cloudAccounts: CloudAccount[];
  operations: OperationRecord[];
  recycleBinCount: number;
  preferences: UserPreferences;
  analysis: StorageAnalysisReport;
}

export interface DirectoryResponse {
  providerId: StorageProviderId;
  accountId: string | null;
  path: string;
  items: StorageItem[];
  manualOrder: ManualOrderRecord[];
  customGroups: CustomGroup[];
  viewConfig: FolderViewConfig;
}

export interface CloudProviderCatalogItem {
  providerId: StorageProviderId;
  name: string;
  authType: 'oauth_pkce' | 'webdav' | 'server_credentials' | 's3_keys';
  encryptedByDefault: boolean;
  backgroundSyncSupported?: boolean;
  warning?: string;
  runtimeSupport: 'live_http' | 'requires_provider_oauth_credentials' | 'unsupported';
  description: string;
}

export interface ItemPropertiesResponse {
  name: string;
  path: string;
  parentPath: string;
  storageProviderId: StorageProviderId;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  createdAt: number;
  mimeType: string;
  sha256: string | null;
  permissions: string;
  symbolicMode: string;
  ownerUid: number;
  ownerName: string;
  groupGid: number;
  groupName: string;
  fileCount: number;
  folderCount: number;
}

export const api = {
  checkHealth: async (): Promise<{ ok: boolean; version: string }> => {
    if (useNativeDeviceStorage) {
      markBackendConnected();
      return { ok: true, version: '2.10.0' };
    }
    try {
      const res = await fetch(resolveApiUrl('/api/health'), {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      return await parseJsonResponse<{ ok: boolean; version: string }>(res);
    } catch (err) {
      if (err instanceof BackendUnavailableError) throw err;
      const message = markBackendUnreachable(
        err instanceof Error ? err.message : 'Network error'
      );
      throw new BackendUnavailableError(message);
    }
  },

  getOverview: () =>
    withFallback(
      () => request<OverviewResponse>('/api/overview'),
      async () => {
        const [overview, { accounts }, offlineCacheBytes] = await Promise.all([
          standaloneApi.getOverview(),
          standaloneCloudApi.getCloudAccounts(),
          standaloneCloudApi.getOfflineCacheTotalBytes(),
        ]);
        return {
          ...overview,
          cloudAccounts: accounts,
          analysis: {
            ...overview.analysis,
            offlineCacheBytes,
          },
        };
      }
    ),

  getLocations: () =>
    withFallback(
      () => request<{ locations: StorageLocation[] }>('/api/locations'),
      () => standaloneApi.getLocations()
    ),

  listDirectory: (
    providerId: StorageProviderId,
    accountId: string | null,
    dirPath: string,
    showHidden?: boolean
  ) => {
    const params = new URLSearchParams({ providerId, path: dirPath });
    if (accountId) params.set('accountId', accountId);
    if (showHidden !== undefined) params.set('showHidden', String(showHidden));
    return withFallback(
      () => request<DirectoryResponse>(`/api/files?${params.toString()}`),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.listWebDavDirectory(accountId, dirPath, showHidden ?? true)
          : standaloneApi.listDirectory(providerId, accountId, dirPath, showHidden)
    );
  },

  createFolder: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentPath: string,
    name: string
  ) =>
    withFallback(
      () =>
        request<{ path: string }>('/api/files/folder', {
          method: 'POST',
          body: JSON.stringify({ providerId, accountId, parentPath, name }),
        }),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.createWebDavFolder(accountId, parentPath, name)
          : standaloneApi.createFolder(providerId, accountId, parentPath, name)
    ),

  createFile: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentPath: string,
    name: string,
    content = ''
  ) =>
    withFallback(
      () =>
        request<{ path: string }>('/api/files/file', {
          method: 'POST',
          body: JSON.stringify({ providerId, accountId, parentPath, name, content }),
        }),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.createWebDavFile(accountId, parentPath, name, content)
          : standaloneApi.createFile(providerId, accountId, parentPath, name, content)
    ),

  uploadFiles: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentPath: string,
    files: FileList | File[]
  ) => {
    const fd = new FormData();
    fd.append('providerId', providerId);
    if (accountId) fd.append('accountId', accountId);
    fd.append('parentPath', parentPath);
    Array.from(files).forEach((f) => fd.append('files', f));
    return withFallback(
      () => request<{ uploaded: string[] }>('/api/files/upload', { method: 'POST', body: fd }),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.uploadWebDavFiles(accountId, parentPath, files)
          : standaloneApi.uploadFiles(providerId, accountId, parentPath, files)
    );
  },

  uploadFilesWithProgress: async (
    providerId: StorageProviderId,
    accountId: string | null,
    parentPath: string,
    files: File[],
    options?: {
      onProgress?: (loaded: number, total: number, bytesPerSec: number) => void;
      signal?: AbortSignal;
    }
  ): Promise<{ uploaded: string[] }> => {
    if (useNativeDeviceStorage) {
      const res =
        providerId === 'cloud_webdav'
          ? await standaloneCloudApi.uploadWebDavFiles(accountId, parentPath, files)
          : await standaloneApi.uploadFiles(providerId, accountId, parentPath, files);
      const total = files.reduce((s, f) => s + f.size, 0);
      options?.onProgress?.(total, Math.max(1, total), 0);
      return res;
    }
    const runUpload = async (retryAuth: boolean): Promise<{ uploaded: string[] }> => {
      const token = await ensureApiSession();
      const fd = new FormData();
      fd.append('providerId', providerId);
      if (accountId) fd.append('accountId', accountId);
      fd.append('parentPath', parentPath);
      files.forEach((f) => fd.append('files', f));

      const result = await new Promise<{ status: number; uploaded?: string[]; error?: string }>((resolve, reject) => {
        if (options?.signal?.aborted) {
          reject(new DOMException('Upload cancelled', 'AbortError'));
          return;
        }
        const xhr = new XMLHttpRequest();
        const startedAt = Date.now();
        xhr.open('POST', resolveApiUrl('/api/files/upload'), true);
        xhr.withCredentials = true;
        if (token) {
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        }

        const onAbort = () => {
          xhr.abort();
          reject(new DOMException('Upload cancelled', 'AbortError'));
        };
        options?.signal?.addEventListener('abort', onAbort, { once: true });

        xhr.upload.onprogress = (ev) => {
          const fallbackTotal = files.reduce((s, f) => s + f.size, 0);
          const total = ev.lengthComputable && ev.total > 0 ? ev.total : Math.max(1, fallbackTotal);
          const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
          options?.onProgress?.(ev.loaded, total, Math.round(ev.loaded / elapsedSec));
        };

        xhr.onload = () => {
          options?.signal?.removeEventListener('abort', onAbort);
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const parsed = JSON.parse(xhr.responseText) as { uploaded: string[] };
              const total = files.reduce((s, f) => s + f.size, 0);
              options?.onProgress?.(total, Math.max(1, total), 0);
              resolve({ status: xhr.status, uploaded: parsed.uploaded });
            } catch {
              reject(new Error('Invalid upload response from server.'));
            }
            return;
          }
          let msg = `Upload failed (HTTP ${xhr.status})`;
          try {
            const parsed = JSON.parse(xhr.responseText) as { error?: string };
            if (parsed?.error) msg = parsed.error;
          } catch {
            // ignore
          }
          resolve({ status: xhr.status, error: msg });
        };

        xhr.onerror = () => {
          options?.signal?.removeEventListener('abort', onAbort);
          reject(new Error('Network error while uploading files.'));
        };

        xhr.send(fd);
      });

      if (result.status === 401 && retryAuth && !options?.signal?.aborted) {
        clearApiSessionToken();
        const refreshed = await ensureApiSession({ forceRefresh: true });
        if (refreshed) {
          return runUpload(false);
        }
      }
      if (result.uploaded) {
        return { uploaded: result.uploaded };
      }
      throw new Error(result.error || `Upload failed (HTTP ${result.status})`);
    };

    return runUpload(true);
  },

  renameItem: (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    newName: string
  ) =>
    withFallback(
      () =>
        request<{ path: string }>('/api/files/rename', {
          method: 'POST',
          body: JSON.stringify({ providerId, accountId, itemPath, newName }),
        }),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.renameWebDavItem(accountId, itemPath, newName)
          : standaloneApi.renameItem(providerId, accountId, itemPath, newName)
    ),

  transferItems: (payload: {
    action: 'copy' | 'move';
    sourceProviderId: StorageProviderId;
    sourceAccountId: string | null;
    sourcePaths: string[];
    destProviderId: StorageProviderId;
    destAccountId: string | null;
    destDir: string;
    conflictPolicy: 'replace' | 'skip' | 'rename' | 'fail';
  }) =>
    withFallback(
      () =>
        request<{ processed: string[]; skipped: string[] }>('/api/files/transfer', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      async () => {
        if (
          payload.sourceProviderId === 'cloud_webdav' ||
          payload.destProviderId === 'cloud_webdav'
        ) {
          const policy =
            payload.conflictPolicy === 'replace'
              ? 'overwrite'
              : payload.conflictPolicy === 'skip'
              ? 'skip'
              : 'rename';
          const res = await standaloneCloudApi.transferCloudFiles({
            ...payload,
            conflictPolicy: policy,
          });
          return {
            processed: res.transferred.map((t) => t.destPath),
            skipped: res.skipped,
          };
        }
        return standaloneApi.transferItems(payload);
      }
    ),

  deleteItems: (
    providerId: StorageProviderId,
    accountId: string | null,
    paths: string[],
    permanent = false
  ) =>
    withFallback(
      () =>
        request<{ deletedCount: number; recycledCount: number }>('/api/files/delete', {
          method: 'POST',
          body: JSON.stringify({ providerId, accountId, paths, permanent }),
        }),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.deleteWebDavItems(accountId, paths)
          : standaloneApi.deleteItems(providerId, accountId, paths, permanent)
    ),

  readTextContent: (providerId: StorageProviderId, accountId: string | null, itemPath: string) => {
    const params = new URLSearchParams({ providerId, path: itemPath });
    if (accountId) params.set('accountId', accountId);
    return withFallback(
      () =>
        request<{
          path: string;
          name: string;
          size: number;
          modifiedAt: number;
          encoding: string;
          lineEnding: string;
          readOnly: boolean;
          content: string;
        }>(`/api/files/content?${params.toString()}`),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.readWebDavText(accountId, itemPath)
          : standaloneApi.readTextContent(providerId, accountId, itemPath)
    );
  },

  saveTextContent: (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    content: string
  ) =>
    withFallback(
      () =>
        request<{ path: string; size: number; modifiedAt: number }>('/api/files/content', {
          method: 'PUT',
          body: JSON.stringify({ providerId, accountId, itemPath, content }),
        }),
      () =>
        providerId === 'cloud_webdav'
          ? standaloneCloudApi.saveWebDavText(accountId, itemPath, content)
          : standaloneApi.saveTextContent(providerId, accountId, itemPath, content)
    ),

  saveBinaryContent: (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    base64: string
  ) =>
    withFallback(
      () =>
        request<{ path: string; size: number; modifiedAt: number }>('/api/files/binary', {
          method: 'PUT',
          body: JSON.stringify({ providerId, accountId, itemPath, base64 }),
        }),
      () => standaloneApi.saveBinaryContent(providerId, accountId, itemPath, base64)
    ),

  smartSave: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    originalPath: string;
    mode: SmartSaveMode;
    targetPath?: string;
    content?: string;
    base64?: string;
    overwriteCopy?: boolean;
    formatLabel?: string;
    simulateStep6Failure?: boolean;
  }) =>
    withFallback(
      async () => {
        const runSmartSave = async (retryAuth: boolean): Promise<SmartSaveResult> => {
          let res: Response;
          try {
            const headers = await buildAuthHeaders(undefined, false);
            res = await fetch(resolveApiUrl('/api/files/smart-save'), {
              method: 'POST',
              credentials: 'same-origin',
              headers,
              body: JSON.stringify(payload),
            });
          } catch (networkErr) {
            if (networkErr instanceof BackendUnavailableError) throw networkErr;
            const message = markBackendUnreachable(
              networkErr instanceof Error ? networkErr.message : 'Network error'
            );
            throw new BackendUnavailableError(message);
          }
          if (res.status === 401 && retryAuth) {
            clearApiSessionToken();
            const refreshed = await ensureApiSession({ forceRefresh: true });
            if (refreshed) {
              return runSmartSave(false);
            }
          }
          const contentType = res.headers.get('content-type') || '';
          if (!contentType.toLowerCase().includes('application/json')) {
            return parseJsonResponse<SmartSaveResult>(res);
          }
          markBackendConnected();
          const data = (await res.json()) as SmartSaveResult & { error?: string; conflict?: boolean; itemName?: string };
          // Preserve structured recovery response on 500 smart-save failure
          if (res.status === 500 && data && typeof data === 'object' && 'recovery' in data) {
            return data as SmartSaveResult;
          }
          if (!res.ok) {
            const err = new Error(data.error || `Smart Save failed (${res.status})`) as Error & {
              status?: number;
              payload?: unknown;
            };
            err.status = res.status;
            err.payload = data;
            throw err;
          }
          return data as SmartSaveResult;
        };
        return runSmartSave(true);
      },
      () => standaloneApi.smartSave(payload)
    ),

  getRawFileUrl: (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    download = false,
    cacheBuster?: number | string
  ) => {
    const params = new URLSearchParams({ providerId, path: itemPath });
    if (accountId) params.set('accountId', accountId);
    if (download) params.set('download', '1');
    if (cacheBuster !== undefined && !download) params.set('v', String(cacheBuster));
    return resolveApiUrl(`/api/files/raw?${params.toString()}`);
  },

  readRawFileBlob: async (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    signal?: AbortSignal
  ): Promise<Blob> => {
    if (useNativeDeviceStorage) {
      const raw =
        providerId === 'cloud_webdav'
          ? await standaloneCloudApi.readWebDavRaw(accountId, itemPath)
          : await standaloneApi.readRawFileData(providerId, accountId, itemPath);
      if ('blob' in raw && raw.blob) return raw.blob;
      if (raw.base64 !== undefined) {
        const bytes = standaloneBase64ToBytes(raw.base64);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return new Blob([copy.buffer], { type: raw.mimeType || 'application/octet-stream' });
      }
      if ('text' in raw && raw.text !== undefined) {
        return new Blob([raw.text], { type: raw.mimeType || 'text/plain' });
      }
      throw new Error('Unable to read file bytes from on-device storage.');
    }
    const headers = await buildAuthHeaders(undefined, true);
    const params = new URLSearchParams({ providerId, path: itemPath, download: '1' });
    if (accountId) params.set('accountId', accountId);
    const resp = await fetch(resolveApiUrl(`/api/files/raw?${params.toString()}`), {
      credentials: 'same-origin',
      headers,
      signal,
    });
    if (!resp.ok) {
      throw new Error(`Failed reading file (HTTP ${resp.status})`);
    }
    return resp.blob();
  },

  getProperties: (providerId: StorageProviderId, accountId: string | null, itemPath: string) => {
    const params = new URLSearchParams({ providerId, path: itemPath });
    if (accountId) params.set('accountId', accountId);
    return withFallback(
      () => request<ItemPropertiesResponse>(`/api/files/properties?${params.toString()}`),
      () => standaloneApi.getProperties(providerId, accountId, itemPath)
    );
  },

  modifyFileTime: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    path: string;
    modifiedAt: number;
    applyToSubFiles: boolean;
    applyToSubFolders: boolean;
  }) =>
    withFallback(
      () =>
        request<{ ok: boolean; updatedCount: number; modifiedAt: number }>(
          '/api/files/modify-time',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        ),
      () => standaloneApi.modifyFileTime(payload)
    ),

  updateFilePermissions: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    path: string;
    modeOctal: string;
    applyToSubFiles: boolean;
    applyToSubFolders: boolean;
  }) =>
    withFallback(
      () =>
        request<{ ok: boolean; updatedCount: number; permissions: string }>(
          '/api/files/permissions',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        ),
      () => standaloneApi.updateFilePermissions(payload)
    ),

  updateFileOwner: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    path: string;
    uid: number;
    ownerName: string;
    gid: number;
    groupName: string;
    applyToSubFiles: boolean;
    applyToSubFolders: boolean;
  }) =>
    withFallback(
      () =>
        request<{ ok: boolean; updatedCount: number; uid: number; gid: number }>(
          '/api/files/owner',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        ),
      () => standaloneApi.updateFileOwner(payload)
    ),

  search: (params: {
    providerId: StorageProviderId;
    accountId: string | null;
    basePath: string;
    q: string;
    category?: string;
    showHidden?: boolean;
  }) => {
    const sp = new URLSearchParams({
      providerId: params.providerId,
      basePath: params.basePath,
      q: params.q,
    });
    if (params.accountId) sp.set('accountId', params.accountId);
    if (params.category) sp.set('category', params.category);
    if (params.showHidden) sp.set('showHidden', 'true');
    return withFallback(
      () => request<{ results: StorageItem[] }>(`/api/search?${sp.toString()}`),
      () => standaloneApi.search(params)
    );
  },

  saveManualOrder: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    orderedItems: Array<{ childItemId: string; orderIndex: number; groupId?: string | null }>
  ) =>
    withFallback(
      () =>
        request<{ ok: boolean }>('/api/manual-order', {
          method: 'PUT',
          body: JSON.stringify({ providerId, accountId, parentFolderId, orderedItems }),
        }),
      () => standaloneApi.saveManualOrder(providerId, accountId, parentFolderId, orderedItems)
    ),

  saveFolderConfig: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    config: FolderViewConfig
  ) =>
    withFallback(
      () =>
        request<{ ok: boolean }>('/api/folder-config', {
          method: 'PUT',
          body: JSON.stringify({ providerId, accountId, parentFolderId, config }),
        }),
      () => standaloneApi.saveFolderConfig(providerId, accountId, parentFolderId, config)
    ),

  createCustomGroup: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    name: string,
    color: string
  ) =>
    withFallback(
      () =>
        request<{ group: CustomGroup }>('/api/custom-groups', {
          method: 'POST',
          body: JSON.stringify({ providerId, accountId, parentFolderId, name, color }),
        }),
      () => standaloneApi.createCustomGroup(providerId, accountId, parentFolderId, name, color)
    ),

  deleteCustomGroup: (id: string) =>
    withFallback(
      () => request<{ ok: boolean }>(`/api/custom-groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      () => standaloneApi.deleteCustomGroup(id)
    ),

  assignItemToGroup: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    childItemId: string,
    groupId: string | null
  ) =>
    withFallback(
      () =>
        request<{ ok: boolean }>('/api/custom-groups/assign', {
          method: 'PUT',
          body: JSON.stringify({ providerId, accountId, parentFolderId, childItemId, groupId }),
        }),
      () => standaloneApi.assignItemToGroup(providerId, accountId, parentFolderId, childItemId, groupId)
    ),

  // Archives
  listArchive: (
    providerId: StorageProviderId,
    accountId: string | null,
    archivePath: string,
    password?: string
  ) => {
    const params = new URLSearchParams({ providerId, path: archivePath });
    if (accountId) params.set('accountId', accountId);
    if (password) params.set('password', password);
    return withFallback(
      () =>
        request<{
          format: string;
          entries: ArchiveEntry[];
          totalUncompressedBytes: number;
          supportsModification: boolean;
        }>(`/api/archives/list?${params.toString()}`),
      () => standaloneApi.listArchive(providerId, accountId, archivePath)
    );
  },

  createArchive: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    sourcePaths: string[];
    destDir: string;
    archiveName: string;
    format: 'zip' | '7z' | 'tar' | 'tar.gz' | 'tar.bz2' | 'tar.xz' | 'gz' | 'bz2' | 'xz';
    password?: string;
  }) =>
    withFallback(
      () =>
        request<{ path: string; sizeBytes: number; entryCount: number }>('/api/archives/create', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => {
        if (
          payload.format === '7z' ||
          payload.format === 'bz2' ||
          payload.format === 'xz' ||
          payload.format === 'tar.bz2' ||
          payload.format === 'tar.xz'
        ) {
          return Promise.reject(
            new Error(
              `Creating ${payload.format.toUpperCase()} archives requires the local Node/WASM runtime. Use ZIP, TAR, or TAR.GZ in offline standalone mode.`
            )
          );
        }
        return standaloneApi.createArchive({
          ...payload,
          format: payload.format === 'gz' ? 'zip' : payload.format,
        });
      }
    ),

  extractArchive: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    archivePath: string;
    destDir: string;
    selectedEntries?: string[];
    conflictPolicy?: 'rename' | 'skip' | 'overwrite' | 'fail';
    password?: string;
  }) =>
    withFallback(
      () =>
        request<{ extractedCount: number; extractedBytes: number }>('/api/archives/extract', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.extractArchive(payload)
    ),

  testArchive: (
    providerId: StorageProviderId,
    accountId: string | null,
    archivePath: string,
    password?: string
  ) =>
    withFallback(
      () =>
        request<{ ok: boolean; format: string; entryCount: number; totalBytes: number; issues: string[] }>(
          '/api/archives/test',
          {
            method: 'POST',
            body: JSON.stringify({ providerId, accountId, archivePath, password }),
          }
        ),
      () => standaloneApi.testArchive(providerId, accountId, archivePath)
    ),

  modifyArchiveEntry: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    archivePath: string;
    action: 'rename' | 'remove';
    entryPath: string;
    newName?: string;
  }) =>
    withFallback(
      () =>
        request<{ ok: boolean }>('/api/archives/modify', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.modifyArchiveEntry(payload)
    ),

  // Recycle Bin
  getRecycleBin: () =>
    withFallback(
      () => request<{ entries: RecycleBinEntry[]; totalBytes: number }>('/api/recycle-bin'),
      () => standaloneApi.getRecycleBin()
    ),
  restoreRecycleBin: (
    ids: string[],
    conflictPolicy: 'rename' | 'replace' | 'skip' = 'rename',
    destDir?: string
  ) =>
    withFallback(
      () =>
        request<{ restored: string[]; skipped: string[] }>('/api/recycle-bin/restore', {
          method: 'POST',
          body: JSON.stringify({ ids, conflictPolicy, destDir }),
        }),
      () => standaloneApi.restoreRecycleBin(ids, conflictPolicy, destDir)
    ),
  deleteRecycleBin: (ids: string[]) =>
    withFallback(
      () =>
        request<{ removed: number }>('/api/recycle-bin/delete', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        }),
      () => standaloneApi.deleteRecycleBin(ids)
    ),
  emptyRecycleBin: () =>
    withFallback(
      () => request<{ removed: number }>('/api/recycle-bin/empty', { method: 'POST' }),
      () => standaloneApi.emptyRecycleBin()
    ),

  // Duplicates, Compare, Storage Analyzer
  scanDuplicates: (payload: {
    scopePath?: string;
    excludeExtensions?: string[];
    excludeFolders?: string[];
    includeZeroByte?: boolean;
  }) =>
    withFallback(
      () =>
        request<DuplicateScanReport>('/api/duplicates/scan', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      async (): Promise<DuplicateScanReport> => {
        const res = await standaloneApi.scanDuplicates(payload);
        const zeroByteFilesCount = res.groups
          .filter((g) => g.size === 0)
          .reduce((sum, g) => sum + g.files.length, 0);
        return {
          scannedAt: Date.now(),
          scannedFiles: res.scannedFiles,
          hashedFiles: res.scannedFiles,
          zeroByteFilesCount,
          groups: res.groups,
          totalReclaimableBytes: res.totalWastedBytes,
          unknownErrors: [],
        };
      }
    ),

  cleanupDuplicates: (payload: {
    targets: Array<{ path: string; expectedSha256: string; keepSurvivorPath?: string }>;
    permanent?: boolean;
  }) =>
    withFallback(
      () =>
        request<{
          outcomes: OperationItemOutcome[];
          cleanedPaths: string[];
          skippedPaths: string[];
          reclaimedBytes: number;
        }>('/api/duplicates/cleanup', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      async () => {
        const outcomes: OperationItemOutcome[] = [];
        const cleanedPaths: string[] = [];
        const skippedPaths: string[] = [];
        let reclaimedBytes = 0;
        for (const t of payload.targets) {
          try {
            const check = await standaloneToolsApi.toolsComputeChecksums([t.path], ['sha256']);
            const actual = check.results[0]?.hashes?.sha256;
            const size = check.results[0]?.size || 0;
            if (!actual || actual.toLowerCase() !== t.expectedSha256.trim().toLowerCase()) {
              skippedPaths.push(t.path);
              outcomes.push({
                itemPath: t.path,
                status: 'skipped',
                reason: 'File changed after scan (SHA-256 mismatch); skipped for safety.',
              });
              continue;
            }
            await standaloneApi.deleteItems('local_internal', null, [t.path], Boolean(payload.permanent));
            cleanedPaths.push(t.path);
            reclaimedBytes += size;
            outcomes.push({ itemPath: t.path, status: 'succeeded', bytesProcessed: size });
          } catch (err) {
            outcomes.push({
              itemPath: t.path,
              status: 'failed',
              reason: err instanceof Error ? err.message : 'Cleanup failed.',
            });
          }
        }
        return { outcomes, cleanedPaths, skippedPaths, reclaimedBytes };
      }
    ),

  compareFiles: (payload: {
    leftProviderId?: StorageProviderId;
    leftAccountId?: string | null;
    leftPath: string;
    rightProviderId?: StorageProviderId;
    rightAccountId?: string | null;
    rightPath: string;
  }) =>
    withFallback(
      () =>
        request<FileCompareResult>('/api/compare', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.compareFiles(payload)
    ),

  getStorageAnalysis: () =>
    withFallback(
      () => request<StorageAnalysisReport>('/api/storage-analysis'),
      () => standaloneApi.getStorageAnalysis()
    ),

  // Bookmarks & Favorites
  getBookmarks: () =>
    withFallback(
      () => request<{ bookmarks: BookmarkEntry[] }>('/api/bookmarks'),
      () => standaloneApi.getBookmarks()
    ),
  addBookmark: (payload: {
    label: string;
    storageProviderId: StorageProviderId;
    accountId: string | null;
    targetPath: string;
  }) =>
    withFallback(
      () =>
        request<{ bookmark: BookmarkEntry }>('/api/bookmarks', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.addBookmark(payload)
    ),
  reorderBookmarks: (orderedIds: string[]) =>
    withFallback(
      () =>
        request<{ ok: boolean }>('/api/bookmarks/reorder', {
          method: 'PUT',
          body: JSON.stringify({ orderedIds }),
        }),
      () => standaloneApi.reorderBookmarks(orderedIds)
    ),
  renameBookmark: (id: string, label: string) =>
    withFallback(
      () =>
        request<{ ok: boolean }>(`/api/bookmarks/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify({ label }),
        }),
      () => standaloneApi.renameBookmark(id, label)
    ),
  deleteBookmark: (id: string) =>
    withFallback(
      () => request<{ ok: boolean }>(`/api/bookmarks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      () => standaloneApi.deleteBookmark(id)
    ),

  getFavorites: () =>
    withFallback(
      () => request<{ favorites: FavoriteEntry[] }>('/api/favorites'),
      () => standaloneApi.getFavorites()
    ),
  toggleFavorite: (payload: {
    storageProviderId: StorageProviderId;
    accountId: string | null;
    itemPath: string;
    itemName: string;
    isDirectory: boolean;
    mimeType: string;
  }) =>
    withFallback(
      () =>
        request<{ favorited: boolean; entry?: FavoriteEntry }>('/api/favorites/toggle', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.toggleFavorite(payload)
    ),

  // App Associations (Spec §46)
  getAppAssociations: () =>
    withFallback(
      () => request<{ associations: AppAssociationRecord[] }>('/api/app-associations'),
      () => standaloneApi.getAppAssociations()
    ),
  saveAppAssociation: (payload: {
    fileTypeKey: string;
    extension: string;
    mimeType: string;
    handlerId: string | null;
    handlerLabel: string | null;
    mode: AppAssociationMode;
  }) =>
    withFallback(
      () =>
        request<{ association: AppAssociationRecord }>('/api/app-associations', {
          method: 'PUT',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.saveAppAssociation(payload)
    ),
  deleteAppAssociation: (id: string) =>
    withFallback(
      () =>
        request<{ ok: boolean }>(`/api/app-associations/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),
      () => standaloneApi.deleteAppAssociation(id)
    ),
  resetAllAppAssociations: () =>
    withFallback(
      () => request<{ ok: boolean }>('/api/app-associations/reset-all', { method: 'POST' }),
      () => standaloneApi.resetAllAppAssociations()
    ),

  // Cloud, Sync, Offline Cache, Backups
  getCloudCatalog: () =>
    withFallback(
      () => request<{ providers: CloudProviderCatalogItem[] }>('/api/cloud/catalog'),
      () => standaloneApi.getCloudCatalog()
    ),
  getCloudAccounts: () =>
    withFallback(
      () => request<{ accounts: CloudAccount[] }>('/api/cloud/accounts'),
      () => standaloneCloudApi.getCloudAccounts()
    ),
  getCloudQuotas: () =>
    withFallback(
      () => request<{ quotas: CloudQuotaEntry[] }>('/api/cloud/quota'),
      () => standaloneCloudApi.getCloudQuotas()
    ),
  addCloudAccount: (payload: {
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
  }) =>
    withFallback(
      () =>
        request<{ account: CloudAccount }>('/api/cloud/accounts', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneCloudApi.addCloudAccount(payload)
    ),
  updateCloudAccount: (
    id: string,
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
  ) =>
    withFallback(
      () =>
        request<{ account: CloudAccount }>(`/api/cloud/accounts/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
      () => standaloneCloudApi.updateCloudAccount(id, patch)
    ),
  probeSftpHostKey: (endpointUrl: string, allowLocalNetwork = false) =>
    withFallback(
      () =>
        request<{
          host: string;
          port: number;
          fingerprint: string;
          keyType: string;
        }>('/api/cloud/sftp/probe-host-key', {
          method: 'POST',
          body: JSON.stringify({ endpointUrl, allowLocalNetwork }),
        }),
      () =>
        Promise.reject(
          new Error(
            'SFTP SSH host-key probing requires the Node/Express runtime (raw TCP sockets are unavailable in browser-only standalone mode).'
          )
        )
    ),
  testCloudAccount: (id: string) =>
    withFallback(
      () =>
        request<{ account: CloudAccount }>(`/api/cloud/accounts/${encodeURIComponent(id)}/test`, {
          method: 'POST',
        }),
      () => standaloneCloudApi.testCloudAccount(id)
    ),
  setDefaultCloudAccount: (id: string) =>
    withFallback(
      () =>
        request<{ ok: boolean }>(`/api/cloud/accounts/${encodeURIComponent(id)}/default`, {
          method: 'POST',
        }),
      () => standaloneCloudApi.setDefaultCloudAccount(id)
    ),
  deleteCloudAccount: (id: string) =>
    withFallback(
      () => request<{ ok: boolean }>(`/api/cloud/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      () => standaloneCloudApi.deleteCloudAccount(id)
    ),
  searchCloudFiles: (params: {
    q?: string;
    extension?: string;
    accountId?: string | null;
    folder?: string;
    modifiedAfter?: number | null;
  }) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.extension) sp.set('extension', params.extension);
    if (params.accountId) sp.set('accountId', params.accountId);
    if (params.folder) sp.set('folder', params.folder);
    if (params.modifiedAfter) sp.set('modifiedAfter', String(params.modifiedAfter));
    return withFallback(
      () =>
        request<{
          results: CloudSearchResult[];
          searchedAccounts: Array<{ accountId: string; displayName: string; providerId: StorageProviderId }>;
          errors: Array<{ accountId: string; displayName: string; error: string }>;
        }>(`/api/cloud/search?${sp.toString()}`),
      () => standaloneCloudApi.searchCloudFiles(params)
    );
  },
  transferCloudFiles: (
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
  ) =>
    withFallback(
      () =>
        request<{
          operationId: string;
          transferred: Array<{ sourcePath: string; destPath: string; bytes: number }>;
          skipped: string[];
          failed: Array<{ sourcePath: string; error: string }>;
          totalBytes: number;
        }>('/api/cloud/transfer', {
          method: 'POST',
          body: JSON.stringify(payload),
          signal,
        }),
      () => standaloneCloudApi.transferCloudFiles(payload)
    ),

  getSyncPairs: () =>
    withFallback(
      () => request<{ pairs: SyncPair[]; history: SyncHistoryEntry[] }>('/api/sync/pairs'),
      () => standaloneCloudApi.getSyncPairs()
    ),
  createSyncPair: (payload: {
    name: string;
    localPath: string;
    remoteProviderId: StorageProviderId;
    remoteAccountId: string;
    remotePath: string;
    direction: 'upload' | 'download' | 'two_way';
    conflictPolicy: 'keep_local' | 'keep_remote' | 'keep_both' | 'review';
    scheduleMinutes: number;
  }) =>
    withFallback(
      () =>
        request<{ pair: SyncPair }>('/api/sync/pairs', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneCloudApi.createSyncPair(payload)
    ),
  togglePauseSyncPair: (id: string, paused: boolean) =>
    withFallback(
      () =>
        request<{ pair: SyncPair }>(`/api/sync/pairs/${encodeURIComponent(id)}/pause`, {
          method: 'PUT',
          body: JSON.stringify({ paused }),
        }),
      () => standaloneCloudApi.togglePauseSyncPair(id, paused)
    ),
  runSyncPair: (id: string) =>
    withFallback(
      () =>
        request<{ history: SyncHistoryEntry; conflicts: SyncConflictItem[] }>(
          `/api/sync/pairs/${encodeURIComponent(id)}/run`,
          { method: 'POST' }
        ),
      () => standaloneCloudApi.runSyncPair(id)
    ),
  deleteSyncPair: (id: string) =>
    withFallback(
      () => request<{ ok: boolean }>(`/api/sync/pairs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      () => standaloneCloudApi.deleteSyncPair(id)
    ),
  compareSyncFolders: (payload: {
    localPath: string;
    remoteProviderId: StorageProviderId;
    remoteAccountId: string | null;
    remotePath: string;
    mode?: string;
    excludePatterns?: string[];
  }) =>
    withFallback(
      () =>
        request<{
          mode: string;
          summary: {
            total: number;
            sourceOnly: number;
            targetOnly: number;
            sourceNewer: number;
            targetNewer: number;
            sizeMismatch: number;
            contentVerifiedEqual: number;
            conflicts: number;
            errors: number;
          };
          entries: Array<{
            relativePath: string;
            diffState: string;
            action: string;
            reason: string;
            sourceSize: number | null;
            targetSize: number | null;
            sourceModifiedAt: number | null;
            targetModifiedAt: number | null;
          }>;
        }>('/api/sync/compare', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () =>
        Promise.reject(
          new Error('Remote folder sync comparison requires the connected backend runtime.')
        )
    ),

  getOfflineCache: () =>
    withFallback(
      () => request<{ entries: OfflineCacheEntry[]; totalBytes: number }>('/api/offline-cache'),
      () => standaloneCloudApi.getOfflineCache()
    ),
  pinOfflineCache: (providerId: StorageProviderId, accountId: string, remotePath: string) =>
    withFallback(
      () =>
        request<{ size: number; itemName: string }>('/api/offline-cache/pin', {
          method: 'POST',
          body: JSON.stringify({ providerId, accountId, remotePath }),
        }),
      () => standaloneCloudApi.pinOfflineCache(providerId, accountId, remotePath)
    ),
  clearOfflineCache: () =>
    withFallback(
      () => request<{ ok: boolean }>('/api/offline-cache/clear', { method: 'POST' }),
      () => standaloneCloudApi.clearOfflineCache()
    ),

  getBackups: () =>
    withFallback(
      () => request<{ backups: BackupRecord[] }>('/api/backups'),
      () => standaloneApi.getBackups()
    ),
  createBackup: (payload: {
    includeSettings: boolean;
    includeBookmarksFavorites: boolean;
    includeManualOrder: boolean;
    includeAppAssociations: boolean;
    includeSyncConfig: boolean;
    destinationLabel?: string;
  }) =>
    withFallback(
      () =>
        request<{ backup: BackupRecord }>('/api/backups', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.createBackup(payload)
    ),
  getBackupRecoveryState: () =>
    withFallback(
      () => request<BackupRecoveryState>('/api/backups/recovery-state'),
      async (): Promise<BackupRecoveryState> => ({
        hasPendingRecovery: false,
        message: 'No pending restore recovery journal in standalone mode.',
      })
    ),
  verifyBackup: (id: string) =>
    withFallback(
      () =>
        request<{ report: BackupVerificationReport }>(
          `/api/backups/${encodeURIComponent(id)}/verify`,
          { method: 'POST' }
        ),
      async (): Promise<{ report: BackupVerificationReport }> => {
        const { backups } = await standaloneApi.getBackups();
        const rec = backups.find((b: BackupRecord) => b.id === id);
        const now = Date.now();
        if (!rec) {
          return {
            report: {
              backupId: id,
              filename: '',
              verifiedAt: now,
              status: 'invalid',
              manifestVersion: null,
              archiveSizeBytes: 0,
              archiveSha256: null,
              expectedArchiveSha256: null,
              payloadSha256: null,
              expectedPayloadSha256: null,
              includedScopes: [],
              checks: [
                {
                  check: 'backup_record_exists',
                  status: 'failed',
                  detail: 'Backup record not found in standalone storage.',
                },
              ],
              issues: ['Backup record not found.'],
            },
          };
        }
        return {
          report: {
            backupId: rec.id,
            filename: rec.filename,
            verifiedAt: now,
            status: rec.verified ? 'valid' : 'unverified',
            manifestVersion: rec.manifestVersion,
            archiveSizeBytes: rec.sizeBytes,
            archiveSha256: rec.sha256,
            expectedArchiveSha256: rec.sha256,
            payloadSha256: null,
            expectedPayloadSha256: null,
            includedScopes: rec.includedScopes,
            checks: [
              {
                check: 'backup_record_exists',
                status: 'passed',
                detail: `Located standalone backup ${rec.filename}.`,
              },
              {
                check: 'archive_sha256',
                status: rec.verified ? 'passed' : 'unverified',
                detail: rec.verified
                  ? 'Standalone backup digest recorded at creation time.'
                  : 'Checksum unverified.',
              },
            ],
            issues: [],
          },
        };
      }
    ),
  previewBackupRestore: (id: string) =>
    withFallback(
      () =>
        request<{ preview: BackupRestorePreview }>(
          `/api/backups/${encodeURIComponent(id)}/preview`,
          { method: 'POST' }
        ),
      async (): Promise<{ preview: BackupRestorePreview }> => {
        const { report } = await api.verifyBackup(id);
        return {
          preview: {
            backupId: id,
            filename: report.filename,
            destination: 'Standalone Local App Configuration',
            verification: report,
            canRestore: report.status === 'valid',
            estimatedRestoreBytes: report.archiveSizeBytes,
            summary: {
              creates: 0,
              replacements: report.includedScopes.length,
              skips: 0,
              conflicts: 0,
            },
            items: report.includedScopes.map((scope) => ({
              scope,
              action: 'replace',
              incomingCount: 1,
              existingCount: 1,
              detail: `Will replace local ${scope} settings with backup contents.`,
            })),
            destructiveWarning:
              'Restoring will overwrite matching local app settings and bookmarks.',
          },
        };
      }
    ),
  restoreBackup: (id: string, confirmOverwrite = true) =>
    withFallback<{
      restoredScopes: string[];
      integrityVerified: boolean;
      preRestoreSnapshotPath?: string | null;
      recoveryState?: BackupRecoveryState;
    }>(
      () =>
        request<{
          restoredScopes: string[];
          integrityVerified: boolean;
          preRestoreSnapshotPath?: string | null;
          recoveryState?: BackupRecoveryState;
        }>(`/api/backups/${encodeURIComponent(id)}/restore`, {
          method: 'POST',
          body: JSON.stringify({ confirmOverwrite }),
        }),
      () => standaloneApi.restoreBackup(id)
    ),
  deleteBackup: (id: string) =>
    withFallback(
      () => request<{ ok: boolean }>(`/api/backups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      () => standaloneApi.deleteBackup(id)
    ),

  // Operations, Preferences, Exclusions, Root
  getOperations: () =>
    withFallback(
      () => request<{ operations: OperationRecord[] }>('/api/operations'),
      () => standaloneApi.getOperations()
    ),
  getPreferences: () =>
    withFallback(
      () => request<{ preferences: UserPreferences }>('/api/preferences'),
      () => standaloneApi.getPreferences()
    ),
  updatePreferences: (patch: Partial<UserPreferences>) =>
    withFallback(
      () =>
        request<{ preferences: UserPreferences }>('/api/preferences', {
          method: 'PUT',
          body: JSON.stringify(patch),
        }),
      () => standaloneApi.updatePreferences(patch)
    ),
  getExcludedFolders: () =>
    withFallback(
      () => request<{ folders: string[] }>('/api/excluded-folders'),
      () => standaloneApi.getExcludedFolders()
    ),
  addExcludedFolder: (folderPath: string) =>
    withFallback(
      () =>
        request<{ folders: string[] }>('/api/excluded-folders', {
          method: 'POST',
          body: JSON.stringify({ path: folderPath }),
        }),
      () => standaloneApi.addExcludedFolder(folderPath)
    ),
  removeExcludedFolder: (folderPath: string) =>
    withFallback(
      () =>
        request<{ folders: string[] }>(
          `/api/excluded-folders?path=${encodeURIComponent(folderPath)}`,
          { method: 'DELETE' }
        ),
      () => standaloneApi.removeExcludedFolder(folderPath)
    ),
  clearRecentHistory: () =>
    withFallback(
      () => request<{ ok: boolean; recentClearedAt: number }>('/api/recent/clear', { method: 'POST' }),
      async () => {
        const now = Date.now();
        await standaloneApi.updatePreferences({ recentClearedAt: now });
        return { ok: true, recentClearedAt: now };
      }
    ),
  cancelOperation: (operationId: string) =>
    withFallback(
      () =>
        request<{ ok: boolean; cancelled: boolean }>(
          `/api/operations/${encodeURIComponent(operationId)}/cancel`,
          { method: 'POST' }
        ),
      async () => ({ ok: false, cancelled: false })
    ),
  getRootStatus: () =>
    withFallback(
      () => request<{ available: boolean; enabledByUser: boolean; reason: string }>('/api/root-status'),
      () => standaloneApi.getRootStatus()
    ),

  // Tools & Utilities API (every endpoint works both on Express backend and on-device Android standalone)
  toolsBatchRename: (operations: Array<{ sourcePath: string; newName: string }>) =>
    withFallback(
      () =>
        request<{
          journalId?: string;
          renamed: Array<{ from: string; to: string }>;
          undoOperations: Array<{ sourcePath: string; newName: string }>;
          outcomes?: OperationItemOutcome[];
        }>('/api/tools/batch-rename', {
          method: 'POST',
          body: JSON.stringify({ operations }),
        }),
      () => standaloneToolsApi.toolsBatchRename(operations)
    ),

  toolsBatchRenameJournal: () =>
    withFallback(
      () =>
        request<{
          journal: {
            id: string;
            createdAt: number;
            status: 'applied' | 'undone' | 'failed';
            entries: Array<{ fromPath: string; toPath: string; sizeAfter?: number; mtimeAfter?: number }>;
          } | null;
        }>('/api/tools/batch-rename/journal'),
      async () => ({ journal: null })
    ),

  toolsBatchRenameUndo: (journalId?: string) =>
    withFallback(
      () =>
        request<{
          journalId: string;
          reverted: Array<{ from: string; to: string }>;
          skipped: Array<{ path: string; reason: string }>;
          outcomes: OperationItemOutcome[];
        }>('/api/tools/batch-rename/undo', {
          method: 'POST',
          body: JSON.stringify({ journalId }),
        }),
      async () => {
        throw new Error('Use the in-session Undo button in standalone mode.');
      }
    ),

  toolsComputeChecksums: (paths: string[], algorithms: Array<'md5' | 'sha1' | 'sha256' | 'sha512'>) =>
    withFallback(
      () =>
        request<{
          results: Array<{
            path: string;
            name: string;
            size: number;
            hashes: Partial<Record<'md5' | 'sha1' | 'sha256' | 'sha512', string>>;
            error?: string;
            securityWarnings?: string[];
          }>;
        }>('/api/tools/checksum', {
          method: 'POST',
          body: JSON.stringify({ paths, algorithms }),
        }),
      () => standaloneToolsApi.toolsComputeChecksums(paths, algorithms)
    ),

  toolsGenerateIntegrityManifest: (
    paths: string[],
    format: 'sha256sums' | 'zmanager_json' = 'sha256sums',
    algorithm: 'md5' | 'sha1' | 'sha256' | 'sha512' = 'sha256'
  ) =>
    withFallback(
      () =>
        request<{
          format: 'sha256sums' | 'zmanager_json';
          algorithm: 'md5' | 'sha1' | 'sha256' | 'sha512';
          manifestText: string;
          entryCount: number;
          skippedErrors: Array<{ path: string; error: string }>;
          securityWarning: string | null;
        }>('/api/tools/checksum/manifest/generate', {
          method: 'POST',
          body: JSON.stringify({ paths, format, algorithm }),
        }),
      async () => {
        const res = await standaloneToolsApi.toolsComputeChecksums(paths, [algorithm]);
        const valid = res.results
          .filter((r) => Boolean(r.hashes[algorithm]))
          .map((r) => ({ path: r.path, hash: r.hashes[algorithm]!, size: r.size }));
        const manifestText =
          format === 'zmanager_json'
            ? formatJsonIntegrityManifest(valid, algorithm)
            : formatSha256SumsManifest(valid, algorithm);
        return {
          format,
          algorithm,
          manifestText,
          entryCount: valid.length,
          skippedErrors: [],
          securityWarning: getAlgorithmSecurityWarning(algorithm),
        };
      }
    ),

  toolsVerifyIntegrityManifest: (
    manifestText: string,
    baseDir = '',
    defaultAlgorithm: 'md5' | 'sha1' | 'sha256' | 'sha512' = 'sha256'
  ) =>
    withFallback(
      () =>
        request<{ report: IntegrityManifestVerificationReport }>('/api/tools/checksum/manifest/verify', {
          method: 'POST',
          body: JSON.stringify({ manifestText, baseDir, defaultAlgorithm }),
        }),
      async (): Promise<{ report: IntegrityManifestVerificationReport }> => {
        const parsed = parseIntegrityManifest(manifestText, defaultAlgorithm);
        const items: IntegrityManifestVerificationReport['items'] = [];
        let verifiedCount = 0;
        let changedCount = 0;
        let missingCount = 0;
        let unreadableCount = 0;
        let malformedCount = 0;
        for (const row of parsed.rows) {
          if (row.malformedReason || !row.safePath) {
            malformedCount++;
            items.push({
              path: row.rawPath,
              algorithm: row.algorithm,
              expectedHash: row.expectedHash,
              actualHash: null,
              status: 'malformed',
              reason: row.malformedReason || 'Malformed entry.',
            });
            continue;
          }
          const fullRel = baseDir ? `${baseDir.replace(/\/+$/, '')}/${row.safePath}` : row.safePath;
          try {
            const check = await standaloneToolsApi.toolsComputeChecksums([fullRel], [row.algorithm]);
            const actual = check.results[0]?.hashes?.[row.algorithm];
            if (!actual) {
              unreadableCount++;
              items.push({
                path: fullRel,
                algorithm: row.algorithm,
                expectedHash: row.expectedHash,
                actualHash: null,
                status: 'unreadable',
                reason: 'Could not compute digest for file.',
              });
            } else if (actual.toLowerCase() === row.expectedHash.toLowerCase()) {
              verifiedCount++;
              items.push({
                path: fullRel,
                algorithm: row.algorithm,
                expectedHash: row.expectedHash,
                actualHash: actual,
                status: 'verified',
              });
            } else {
              changedCount++;
              items.push({
                path: fullRel,
                algorithm: row.algorithm,
                expectedHash: row.expectedHash,
                actualHash: actual,
                status: 'changed',
                reason: 'Checksum mismatch (file modified).',
              });
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'File missing.';
            if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('does not exist')) {
              missingCount++;
              items.push({
                path: fullRel,
                algorithm: row.algorithm,
                expectedHash: row.expectedHash,
                actualHash: null,
                status: 'missing',
                reason: msg,
              });
            } else {
              unreadableCount++;
              items.push({
                path: fullRel,
                algorithm: row.algorithm,
                expectedHash: row.expectedHash,
                actualHash: null,
                status: 'unreadable',
                reason: msg,
              });
            }
          }
        }
        const overallStatus: IntegrityManifestVerificationReport['overallStatus'] =
          items.length > 0 && verifiedCount === items.length
            ? 'verified'
            : verifiedCount > 0
            ? 'partially_verified'
            : 'failed';
        return {
          report: {
            verifiedAt: Date.now(),
            format: parsed.format,
            totalEntries: items.length,
            verifiedCount,
            changedCount,
            missingCount,
            unreadableCount,
            malformedCount,
            overallStatus,
            items,
          },
        };
      }
    ),

  toolsHexSearch: (relPath: string, query: string, mode: 'hex' | 'ascii' = 'hex', maxMatches = 50) =>
    withFallback(
      () =>
        request<{
          path: string;
          query: string;
          mode: 'hex' | 'ascii';
          fileSize: number;
          bytesScanned: number;
          truncated: boolean;
          matches: Array<{ offset: number; offsetHex: string }>;
        }>('/api/tools/hex-search', {
          method: 'POST',
          body: JSON.stringify({ path: relPath, query, mode, maxMatches }),
        }),
      async () => {
        const needle = parseHexSearchQuery(query, mode);
        const raw = await standaloneApi.readRawFileData('local_internal', null, relPath);
        const bytes =
          raw.base64 !== undefined
            ? standaloneBase64ToBytes(raw.base64)
            : raw.text !== undefined
            ? new TextEncoder().encode(raw.text)
            : new Uint8Array(0);
        const offsets = searchBytesInBuffer(bytes, needle, maxMatches);
        return {
          path: relPath,
          query,
          mode,
          fileSize: bytes.length,
          bytesScanned: bytes.length,
          truncated: false,
          matches: offsets.map((offset) => ({
            offset,
            offsetHex: `0x${offset.toString(16).toUpperCase().padStart(8, '0')}`,
          })),
        };
      }
    ),

  toolsFileSafetyCheck: (relPath: string) =>
    withFallback(
      () =>
        request<{ report: FileSafetyReport }>('/api/tools/safety-check', {
          method: 'POST',
          body: JSON.stringify({ path: relPath }),
        }),
      async () => {
        const raw = await standaloneApi.readRawFileData('local_internal', null, relPath);
        const bytes =
          raw.base64 !== undefined
            ? standaloneBase64ToBytes(raw.base64)
            : raw.text !== undefined
            ? new TextEncoder().encode(raw.text)
            : new Uint8Array(0);
        const fileName = relPath.split('/').pop() || relPath;
        const report = analyzeFileSafetyBuffer({
          path: relPath,
          name: fileName,
          size: bytes.length,
          headBytes: bytes,
        });
        return { report };
      }
    ),

  toolsDeviceInfo: async (): Promise<{ report: DeviceDiagnosticsReport }> => {
    const r = getNativeDeviceDiagnostics();
    if (r && r.ok) {
      const now = r.collectedAt || Date.now();
      const wholeDeviceMem = r.memory?.find((m) => m.scope === 'whole_device') || null;
      const appProcessMem = r.memory?.find((m) => m.scope === 'app_process') || null;
      return {
        report: {
          collectedAt: now,
          platform: 'android_native',
          privacyNotice:
            r.privacyNote ||
            'Privacy-safe diagnostics: IMEI, hardware serial numbers, SIM/IMSI, MAC addresses, and advertising IDs are never collected.',
          os: {
            name: 'Android',
            version: r.osLabel || 'Android',
            apiLevel: typeof r.androidApiLevel === 'number' ? r.androidApiLevel : null,
            manufacturer: null,
            model: r.deviceModel || null,
            supportedAbis: Array.isArray(r.supportedAbis) ? r.supportedAbis.map(String) : [],
          },
          app: {
            name: 'ZManager',
            versionName: r.appVersion || '2.10.0',
            versionCode: typeof r.appVersionCode === 'number' ? r.appVersionCode : 28,
            buildType: 'android',
          },
          memory: {
            deviceTotalBytes: wholeDeviceMem ? wholeDeviceMem.totalBytes : null,
            deviceAvailableBytes: wholeDeviceMem ? wholeDeviceMem.availableBytes : null,
            deviceLowMemory:
              typeof wholeDeviceMem?.lowMemory === 'boolean' ? wholeDeviceMem.lowMemory : null,
            appProcessUsedBytes: appProcessMem ? appProcessMem.usedBytes : null,
            appProcessMaxBytes: appProcessMem ? appProcessMem.totalBytes : null,
            scopeLabel: 'Whole-device RAM (ActivityManager) + App JVM Heap (Runtime).',
          },
          storageVolumes: Array.isArray(r.volumes)
            ? r.volumes.map((v) => ({
                id: v.id,
                label: v.label,
                scope: v.scope === 'whole_volume' ? 'whole_volume' : 'app_accessible',
                totalBytes: v.totalBytes ?? null,
                freeBytes: v.freeBytes ?? null,
                usedBytes: v.usedBytes ?? null,
                isEstimated: v.scope !== 'whole_volume',
                note: v.note,
              }))
            : [],
          permissions: Array.isArray(r.permissions)
            ? r.permissions.map((p) => ({
                name: p.name,
                status:
                  p.status === 'granted' || p.status === 'denied' || p.status === 'not_applicable'
                    ? p.status
                    : 'unknown',
                detail: p.detail,
              }))
            : [],
          connectivity: {
            online: Boolean(r.network?.connected ?? true),
            type: r.network?.type || 'Unknown',
            metered: typeof r.network?.isMetered === 'boolean' ? r.network.isMetered : null,
          },
        },
      };
    }
    return withFallback(
      () => request<{ report: DeviceDiagnosticsReport }>('/api/tools/device-info'),
      async (): Promise<{ report: DeviceDiagnosticsReport }> => {
        const nav = typeof navigator !== 'undefined' ? navigator : null;
        return {
          report: {
            collectedAt: Date.now(),
            platform: Capacitor.isNativePlatform() ? 'android_native' : 'web_standalone',
            privacyNotice:
              'Privacy-safe diagnostics: IMEI, hardware serial numbers, SIM/IMSI, MAC addresses, and advertising IDs are never collected.',
            os: {
              name: nav?.platform || 'Web Browser',
              version: 'Browser Runtime',
              apiLevel: null,
              manufacturer: null,
              model: 'Browser Runtime (User-Agent Masked)',
              supportedAbis: [],
            },
            app: {
              name: 'ZManager',
              versionName: '2.10.0',
              versionCode: 28,
              buildType: 'standalone',
            },
            memory: {
              deviceTotalBytes: null,
              deviceAvailableBytes: null,
              deviceLowMemory: null,
              appProcessUsedBytes: null,
              appProcessMaxBytes: null,
              scopeLabel: 'Browser runtime does not expose whole-device physical RAM accurately.',
            },
            storageVolumes: [],
            permissions: [],
            connectivity: {
              online: nav ? Boolean(nav.onLine) : true,
              type: nav && 'onLine' in nav ? (nav.onLine ? 'Online (Browser)' : 'Offline') : 'Unknown',
              metered: null,
            },
          },
        };
      }
    );
  },

  toolsNetworkDiagnostics: (options?: { probeRemoteCloud?: boolean }) =>
    withFallback(
      () =>
        request<{ report: NetworkDiagnosticsReport }>('/api/tools/network-diagnostics', {
          method: 'POST',
          body: JSON.stringify({ probeRemoteCloud: options?.probeRemoteCloud !== false }),
        }),
      async (): Promise<{ report: NetworkDiagnosticsReport }> => {
        const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
        const now = Date.now();
        return {
          report: {
            checkedAt: now,
            redactionPolicy:
              'Strict secret redaction active: tokens, cookies, passwords, and signed URL parameters are never included.',
            probes: [
              {
                id: 'browser_connectivity',
                label: 'Device Network Interface',
                kind: 'backend',
                status: online ? 'healthy' : 'offline',
                latencyMs: 0,
                summary: online
                  ? 'Operating in standalone on-device mode; network interface reports online.'
                  : 'Device reports offline.',
                checkedAt: now,
              },
              {
                id: 'lan_share',
                label: 'Local Wi-Fi LAN Share Server',
                kind: 'lan_share',
                status: 'inactive',
                latencyMs: 0,
                summary: 'LAN Share server is stopped (diagnostics never auto-start network servers).',
                checkedAt: now,
              },
            ],
          },
        };
      }
    ),

  toolsSplitFile: (payload: {
    sourcePath: string;
    partSizeBytes?: number;
    partCount?: number;
    targetFolder?: string;
  }) =>
    withFallback(
      () =>
        request<{
          sourcePath: string;
          sourceSize: number;
          sha256: string;
          partSizeBytes: number;
          parts: Array<{ path: string; name: string; size: number }>;
          manifestPath: string;
        }>('/api/tools/split', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneToolsApi.toolsSplitFile(payload)
    ),

  toolsJoinFiles: (payload: {
    partPaths: string[];
    targetPath: string;
    expectedSha256?: string;
    confirmOverwrite?: boolean;
  }) =>
    withFallback(
      () =>
        request<{
          outputPath: string;
          totalBytes: number;
          sha256: string;
          verifiedAgainstManifest: boolean | null;
          partsJoined: number;
        }>('/api/tools/join', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneToolsApi.toolsJoinFiles(payload)
    ),

  getArchiveCapabilities: () =>
    withFallback(
      () =>
        request<{
          capabilities: Array<{
            format: string;
            extensions: string[];
            extractSupported: boolean;
            createSupported: boolean;
            modifySupported: boolean;
            note: string;
          }>;
        }>('/api/archives/capabilities'),
      () => standaloneToolsApi.getArchiveCapabilities()
    ),

  toolsInspectMagicAndHex: (relPath: string, offset = 0, length = 2048) =>
    withFallback(
      () =>
        request<{
          path: string;
          name: string;
          fileSize: number;
          offset: number;
          bytesRead: number;
          signature: {
            detectedFormat: string;
            mimeType: string;
            signatureHex: string;
            expectedExtensions: string[];
            actualExtension: string;
            extensionMismatch: boolean;
            isBinary: boolean;
            polyglotSuspicion?: string | null;
            isExecutableOrScript?: boolean;
            note?: string;
          };
          hexDump: Array<{ offset: string; hex: string; ascii: string }>;
        }>(
          `/api/tools/inspect-magic?path=${encodeURIComponent(relPath)}&offset=${offset}&length=${length}`
        ),
      () => standaloneToolsApi.toolsInspectMagicAndHex(relPath, offset, length)
    ),

  toolsFolderSize: (relPath = '') =>
    withFallback(
      () =>
        request<{
          path: string;
          totalBytes: number;
          totalFiles: number;
          totalFolders: number;
          breakdown: Array<{
            name: string;
            path: string;
            isDirectory: boolean;
            bytes: number;
            fileCount: number;
            folderCount: number;
          }>;
        }>(`/api/tools/folder-size?path=${encodeURIComponent(relPath)}`),
      () => standaloneToolsApi.toolsFolderSize(relPath)
    ),

  toolsFindEmptyFolders: (relPath = '') =>
    withFallback(
      () =>
        request<{
          rootPath: string;
          emptyFolders: Array<{ path: string; name: string; modifiedAt: number }>;
        }>(`/api/tools/empty-folders?path=${encodeURIComponent(relPath)}`),
      () => standaloneToolsApi.toolsFindEmptyFolders(relPath)
    ),

  toolsDeleteEmptyFolders: (paths: string[], confirmDelete: boolean) =>
    withFallback(
      () =>
        request<{ deleted: string[]; skipped: Array<{ path: string; reason: string }> }>(
          '/api/tools/empty-folders/delete',
          {
            method: 'POST',
            body: JSON.stringify({ paths, confirmDelete }),
          }
        ),
      () => standaloneToolsApi.toolsDeleteEmptyFolders(paths, confirmDelete)
    ),

  toolsFindLargeFiles: (relPath = '', minBytes = 1024 * 1024, limit = 100) =>
    withFallback(
      () =>
        request<{
          rootPath: string;
          minBytes: number;
          totalMatches: number;
          totalBytes: number;
          files: Array<{
            path: string;
            name: string;
            size: number;
            modifiedAt: number;
            extension: string;
          }>;
        }>(
          `/api/tools/large-files?path=${encodeURIComponent(relPath)}&minBytes=${minBytes}&limit=${limit}`
        ),
      () => standaloneToolsApi.toolsFindLargeFiles(relPath, minBytes, limit)
    ),

  toolsDirectoryTree: (relPath = '', maxDepth = 4) =>
    withFallback(
      () =>
        request<{
          tree: {
            name: string;
            path: string;
            isDirectory: boolean;
            size: number;
            children?: unknown[];
          };
          ascii: string;
          truncated: boolean;
        }>(`/api/tools/directory-tree?path=${encodeURIComponent(relPath)}&maxDepth=${maxDepth}`),
      () => standaloneToolsApi.toolsDirectoryTree(relPath, maxDepth)
    ),

  toolsFileAgeAndTemp: (relPath = '') =>
    withFallback(
      () =>
        request<{
          rootPath: string;
          buckets: Array<{ label: string; count: number; bytes: number }>;
          tempCandidates: Array<{
            path: string;
            name: string;
            size: number;
            modifiedAt: number;
            reason: string;
          }>;
          tempTotalBytes: number;
        }>(`/api/tools/file-age?path=${encodeURIComponent(relPath)}`),
      () => standaloneToolsApi.toolsFileAgeAndTemp(relPath)
    ),

  toolsContentSearch: (payload: {
    path: string;
    query: string;
    isRegex?: boolean;
    caseSensitive?: boolean;
    maxMatches?: number;
  }) =>
    withFallback(
      () =>
        request<{
          rootPath: string;
          query: string;
          filesScanned: number;
          matches: Array<{
            path: string;
            name: string;
            lineNumber: number;
            linePreview: string;
          }>;
        }>('/api/tools/content-search', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneToolsApi.toolsContentSearch(payload)
    ),

  toolsFolderCompare: (leftPath: string, rightPath: string, compareHash = false) =>
    withFallback(
      () =>
        request<{
          leftPath: string;
          rightPath: string;
          summary: {
            total: number;
            onlyLeft: number;
            onlyRight: number;
            different: number;
            same: number;
          };
          entries: Array<{
            relativePath: string;
            status: 'only_left' | 'only_right' | 'different' | 'same';
            leftSize: number | null;
            rightSize: number | null;
            leftModifiedAt: number | null;
            rightModifiedAt: number | null;
          }>;
        }>('/api/tools/folder-compare', {
          method: 'POST',
          body: JSON.stringify({ leftPath, rightPath, compareHash }),
        }),
      () => standaloneToolsApi.toolsFolderCompare(leftPath, rightPath, compareHash)
    ),

  toolsFolderSync: (payload: {
    sourcePath: string;
    targetPath: string;
    relativePaths: string[];
    confirmOverwrite: boolean;
  }) =>
    withFallback(
      () =>
        request<{ copied: string[]; skipped: Array<{ path: string; reason: string }> }>(
          '/api/tools/folder-sync',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        ),
      () => standaloneToolsApi.toolsFolderSync(payload)
    ),

  toolsOrganizeFolder: (
    relPath: string,
    mode: 'by_category' | 'by_extension' | 'by_year_month',
    apply: boolean
  ) =>
    withFallback(
      () =>
        request<{
          folder: string;
          mode: string;
          applied: boolean;
          movedCount: number;
          plan: Array<{ sourcePath: string; targetPath: string; group: string }>;
        }>('/api/tools/organize-folder', {
          method: 'POST',
          body: JSON.stringify({ path: relPath, mode, apply }),
        }),
      () => standaloneToolsApi.toolsOrganizeFolder(relPath, mode, apply)
    ),

  toolsArchiveBatchExtract: (
    archivePaths: string[],
    targetFolder: string,
    confirmOverwrite: boolean
  ) =>
    withFallback(
      () =>
        request<{
          results: Array<{
            archivePath: string;
            destination: string;
            ok: boolean;
            extractedFiles?: number;
            error?: string;
          }>;
        }>('/api/tools/archive/batch-extract', {
          method: 'POST',
          body: JSON.stringify({ archivePaths, targetFolder, confirmOverwrite }),
        }),
      () => standaloneToolsApi.toolsArchiveBatchExtract(archivePaths, targetFolder, confirmOverwrite)
    ),

  toolsArchiveSearch: (folderPath: string, query: string) =>
    withFallback(
      () =>
        request<{
          rootPath: string;
          query: string;
          archivesScanned: number;
          matches: Array<{
            archivePath: string;
            entryName: string;
            size: number;
            isDirectory: boolean;
          }>;
        }>('/api/tools/archive/search', {
          method: 'POST',
          body: JSON.stringify({ folderPath, query }),
        }),
      () => standaloneToolsApi.toolsArchiveSearch(folderPath, query)
    ),

  toolsArchiveCompare: (leftPath: string, rightPath: string) =>
    withFallback(
      () =>
        request<{
          leftPath: string;
          rightPath: string;
          summary: {
            total: number;
            onlyLeft: number;
            onlyRight: number;
            differentSize: number;
            same: number;
          };
          entries: Array<{
            name: string;
            status: 'only_left' | 'only_right' | 'different_size' | 'same';
            leftSize: number | null;
            rightSize: number | null;
          }>;
        }>('/api/tools/archive/compare', {
          method: 'POST',
          body: JSON.stringify({ leftPath, rightPath }),
        }),
      () => standaloneToolsApi.toolsArchiveCompare(leftPath, rightPath)
    ),

  toolsArchiveBenchmark: (relPath: string) =>
    withFallback(
      () =>
        request<{
          path: string;
          originalBytes: number;
          results: Array<{
            level: number;
            label: string;
            compressedBytes: number;
            ratioPercent: number;
            elapsedMs: number;
          }>;
        }>('/api/tools/archive/benchmark', {
          method: 'POST',
          body: JSON.stringify({ path: relPath }),
        }),
      () => standaloneToolsApi.toolsArchiveBenchmark(relPath)
    ),

  toolsAnalyzeApkPath: (
    relPath: string,
    options?: { trustedPublisherSha256?: string; deviceSdk?: number; deviceAbis?: string[] }
  ) =>
    withFallback(
      () =>
        request<{ report: import('../../server/lib/apkAnalyzerService').ApkAnalysisReport }>(
          '/api/tools/apk/analyze',
          {
            method: 'POST',
            body: JSON.stringify({ path: relPath, ...options }),
          }
        ),
      () => standaloneToolsApi.toolsAnalyzeApkPath(relPath)
    ),

  toolsAnalyzeApkUpload: (
    file: File,
    options?: { trustedPublisherSha256?: string; deviceSdk?: number }
  ) =>
    withFallback(
      () => {
        const fd = new FormData();
        fd.append('apk', file);
        if (options?.trustedPublisherSha256) {
          fd.append('trustedPublisherSha256', options.trustedPublisherSha256);
        }
        if (options?.deviceSdk !== undefined) {
          fd.append('deviceSdk', String(options.deviceSdk));
        }
        return request<{ report: import('../../server/lib/apkAnalyzerService').ApkAnalysisReport }>(
          '/api/tools/apk/analyze-upload',
          {
            method: 'POST',
            body: fd,
          }
        );
      },
      () => standaloneToolsApi.toolsAnalyzeApkUpload(file)
    ),

  toolsCompareApks: (leftPath: string, rightPath: string) =>
    withFallback(
      () =>
        request<{ report: import('../../server/lib/apkAnalyzerService').ApkComparisonReport }>(
          '/api/tools/apk/compare',
          {
            method: 'POST',
            body: JSON.stringify({ leftPath, rightPath }),
          }
        ),
      () => standaloneToolsApi.toolsCompareApks(leftPath, rightPath)
    ),

  toolsEncryptFile: (payload: {
    sourcePath: string;
    password: string;
    outputPath?: string;
    confirmOverwrite?: boolean;
  }) =>
    withFallback(
      () =>
        request<{
          sourcePath: string;
          outputPath: string;
          algorithm: string;
          originalBytes: number;
          encryptedBytes: number;
        }>('/api/tools/security/encrypt', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneToolsApi.toolsEncryptFile(payload)
    ),

  toolsDecryptFile: (payload: {
    sourcePath: string;
    password: string;
    outputPath?: string;
    confirmOverwrite?: boolean;
  }) =>
    withFallback(
      () =>
        request<{
          sourcePath: string;
          outputPath: string;
          decryptedBytes: number;
        }>('/api/tools/security/decrypt', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneToolsApi.toolsDecryptFile(payload)
    ),

  toolsListVault: () =>
    withFallback(
      () =>
        request<{
          items: Array<{
            id: string;
            label: string;
            encryptedBytes: number;
            createdAt: number;
            algorithm: 'AES-256-GCM';
          }>;
        }>('/api/tools/security/vault'),
      () => standaloneToolsApi.toolsListVault()
    ),

  toolsLockVault: (payload: {
    sourcePath: string;
    password: string;
    label?: string;
    removeOriginal?: boolean;
  }) =>
    withFallback(
      () =>
        request<{
          item: {
            id: string;
            label: string;
            encryptedBytes: number;
            createdAt: number;
            algorithm: 'AES-256-GCM';
          };
        }>('/api/tools/security/vault/lock', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneToolsApi.toolsLockVault(payload)
    ),

  toolsUnlockVault: (payload: {
    vaultId: string;
    password: string;
    destinationFolder?: string;
    confirmOverwrite?: boolean;
    conflictPolicy?: 'fail' | 'overwrite' | 'rename';
  }) =>
    withFallback(
      () =>
        request<{ restoredPath: string; bytes: number; originalName: string }>(
          '/api/tools/security/vault/unlock',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        ),
      () => standaloneToolsApi.toolsUnlockVault(payload)
    ),

  toolsRecoverVault: () =>
    withFallback(
      () =>
        request<{
          recoveredCount: number;
          cleanedTempCount: number;
          totalItems: number;
          items: Array<{
            id: string;
            label: string;
            encryptedBytes: number;
            createdAt: number;
            algorithm: 'AES-256-GCM';
          }>;
        }>('/api/tools/security/vault/recover', { method: 'POST' }),
      () => standaloneToolsApi.toolsRecoverVault()
    ),

  toolsDeleteVaultItem: (vaultId: string, confirmDelete: boolean) =>
    withFallback(
      () =>
        request<{ ok: boolean; remaining: number }>(
          `/api/tools/security/vault/${encodeURIComponent(vaultId)}?confirm=${confirmDelete ? 'true' : 'false'}`,
          { method: 'DELETE' }
        ),
      () => standaloneToolsApi.toolsDeleteVaultItem(vaultId, confirmDelete)
    ),

  toolsFindSensitiveFiles: (
    relPath = '',
    options?: { customPatterns?: string[]; excludeFolders?: string[]; scanContent?: boolean }
  ) => {
    const sp = new URLSearchParams({ path: relPath });
    if (options?.customPatterns && options.customPatterns.length > 0) {
      sp.set('customPatterns', options.customPatterns.join(','));
    }
    if (options?.excludeFolders && options.excludeFolders.length > 0) {
      sp.set('excludeFolders', options.excludeFolders.join(','));
    }
    if (options?.scanContent) {
      sp.set('scanContent', 'true');
    }
    return withFallback(
      () =>
        request<{
          rootPath: string;
          scannedFiles?: number;
          contentScanEnabled?: boolean;
          falsePositiveNote?: string;
          findings: Array<{
            path: string;
            name: string;
            size: number;
            modifiedAt: number;
            category: string;
            advice: string;
            matchSource?: 'filename' | 'content';
          }>;
        }>(`/api/tools/security/sensitive-files?${sp.toString()}`),
      () => standaloneToolsApi.toolsFindSensitiveFiles(relPath, options)
    );
  },

  toolsListHiddenFiles: (relPath = '') =>
    withFallback(
      () =>
        request<{
          rootPath: string;
          hidden: Array<{
            path: string;
            name: string;
            isDirectory: boolean;
            size: number;
            modifiedAt: number;
          }>;
        }>(`/api/tools/security/hidden-files?path=${encodeURIComponent(relPath)}`),
      () => standaloneToolsApi.toolsListHiddenFiles(relPath)
    ),

  toolsInspectCertificate: (relPath: string) =>
    withFallback(
      () =>
        request<{
          certificate: {
            path: string;
            name: string;
            subject: string;
            issuer: string;
            subjectAltName: string | null;
            serialNumber: string;
            validFrom: string;
            validTo: string;
            isCurrentlyValid: boolean;
            isSelfSigned: boolean;
            fingerprint: string;
            fingerprint256: string;
            fingerprint512: string;
            publicKeyType: string;
            ca: boolean;
          };
        }>('/api/tools/security/inspect-cert', {
          method: 'POST',
          body: JSON.stringify({ path: relPath }),
        }),
      () => standaloneToolsApi.toolsInspectCertificate(relPath)
    ),

  toolsLanShareStatus: () =>
    withFallback(
      () => request<{ status: LanShareStatus }>('/api/tools/lan-share/status'),
      () => standaloneToolsApi.toolsLanShareStatus()
    ),

  toolsLanShareStart: (payload: {
    folderPath: string;
    port?: number;
    ttlMinutes?: number;
    mode?: 'send_only' | 'receive_only' | 'two_way';
    allowUpload?: boolean;
  }) =>
    withFallback(
      () =>
        request<{ status: LanShareStatus }>('/api/tools/lan-share/start', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneToolsApi.toolsLanShareStart(payload)
    ),

  toolsLanShareStop: () =>
    withFallback(
      () => request<{ status: LanShareStatus }>('/api/tools/lan-share/stop', { method: 'POST' }),
      () => standaloneToolsApi.toolsLanShareStop()
    ),

  versionsList: (relPath?: string) => {
    const qs = relPath ? `?path=${encodeURIComponent(relPath)}` : '';
    return withFallback(
      () =>
        request<{
          versions: Array<{
            id: string;
            relPath: string;
            fileName: string;
            createdAt: number;
            size: number;
            sha256: string;
            note: string;
          }>;
          totalBytes: number;
          scopeNote: string;
        }>(`/api/versions/list${qs}`),
      () => standaloneToolsApi.versionsList(relPath)
    );
  },

  versionsSnapshot: (path: string, note?: string) =>
    withFallback(
      () =>
        request<{
          version: {
            id: string;
            relPath: string;
            fileName: string;
            createdAt: number;
            size: number;
            sha256: string;
            note: string;
          };
          deduplicated: boolean;
        }>('/api/versions/snapshot', {
          method: 'POST',
          body: JSON.stringify({ path, note }),
        }),
      () => standaloneToolsApi.versionsSnapshot(path, note)
    ),

  versionsRestore: (versionId: string, restoreAsCopy = false) =>
    withFallback(
      () =>
        request<{
          restoredPath: string;
          size: number;
          preRestoreSnapshotId: string | null;
        }>('/api/versions/restore', {
          method: 'POST',
          body: JSON.stringify({ versionId, restoreAsCopy }),
        }),
      () => standaloneToolsApi.versionsRestore(versionId, restoreAsCopy)
    ),

  versionsDelete: (versionId: string) =>
    withFallback(
      () =>
        request<{ ok: boolean; remaining: number }>(
          `/api/versions/${encodeURIComponent(versionId)}`,
          { method: 'DELETE' }
        ),
      () => standaloneToolsApi.versionsDelete(versionId)
    ),
};
