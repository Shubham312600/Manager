import { Capacitor } from '@capacitor/core';
import type {
  AppAssociationMode,
  AppAssociationRecord,
  ArchiveEntry,
  BackupRecord,
  BookmarkEntry,
  CloudAccount,
  CloudQuotaEntry,
  CloudSearchResult,
  CustomGroup,
  DuplicateGroup,
  FavoriteEntry,
  FileCompareResult,
  FolderViewConfig,
  ManualOrderRecord,
  OfflineCacheEntry,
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
import { standaloneApi } from './standaloneStorage';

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
  warning?: string;
  runtimeSupport: 'live_http' | 'requires_provider_oauth_credentials';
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
      return { ok: true, version: '1.6.1' };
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
      () => standaloneApi.getOverview()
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
      () => standaloneApi.listDirectory(providerId, accountId, dirPath, showHidden)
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
      () => standaloneApi.createFolder(providerId, accountId, parentPath, name)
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
      () => standaloneApi.createFile(providerId, accountId, parentPath, name, content)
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
      () => standaloneApi.uploadFiles(providerId, accountId, parentPath, files)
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
      const res = await standaloneApi.uploadFiles(providerId, accountId, parentPath, files);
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
      () => standaloneApi.renameItem(providerId, accountId, itemPath, newName)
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
      () => standaloneApi.transferItems(payload)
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
      () => standaloneApi.deleteItems(providerId, accountId, paths, permanent)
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
      () => standaloneApi.readTextContent(providerId, accountId, itemPath)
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
      () => standaloneApi.saveTextContent(providerId, accountId, itemPath, content)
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
  listArchive: (providerId: StorageProviderId, accountId: string | null, archivePath: string) => {
    const params = new URLSearchParams({ providerId, path: archivePath });
    if (accountId) params.set('accountId', accountId);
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
    format: 'zip' | 'tar' | 'tar.gz' | 'gz';
  }) =>
    withFallback(
      () =>
        request<{ path: string; sizeBytes: number; entryCount: number }>('/api/archives/create', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () =>
        standaloneApi.createArchive({
          ...payload,
          format: payload.format === 'gz' ? 'zip' : payload.format,
        })
    ),

  extractArchive: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    archivePath: string;
    destDir: string;
    selectedEntries?: string[];
    conflictPolicy?: 'rename' | 'skip' | 'overwrite' | 'fail';
  }) =>
    withFallback(
      () =>
        request<{ extractedCount: number; extractedBytes: number }>('/api/archives/extract', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.extractArchive(payload)
    ),

  testArchive: (providerId: StorageProviderId, accountId: string | null, archivePath: string) =>
    withFallback(
      () =>
        request<{ ok: boolean; format: string; entryCount: number; totalBytes: number; issues: string[] }>(
          '/api/archives/test',
          {
            method: 'POST',
            body: JSON.stringify({ providerId, accountId, archivePath }),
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
  }) =>
    withFallback(
      () =>
        request<{ scannedFiles: number; groups: DuplicateGroup[]; totalWastedBytes: number }>(
          '/api/duplicates/scan',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        ),
      () => standaloneApi.scanDuplicates(payload)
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
      () => standaloneApi.getCloudAccounts()
    ),
  getCloudQuotas: () =>
    withFallback(
      () => request<{ quotas: CloudQuotaEntry[] }>('/api/cloud/quota'),
      async () => ({ quotas: [] })
    ),
  addCloudAccount: (payload: {
    providerId: StorageProviderId;
    displayName: string;
    accountIdentity: string;
    endpointUrl?: string;
    username?: string;
    password?: string;
    hostKeyFingerprint?: string;
    acknowledgeInsecureFtp?: boolean;
    allowLocalNetwork?: boolean;
  }) =>
    withFallback(
      () =>
        request<{ account: CloudAccount }>('/api/cloud/accounts', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.addCloudAccount()
    ),
  updateCloudAccount: (
    id: string,
    patch: {
      displayName?: string;
      accountIdentity?: string;
      endpointUrl?: string;
      username?: string;
      password?: string;
      allowLocalNetwork?: boolean;
    }
  ) =>
    withFallback(
      () =>
        request<{ account: CloudAccount }>(`/api/cloud/accounts/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
      () => standaloneApi.addCloudAccount()
    ),
  testCloudAccount: (id: string) =>
    withFallback(
      () =>
        request<{ account: CloudAccount }>(`/api/cloud/accounts/${encodeURIComponent(id)}/test`, {
          method: 'POST',
        }),
      () => standaloneApi.addCloudAccount()
    ),
  setDefaultCloudAccount: (id: string) =>
    withFallback(
      () =>
        request<{ ok: boolean }>(`/api/cloud/accounts/${encodeURIComponent(id)}/default`, {
          method: 'POST',
        }),
      () => standaloneApi.setDefaultCloudAccount()
    ),
  deleteCloudAccount: (id: string) =>
    withFallback(
      () => request<{ ok: boolean }>(`/api/cloud/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      () => standaloneApi.deleteCloudAccount()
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
      async () => ({ results: [], searchedAccounts: [], errors: [] })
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
      async () => {
        throw new Error('Cloud-to-cloud transfer requires the backend server.');
      }
    ),

  getSyncPairs: () =>
    withFallback(
      () => request<{ pairs: SyncPair[]; history: SyncHistoryEntry[] }>('/api/sync/pairs'),
      () => standaloneApi.getSyncPairs()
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
      () => standaloneApi.createSyncPair()
    ),
  togglePauseSyncPair: (id: string, paused: boolean) =>
    withFallback(
      () =>
        request<{ pair: SyncPair }>(`/api/sync/pairs/${encodeURIComponent(id)}/pause`, {
          method: 'PUT',
          body: JSON.stringify({ paused }),
        }),
      () => standaloneApi.togglePauseSyncPair()
    ),
  runSyncPair: (id: string) =>
    withFallback(
      () =>
        request<{ history: SyncHistoryEntry; conflicts: SyncConflictItem[] }>(
          `/api/sync/pairs/${encodeURIComponent(id)}/run`,
          { method: 'POST' }
        ),
      () => standaloneApi.runSyncPair()
    ),
  deleteSyncPair: (id: string) =>
    withFallback(
      () => request<{ ok: boolean }>(`/api/sync/pairs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      () => standaloneApi.deleteSyncPair()
    ),

  getOfflineCache: () =>
    withFallback(
      () => request<{ entries: OfflineCacheEntry[]; totalBytes: number }>('/api/offline-cache'),
      () => standaloneApi.getOfflineCache()
    ),
  pinOfflineCache: (providerId: StorageProviderId, accountId: string, remotePath: string) =>
    withFallback(
      () =>
        request<{ size: number; itemName: string }>('/api/offline-cache/pin', {
          method: 'POST',
          body: JSON.stringify({ providerId, accountId, remotePath }),
        }),
      () => standaloneApi.pinOfflineCache()
    ),
  clearOfflineCache: () =>
    withFallback(
      () => request<{ ok: boolean }>('/api/offline-cache/clear', { method: 'POST' }),
      () => standaloneApi.clearOfflineCache()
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
  restoreBackup: (id: string) =>
    withFallback(
      () =>
        request<{ restoredScopes: string[]; integrityVerified: boolean }>(
          `/api/backups/${encodeURIComponent(id)}/restore`,
          { method: 'POST' }
        ),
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

  // Tools & Utilities API
  toolsBatchRename: (operations: Array<{ sourcePath: string; newName: string }>) =>
    request<{
      renamed: Array<{ from: string; to: string }>;
      undoOperations: Array<{ sourcePath: string; newName: string }>;
    }>('/api/tools/batch-rename', {
      method: 'POST',
      body: JSON.stringify({ operations }),
    }),

  toolsComputeChecksums: (paths: string[], algorithms: Array<'md5' | 'sha1' | 'sha256' | 'sha512'>) =>
    request<{
      results: Array<{
        path: string;
        name: string;
        size: number;
        hashes: Partial<Record<'md5' | 'sha1' | 'sha256' | 'sha512', string>>;
      }>;
    }>('/api/tools/checksum', {
      method: 'POST',
      body: JSON.stringify({ paths, algorithms }),
    }),

  toolsSplitFile: (payload: {
    sourcePath: string;
    partSizeBytes?: number;
    partCount?: number;
    targetFolder?: string;
  }) =>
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

  toolsJoinFiles: (payload: {
    partPaths: string[];
    targetPath: string;
    expectedSha256?: string;
    confirmOverwrite?: boolean;
  }) =>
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

  getArchiveCapabilities: () =>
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

  toolsInspectMagicAndHex: (relPath: string, offset = 0, length = 2048) =>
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
        note?: string;
      };
      hexDump: Array<{ offset: string; hex: string; ascii: string }>;
    }>(
      `/api/tools/inspect-magic?path=${encodeURIComponent(relPath)}&offset=${offset}&length=${length}`
    ),

  toolsFolderSize: (relPath = '') =>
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

  toolsFindEmptyFolders: (relPath = '') =>
    request<{
      rootPath: string;
      emptyFolders: Array<{ path: string; name: string; modifiedAt: number }>;
    }>(`/api/tools/empty-folders?path=${encodeURIComponent(relPath)}`),

  toolsDeleteEmptyFolders: (paths: string[], confirmDelete: boolean) =>
    request<{ deleted: string[]; skipped: Array<{ path: string; reason: string }> }>(
      '/api/tools/empty-folders/delete',
      {
        method: 'POST',
        body: JSON.stringify({ paths, confirmDelete }),
      }
    ),

  toolsFindLargeFiles: (relPath = '', minBytes = 1024 * 1024, limit = 100) =>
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

  toolsDirectoryTree: (relPath = '', maxDepth = 4) =>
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

  toolsFileAgeAndTemp: (relPath = '') =>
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

  toolsContentSearch: (payload: {
    path: string;
    query: string;
    isRegex?: boolean;
    caseSensitive?: boolean;
    maxMatches?: number;
  }) =>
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

  toolsFolderCompare: (leftPath: string, rightPath: string, compareHash = false) =>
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

  toolsFolderSync: (payload: {
    sourcePath: string;
    targetPath: string;
    relativePaths: string[];
    confirmOverwrite: boolean;
  }) =>
    request<{ copied: string[]; skipped: Array<{ path: string; reason: string }> }>(
      '/api/tools/folder-sync',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  toolsOrganizeFolder: (
    relPath: string,
    mode: 'by_category' | 'by_extension' | 'by_year_month',
    apply: boolean
  ) =>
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

  toolsArchiveBatchExtract: (
    archivePaths: string[],
    targetFolder: string,
    confirmOverwrite: boolean
  ) =>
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

  toolsArchiveSearch: (folderPath: string, query: string) =>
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

  toolsArchiveCompare: (leftPath: string, rightPath: string) =>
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

  toolsArchiveBenchmark: (relPath: string) =>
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

  toolsAnalyzeApkPath: (relPath: string) =>
    request<{ report: import('../../server/lib/apkAnalyzerService').ApkAnalysisReport }>(
      '/api/tools/apk/analyze',
      {
        method: 'POST',
        body: JSON.stringify({ path: relPath }),
      }
    ),

  toolsAnalyzeApkUpload: (file: File) => {
    const fd = new FormData();
    fd.append('apk', file);
    return request<{ report: import('../../server/lib/apkAnalyzerService').ApkAnalysisReport }>(
      '/api/tools/apk/analyze-upload',
      {
        method: 'POST',
        body: fd,
      }
    );
  },

  toolsCompareApks: (leftPath: string, rightPath: string) =>
    request<{ report: import('../../server/lib/apkAnalyzerService').ApkComparisonReport }>(
      '/api/tools/apk/compare',
      {
        method: 'POST',
        body: JSON.stringify({ leftPath, rightPath }),
      }
    ),

  toolsEncryptFile: (payload: {
    sourcePath: string;
    password: string;
    outputPath?: string;
    confirmOverwrite?: boolean;
  }) =>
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

  toolsDecryptFile: (payload: {
    sourcePath: string;
    password: string;
    outputPath?: string;
    confirmOverwrite?: boolean;
  }) =>
    request<{
      sourcePath: string;
      outputPath: string;
      decryptedBytes: number;
    }>('/api/tools/security/decrypt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toolsListVault: () =>
    request<{
      items: Array<{
        id: string;
        label: string;
        encryptedBytes: number;
        createdAt: number;
        algorithm: 'AES-256-GCM';
      }>;
    }>('/api/tools/security/vault'),

  toolsLockVault: (payload: {
    sourcePath: string;
    password: string;
    label?: string;
    removeOriginal?: boolean;
  }) =>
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

  toolsUnlockVault: (payload: {
    vaultId: string;
    password: string;
    destinationFolder?: string;
    confirmOverwrite?: boolean;
  }) =>
    request<{ restoredPath: string; bytes: number; originalName: string }>(
      '/api/tools/security/vault/unlock',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  toolsDeleteVaultItem: (vaultId: string, confirmDelete: boolean) =>
    request<{ ok: boolean; remaining: number }>(
      `/api/tools/security/vault/${encodeURIComponent(vaultId)}?confirm=${confirmDelete ? 'true' : 'false'}`,
      { method: 'DELETE' }
    ),

  toolsFindSensitiveFiles: (relPath = '') =>
    request<{
      rootPath: string;
      findings: Array<{
        path: string;
        name: string;
        size: number;
        modifiedAt: number;
        category: string;
        advice: string;
      }>;
    }>(`/api/tools/security/sensitive-files?path=${encodeURIComponent(relPath)}`),

  toolsListHiddenFiles: (relPath = '') =>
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

  toolsInspectCertificate: (relPath: string) =>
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

  toolsLanShareStatus: () =>
    request<{
      status: {
        active: boolean;
        folderPath: string | null;
        port: number | null;
        token: string | null;
        urls: string[];
        primaryUrl: string | null;
        startedAt: number | null;
        expiresAt: number | null;
        downloadsCount: number;
        requestsCount: number;
      };
    }>('/api/tools/lan-share/status'),

  toolsLanShareStart: (payload: { folderPath: string; port?: number; ttlMinutes?: number }) =>
    request<{
      status: {
        active: boolean;
        folderPath: string | null;
        port: number | null;
        token: string | null;
        urls: string[];
        primaryUrl: string | null;
        startedAt: number | null;
        expiresAt: number | null;
        downloadsCount: number;
        requestsCount: number;
      };
    }>('/api/tools/lan-share/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toolsLanShareStop: () =>
    request<{
      status: {
        active: boolean;
        folderPath: string | null;
        port: number | null;
        token: string | null;
        urls: string[];
        primaryUrl: string | null;
        startedAt: number | null;
        expiresAt: number | null;
        downloadsCount: number;
        requestsCount: number;
      };
    }>('/api/tools/lan-share/stop', { method: 'POST' }),
};
