export type StorageProviderId =
  | 'local_internal'
  | 'local_sdcard'
  | 'local_usb'
  | 'cloud_gdrive'
  | 'cloud_onedrive'
  | 'cloud_dropbox'
  | 'cloud_webdav'
  | 'cloud_s3'
  | 'cloud_sftp'
  | 'cloud_smb'
  | 'cloud_ftps'
  | 'cloud_ftp';

export type SyncState =
  | 'local'
  | 'cloud_only'
  | 'downloaded'
  | 'pending_upload'
  | 'pending_download'
  | 'conflict'
  | 'offline_cached';

export interface StorageCapabilities {
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
  canRename: boolean;
  canCreateFolder: boolean;
  canSearch: boolean;
  canRecycle: boolean;
  canShare: boolean;
  supportsServerCopy: boolean;
  supportsStableIds: boolean;
  supportsHiddenFiles: boolean;
  supportsOfflineCache: boolean;
  requiresCredentials: boolean;
  encryptedTransport: boolean;
}

export interface StorageLocation {
  id: string;
  providerId: StorageProviderId;
  accountId: string | null;
  label: string;
  subtitle: string;
  available: boolean;
  availabilityReason?: string;
  totalBytes?: number | null;
  usedBytes?: number | null;
  freeBytes?: number | null;
  isEstimated?: boolean;
  capabilities: StorageCapabilities;
}

export interface StorageItem {
  id: string;
  name: string;
  path: string;
  parentId: string;
  storageProviderId: StorageProviderId;
  accountId: string | null;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  createdAt: number;
  extension: string;
  mimeType: string;
  isHidden: boolean;
  isReadOnly: boolean;
  syncState: SyncState;
  childCount?: number;
  isFavorite?: boolean;
  isBookmarked?: boolean;
  groupId?: string | null;
}

export type OrderingMode = 'manual' | 'auto' | 'custom_groups';
export type AutoSortField = 'name' | 'modifiedAt' | 'createdAt' | 'size' | 'type';
export type SortDirection = 'asc' | 'desc';
export type ViewMode = 'list' | 'grid';

