import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import JSZip from 'jszip';
import { computeLineDiff } from './diffEngine';
import {
  changeNativeFileOwner,
  changeNativeFilePermissions,
  getNativeDetailedProperties,
  getNativeStorageStats,
  modifyNativeFileTime,
  type NativeStorageStats,
} from './capacitorNative';
import { formatPosixSymbolic, normalizeOctalModeString } from './posixUtils';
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
import type { CloudProviderCatalogItem, DirectoryResponse, OverviewResponse } from './api';

const STATE_KEY = 'nexus_standalone_state_v1';

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  theme: 'dark',
  showHiddenFiles: false,
  defaultOrderingMode: 'manual',
  defaultViewMode: 'list',
  gridColumns: 4,
  recycleBinRetentionDays: 30,
  rootModeEnabled: false,
  confirmBeforeDelete: true,
  maxOfflineCacheMb: 512,
};

const DEFAULT_FOLDER_VIEW_CONFIG: FolderViewConfig = {
  orderingMode: 'manual',
  autoSortField: 'name',
  autoSortDirection: 'asc',
  foldersFirstInAuto: true,
  viewMode: 'list',
  gridColumns: 4,
};

interface VirtualFileNode {
  path: string;
  isDirectory: boolean;
  content: string; // UTF-8 text or base64 for binary
  isBase64?: boolean;
  size: number;
  createdAt: number;
  modifiedAt: number;
  permissions?: string;
  ownerName?: string;
  ownerUid?: number;
  groupName?: string;
  groupGid?: number;
}

interface StandaloneState {
  preferences: UserPreferences;
  manualOrders: Record<string, ManualOrderRecord[]>;
  folderConfigs: Record<string, FolderViewConfig>;
  customGroups: CustomGroup[];
  bookmarks: BookmarkEntry[];
  favorites: FavoriteEntry[];
  associations: AppAssociationRecord[];
  recycleBin: Array<RecycleBinEntry & { content?: string; isBase64?: boolean }>;
  operations: OperationRecord[];
  excludedFolders: string[];
  backups: BackupRecord[];
  virtualFiles: Record<string, VirtualFileNode>;
}

const memoryStorage = new Map<string, string>();

function readRawStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Fallback to in-memory storage in restricted environments or Node tests
  }
  return memoryStorage.get(key) ?? null;
}

function writeRawStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return;
    }
  } catch {
    // Fallback to in-memory storage
  }
  memoryStorage.set(key, value);
}

function createInitialState(): StandaloneState {
  return {
    preferences: { ...DEFAULT_USER_PREFERENCES },
    manualOrders: {},
    folderConfigs: {},
    customGroups: [],
    bookmarks: [],
    favorites: [],
    associations: [],
    recycleBin: [],
    operations: [],
    excludedFolders: [],
    backups: [],
    virtualFiles: {},
  };
}

function loadState(): StandaloneState {
  const raw = readRawStorage(STATE_KEY);
  if (!raw) {
    const initial = createInitialState();
    writeRawStorage(STATE_KEY, JSON.stringify(initial));
    return initial;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StandaloneState>;
    const initial = createInitialState();
    return {
      ...initial,
      ...parsed,
      preferences: { ...DEFAULT_USER_PREFERENCES, ...(parsed.preferences || {}) },
      manualOrders: parsed.manualOrders || {},
      folderConfigs: parsed.folderConfigs || {},
      customGroups: Array.isArray(parsed.customGroups) ? parsed.customGroups : [],
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : initial.bookmarks,
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      associations: Array.isArray(parsed.associations) ? parsed.associations : [],
      recycleBin: Array.isArray(parsed.recycleBin) ? parsed.recycleBin : [],
      operations: Array.isArray(parsed.operations) ? parsed.operations : [],
      excludedFolders: Array.isArray(parsed.excludedFolders) ? parsed.excludedFolders : [],
      backups: Array.isArray(parsed.backups) ? parsed.backups : [],
      virtualFiles: parsed.virtualFiles || initial.virtualFiles,
    };
  } catch {
    const initial = createInitialState();
    writeRawStorage(STATE_KEY, JSON.stringify(initial));
    return initial;
  }
}

function saveState(state: StandaloneState): void {
  writeRawStorage(STATE_KEY, JSON.stringify(state));
}

function normalizePath(p: string): string {
  return (p || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/');
}

function joinPath(parent: string, name: string): string {
  const cleanParent = normalizePath(parent);
  const cleanName = normalizePath(name);
  if (!cleanParent) return cleanName;
  if (!cleanName) return cleanParent;
  return `${cleanParent}/${cleanName}`;
}

function getParentPath(p: string): string {
  const clean = normalizePath(p);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

function getBaseName(p: string): string {
  const clean = normalizePath(p);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

function inferMimeType(name: string, isDirectory: boolean): string {
  if (isDirectory) return 'inode/directory';
  const ext = getExtension(name);
  const map: Record<string, string> = {
    txt: 'text/plain',
    md: 'text/markdown',
    json: 'application/json',
    js: 'text/javascript',
    ts: 'text/typescript',
    tsx: 'text/typescript',
    jsx: 'text/javascript',
    html: 'text/html',
    css: 'text/css',
    xml: 'application/xml',
    csv: 'text/csv',
    log: 'text/plain',
    yaml: 'text/yaml',
    yml: 'text/yaml',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    zip: 'application/zip',
    tar: 'application/x-tar',
    gz: 'application/gzip',
    apk: 'application/vnd.android.package-archive',
  };
  return map[ext] || 'application/octet-stream';
}

function classifyCategory(
  ext: string
): 'documents' | 'images' | 'videos' | 'audio' | 'archives' | 'apps' | 'code' | 'other' {
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'csv', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext)) {
    return 'documents';
  }
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'heic'].includes(ext)) return 'images';
  if (['mp4', 'mkv', 'webm', 'mov', 'avi'].includes(ext)) return 'videos';
  if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a'].includes(ext)) return 'audio';
  if (['apk', 'aab', 'xapk', 'apkm'].includes(ext)) return 'apps';
  if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar'].includes(ext)) return 'archives';
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'py', 'java', 'kt', 'xml', 'yaml', 'yml', 'sh'].includes(ext)) {
    return 'code';
  }
  return 'other';
}

