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
  StorageAnalysisReport,
  StorageItem,
  StorageLocation,
  StorageProviderId,
  SyncConflictItem,
  SyncHistoryEntry,
  SyncPair,
  UserPreferences,
} from '../types/fileManager';

const API_BASE_URL = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ||
  ''
).replace(/\/+$/, '');

function resolveApiUrl(url: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(url), {
    headers: options?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      payload?: unknown;
    };
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data as T;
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

export const api = {
  getOverview: () => request<OverviewResponse>('/api/overview'),
  getLocations: () => request<{ locations: StorageLocation[] }>('/api/locations'),

  listDirectory: (
    providerId: StorageProviderId,
    accountId: string | null,
    dirPath: string,
    showHidden?: boolean
  ) => {
    const params = new URLSearchParams({ providerId, path: dirPath });
    if (accountId) params.set('accountId', accountId);
    if (showHidden !== undefined) params.set('showHidden', String(showHidden));
    return request<DirectoryResponse>(`/api/files?${params.toString()}`);
  },

  createFolder: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentPath: string,
    name: string
  ) =>
    request<{ path: string }>('/api/files/folder', {
      method: 'POST',
      body: JSON.stringify({ providerId, accountId, parentPath, name }),
    }),

  createFile: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentPath: string,
    name: string,
    content = ''
  ) =>
    request<{ path: string }>('/api/files/file', {
      method: 'POST',
      body: JSON.stringify({ providerId, accountId, parentPath, name, content }),
    }),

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
    return request<{ uploaded: string[] }>('/api/files/upload', { method: 'POST', body: fd });
  },

  renameItem: (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    newName: string
  ) =>
    request<{ path: string }>('/api/files/rename', {
      method: 'POST',
      body: JSON.stringify({ providerId, accountId, itemPath, newName }),
    }),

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
    request<{ processed: string[]; skipped: string[] }>('/api/files/transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteItems: (
    providerId: StorageProviderId,
    accountId: string | null,
    paths: string[],
    permanent = false
  ) =>
    request<{ deletedCount: number; recycledCount: number }>('/api/files/delete', {
      method: 'POST',
      body: JSON.stringify({ providerId, accountId, paths, permanent }),
    }),

  readTextContent: (providerId: StorageProviderId, accountId: string | null, itemPath: string) => {
    const params = new URLSearchParams({ providerId, path: itemPath });
    if (accountId) params.set('accountId', accountId);
    return request<{
      path: string;
      name: string;
      size: number;
      modifiedAt: number;
      encoding: string;
      lineEnding: string;
      readOnly: boolean;
      content: string;
    }>(`/api/files/content?${params.toString()}`);
  },

  saveTextContent: (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    content: string
  ) =>
    request<{ path: string; size: number; modifiedAt: number }>('/api/files/content', {
      method: 'PUT',
      body: JSON.stringify({ providerId, accountId, itemPath, content }),
    }),

  getRawFileUrl: (
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    download = false
  ) => {
    const params = new URLSearchParams({ providerId, path: itemPath });
    if (accountId) params.set('accountId', accountId);
    if (download) params.set('download', '1');
    return resolveApiUrl(`/api/files/raw?${params.toString()}`);
  },

  getProperties: (providerId: StorageProviderId, accountId: string | null, itemPath: string) => {
    const params = new URLSearchParams({ providerId, path: itemPath });
    if (accountId) params.set('accountId', accountId);
    return request<{
      name: string;
      path: string;
      storageProviderId: StorageProviderId;
      isDirectory: boolean;
      size: number;
      modifiedAt: number;
      createdAt: number;
      mimeType: string;
      sha256: string | null;
      permissions: string;
    }>(`/api/files/properties?${params.toString()}`);
  },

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
    return request<{ results: StorageItem[] }>(`/api/search?${sp.toString()}`);
  },

  saveManualOrder: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    orderedItems: Array<{ childItemId: string; orderIndex: number; groupId?: string | null }>
  ) =>
    request<{ ok: boolean }>('/api/manual-order', {
      method: 'PUT',
      body: JSON.stringify({ providerId, accountId, parentFolderId, orderedItems }),
    }),

  saveFolderConfig: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    config: FolderViewConfig
  ) =>
    request<{ ok: boolean }>('/api/folder-config', {
      method: 'PUT',
      body: JSON.stringify({ providerId, accountId, parentFolderId, config }),
    }),

  createCustomGroup: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    name: string,
    color: string
  ) =>
    request<{ group: CustomGroup }>('/api/custom-groups', {
      method: 'POST',
      body: JSON.stringify({ providerId, accountId, parentFolderId, name, color }),
    }),

  deleteCustomGroup: (id: string) =>
    request<{ ok: boolean }>(`/api/custom-groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  assignItemToGroup: (
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    childItemId: string,
    groupId: string | null
  ) =>
    request<{ ok: boolean }>('/api/custom-groups/assign', {
      method: 'PUT',
      body: JSON.stringify({ providerId, accountId, parentFolderId, childItemId, groupId }),
    }),

  // Archives
  listArchive: (providerId: StorageProviderId, accountId: string | null, archivePath: string) => {
    const params = new URLSearchParams({ providerId, path: archivePath });
    if (accountId) params.set('accountId', accountId);
    return request<{
      format: string;
      entries: ArchiveEntry[];
      totalUncompressedBytes: number;
      supportsModification: boolean;
    }>(`/api/archives/list?${params.toString()}`);
  },

  createArchive: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    sourcePaths: string[];
    destDir: string;
    archiveName: string;
    format: 'zip' | 'tar' | 'tar.gz';
  }) =>
    request<{ path: string; sizeBytes: number; entryCount: number }>('/api/archives/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  extractArchive: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    archivePath: string;
    destDir: string;
    selectedEntries?: string[];
  }) =>
    request<{ extractedCount: number; extractedBytes: number }>('/api/archives/extract', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  testArchive: (providerId: StorageProviderId, accountId: string | null, archivePath: string) =>
    request<{ ok: boolean; format: string; entryCount: number; totalBytes: number; issues: string[] }>(
      '/api/archives/test',
      {
        method: 'POST',
        body: JSON.stringify({ providerId, accountId, archivePath }),
      }
    ),

  modifyArchiveEntry: (payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    archivePath: string;
    action: 'rename' | 'remove';
    entryPath: string;
    newName?: string;
  }) =>
    request<{ ok: boolean }>('/api/archives/modify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Recycle Bin
  getRecycleBin: () => request<{ entries: RecycleBinEntry[]; totalBytes: number }>('/api/recycle-bin'),
  restoreRecycleBin: (ids: string[], conflictPolicy: 'rename' | 'replace' | 'skip' = 'rename') =>
    request<{ restored: string[]; skipped: string[] }>('/api/recycle-bin/restore', {
      method: 'POST',
      body: JSON.stringify({ ids, conflictPolicy }),
    }),
  deleteRecycleBin: (ids: string[]) =>
    request<{ removed: number }>('/api/recycle-bin/delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  emptyRecycleBin: () => request<{ removed: number }>('/api/recycle-bin/empty', { method: 'POST' }),

  // Duplicates, Compare, Storage Analyzer
  scanDuplicates: (payload: {
    scopePath?: string;
    excludeExtensions?: string[];
    excludeFolders?: string[];
  }) =>
    request<{ scannedFiles: number; groups: DuplicateGroup[]; totalWastedBytes: number }>(
      '/api/duplicates/scan',
      {
        method: 'POST',
        body: JSON.stringify(payload),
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
    request<FileCompareResult>('/api/compare', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getStorageAnalysis: () => request<StorageAnalysisReport>('/api/storage-analysis'),

  // Bookmarks & Favorites
  getBookmarks: () => request<{ bookmarks: BookmarkEntry[] }>('/api/bookmarks'),
  addBookmark: (payload: {
    label: string;
    storageProviderId: StorageProviderId;
    accountId: string | null;
    targetPath: string;
  }) =>
    request<{ bookmark: BookmarkEntry }>('/api/bookmarks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reorderBookmarks: (orderedIds: string[]) =>
    request<{ ok: boolean }>('/api/bookmarks/reorder', {
      method: 'PUT',
      body: JSON.stringify({ orderedIds }),
    }),
  renameBookmark: (id: string, label: string) =>
    request<{ ok: boolean }>(`/api/bookmarks/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ label }),
    }),
  deleteBookmark: (id: string) =>
    request<{ ok: boolean }>(`/api/bookmarks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getFavorites: () => request<{ favorites: FavoriteEntry[] }>('/api/favorites'),
  toggleFavorite: (payload: {
    storageProviderId: StorageProviderId;
    accountId: string | null;
    itemPath: string;
    itemName: string;
    isDirectory: boolean;
    mimeType: string;
  }) =>
    request<{ favorited: boolean; entry?: FavoriteEntry }>('/api/favorites/toggle', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // App Associations (Spec §46)
  getAppAssociations: () =>
    request<{ associations: AppAssociationRecord[] }>('/api/app-associations'),
  saveAppAssociation: (payload: {
    fileTypeKey: string;
    extension: string;
    mimeType: string;
    handlerId: string | null;
    handlerLabel: string | null;
    mode: AppAssociationMode;
  }) =>
    request<{ association: AppAssociationRecord }>('/api/app-associations', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteAppAssociation: (id: string) =>
    request<{ ok: boolean }>(`/api/app-associations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  resetAllAppAssociations: () =>
    request<{ ok: boolean }>('/api/app-associations/reset-all', { method: 'POST' }),

  // Cloud, Sync, Offline Cache, Backups
  getCloudCatalog: () => request<{ providers: CloudProviderCatalogItem[] }>('/api/cloud/catalog'),
  getCloudAccounts: () => request<{ accounts: CloudAccount[] }>('/api/cloud/accounts'),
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
    request<{ account: CloudAccount }>('/api/cloud/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setDefaultCloudAccount: (id: string) =>
    request<{ ok: boolean }>(`/api/cloud/accounts/${encodeURIComponent(id)}/default`, {
      method: 'POST',
    }),
  deleteCloudAccount: (id: string) =>
    request<{ ok: boolean }>(`/api/cloud/accounts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getSyncPairs: () => request<{ pairs: SyncPair[]; history: SyncHistoryEntry[] }>('/api/sync/pairs'),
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
    request<{ pair: SyncPair }>('/api/sync/pairs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  togglePauseSyncPair: (id: string, paused: boolean) =>
    request<{ pair: SyncPair }>(`/api/sync/pairs/${encodeURIComponent(id)}/pause`, {
      method: 'PUT',
      body: JSON.stringify({ paused }),
    }),
  runSyncPair: (id: string) =>
    request<{ history: SyncHistoryEntry; conflicts: SyncConflictItem[] }>(
      `/api/sync/pairs/${encodeURIComponent(id)}/run`,
      { method: 'POST' }
    ),
  deleteSyncPair: (id: string) =>
    request<{ ok: boolean }>(`/api/sync/pairs/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getOfflineCache: () =>
    request<{ entries: OfflineCacheEntry[]; totalBytes: number }>('/api/offline-cache'),
  pinOfflineCache: (providerId: StorageProviderId, accountId: string, remotePath: string) =>
    request<{ size: number; itemName: string }>('/api/offline-cache/pin', {
      method: 'POST',
      body: JSON.stringify({ providerId, accountId, remotePath }),
    }),
  clearOfflineCache: () => request<{ ok: boolean }>('/api/offline-cache/clear', { method: 'POST' }),

  getBackups: () => request<{ backups: BackupRecord[] }>('/api/backups'),
  createBackup: (payload: {
    includeSettings: boolean;
    includeBookmarksFavorites: boolean;
    includeManualOrder: boolean;
    includeAppAssociations: boolean;
    includeSyncConfig: boolean;
    destinationLabel?: string;
  }) =>
    request<{ backup: BackupRecord }>('/api/backups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  restoreBackup: (id: string) =>
    request<{ restoredScopes: string[]; integrityVerified: boolean }>(
      `/api/backups/${encodeURIComponent(id)}/restore`,
      { method: 'POST' }
    ),
  deleteBackup: (id: string) =>
    request<{ ok: boolean }>(`/api/backups/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Operations, Preferences, Exclusions, Root
  getOperations: () => request<{ operations: OperationRecord[] }>('/api/operations'),
  getPreferences: () => request<{ preferences: UserPreferences }>('/api/preferences'),
  updatePreferences: (patch: Partial<UserPreferences>) =>
    request<{ preferences: UserPreferences }>('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  getExcludedFolders: () => request<{ folders: string[] }>('/api/excluded-folders'),
  addExcludedFolder: (folderPath: string) =>
    request<{ folders: string[] }>('/api/excluded-folders', {
      method: 'POST',
      body: JSON.stringify({ path: folderPath }),
    }),
  removeExcludedFolder: (folderPath: string) =>
    request<{ folders: string[] }>(
      `/api/excluded-folders?path=${encodeURIComponent(folderPath)}`,
      { method: 'DELETE' }
    ),
  getRootStatus: () =>
    request<{ available: boolean; enabledByUser: boolean; reason: string }>('/api/root-status'),
};