export interface ManualOrderRecord {
  id: string;
  storageProviderId: StorageProviderId;
  accountId: string | null;
  parentFolderId: string;
  childItemId: string;
  orderIndex: number;
  groupId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CustomGroup {
  id: string;
  storageProviderId: StorageProviderId;
  accountId: string | null;
  parentFolderId: string;
  name: string;
  color: string;
  orderIndex: number;
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FolderViewConfig {
  orderingMode: OrderingMode;
  autoSortField: AutoSortField;
  autoSortDirection: SortDirection;
  foldersFirstInAuto: boolean;
  viewMode: ViewMode;
  gridColumns: number;
}

export type AppAssociationMode = 'always' | 'ask_every_time' | 'built_in';

export interface AppAssociationRecord {
  id: string;
  fileTypeKey: string;
  extension: string;
  mimeType: string;
  handlerId: string | null;
  handlerLabel: string | null;
  mode: AppAssociationMode;
  createdAt: number;
  updatedAt: number;
}

export interface HandlerApp {
  id: string;
  label: string;
  description: string;
  category: 'editor' | 'viewer' | 'archive' | 'browser' | 'download' | 'android_app';
  supportedExtensions: string[];
  supportedMimePrefixes: string[];
  isBuiltIn: boolean;
  isAvailable: boolean;
  supportsEdit?: boolean;
  packageName?: string;
  activityName?: string;
  iconBase64?: string | null;
}

export interface RecycleBinEntry {
  id: string;
  originalPath: string;
  originalName: string;
  storageProviderId: StorageProviderId;
  accountId: string | null;
  deletedAt: number;
  size: number;
  isDirectory: boolean;
  mimeType: string;
  storedBlobName: string;
  originReason?: 'deleted' | 'replaced_original';
}

export type SmartSaveMode = 'copy' | 'replace_with_trash';

export interface SmartSaveRecoveryInfo {
  trashEntryId?: string;
  trashOriginalPath?: string;
  preservedTempPath?: string;
  autoRestoredOriginal: boolean;
  details: string;
}

export interface SmartSaveResult {
  ok: boolean;
  mode: SmartSaveMode;
  savedPath: string;
  savedName: string;
  size: number;
  modifiedAt: number;
  verified: boolean;
  trashEntry?: RecycleBinEntry;
  recovery?: SmartSaveRecoveryInfo;
  message: string;
}

export interface BookmarkEntry {
  id: string;
  label: string;
  storageProviderId: StorageProviderId;
  accountId: string | null;
  targetPath: string;
  orderIndex: number;
  createdAt: number;
}

export interface FavoriteEntry {
  id: string;
  storageProviderId: StorageProviderId;
  accountId: string | null;
  itemPath: string;
  itemName: string;
  isDirectory: boolean;
  mimeType: string;
  createdAt: number;
}

export type OperationType =
  | 'copy'
  | 'move'
  | 'delete'
  | 'restore'
  | 'compress'
  | 'extract'
  | 'hash_scan'
  | 'upload'
  | 'download'
  | 'sync'
  | 'backup'
  | 'rename'
  | 'smart_save';

export type OperationStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface OperationRecord {
  id: string;
  type: OperationType;
  title: string;
  sourcePath: string;
  destinationPath?: string;
  status: OperationStatus;
  progress: number;
  totalBytes: number;
  processedBytes: number;
  errorMessage?: string | null;
  createdAt: number;
  completedAt?: number | null;
}

export type CloudConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'expired'
  | 'error'
  | 'not_configured';

export interface CloudAccount {
  id: string;
  providerId: StorageProviderId;
  providerName: string;
  displayName: string;
  accountIdentity: string;
  endpointUrl?: string | null;
  status: CloudConnectionStatus;
  statusDetail: string;
  isDefaultUpload: boolean;
  isEncryptedTransport: boolean;
  allowLocalNetwork?: boolean;
  allowInsecureHttp?: boolean;
  credentialStorage?: 'android_keystore' | 'session_memory' | 'server_vault';
  reauthRequired?: boolean;
  hostKeyFingerprint?: string | null;
  lastSyncedAt?: number | null;
  createdAt: number;
}

export type LanShareMode = 'send_only' | 'receive_only' | 'two_way';

export interface LanShareStatus {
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
  activeInterface?: string | null;
  bindAddress?: string | null;
  bindMode?: string;
  mode?: LanShareMode;
  readOnly?: boolean;
  allowUpload?: boolean;
  uploadsCount?: number;
  connectedPeers?: Array<{ ip: string; userAgent: string; lastSeenAt: number }>;
  unencryptedWarning?: string;
  lifecyclePolicy?: string;
  idleTimeoutMinutes?: number;
  networkChanged?: boolean;
  activeConnections?: number;
}

export type SyncDirection = 'upload' | 'download' | 'two_way';
export type ConflictPolicy = 'keep_local' | 'keep_remote' | 'keep_both' | 'review';

export interface SyncPair {
  id: string;
  name: string;
  localPath: string;
  remoteProviderId: StorageProviderId;
  remoteAccountId: string;
  remotePath: string;
  direction: SyncDirection;
  conflictPolicy: ConflictPolicy;
  scheduleMinutes: number;
  paused: boolean;
  lastRunAt?: number | null;
  lastStatus?: string | null;
  createdAt: number;
}

export interface SyncConflictItem {
  relativePath: string;
  localSize: number;
  localModifiedAt: number;
  remoteSize: number;
  remoteModifiedAt: number;
  reason: string;
}

export interface SyncHistoryEntry {
  id: string;
  syncPairId: string;
  syncPairName: string;
  startedAt: number;
  completedAt: number;
  uploadedCount: number;
  downloadedCount: number;
  conflictCount: number;
  status: 'completed' | 'conflicts' | 'failed';
  summary: string;
}

export interface OfflineCacheEntry {
  id: string;
  storageProviderId: StorageProviderId;
  accountId: string;
  remotePath: string;
  itemName: string;
  size: number;
  cachedAt: number;
  syncState: SyncState;
}

export interface BackupRecord {
  id: string;
  filename: string;
  destinationLabel: string;
  createdAt: number;
  sizeBytes: number;
  manifestVersion: number;
  sha256: string;
  includedScopes: string[];
  verified: boolean;
}

export interface ArchiveEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  compressedSize: number;
  modifiedAt: number;
  isEncrypted?: boolean;
}

export interface DuplicateGroup {
  sha256: string;
  size: number;
  wastedBytes: number;
  files: Array<{
    path: string;
    name: string;
    modifiedAt: number;
    parentPath: string;
  }>;
}

export interface DiffLine {
  type: 'unchanged' | 'added' | 'removed';
  leftLine: number | null;
  rightLine: number | null;
  content: string;
}

export interface FileCompareResult {
  left: {
    name: string;
    path: string;
    size: number;
    modifiedAt: number;
    mimeType: string;
    sha256: string;
    isBinary: boolean;
  };
  right: {
    name: string;
    path: string;
    size: number;
    modifiedAt: number;
    mimeType: string;
    sha256: string;
    isBinary: boolean;
  };
  identicalContent: boolean;
  sameName: boolean;
  sameSize: boolean;
  diffLines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  note?: string;
}

export interface StorageAnalysisReport {
  scannedAt: number;
  volumeTotalBytes: number | null;
  volumeFreeBytes: number | null;
  managedUsedBytes: number;
  isVolumeEstimated: boolean;
  totalFiles: number;
  totalFolders: number;
  categories: Array<{
    key: string;
    label: string;
    bytes: number;
    fileCount: number;
    color: string;
  }>;
  largestFiles: Array<{
    path: string;
    name: string;
    size: number;
    mimeType: string;
    modifiedAt: number;
  }>;
  largestFolders: Array<{
    path: string;
    name: string;
    size: number;
    itemCount: number;
  }>;
  duplicateWastedBytes: number;
  recycleBinBytes: number;
  offlineCacheBytes: number;
  emptyFolders?: Array<{
    path: string;
    name: string;
    modifiedAt: number;
  }>;
  ageBuckets?: Array<{
    key: 'under_7d' | '7d_to_30d' | '30d_to_180d' | 'over_180d';
    label: string;
    fileCount: number;
    bytes: number;
  }>;
}

export interface CloudSettings {
  defaultUploadProvider: 'auto' | 'cloud_gdrive' | 'cloud_webdav';
  defaultDownloadBehavior: 'ask' | 'internal_downloads' | 'browser_download';
  autoSyncEnabled: boolean;
  wifiOnlySync: boolean;
  backgroundSyncEnabled: boolean;
  maxUploadRateKbps: number;
  maxDownloadRateKbps: number;
  conflictPolicy: 'keep_both' | 'overwrite' | 'skip';
  notificationsEnabled: boolean;
  backupDestination: 'local_vault' | 'webdav';
  storageWarningThresholdPercent: number;
}

export interface CloudQuotaEntry {
  providerId: StorageProviderId;
  providerName: string;
  accountId: string | null;
  accountLabel: string;
  connected: boolean;
  quotaSupported: boolean;
  usedBytes: number | null;
  totalBytes: number | null;
  availableBytes: number | null;
  unlimited?: boolean;
  error?: string | null;
  fetchedAt: number;
}

export interface CloudSearchResult {
  id: string;
  name: string;
  path: string;
  parentPath: string;
  providerId: StorageProviderId;
  providerName: string;
  accountId: string | null;
  accountLabel: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  extension: string;
  mimeType: string;
  webViewLink?: string;
}

export type ToolCategoryId =
  | 'files'
  | 'pdf'
  | 'apk'
  | 'archive'
  | 'media'
  | 'code'
  | 'storage'
  | 'network'
  | 'security';

export interface ToolboxUsageEntry {
  toolId: string;
  lastUsedAt: number;
  launchCount: number;
}

export interface ToolboxPreferences {
  favorites: string[];
  recentUsage: ToolboxUsageEntry[];
  disabledToolIds: string[];
  categoryOrder: ToolCategoryId[];
  recentSearches: string[];
}

export interface UserPreferences {
  theme: 'light' | 'dark' | 'system';
  showHiddenFiles: boolean;
  defaultOrderingMode: OrderingMode;
  defaultViewMode: ViewMode;
  gridColumns: number;
  recycleBinRetentionDays: number;
  rootModeEnabled: boolean;
  confirmBeforeDelete: boolean;
  maxOfflineCacheMb: number;
  recentClearedAt?: number;
  cloudSettings?: CloudSettings;
  toolboxPreferences?: ToolboxPreferences;
}

export type NavSection =
  | 'home'
  | 'internal'
  | 'google_drive'
  | 'sdcard'
  | 'usb'
  | 'cloud'
  | 'tools'
  | 'dual_pane'
  | 'recent'
  | 'favorites'
  | 'bookmarks'
  | 'archives'
  | 'transfers'
  | 'recycle_bin'
  | 'duplicates'
  | 'compare'
  | 'storage_analyzer'
  | 'app_builder'
  | 'settings';