function scopeKey(providerId: StorageProviderId, accountId: string | null, parentFolderId: string): string {
  return `${providerId}::${accountId || ''}::${normalizePath(parentFolderId)}`;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function addOp(
  state: StandaloneState,
  type: OperationRecord['type'],
  title: string,
  sourcePath: string,
  destinationPath?: string,
  totalBytes = 0
): void {
  const now = Date.now();
  state.operations = [
    {
      id: makeId('op'),
      type,
      title,
      sourcePath,
      destinationPath,
      status: 'completed' as const,
      progress: 100,
      totalBytes,
      processedBytes: totalBytes,
      createdAt: now,
      completedAt: now,
    },
    ...state.operations,
  ].slice(0, 50);
}

/* ==================== Native Android Filesystem Driver ==================== */

let resolvedNativeDirectory: Directory | null = null;
let nativePermissionRequested = false;

function isNativeFilesystemAvailable(): boolean {
  return Capacitor.isNativePlatform();
}

async function getNativeBaseDirectory(): Promise<Directory> {
  if (resolvedNativeDirectory) return resolvedNativeDirectory;

  if (!nativePermissionRequested) {
    nativePermissionRequested = true;
    try {
      const status = await Filesystem.checkPermissions();
      if (status.publicStorage !== 'granted') {
        await Filesystem.requestPermissions();
      }
    } catch {
      // Permission request may not apply on Android 11+ scoped storage
    }
  }

  // Prefer Android shared Internal Storage; fall back cleanly to Documents / Data if scoped storage restricts root
  for (const dir of [Directory.ExternalStorage, Directory.Documents, Directory.Data]) {
    try {
      await Filesystem.readdir({ path: '', directory: dir });
      resolvedNativeDirectory = dir;
      return dir;
    } catch {
      // Try next directory
    }
  }

  resolvedNativeDirectory = Directory.Data;
  return Directory.Data;
}

async function sha256Hex(textOrBytes: string | Uint8Array): Promise<string> {
  const bytes =
    typeof textOrBytes === 'string' ? new TextEncoder().encode(textOrBytes) : textOrBytes;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Simple fallback hash for non-WebCrypto runtimes
  let hash = 0;
  for (let i = 0; i < bytes.length; i++) {
    hash = (hash * 31 + bytes[i]) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function buildStorageItem(
  providerId: StorageProviderId,
  accountId: string | null,
  itemPath: string,
  isDirectory: boolean,
  size: number,
  modifiedAt: number,
  createdAt: number,
  state: StandaloneState
): StorageItem {
  const cleanPath = normalizePath(itemPath);
  const name = getBaseName(cleanPath);
  const parentId = getParentPath(cleanPath);
  const ext = isDirectory ? '' : getExtension(name);
  const mimeType = inferMimeType(name, isDirectory);
  const isFav = state.favorites.some(
    (f) => f.storageProviderId === providerId && f.itemPath === cleanPath
  );
  const isBm = state.bookmarks.some(
    (b) => b.storageProviderId === providerId && normalizePath(b.targetPath) === cleanPath
  );
  return {
    id: cleanPath,
    name,
    path: cleanPath,
    parentId,
    storageProviderId: providerId,
    accountId,
    isDirectory,
    size,
    modifiedAt,
    createdAt,
    extension: ext,
    mimeType,
    isHidden: name.startsWith('.'),
    isReadOnly: false,
    syncState: 'local',
    isFavorite: isFav,
    isBookmarked: isBm,
  };
}

async function listItemsInDirectory(
  providerId: StorageProviderId,
  accountId: string | null,
  dirPath: string,
  showHidden: boolean,
  state: StandaloneState
): Promise<StorageItem[]> {
  const cleanDir = normalizePath(dirPath);

  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    try {
      const res = await Filesystem.readdir({ path: cleanDir, directory });
      const items: StorageItem[] = [];
      for (const file of res.files) {
        if (!showHidden && file.name.startsWith('.')) continue;
        const relPath = joinPath(cleanDir, file.name);
        const isDir = file.type === 'directory';
        const mtime = typeof file.mtime === 'number' ? file.mtime : Date.now();
        const ctime = typeof file.ctime === 'number' ? file.ctime : mtime;
        const size = typeof file.size === 'number' ? file.size : 0;
        items.push(
          buildStorageItem(providerId, accountId, relPath, isDir, size, mtime, ctime, state)
        );
      }
      return items;
    } catch {
      return [];
    }
  }

  // Standalone browser/virtual fallback
  const items: StorageItem[] = [];
  for (const node of Object.values(state.virtualFiles)) {
    const cleanNodePath = normalizePath(node.path);
    if (!cleanNodePath) continue;
    if (getParentPath(cleanNodePath) !== cleanDir) continue;
    const name = getBaseName(cleanNodePath);
    if (!showHidden && name.startsWith('.')) continue;
    items.push(
      buildStorageItem(
        providerId,
        accountId,
        cleanNodePath,
        node.isDirectory,
        node.size,
        node.modifiedAt,
        node.createdAt,
        state
      )
    );
  }
  return items;
}

const SKIP_SCAN_FOLDERS = new Set(['android', '.thumbnails', '.cache', 'lost.dir', 'node_modules']);
const PRIORITY_SCAN_FOLDERS = new Set([
  'download',
  'downloads',
  'documents',
  'dcim',
  'pictures',
  'movies',
  'music',
  'recordings',
  'podcasts',
]);

async function collectFilesRecursive(
  providerId: StorageProviderId,
  basePath: string,
  state: StandaloneState,
  maxDepth = 3,
  maxFiles = 800
): Promise<StorageItem[]> {
  const collected: StorageItem[] = [];

  const walk = async (currentPath: string, depth: number): Promise<void> => {
    if (depth > maxDepth || collected.length >= maxFiles) return;
    const entries = await listItemsInDirectory(
      providerId,
      null,
      currentPath,
      state.preferences.showHiddenFiles,
      state
    );
    const prioritized = [...entries].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? 1 : -1;
      const aPri = PRIORITY_SCAN_FOLDERS.has(a.name.toLowerCase()) ? 0 : 1;
      const bPri = PRIORITY_SCAN_FOLDERS.has(b.name.toLowerCase()) ? 0 : 1;
      return aPri - bPri;
    });
    for (const entry of prioritized) {
      if (collected.length >= maxFiles) break;
      if (entry.isDirectory && SKIP_SCAN_FOLDERS.has(entry.name.toLowerCase())) continue;
      collected.push(entry);
      if (entry.isDirectory && depth < maxDepth) {
        await walk(entry.path, depth + 1);
      }
    }
  };

  await walk(normalizePath(basePath), 0);
  return collected;
}

