import { Capacitor } from '@capacitor/core';
import type {
  AppAssociationMode,
  AppAssociationRecord,
  ArchiveEntry,
  BackupRecord,
  BookmarkEntry,
  CloudAccount,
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
import { standaloneApi } from './standaloneStorage';

const API_BASE_URL = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ||
  ''
).replace(/\/+$/, '');

let standaloneFallbackActive = Capacitor.isNativePlatform() && !API_BASE_URL;

export class BackendUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackendUnavailableError';
  }
}

export function isStandaloneMode(): boolean {
  return standaloneFallbackActive;
}

export function resolveApiUrl(url: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

export async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.toLowerCase().includes('application/json');

  if (!isJson) {
    if (!API_BASE_URL) {
      standaloneFallbackActive = true;
      throw new BackendUnavailableError(
        `Expected JSON API response but received "${contentType || 'unknown'}" (HTTP ${res.status})`
      );
    }
    throw new Error(`Unexpected non-JSON response (${res.status})`);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    if (!API_BASE_URL) {
      standaloneFallbackActive = true;
      throw new BackendUnavailableError('Invalid JSON response from local origin');
    }
    throw new Error(`Invalid JSON response (${res.status})`);
  }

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

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(resolveApiUrl(url), {
      headers: options?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch (networkErr) {
    if (!API_BASE_URL) {
      standaloneFallbackActive = true;
      throw new BackendUnavailableError(
        networkErr instanceof Error ? networkErr.message : 'Backend unreachable'
      );
    }
    throw networkErr;
  }
  return parseJsonResponse<T>(res);
}

async function withFallback<T>(remote: () => Promise<T>, local: () => Promise<T>): Promise<T> {
  if (standaloneFallbackActive) {
    return local();
  }
  try {
    return await remote();
  } catch (err) {
    if (err instanceof BackendUnavailableError) {
      return local();
    }
    throw err;
  }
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
  authType: 'oauth_pkce' | 'webdav' | 'server_credentials' | 's3_keys' | 'dev_sandbox';
  encryptedByDefault: boolean;
  warning?: string;
  runtimeSupport: 'live_http' | 'local_sandbox' | 'requires_provider_oauth_credentials';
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
        const res = await fetch(resolveApiUrl('/api/files/smart-save'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.toLowerCase().includes('application/json')) {
          return parseJsonResponse<SmartSaveResult>(res);
        }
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
    format: 'zip' | 'tar' | 'tar.gz';
  }) =>
    withFallback(
      () =>
        request<{ path: string; sizeBytes: number; entryCount: number }>('/api/archives/create', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      () => standaloneApi.createArchive(payload)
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
  addCloudAccount: (payload: {
    providerId: StorageProviderId;
    displayName: string;
    accountIdentity: string;
    endpointUrl?: string;
    username?: string;
    password?: string;
    hostKeyFingerprint?: string;
    acknowledgeInsecureFtp?: boolean;
  }) =>
    withFallback(
      () =>
        request<{ account: CloudAccount }>('/api/cloud/accounts', {
          method: 'POST',
          body: JSON.stringify(payload),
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
  getRootStatus: () =>
    withFallback(
      () => request<{ available: boolean; enabledByUser: boolean; reason: string }>('/api/root-status'),
      () => standaloneApi.getRootStatus()
    ),
};