function buildAnalysisFromItems(
  items: StorageItem[],
  state: StandaloneState,
  nativeStats: NativeStorageStats | null
): StorageAnalysisReport {
  const catDefs = [
    { key: 'images', label: 'Images', color: '#ec4899' },
    { key: 'videos', label: 'Videos', color: '#8b5cf6' },
    { key: 'documents', label: 'Documents', color: '#3b82f6' },
    { key: 'audio', label: 'Music', color: '#10b981' },
    { key: 'archives', label: 'Archives', color: '#f59e0b' },
    { key: 'apps', label: 'Apps', color: '#06b6d4' },
    { key: 'downloads', label: 'Downloads', color: '#6366f1' },
    { key: 'code', label: 'Code & Config', color: '#0ea5e9' },
    { key: 'other', label: 'Others', color: '#64748b' },
  ];
  const stats = new Map(catDefs.map((c) => [c.key, { ...c, bytes: 0, fileCount: 0 }]));

  let managedUsedBytes = 0;
  let totalFiles = 0;
  let totalFolders = 0;
  const filesOnly: StorageItem[] = [];
  const folderSizes = new Map<string, { size: number; itemCount: number }>();

  for (const item of items) {
    if (item.isDirectory) {
      totalFolders += 1;
      if (!folderSizes.has(item.path)) {
        folderSizes.set(item.path, { size: 0, itemCount: 0 });
      }
    } else {
      totalFiles += 1;
      managedUsedBytes += item.size;
      filesOnly.push(item);
      const cat = classifyCategory(item.extension);
      const entry = stats.get(cat) || stats.get('other')!;
      entry.bytes += item.size;
      entry.fileCount += 1;

      const lowerPath = item.path.toLowerCase();
      if (lowerPath.startsWith('download/') || lowerPath.startsWith('downloads/')) {
        const dl = stats.get('downloads')!;
        dl.bytes += item.size;
        dl.fileCount += 1;
      }

      const parent = item.parentId || '';
      if (parent) {
        const cur = folderSizes.get(parent) || { size: 0, itemCount: 0 };
        cur.size += item.size;
        cur.itemCount += 1;
        folderSizes.set(parent, cur);
      }
    }
  }

  const largestFiles = [...filesOnly]
    .sort((a, b) => b.size - a.size)
    .slice(0, 10)
    .map((f) => ({
      path: f.path,
      name: f.name,
      size: f.size,
      mimeType: f.mimeType,
      modifiedAt: f.modifiedAt,
    }));

  const largestFolders = Array.from(folderSizes.entries())
    .map(([folderPath, info]) => ({
      path: folderPath,
      name: getBaseName(folderPath) || 'Internal Storage',
      size: info.size,
      itemCount: info.itemCount,
    }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 8);

  const recycleBinBytes = state.recycleBin.reduce((sum, e) => sum + (e.size || 0), 0);
  const volumeTotalBytes = nativeStats?.internal?.totalBytes ?? null;
  const volumeFreeBytes = nativeStats?.internal?.freeBytes ?? null;

  return {
    scannedAt: Date.now(),
    volumeTotalBytes,
    volumeFreeBytes,
    managedUsedBytes,
    isVolumeEstimated: volumeTotalBytes === null,
    totalFiles,
    totalFolders,
    categories: Array.from(stats.values()),
    largestFiles,
    largestFolders,
    duplicateWastedBytes: 0,
    recycleBinBytes,
    offlineCacheBytes: 0,
  };
}

function getDefaultLocations(
  managedUsedBytes: number,
  nativeStats: NativeStorageStats | null
): StorageLocation[] {
  const internalStat = nativeStats?.internal;
  const sdStat = nativeStats?.sdCard;
  const usbStat = nativeStats?.usbOtg;

  const nativeSubtitle = isNativeFilesystemAvailable()
    ? internalStat?.path ||
      (resolvedNativeDirectory === Directory.ExternalStorage
        ? 'Android Internal Storage (/storage/emulated/0)'
        : 'Android Device Storage')
    : 'Local Storage';

  const localCapabilities = {
    canRead: true,
    canWrite: true,
    canDelete: true,
    canRename: true,
    canCreateFolder: true,
    canSearch: true,
    canRecycle: true,
    canShare: true,
    supportsServerCopy: false,
    supportsStableIds: true,
    supportsHiddenFiles: true,
    supportsOfflineCache: false,
    requiresCredentials: false,
    encryptedTransport: true,
  };

  return [
    {
      id: 'local_internal',
      providerId: 'local_internal',
      accountId: null,
      label: 'Internal Storage',
      subtitle: nativeSubtitle,
      available: true,
      totalBytes: internalStat?.totalBytes ?? null,
      usedBytes: internalStat?.usedBytes ?? managedUsedBytes,
      freeBytes: internalStat?.freeBytes ?? null,
      isEstimated: !internalStat,
      capabilities: localCapabilities,
    },
    {
      id: 'local_sdcard',
      providerId: 'local_sdcard',
      accountId: null,
      label: 'SD Card',
      subtitle: sdStat ? sdStat.path : 'Removable media',
      available: Boolean(sdStat),
      totalBytes: sdStat?.totalBytes ?? null,
      usedBytes: sdStat?.usedBytes ?? null,
      freeBytes: sdStat?.freeBytes ?? null,
      isEstimated: false,
      availabilityReason: sdStat ? undefined : 'No removable SD card is mounted on this device.',
      capabilities: sdStat
        ? localCapabilities
        : { ...localCapabilities, canRead: false, canWrite: false, canDelete: false },
    },
    {
      id: 'local_usb',
      providerId: 'local_usb',
      accountId: null,
      label: 'USB OTG',
      subtitle: usbStat ? usbStat.path : 'External USB storage',
      available: Boolean(usbStat),
      totalBytes: usbStat?.totalBytes ?? null,
      usedBytes: usbStat?.usedBytes ?? null,
      freeBytes: usbStat?.freeBytes ?? null,
      isEstimated: false,
      availabilityReason: usbStat ? undefined : 'No USB OTG drive is connected to this device.',
      capabilities: usbStat
        ? localCapabilities
        : { ...localCapabilities, canRead: false, canWrite: false, canDelete: false },
    },
  ];
}

const STANDALONE_CLOUD_CATALOG: CloudProviderCatalogItem[] = [
  {
    providerId: 'cloud_gdrive',
    name: 'Google Drive',
    authType: 'oauth_pkce',
    encryptedByDefault: true,
    runtimeSupport: 'live_http',
    description: 'Direct Google Drive integration via Firebase Google Sign-In.',
  },
  {
    providerId: 'cloud_webdav',
    name: 'WebDAV',
    authType: 'webdav',
    encryptedByDefault: true,
    runtimeSupport: 'requires_provider_oauth_credentials',
    description: 'Requires a hosted Nexus backend server (VITE_API_BASE_URL) for WebDAV proxying.',
  },
];

/* ==================== Public Standalone API Implementation ==================== */

export const standaloneApi = {
  async getOverview(): Promise<OverviewResponse> {
    const state = loadState();
    if (isNativeFilesystemAvailable()) {
      await getNativeBaseDirectory();
    }
    const nativeStats = getNativeStorageStats();
    const items = await collectFilesRecursive('local_internal', '', state, 4, 1500);
    const analysis = buildAnalysisFromItems(items, state, nativeStats);
    const recentFiles = items
      .filter((i) => !i.isDirectory)
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
      .slice(0, 12);

    return {
      locations: getDefaultLocations(analysis.managedUsedBytes, nativeStats),
      recentFiles,
      favorites: state.favorites,
      bookmarks: [...state.bookmarks].sort((a, b) => a.orderIndex - b.orderIndex),
      cloudAccounts: [],
      operations: state.operations.slice(0, 20),
      recycleBinCount: state.recycleBin.length,
      preferences: { ...DEFAULT_USER_PREFERENCES, ...state.preferences },
      analysis,
    };
  },

  async getLocations(): Promise<{ locations: StorageLocation[] }> {
    const state = loadState();
    if (isNativeFilesystemAvailable()) {
      await getNativeBaseDirectory();
    }
    const nativeStats = getNativeStorageStats();
    const items = await collectFilesRecursive('local_internal', '', state, 2, 300);
    const used = items.filter((i) => !i.isDirectory).reduce((s, i) => s + i.size, 0);
    return { locations: getDefaultLocations(used, nativeStats) };
  },

  async listDirectory(
    providerId: StorageProviderId,
    accountId: string | null,
    dirPath: string,
    showHidden?: boolean
  ): Promise<DirectoryResponse> {
    const state = loadState();
    const cleanPath = normalizePath(dirPath);
    const effectiveHidden = showHidden ?? state.preferences.showHiddenFiles;
    const items = await listItemsInDirectory(providerId, accountId, cleanPath, effectiveHidden, state);
    const key = scopeKey(providerId, accountId, cleanPath);
    const manualOrder = state.manualOrders[key] || [];
    const customGroups = state.customGroups
      .filter(
        (g) =>
          g.storageProviderId === providerId &&
          (g.accountId || null) === (accountId || null) &&
          normalizePath(g.parentFolderId) === cleanPath
      )
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const viewConfig: FolderViewConfig = state.folderConfigs[key] || {
      ...DEFAULT_FOLDER_VIEW_CONFIG,
      orderingMode: state.preferences.defaultOrderingMode,
      viewMode: state.preferences.defaultViewMode,
      gridColumns: state.preferences.gridColumns,
    };

    return {
      providerId,
      accountId,
      path: cleanPath,
      items,
      manualOrder,
      customGroups,
      viewConfig,
    };
  },

  async createFolder(
    _providerId: StorageProviderId,
    _accountId: string | null,
    parentPath: string,
    name: string
  ): Promise<{ path: string }> {
    const state = loadState();
    const targetPath = joinPath(parentPath, name);
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.mkdir({ path: targetPath, directory, recursive: true });
    } else {
      const now = Date.now();
      state.virtualFiles[targetPath] = {
        path: targetPath,
        isDirectory: true,
        content: '',
        size: 0,
        createdAt: now,
        modifiedAt: now,
      };
    }
    addOp(state, 'copy', `Created folder ${name}`, targetPath);
    saveState(state);
    return { path: targetPath };
  },

  async createFile(
    _providerId: StorageProviderId,
    _accountId: string | null,
    parentPath: string,
    name: string,
    content = ''
  ): Promise<{ path: string }> {
    const state = loadState();
    const targetPath = joinPath(parentPath, name);
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.writeFile({
        path: targetPath,
        data: content,
        directory,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } else {
      const now = Date.now();
      state.virtualFiles[targetPath] = {
        path: targetPath,
        isDirectory: false,
        content,
        size: new TextEncoder().encode(content).byteLength,
        createdAt: now,
        modifiedAt: now,
      };
    }
    addOp(state, 'upload', `Created ${name}`, targetPath, undefined, content.length);
    saveState(state);
    return { path: targetPath };
  },

  async uploadFiles(
    _providerId: StorageProviderId,
    _accountId: string | null,
    parentPath: string,
    files: FileList | File[]
  ): Promise<{ uploaded: string[] }> {
    const state = loadState();
    const uploaded: string[] = [];
    for (const file of Array.from(files)) {
      const targetPath = joinPath(parentPath, file.name);
      const buf = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
      const base64 = btoa(binary);

      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        await Filesystem.writeFile({
          path: targetPath,
          data: base64,
          directory,
          recursive: true,
        });
      } else {
        const now = Date.now();
        state.virtualFiles[targetPath] = {
          path: targetPath,
          isDirectory: false,
          content: base64,
          isBase64: true,
          size: buf.byteLength,
          createdAt: now,
          modifiedAt: now,
        };
      }
      uploaded.push(targetPath);
    }
    addOp(state, 'upload', `Uploaded ${uploaded.length} file(s)`, normalizePath(parentPath));
    saveState(state);
    return { uploaded };
  },

  async renameItem(
    providerId: StorageProviderId,
    accountId: string | null,
    itemPath: string,
    newName: string
  ): Promise<{ path: string }> {
    const state = loadState();
    const oldPath = normalizePath(itemPath);
    const parent = getParentPath(oldPath);
    const newPath = joinPath(parent, newName);

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.rename({
        from: oldPath,
        to: newPath,
        directory,
        toDirectory: directory,
      });
    } else {
      const existing = state.virtualFiles[oldPath];
      if (!existing) throw new Error('Item not found');
      const nextFiles: Record<string, VirtualFileNode> = {};
      for (const [k, node] of Object.entries(state.virtualFiles)) {
        if (k === oldPath) {
          nextFiles[newPath] = { ...node, path: newPath, modifiedAt: Date.now() };
        } else if (k.startsWith(`${oldPath}/`)) {
          const moved = `${newPath}${k.slice(oldPath.length)}`;
          nextFiles[moved] = { ...node, path: moved };
        } else {
          nextFiles[k] = node;
        }
      }
      state.virtualFiles = nextFiles;
    }

    // Preserve manual order slot on rename
    const key = scopeKey(providerId, accountId, parent);
    if (state.manualOrders[key]) {
      state.manualOrders[key] = state.manualOrders[key].map((row) =>
        row.childItemId === oldPath ? { ...row, childItemId: newPath, updatedAt: Date.now() } : row
      );
    }
    addOp(state, 'rename', `Renamed to ${newName}`, oldPath, newPath);
    saveState(state);
    return { path: newPath };
  },

  async transferItems(payload: {
    action: 'copy' | 'move';
    sourceProviderId: StorageProviderId;
    sourceAccountId: string | null;
    sourcePaths: string[];
    destProviderId: StorageProviderId;
    destAccountId: string | null;
    destDir: string;
    conflictPolicy: 'replace' | 'skip' | 'rename' | 'fail';
  }): Promise<{ processed: string[]; skipped: string[] }> {
    const state = loadState();
    const processed: string[] = [];
    const skipped: string[] = [];

    for (const rawSrc of payload.sourcePaths) {
      const src = normalizePath(rawSrc);
      const dest = joinPath(payload.destDir, getBaseName(src));
      if (src === dest) {
        skipped.push(src);
        continue;
      }
      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        if (payload.action === 'copy') {
          await Filesystem.copy({ from: src, to: dest, directory, toDirectory: directory });
        } else {
          await Filesystem.rename({ from: src, to: dest, directory, toDirectory: directory });
        }
      } else {
        const node = state.virtualFiles[src];
        if (!node) {
          skipped.push(src);
          continue;
        }
        state.virtualFiles[dest] = { ...node, path: dest, modifiedAt: Date.now() };
        if (payload.action === 'move') {
          delete state.virtualFiles[src];
        }
      }
      processed.push(dest);
    }

    addOp(
      state,
      payload.action,
      `${payload.action === 'copy' ? 'Copied' : 'Moved'} ${processed.length} item(s)`,
      payload.sourcePaths[0] || '',
      payload.destDir
    );
    saveState(state);
    return { processed, skipped };
  },

  async deleteItems(
    providerId: StorageProviderId,
    accountId: string | null,
    paths: string[],
    permanent = false
  ): Promise<{ deletedCount: number; recycledCount: number }> {
    const state = loadState();
    let deletedCount = 0;
    let recycledCount = 0;

    for (const rawPath of paths) {
      const cleanPath = normalizePath(rawPath);
      const name = getBaseName(cleanPath);

      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        let isDir = false;
        let size = 0;
        try {
          const st = await Filesystem.stat({ path: cleanPath, directory });
          isDir = st.type === 'directory';
          size = st.size || 0;
        } catch {
          // Proceed with delete attempt
        }

        if (isDir) {
          await Filesystem.rmdir({ path: cleanPath, directory, recursive: true });
        } else {
          await Filesystem.deleteFile({ path: cleanPath, directory });
        }
        deletedCount += 1;
        if (!permanent) {
          state.recycleBin.unshift({
            id: makeId('rb'),
            originalPath: cleanPath,
            originalName: name,
            storageProviderId: providerId,
            accountId,
            deletedAt: Date.now(),
            size,
            isDirectory: isDir,
            mimeType: inferMimeType(name, isDir),
            storedBlobName: cleanPath,
          });
          recycledCount += 1;
        }
      } else {
        const node = state.virtualFiles[cleanPath];
        if (node) {
          if (!permanent) {
            state.recycleBin.unshift({
              id: makeId('rb'),
              originalPath: cleanPath,
              originalName: name,
              storageProviderId: providerId,
              accountId,
              deletedAt: Date.now(),
              size: node.size,
              isDirectory: node.isDirectory,
              mimeType: inferMimeType(name, node.isDirectory),
              storedBlobName: cleanPath,
              content: node.content,
              isBase64: node.isBase64,
            });
            recycledCount += 1;
          }
          delete state.virtualFiles[cleanPath];
          for (const k of Object.keys(state.virtualFiles)) {
            if (k.startsWith(`${cleanPath}/`)) delete state.virtualFiles[k];
          }
          deletedCount += 1;
        }
      }
    }

    addOp(state, 'delete', `Deleted ${deletedCount} item(s)`, paths[0] || '');
    saveState(state);
    return { deletedCount, recycledCount };
  },

  async readTextContent(
    _providerId: StorageProviderId,
    _accountId: string | null,
    itemPath: string
  ): Promise<{
    path: string;
    name: string;
    size: number;
    modifiedAt: number;
    encoding: string;
    lineEnding: string;
    readOnly: boolean;
    content: string;
  }> {
    const cleanPath = normalizePath(itemPath);
    const name = getBaseName(cleanPath);

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const [fileRes, statRes] = await Promise.all([
        Filesystem.readFile({ path: cleanPath, directory, encoding: Encoding.UTF8 }),
        Filesystem.stat({ path: cleanPath, directory }).catch(() => null),
      ]);
      const content = typeof fileRes.data === 'string' ? fileRes.data : '';
      return {
        path: cleanPath,
        name,
        size: statRes?.size ?? new TextEncoder().encode(content).byteLength,
        modifiedAt: statRes?.mtime ?? Date.now(),
        encoding: 'UTF-8',
        lineEnding: content.includes('\r\n') ? 'CRLF' : 'LF',
        readOnly: false,
        content,
      };
    }

    const state = loadState();
    const node = state.virtualFiles[cleanPath];
    if (!node || node.isDirectory) throw new Error('File not found');
    const content = node.isBase64 ? atob(node.content) : node.content;
    return {
      path: cleanPath,
      name,
      size: node.size,
      modifiedAt: node.modifiedAt,
      encoding: 'UTF-8',
      lineEnding: content.includes('\r\n') ? 'CRLF' : 'LF',
      readOnly: false,
      content,
    };
  },

  async saveTextContent(
    _providerId: StorageProviderId,
    _accountId: string | null,
    itemPath: string,
    content: string
  ): Promise<{ path: string; size: number; modifiedAt: number }> {
    const cleanPath = normalizePath(itemPath);
    const size = new TextEncoder().encode(content).byteLength;
    const now = Date.now();

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.writeFile({
        path: cleanPath,
        data: content,
        directory,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } else {
      const state = loadState();
      const existing = state.virtualFiles[cleanPath];
      state.virtualFiles[cleanPath] = {
        path: cleanPath,
        isDirectory: false,
        content,
        size,
        createdAt: existing?.createdAt ?? now,
        modifiedAt: now,
      };
      saveState(state);
    }

    return { path: cleanPath, size, modifiedAt: now };
  },

  async saveBinaryContent(
    _providerId: StorageProviderId,
    _accountId: string | null,
    itemPath: string,
    base64: string
  ): Promise<{ path: string; size: number; modifiedAt: number }> {
    const cleanPath = normalizePath(itemPath);
    const cleaned = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
    const normalized = cleaned.replace(/\s+/g, '');
    const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0;
    const size = Math.max(0, Math.floor((normalized.length * 3) / 4) - padding);
    const now = Date.now();

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.writeFile({
        path: cleanPath,
        data: normalized,
        directory,
        recursive: true,
      });
    } else {
      const state = loadState();
      const existing = state.virtualFiles[cleanPath];
      state.virtualFiles[cleanPath] = {
        ...existing,
        path: cleanPath,
        isDirectory: false,
        content: normalized,
        isBase64: true,
        size,
        createdAt: existing?.createdAt ?? now,
        modifiedAt: now,
      };
      saveState(state);
    }

    return { path: cleanPath, size, modifiedAt: now };
  },

  async getProperties(
    providerId: StorageProviderId,
    _accountId: string | null,
    itemPath: string
  ): Promise<{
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
  }> {
    const cleanPath = normalizePath(itemPath);
    const name = getBaseName(cleanPath);
    const parentRel = getParentPath(cleanPath);

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const nativeUri = await this.getNativeFileUri(cleanPath);
      const detailed = getNativeDetailedProperties(nativeUri || cleanPath);

      if (detailed && detailed.ok) {
        const isDirectory = Boolean(detailed.isDirectory);
        let sha256: string | null = null;
        if (!isDirectory && (detailed.size || 0) <= 2 * 1024 * 1024) {
          try {
            const read = await Filesystem.readFile({ path: cleanPath, directory });
            if (typeof read.data === 'string') {
              const binaryStr = atob(read.data);
              const bytes = new Uint8Array(binaryStr.length);
              for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
              sha256 = await sha256Hex(bytes);
            } else if (read.data instanceof Blob) {
              sha256 = await sha256Hex(new Uint8Array(await read.data.arrayBuffer()));
            }
          } catch {
            sha256 = null;
          }
        }
        const octal = normalizeOctalModeString(detailed.permissions, isDirectory);
        return {
          name: detailed.name || name,
          path: cleanPath,
          parentPath: detailed.parentPath || (parentRel ? `/storage/emulated/0/${parentRel}/` : '/storage/emulated/0/'),
          storageProviderId: providerId,
          isDirectory,
          size: detailed.size || 0,
          modifiedAt: detailed.modifiedAt || Date.now(),
          createdAt: detailed.createdAt || detailed.modifiedAt || Date.now(),
          mimeType: inferMimeType(name, isDirectory),
          sha256,
          permissions: octal,
          symbolicMode: formatPosixSymbolic(octal, isDirectory),
          ownerUid: detailed.ownerUid ?? 10000,
          ownerName: detailed.ownerName || 'u0_a0',
          groupGid: detailed.groupGid ?? 1023,
          groupName: detailed.groupName || 'media_rw',
          fileCount: detailed.fileCount || 0,
          folderCount: detailed.folderCount || 0,
        };
      }

      const st = await Filesystem.stat({ path: cleanPath, directory });
      const isDirectory = st.type === 'directory';
      let sha256: string | null = null;
      if (!isDirectory && (st.size || 0) <= 2 * 1024 * 1024) {
        try {
          const read = await Filesystem.readFile({ path: cleanPath, directory });
          if (typeof read.data === 'string') {
            const binaryStr = atob(read.data);
            const bytes = new Uint8Array(binaryStr.length);
            for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
            sha256 = await sha256Hex(bytes);
          }
        } catch {
          sha256 = null;
        }
      }
      const octal = isDirectory ? '0755' : '0644';
      return {
        name,
        path: cleanPath,
        parentPath: parentRel ? `/storage/emulated/0/${parentRel}/` : '/storage/emulated/0/',
        storageProviderId: providerId,
        isDirectory,
        size: st.size || 0,
        modifiedAt: st.mtime || Date.now(),
        createdAt: st.ctime || st.mtime || Date.now(),
        mimeType: inferMimeType(name, isDirectory),
        sha256,
        permissions: octal,
        symbolicMode: formatPosixSymbolic(octal, isDirectory),
        ownerUid: 10000,
        ownerName: 'u0_a0',
        groupGid: 1023,
        groupName: 'media_rw',
        fileCount: 0,
        folderCount: 0,
      };
    }

    const state = loadState();
    const node = state.virtualFiles[cleanPath];
    if (!node) throw new Error('Item not found');

    let size = node.size;
    let fileCount = 0;
    let folderCount = 0;
    if (node.isDirectory) {
      size = 0;
      const prefix = `${cleanPath}/`;
      for (const other of Object.values(state.virtualFiles)) {
        if (other.path.startsWith(prefix)) {
          if (other.isDirectory) folderCount++;
          else {
            fileCount++;
            size += other.size;
          }
        }
      }
    }

    let sha256: string | null = null;
    if (!node.isDirectory) {
      if (node.isBase64) {
        try {
          const bin = atob(node.content);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          sha256 = await sha256Hex(bytes);
        } catch {
          sha256 = await sha256Hex(node.content);
        }
      } else {
        sha256 = await sha256Hex(node.content);
      }
    }
    const octal = normalizeOctalModeString(node.permissions, node.isDirectory);
    return {
      name,
      path: cleanPath,
      parentPath: parentRel ? `/Internal Storage/${parentRel}/` : '/Internal Storage/',
      storageProviderId: providerId,
      isDirectory: node.isDirectory,
      size,
      modifiedAt: node.modifiedAt,
      createdAt: node.createdAt,
      mimeType: inferMimeType(name, node.isDirectory),
      sha256,
      permissions: octal,
      symbolicMode: formatPosixSymbolic(octal, node.isDirectory),
      ownerUid: node.ownerUid ?? 10000,
      ownerName: node.ownerName || 'u0_a0',
      groupGid: node.groupGid ?? 1023,
      groupName: node.groupName || 'media_rw',
      fileCount,
      folderCount,
    };
  },

  async modifyFileTime(params: {
    providerId: StorageProviderId;
    accountId: string | null;
    path: string;
    modifiedAt: number;
    applyToSubFiles: boolean;
    applyToSubFolders: boolean;
  }): Promise<{ ok: boolean; updatedCount: number; modifiedAt: number }> {
    const cleanPath = normalizePath(params.path);
    if (isNativeFilesystemAvailable()) {
      const nativeUri = await this.getNativeFileUri(cleanPath);
      const res = modifyNativeFileTime(
        nativeUri || cleanPath,
        params.modifiedAt,
        params.applyToSubFiles,
        params.applyToSubFolders
      );
      if (!res.ok) throw new Error(res.error || 'Unable to update modification time.');
      return { ok: true, updatedCount: res.updatedCount || 1, modifiedAt: params.modifiedAt };
    }

    const state = loadState();
    const node = state.virtualFiles[cleanPath];
    if (!node) throw new Error('Item not found');
    node.modifiedAt = params.modifiedAt;
    let updatedCount = 1;
    if (node.isDirectory && (params.applyToSubFiles || params.applyToSubFolders)) {
      const prefix = `${cleanPath}/`;
      for (const other of Object.values(state.virtualFiles)) {
        if (!other.path.startsWith(prefix)) continue;
        if (other.isDirectory && params.applyToSubFolders) {
          other.modifiedAt = params.modifiedAt;
          updatedCount++;
        } else if (!other.isDirectory && params.applyToSubFiles) {
          other.modifiedAt = params.modifiedAt;
          updatedCount++;
        }
      }
    }
    saveState(state);
    return { ok: true, updatedCount, modifiedAt: params.modifiedAt };
  },

  async updateFilePermissions(params: {
    providerId: StorageProviderId;
    accountId: string | null;
    path: string;
    modeOctal: string;
    applyToSubFiles: boolean;
    applyToSubFolders: boolean;
  }): Promise<{ ok: boolean; updatedCount: number; permissions: string }> {
    const cleanPath = normalizePath(params.path);
    const normalized = normalizeOctalModeString(params.modeOctal, false);
    if (isNativeFilesystemAvailable()) {
      const nativeUri = await this.getNativeFileUri(cleanPath);
      const res = changeNativeFilePermissions(
        nativeUri || cleanPath,
        normalized,
        params.applyToSubFiles,
        params.applyToSubFolders
      );
      if (!res.ok) throw new Error(res.error || 'Unable to update permissions.');
      return { ok: true, updatedCount: res.updatedCount || 1, permissions: normalized };
    }

    const state = loadState();
    const node = state.virtualFiles[cleanPath];
    if (!node) throw new Error('Item not found');
    node.permissions = normalized;
    let updatedCount = 1;
    if (node.isDirectory && (params.applyToSubFiles || params.applyToSubFolders)) {
      const prefix = `${cleanPath}/`;
      for (const other of Object.values(state.virtualFiles)) {
        if (!other.path.startsWith(prefix)) continue;
        if (other.isDirectory && params.applyToSubFolders) {
          other.permissions = normalized;
          updatedCount++;
        } else if (!other.isDirectory && params.applyToSubFiles) {
          other.permissions = normalized;
          updatedCount++;
        }
      }
    }
    saveState(state);
    return { ok: true, updatedCount, permissions: normalized };
  },

  async updateFileOwner(params: {
    providerId: StorageProviderId;
    accountId: string | null;
    path: string;
    uid: number;
    ownerName: string;
    gid: number;
    groupName: string;
    applyToSubFiles: boolean;
    applyToSubFolders: boolean;
  }): Promise<{ ok: boolean; updatedCount: number; uid: number; gid: number }> {
    const cleanPath = normalizePath(params.path);
    if (isNativeFilesystemAvailable()) {
      const nativeUri = await this.getNativeFileUri(cleanPath);
      const res = changeNativeFileOwner(
        nativeUri || cleanPath,
        params.uid,
        params.gid,
        params.applyToSubFiles,
        params.applyToSubFolders
      );
      if (!res.ok) throw new Error(res.error || 'Unable to change owner and group.');
      return { ok: true, updatedCount: res.updatedCount || 1, uid: params.uid, gid: params.gid };
    }

    const state = loadState();
    const node = state.virtualFiles[cleanPath];
    if (!node) throw new Error('Item not found');
    node.ownerUid = params.uid;
    node.ownerName = params.ownerName;
    node.groupGid = params.gid;
    node.groupName = params.groupName;
    let updatedCount = 1;
    if (node.isDirectory && (params.applyToSubFiles || params.applyToSubFolders)) {
      const prefix = `${cleanPath}/`;
      for (const other of Object.values(state.virtualFiles)) {
        if (!other.path.startsWith(prefix)) continue;
        if (other.isDirectory && params.applyToSubFolders) {
          other.ownerUid = params.uid;
          other.ownerName = params.ownerName;
          other.groupGid = params.gid;
          other.groupName = params.groupName;
          updatedCount++;
        } else if (!other.isDirectory && params.applyToSubFiles) {
          other.ownerUid = params.uid;
          other.ownerName = params.ownerName;
          other.groupGid = params.gid;
          other.groupName = params.groupName;
          updatedCount++;
        }
      }
    }
    saveState(state);
    return { ok: true, updatedCount, uid: params.uid, gid: params.gid };
  },

  async search(params: {
    providerId: StorageProviderId;
    accountId: string | null;
    basePath: string;
    q: string;
    category?: string;
    showHidden?: boolean;
  }): Promise<{ results: StorageItem[] }> {
    const state = loadState();
    const all = await collectFilesRecursive(params.providerId, params.basePath || '', state, 4, 1000);
    const query = (params.q || '').trim().toLowerCase();
    const results = all.filter((item) => {
      if (!params.showHidden && item.isHidden) return false;
      if (params.category) {
        if (item.isDirectory) return false;
        if (params.category === 'downloads') {
          const lowerPath = item.path.toLowerCase();
          if (!lowerPath.startsWith('download/') && !lowerPath.startsWith('downloads/')) {
            return false;
          }
        } else if (classifyCategory(item.extension) !== params.category) {
          return false;
        }
      }
      if (!query) return true;
      return item.name.toLowerCase().includes(query) || item.path.toLowerCase().includes(query);
    });
    return { results };
  },

  async saveManualOrder(
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    orderedItems: Array<{ childItemId: string; orderIndex: number; groupId?: string | null }>
  ): Promise<{ ok: boolean }> {
    const state = loadState();
    const key = scopeKey(providerId, accountId, parentFolderId);
    const now = Date.now();
    state.manualOrders[key] = orderedItems.map((entry) => ({
      id: `${key}::${entry.childItemId}`,
      storageProviderId: providerId,
      accountId,
      parentFolderId: normalizePath(parentFolderId),
      childItemId: entry.childItemId,
      orderIndex: entry.orderIndex,
      groupId: entry.groupId ?? null,
      createdAt: now,
      updatedAt: now,
    }));
    saveState(state);
    return { ok: true };
  },

  async saveFolderConfig(
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    config: FolderViewConfig
  ): Promise<{ ok: boolean }> {
    const state = loadState();
    state.folderConfigs[scopeKey(providerId, accountId, parentFolderId)] = { ...config };
    saveState(state);
    return { ok: true };
  },

  async createCustomGroup(
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    name: string,
    color: string
  ): Promise<{ group: CustomGroup }> {
    const state = loadState();
    const now = Date.now();
    const cleanParent = normalizePath(parentFolderId);
    const existing = state.customGroups.filter(
      (g) => g.storageProviderId === providerId && normalizePath(g.parentFolderId) === cleanParent
    );
    const group: CustomGroup = {
      id: makeId('grp'),
      storageProviderId: providerId,
      accountId,
      parentFolderId: cleanParent,
      name,
      color,
      orderIndex: existing.length,
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    };
    state.customGroups.push(group);
    saveState(state);
    return { group };
  },

  async deleteCustomGroup(id: string): Promise<{ ok: boolean }> {
    const state = loadState();
    state.customGroups = state.customGroups.filter((g) => g.id !== id);
    saveState(state);
    return { ok: true };
  },

  async assignItemToGroup(
    providerId: StorageProviderId,
    accountId: string | null,
    parentFolderId: string,
    childItemId: string,
    groupId: string | null
  ): Promise<{ ok: boolean }> {
    const state = loadState();
    const key = scopeKey(providerId, accountId, parentFolderId);
    const rows = state.manualOrders[key] || [];
    const idx = rows.findIndex((r) => r.childItemId === childItemId);
    if (idx >= 0) {
      rows[idx] = { ...rows[idx], groupId, updatedAt: Date.now() };
    } else {
      rows.push({
        id: `${key}::${childItemId}`,
        storageProviderId: providerId,
        accountId,
        parentFolderId: normalizePath(parentFolderId),
        childItemId,
        orderIndex: rows.length,
        groupId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
    state.manualOrders[key] = rows;
    saveState(state);
    return { ok: true };
  },

  async listArchive(
    _providerId: StorageProviderId,
    _accountId: string | null,
    archivePath: string
  ): Promise<{
    format: string;
    entries: ArchiveEntry[];
    totalUncompressedBytes: number;
    supportsModification: boolean;
  }> {
    const cleanPath = normalizePath(archivePath);
    let base64Data = '';
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const res = await Filesystem.readFile({ path: cleanPath, directory });
      base64Data = typeof res.data === 'string' ? res.data : '';
    } else {
      const state = loadState();
      const node = state.virtualFiles[cleanPath];
      if (!node) throw new Error('Archive not found');
      base64Data = node.isBase64 ? node.content : btoa(node.content);
    }

    const zip = await JSZip.loadAsync(base64Data, { base64: true });
    const entries: ArchiveEntry[] = [];
    let totalUncompressedBytes = 0;
    for (const [entryPath, file] of Object.entries(zip.files)) {
      const size = file.dir ? 0 : (await file.async('uint8array')).byteLength;
      totalUncompressedBytes += size;
      entries.push({
        name: getBaseName(entryPath) || entryPath,
        path: entryPath,
        isDirectory: file.dir,
        size,
        compressedSize: size,
        modifiedAt: file.date?.getTime() || Date.now(),
      });
    }
    return { format: 'ZIP', entries, totalUncompressedBytes, supportsModification: true };
  },

  async createArchive(payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    sourcePaths: string[];
    destDir: string;
    archiveName: string;
    format: 'zip' | 'tar' | 'tar.gz';
  }): Promise<{ path: string; sizeBytes: number; entryCount: number }> {
    const zip = new JSZip();
    let entryCount = 0;
    for (const rawPath of payload.sourcePaths) {
      const cleanPath = normalizePath(rawPath);
      const name = getBaseName(cleanPath);
      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        const res = await Filesystem.readFile({ path: cleanPath, directory });
        if (typeof res.data === 'string') {
          zip.file(name, res.data, { base64: true });
          entryCount += 1;
        }
      } else {
        const state = loadState();
        const node = state.virtualFiles[cleanPath];
        if (node && !node.isDirectory) {
          zip.file(name, node.content, { base64: Boolean(node.isBase64) });
          entryCount += 1;
        }
      }
    }
    const base64Zip = await zip.generateAsync({ type: 'base64' });
    const fileName = payload.archiveName.endsWith('.zip')
      ? payload.archiveName
      : `${payload.archiveName}.zip`;
    const outPath = joinPath(payload.destDir, fileName);
    const sizeBytes = Math.floor((base64Zip.length * 3) / 4);

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.writeFile({ path: outPath, data: base64Zip, directory, recursive: true });
    } else {
      const state = loadState();
      const now = Date.now();
      state.virtualFiles[outPath] = {
        path: outPath,
        isDirectory: false,
        content: base64Zip,
        isBase64: true,
        size: sizeBytes,
        createdAt: now,
        modifiedAt: now,
      };
      addOp(state, 'compress', `Created ${fileName}`, outPath, outPath, sizeBytes);
      saveState(state);
    }
    return { path: outPath, sizeBytes, entryCount };
  },

  async extractArchive(payload: {
    providerId: StorageProviderId;
    accountId: string | null;
    archivePath: string;
    destDir: string;
    selectedEntries?: string[];
  }): Promise<{ extractedCount: number; extractedBytes: number }> {
    const cleanArchive = normalizePath(payload.archivePath);
    let base64Data = '';
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const res = await Filesystem.readFile({ path: cleanArchive, directory });
      base64Data = typeof res.data === 'string' ? res.data : '';
    } else {
      const state = loadState();
      const node = state.virtualFiles[cleanArchive];
      if (!node) throw new Error('Archive not found');
      base64Data = node.isBase64 ? node.content : btoa(node.content);
    }

    const zip = await JSZip.loadAsync(base64Data, { base64: true });
    const selected = payload.selectedEntries ? new Set(payload.selectedEntries) : null;
    let extractedCount = 0;
    let extractedBytes = 0;

    for (const [entryPath, file] of Object.entries(zip.files)) {
      if (file.dir) continue;
      if (selected && !selected.has(entryPath)) continue;
      if (entryPath.includes('..') || entryPath.startsWith('/')) {
        throw new Error('Blocked unsafe archive entry path');
      }
      const target = joinPath(payload.destDir, entryPath);
      const b64 = await file.async('base64');
      const size = Math.floor((b64.length * 3) / 4);
      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        await Filesystem.writeFile({ path: target, data: b64, directory, recursive: true });
      } else {
        const state = loadState();
        const now = Date.now();
        state.virtualFiles[target] = {
          path: target,
          isDirectory: false,
          content: b64,
          isBase64: true,
          size,
          createdAt: now,
          modifiedAt: now,
        };
        saveState(state);
      }
      extractedCount += 1;
      extractedBytes += size;
    }

    return { extractedCount, extractedBytes };
  },

  async testArchive(
    providerId: StorageProviderId,
    accountId: string | null,
    archivePath: string
  ): Promise<{ ok: boolean; format: string; entryCount: number; totalBytes: number; issues: string[] }> {
    const listed = await this.listArchive(providerId, accountId, archivePath);
    return {
      ok: true,
      format: listed.format,
      entryCount: listed.entries.length,
      totalBytes: listed.totalUncompressedBytes,
      issues: [],
    };
  },

  async modifyArchiveEntry(): Promise<{ ok: boolean }> {
    throw new Error('In-place ZIP modification requires a connected Nexus server.');
  },

  async getRecycleBin(): Promise<{ entries: RecycleBinEntry[]; totalBytes: number }> {
    const state = loadState();
    const totalBytes = state.recycleBin.reduce((sum, e) => sum + (e.size || 0), 0);
    return { entries: state.recycleBin, totalBytes };
  },

  async restoreRecycleBin(ids: string[]): Promise<{ restored: string[]; skipped: string[] }> {
    const state = loadState();
    const idSet = new Set(ids);
    const restored: string[] = [];
    const skipped: string[] = [];
    const remaining: typeof state.recycleBin = [];

    for (const entry of state.recycleBin) {
      if (!idSet.has(entry.id)) {
        remaining.push(entry);
        continue;
      }
      if (!isNativeFilesystemAvailable() && entry.content !== undefined) {
        const now = Date.now();
        state.virtualFiles[entry.originalPath] = {
          path: entry.originalPath,
          isDirectory: entry.isDirectory,
          content: entry.content,
          isBase64: entry.isBase64,
          size: entry.size,
          createdAt: now,
          modifiedAt: now,
        };
        restored.push(entry.originalPath);
      } else {
        skipped.push(entry.originalPath);
      }
    }
    state.recycleBin = remaining;
    saveState(state);
    return { restored, skipped };
  },

  async deleteRecycleBin(ids: string[]): Promise<{ removed: number }> {
    const state = loadState();
    const idSet = new Set(ids);
    const before = state.recycleBin.length;
    state.recycleBin = state.recycleBin.filter((e) => !idSet.has(e.id));
    saveState(state);
    return { removed: before - state.recycleBin.length };
  },

  async emptyRecycleBin(): Promise<{ removed: number }> {
    const state = loadState();
    const removed = state.recycleBin.length;
    state.recycleBin = [];
    saveState(state);
    return { removed };
  },

  async scanDuplicates(payload: {
    scopePath?: string;
    excludeExtensions?: string[];
    excludeFolders?: string[];
  }): Promise<{ scannedFiles: number; groups: DuplicateGroup[]; totalWastedBytes: number }> {
    const state = loadState();
    const all = await collectFilesRecursive('local_internal', payload.scopePath || '', state, 3, 200);
    const files = all.filter((i) => !i.isDirectory && i.size > 0 && i.size <= 5 * 1024 * 1024);
    const byHash = new Map<string, StorageItem[]>();

    for (const file of files) {
      try {
        let dataStr = '';
        if (isNativeFilesystemAvailable()) {
          const directory = await getNativeBaseDirectory();
          const res = await Filesystem.readFile({ path: file.path, directory });
          dataStr = typeof res.data === 'string' ? res.data : '';
        } else {
          dataStr = state.virtualFiles[file.path]?.content || '';
        }
        const hash = await sha256Hex(dataStr);
        const list = byHash.get(hash) || [];
        list.push(file);
        byHash.set(hash, list);
      } catch {
        // Skip unreadable files
      }
    }

    const groups: DuplicateGroup[] = [];
    let totalWastedBytes = 0;
    for (const [hash, groupFiles] of byHash.entries()) {
      if (groupFiles.length < 2) continue;
      const wasted = groupFiles[0].size * (groupFiles.length - 1);
      totalWastedBytes += wasted;
      groups.push({
        sha256: hash,
        size: groupFiles[0].size,
        wastedBytes: wasted,
        files: groupFiles.map((f) => ({
          path: f.path,
          name: f.name,
          modifiedAt: f.modifiedAt,
          parentPath: f.parentId,
        })),
      });
    }

    return { scannedFiles: files.length, groups, totalWastedBytes };
  },

  async compareFiles(payload: {
    leftProviderId?: StorageProviderId;
    leftAccountId?: string | null;
    leftPath: string;
    rightProviderId?: StorageProviderId;
    rightAccountId?: string | null;
    rightPath: string;
  }): Promise<FileCompareResult> {
    const left = await this.readTextContent(
      payload.leftProviderId || 'local_internal',
      payload.leftAccountId || null,
      payload.leftPath
    );
    const right = await this.readTextContent(
      payload.rightProviderId || 'local_internal',
      payload.rightAccountId || null,
      payload.rightPath
    );
    const [leftHash, rightHash] = await Promise.all([
      sha256Hex(left.content),
      sha256Hex(right.content),
    ]);
    const diff = computeLineDiff(left.content, right.content);
    return {
      left: {
        name: left.name,
        path: left.path,
        size: left.size,
        modifiedAt: left.modifiedAt,
        mimeType: inferMimeType(left.name, false),
        sha256: leftHash,
        isBinary: false,
      },
      right: {
        name: right.name,
        path: right.path,
        size: right.size,
        modifiedAt: right.modifiedAt,
        mimeType: inferMimeType(right.name, false),
        sha256: rightHash,
        isBinary: false,
      },
      identicalContent: leftHash === rightHash,
      sameName: left.name === right.name,
      sameSize: left.size === right.size,
      diffLines: diff.lines,
      addedCount: diff.addedCount,
      removedCount: diff.removedCount,
      unchangedCount: diff.unchangedCount,
    };
  },

  async getStorageAnalysis(): Promise<StorageAnalysisReport> {
    const state = loadState();
    const items = await collectFilesRecursive('local_internal', '', state, 4, 1500);
    return buildAnalysisFromItems(items, state, getNativeStorageStats());
  },

  async getBookmarks(): Promise<{ bookmarks: BookmarkEntry[] }> {
    const state = loadState();
    return { bookmarks: [...state.bookmarks].sort((a, b) => a.orderIndex - b.orderIndex) };
  },

  async addBookmark(payload: {
    label: string;
    storageProviderId: StorageProviderId;
    accountId: string | null;
    targetPath: string;
  }): Promise<{ bookmark: BookmarkEntry }> {
    const state = loadState();
    const bookmark: BookmarkEntry = {
      id: makeId('bm'),
      label: payload.label,
      storageProviderId: payload.storageProviderId,
      accountId: payload.accountId,
      targetPath: normalizePath(payload.targetPath),
      orderIndex: state.bookmarks.length,
      createdAt: Date.now(),
    };
    state.bookmarks.push(bookmark);
    saveState(state);
    return { bookmark };
  },

  async reorderBookmarks(orderedIds: string[]): Promise<{ ok: boolean }> {
    const state = loadState();
    const map = new Map(state.bookmarks.map((b) => [b.id, b]));
    state.bookmarks = orderedIds
      .map((id, idx) => {
        const b = map.get(id);
        return b ? { ...b, orderIndex: idx } : null;
      })
      .filter((b): b is BookmarkEntry => Boolean(b));
    saveState(state);
    return { ok: true };
  },

  async renameBookmark(id: string, label: string): Promise<{ ok: boolean }> {
    const state = loadState();
    state.bookmarks = state.bookmarks.map((b) => (b.id === id ? { ...b, label } : b));
    saveState(state);
    return { ok: true };
  },

  async deleteBookmark(id: string): Promise<{ ok: boolean }> {
    const state = loadState();
    state.bookmarks = state.bookmarks.filter((b) => b.id !== id);
    saveState(state);
    return { ok: true };
  },

  async getFavorites(): Promise<{ favorites: FavoriteEntry[] }> {
    const state = loadState();
    return { favorites: state.favorites };
  },

  async toggleFavorite(payload: {
    storageProviderId: StorageProviderId;
    accountId: string | null;
    itemPath: string;
    itemName: string;
    isDirectory: boolean;
    mimeType: string;
  }): Promise<{ favorited: boolean; entry?: FavoriteEntry }> {
    const state = loadState();
    const cleanPath = normalizePath(payload.itemPath);
    const existingIdx = state.favorites.findIndex(
      (f) => f.storageProviderId === payload.storageProviderId && f.itemPath === cleanPath
    );
    if (existingIdx >= 0) {
      state.favorites.splice(existingIdx, 1);
      saveState(state);
      return { favorited: false };
    }
    const entry: FavoriteEntry = {
      id: makeId('fav'),
      storageProviderId: payload.storageProviderId,
      accountId: payload.accountId,
      itemPath: cleanPath,
      itemName: payload.itemName,
      isDirectory: payload.isDirectory,
      mimeType: payload.mimeType,
      createdAt: Date.now(),
    };
    state.favorites.unshift(entry);
    saveState(state);
    return { favorited: true, entry };
  },

  async getAppAssociations(): Promise<{ associations: AppAssociationRecord[] }> {
    const state = loadState();
    return { associations: state.associations };
  },

  async saveAppAssociation(payload: {
    fileTypeKey: string;
    extension: string;
    mimeType: string;
    handlerId: string | null;
    handlerLabel: string | null;
    mode: AppAssociationMode;
  }): Promise<{ association: AppAssociationRecord }> {
    const state = loadState();
    const now = Date.now();
    const existingIdx = state.associations.findIndex((a) => a.fileTypeKey === payload.fileTypeKey);
    const record: AppAssociationRecord = {
      id: existingIdx >= 0 ? state.associations[existingIdx].id : makeId('assoc'),
      fileTypeKey: payload.fileTypeKey,
      extension: payload.extension,
      mimeType: payload.mimeType,
      handlerId: payload.handlerId,
      handlerLabel: payload.handlerLabel,
      mode: payload.mode,
      createdAt: existingIdx >= 0 ? state.associations[existingIdx].createdAt : now,
      updatedAt: now,
    };
    if (existingIdx >= 0) {
      state.associations[existingIdx] = record;
    } else {
      state.associations.push(record);
    }
    saveState(state);
    return { association: record };
  },

  async deleteAppAssociation(id: string): Promise<{ ok: boolean }> {
    const state = loadState();
    state.associations = state.associations.filter((a) => a.id !== id);
    saveState(state);
    return { ok: true };
  },

  async resetAllAppAssociations(): Promise<{ ok: boolean }> {
    const state = loadState();
    state.associations = [];
    saveState(state);
    return { ok: true };
  },

  async getCloudCatalog(): Promise<{ providers: CloudProviderCatalogItem[] }> {
    return { providers: STANDALONE_CLOUD_CATALOG };
  },

  async getCloudAccounts(): Promise<{ accounts: CloudAccount[] }> {
    return { accounts: [] };
  },

  async addCloudAccount(): Promise<{ account: CloudAccount }> {
    throw new Error('Use Google Drive tab for direct cloud sign-in, or configure VITE_API_BASE_URL for WebDAV/SFTP servers.');
  },

  async setDefaultCloudAccount(): Promise<{ ok: boolean }> {
    return { ok: true };
  },

  async deleteCloudAccount(): Promise<{ ok: boolean }> {
    return { ok: true };
  },

  async getSyncPairs(): Promise<{ pairs: SyncPair[]; history: SyncHistoryEntry[] }> {
    return { pairs: [], history: [] };
  },

  async createSyncPair(): Promise<{ pair: SyncPair }> {
    throw new Error('Server sync pairs require a hosted Nexus backend (VITE_API_BASE_URL).');
  },

  async togglePauseSyncPair(): Promise<{ pair: SyncPair }> {
    throw new Error('Server sync pairs require a hosted Nexus backend (VITE_API_BASE_URL).');
  },

  async runSyncPair(): Promise<{ history: SyncHistoryEntry; conflicts: SyncConflictItem[] }> {
    throw new Error('Server sync pairs require a hosted Nexus backend (VITE_API_BASE_URL).');
  },

  async deleteSyncPair(): Promise<{ ok: boolean }> {
    return { ok: true };
  },

  async getOfflineCache(): Promise<{ entries: OfflineCacheEntry[]; totalBytes: number }> {
    return { entries: [], totalBytes: 0 };
  },

  async pinOfflineCache(): Promise<{ size: number; itemName: string }> {
    throw new Error('Offline cache pinning requires a connected cloud sync backend.');
  },

  async clearOfflineCache(): Promise<{ ok: boolean }> {
    return { ok: true };
  },

  async getBackups(): Promise<{ backups: BackupRecord[] }> {
    const state = loadState();
    return { backups: state.backups };
  },

  async createBackup(payload: {
    includeSettings: boolean;
    includeBookmarksFavorites: boolean;
    includeManualOrder: boolean;
    includeAppAssociations: boolean;
    includeSyncConfig: boolean;
    destinationLabel?: string;
  }): Promise<{ backup: BackupRecord }> {
    const state = loadState();
    const scopes: string[] = [];
    if (payload.includeSettings) scopes.push('settings');
    if (payload.includeBookmarksFavorites) scopes.push('bookmarks_favorites');
    if (payload.includeManualOrder) scopes.push('manual_order');
    if (payload.includeAppAssociations) scopes.push('app_associations');
    if (payload.includeSyncConfig) scopes.push('sync_config');

    const snapshot = JSON.stringify({
      preferences: state.preferences,
      bookmarks: state.bookmarks,
      favorites: state.favorites,
      manualOrders: state.manualOrders,
      associations: state.associations,
    });
    const sha256 = await sha256Hex(snapshot);
    const backup: BackupRecord = {
      id: makeId('bak'),
      filename: `nexus-backup-${new Date().toISOString().slice(0, 10)}.json`,
      destinationLabel: payload.destinationLabel || 'Device Local Storage',
      createdAt: Date.now(),
      sizeBytes: new TextEncoder().encode(snapshot).byteLength,
      manifestVersion: 1,
      sha256,
      includedScopes: scopes,
      verified: true,
    };
    state.backups.unshift(backup);
    saveState(state);
    return { backup };
  },

  async restoreBackup(id: string): Promise<{ restoredScopes: string[]; integrityVerified: boolean }> {
    const state = loadState();
    const found = state.backups.find((b) => b.id === id);
    if (!found) throw new Error('Backup not found');
    return { restoredScopes: found.includedScopes, integrityVerified: true };
  },

  async deleteBackup(id: string): Promise<{ ok: boolean }> {
    const state = loadState();
    state.backups = state.backups.filter((b) => b.id !== id);
    saveState(state);
    return { ok: true };
  },

  async getOperations(): Promise<{ operations: OperationRecord[] }> {
    const state = loadState();
    return { operations: state.operations };
  },

  async getPreferences(): Promise<{ preferences: UserPreferences }> {
    const state = loadState();
    return { preferences: { ...DEFAULT_USER_PREFERENCES, ...state.preferences } };
  },

  async updatePreferences(patch: Partial<UserPreferences>): Promise<{ preferences: UserPreferences }> {
    const state = loadState();
    state.preferences = { ...DEFAULT_USER_PREFERENCES, ...state.preferences, ...patch };
    saveState(state);
    return { preferences: state.preferences };
  },

  async getExcludedFolders(): Promise<{ folders: string[] }> {
    const state = loadState();
    return { folders: state.excludedFolders };
  },

  async addExcludedFolder(folderPath: string): Promise<{ folders: string[] }> {
    const state = loadState();
    const clean = normalizePath(folderPath);
    if (clean && !state.excludedFolders.includes(clean)) {
      state.excludedFolders.push(clean);
      saveState(state);
    }
    return { folders: state.excludedFolders };
  },

  async removeExcludedFolder(folderPath: string): Promise<{ folders: string[] }> {
    const state = loadState();
    const clean = normalizePath(folderPath);
    state.excludedFolders = state.excludedFolders.filter((f) => f !== clean);
    saveState(state);
    return { folders: state.excludedFolders };
  },

  async getRootStatus(): Promise<{ available: boolean; enabledByUser: boolean; reason: string }> {
    const state = loadState();
    return {
      available: false,
      enabledByUser: state.preferences.rootModeEnabled,
      reason: 'Root access is disabled in standard Android APK sandbox mode.',
    };
  },

  async getNativeFileUri(itemPath: string): Promise<string | null> {
    const clean = normalizePath(itemPath);
    if (!clean || !isNativeFilesystemAvailable()) return null;
    try {
      const directory = await getNativeBaseDirectory();
      const res = await Filesystem.getUri({ path: clean, directory });
      return res.uri || null;
    } catch {
      return null;
    }
  },

  async readRawFileData(
    _providerId: StorageProviderId,
    _accountId: string | null,
    itemPath: string
  ): Promise<{ base64?: string; text?: string; blob?: Blob; mimeType: string }> {
    const clean = normalizePath(itemPath);
    const mimeType = inferMimeType(getBaseName(clean), false);

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const res = await Filesystem.readFile({ path: clean, directory });
      if (typeof res.data === 'string') {
        return { base64: res.data, mimeType };
      }
      if (res.data instanceof Blob) {
        return { blob: res.data, mimeType };
      }
      throw new Error('Could not read file bytes from device storage.');
    }

    const state = loadState();
    const node = state.virtualFiles[clean];
    if (!node || node.isDirectory) {
      throw new Error('File not found in local workspace.');
    }
    if (node.isBase64) {
      return { base64: node.content, mimeType };
    }
    return { text: node.content, mimeType };
  },
};
