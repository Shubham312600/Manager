import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import JSZip from 'jszip';
import { computeLineDiff } from './diffEngine';
import {
  changeNativeFileOwner,
  changeNativeFilePermissions,
  checkNativeRootAvailability,
  getNativeDetailedProperties,
  getNativeSafTrees,
  getNativeStorageStats,
  hasNativeAllFilesAccess,
  isNativeAndroid,
  modifyNativeFileTime,
  requestNativeAllFilesAccess,
  type NativeStorageStats,
} from './capacitorNative';
import {
  StoragePermissionManager,
  isStoragePermissionError,
  type ActiveStorageRootKind,
} from './storagePermissionManager';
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
import type { CloudProviderCatalogItem, DirectoryResponse, OverviewResponse } from './api';

const STATE_KEY = 'nexus_standalone_state_v1';
const NATIVE_TRASH_DIR = '.zmanager_trash';
const NATIVE_TEMP_DIR = '.zmanager_temp';
const NATIVE_RECOVERY_DIR = '.zmanager_recovery';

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
  cloudSettings: {
    defaultUploadProvider: 'auto',
    defaultDownloadBehavior: 'internal_downloads',
    autoSyncEnabled: false,
    wifiOnlySync: true,
    backgroundSyncEnabled: false,
    maxUploadRateKbps: 0,
    maxDownloadRateKbps: 0,
    conflictPolicy: 'keep_both',
    notificationsEnabled: true,
    backupDestination: 'local_vault',
    storageWarningThresholdPercent: 85,
  },
  toolboxPreferences: {
    favorites: [],
    recentUsage: [],
    disabledToolIds: [],
    categoryOrder: ['files', 'apk', 'archive', 'media', 'network', 'security', 'code', 'storage'],
    recentSearches: [],
  },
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
  recycleBin: Array<
    RecycleBinEntry & {
      content?: string;
      isBase64?: boolean;
      children?: VirtualFileNode[];
    }
  >;
  operations: OperationRecord[];
  excludedFolders: string[];
  backups: BackupRecord[];
  backupsData?: Record<string, string>;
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
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(key, value);
      return;
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (
        name === 'QuotaExceededError' ||
        name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        (err instanceof DOMException && (err.code === 22 || err.code === 1014))
      ) {
        throw new Error(
          'Browser storage quota exceeded. Delete unused files or empty the Recycle Bin to free space.'
        );
      }
      // Fall back to memory storage only if localStorage is blocked by privacy policy
    }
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
    backupsData: {},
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
      backupsData: parsed.backupsData && typeof parsed.backupsData === 'object' ? parsed.backupsData : {},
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

function validateItemName(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new Error('Invalid file or folder name.');
  }
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    throw new Error('Name cannot contain path separators.');
  }
  return trimmed;
}

function splitBaseAndExt(name: string): { base: string; ext: string } {
  const lower = name.toLowerCase();
  const doubleExt = ['.tar.gz', '.tar.bz2', '.tar.xz'].find((e) => lower.endsWith(e));
  if (doubleExt) {
    return { base: name.slice(0, name.length - doubleExt.length), ext: name.slice(name.length - doubleExt.length) };
  }
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return { base: name, ext: '' };
  return { base: name.slice(0, idx), ext: name.slice(idx) };
}

function generateUniqueVirtualPath(state: StandaloneState, candidatePath: string): string {
  const clean = normalizePath(candidatePath);
  if (!state.virtualFiles[clean]) return clean;
  const parent = getParentPath(clean);
  const { base, ext } = splitBaseAndExt(getBaseName(clean));
  let counter = 1;
  while (counter < 10000) {
    const next = joinPath(parent, `${base} (${counter})${ext}`);
    if (!state.virtualFiles[next]) return next;
    counter++;
  }
  return joinPath(parent, `${base}_${Date.now()}${ext}`);
}

function bytesToBase64Chunked(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 0x2000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytesSafe(base64: string): Uint8Array {
  const cleaned = (base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64).replace(
    /\s+/g,
    ''
  );
  if (typeof atob === 'function') {
    const bin = atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const buf = Buffer.from(cleaned, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function decodeBase64ToUtf8(base64: string): string {
  const bytes = base64ToBytesSafe(base64);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

async function nativePathExists(directory: Directory, targetPath: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path: targetPath, directory });
    return true;
  } catch {
    return false;
  }
}

async function resolveNativeUniquePath(directory: Directory, candidatePath: string): Promise<string> {
  const clean = normalizePath(candidatePath);
  if (!(await nativePathExists(directory, clean))) return clean;
  const parent = getParentPath(clean);
  const { base, ext } = splitBaseAndExt(getBaseName(clean));
  let counter = 1;
  while (counter < 10000) {
    const next = joinPath(parent, `${base} (${counter})${ext}`);
    if (!(await nativePathExists(directory, next))) return next;
    counter++;
  }
  return joinPath(parent, `${base}_${Date.now()}${ext}`);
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
  if (
    [
      'pdf',
      'doc',
      'docx',
      'odt',
      'txt',
      'md',
      'markdown',
      'rtf',
      'csv',
      'tsv',
      'xls',
      'xlsx',
      'ods',
      'ppt',
      'pptx',
      'odp',
      'epub',
    ].includes(ext)
  ) {
    return 'documents';
  }
  if (
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif', 'avif', 'tif', 'tiff', 'ico'].includes(
      ext
    )
  ) {
    return 'images';
  }
  if (['mp4', 'mkv', 'webm', 'mov', 'avi', '3gp', 'm4v', 'wmv', 'flv'].includes(ext)) return 'videos';
  if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'opus', 'wma', 'amr', 'mid'].includes(ext)) {
    return 'audio';
  }
  if (['apk', 'aab', 'xapk', 'apkm'].includes(ext)) return 'apps';
  if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'bz2', 'xz', 'iso'].includes(ext)) return 'archives';
  if (
    ['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'py', 'java', 'kt', 'xml', 'yaml', 'yml', 'sh'].includes(
      ext
    )
  ) {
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

export function invalidateNativeStorageCache(): void {
  resolvedNativeDirectory = null;
}

export function getCachedNativeDirectoryKind(): ActiveStorageRootKind {
  if (!isNativeFilesystemAvailable()) return 'local_backend';
  if (resolvedNativeDirectory === Directory.ExternalStorage) return 'external_storage';
  if (resolvedNativeDirectory === Directory.Documents) return 'documents';
  return 'app_private_data';
}

export async function probeNativeBaseDirectory(): Promise<{
  directory: Directory;
  root: ActiveStorageRootKind;
  canRead: boolean;
  canWrite: boolean;
}> {
  if (!isNativeFilesystemAvailable()) {
    return {
      directory: Directory.Data,
      root: 'local_backend',
      canRead: true,
      canWrite: true,
    };
  }

  // Prefer Android shared Internal Storage when All Files Access or read access works;
  // fall back cleanly to Documents / Data without ever silently migrating user files.
  const candidates: Array<{ dir: Directory; root: ActiveStorageRootKind }> = [
    { dir: Directory.ExternalStorage, root: 'external_storage' },
    { dir: Directory.Documents, root: 'documents' },
    { dir: Directory.Data, root: 'app_private_data' },
  ];

  for (const candidate of candidates) {
    if (candidate.dir === Directory.ExternalStorage && isNativeAndroid() && !hasNativeAllFilesAccess()) {
      // Skip ExternalStorage probe if All Files Access is known revoked/denied
      continue;
    }
    try {
      await Filesystem.readdir({ path: '', directory: candidate.dir });
      resolvedNativeDirectory = candidate.dir;
      return {
        directory: candidate.dir,
        root: candidate.root,
        canRead: true,
        canWrite: true,
      };
    } catch {
      // Try next directory
    }
  }

  resolvedNativeDirectory = Directory.Data;
  return {
    directory: Directory.Data,
    root: 'app_private_data',
    canRead: true,
    canWrite: true,
  };
}

export const storagePermissionManager = new StoragePermissionManager({
  isNativeAndroid,
  hasAllFilesAccess: hasNativeAllFilesAccess,
  getStorageStats: getNativeStorageStats,
  getPersistedSafTrees: getNativeSafTrees,
  resolveActiveRoot: async () => {
    const probed = await probeNativeBaseDirectory();
    return { root: probed.root, canRead: probed.canRead, canWrite: probed.canWrite };
  },
  invalidateStorageCache: invalidateNativeStorageCache,
  requestAllFilesAccess: requestNativeAllFilesAccess,
});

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

  const probed = await probeNativeBaseDirectory();
  return probed.directory;
}

export function handlePotentialStoragePermissionError(err: unknown): void {
  if (isStoragePermissionError(err)) {
    invalidateNativeStorageCache();
    void storagePermissionManager.refresh('permission_error');
  }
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
  maxFiles = 800,
  showHiddenOverride?: boolean
): Promise<StorageItem[]> {
  const collected: StorageItem[] = [];
  const effectiveShowHidden = showHiddenOverride ?? state.preferences.showHiddenFiles;

  const walk = async (currentPath: string, depth: number): Promise<void> => {
    if (depth > maxDepth || collected.length >= maxFiles) return;
    const entries = await listItemsInDirectory(
      providerId,
      null,
      currentPath,
      effectiveShowHidden,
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

  const isNative = isNativeFilesystemAvailable();
  const isSharedInternal =
    !isNative ||
    (resolvedNativeDirectory === Directory.ExternalStorage && (!isNativeAndroid() || hasNativeAllFilesAccess()));

  const nativeLabel = isNative
    ? isSharedInternal
      ? 'Internal Storage'
      : resolvedNativeDirectory === Directory.Documents
      ? 'Documents (Scoped Storage)'
      : 'App-Private Storage (Scoped)'
    : 'Internal Storage';

  const nativeSubtitle = isNative
    ? isSharedInternal
      ? internalStat?.path || 'Shared Internal Storage (/storage/emulated/0)'
      : resolvedNativeDirectory === Directory.Documents
      ? 'Scoped Documents Directory — grant All Files Access for full shared storage'
      : 'App-Private Sandbox only (not Shared Internal Storage) — grant All Files Access in Settings'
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
      label: nativeLabel,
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
    runtimeSupport: 'live_http',
    description: 'Connect directly to any Nextcloud, ownCloud, NAS, or standard WebDAV server over HTTPS/HTTP.',
  },
];

/* ==================== Exported Low-Level Storage Primitives ==================== */

export interface StandaloneStatInfo {
  path: string;
  name: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  createdAt: number;
}

export function standaloneNormalizePath(p: string): string {
  return normalizePath(p);
}

export function standaloneJoinPath(parent: string, name: string): string {
  return joinPath(parent, name);
}

export function standaloneGetParentPath(p: string): string {
  return getParentPath(p);
}

export function standaloneGetBaseName(p: string): string {
  return getBaseName(p);
}

export function standaloneGetExtension(name: string): string {
  return getExtension(name);
}

export function standaloneValidateItemName(name: string): string {
  return validateItemName(name);
}

export function standaloneBytesToBase64(bytes: Uint8Array): string {
  return bytesToBase64Chunked(bytes);
}

export function standaloneBase64ToBytes(base64: string): Uint8Array {
  return base64ToBytesSafe(base64);
}

export function standaloneSha256Hex(textOrBytes: string | Uint8Array): Promise<string> {
  return sha256Hex(textOrBytes);
}

export function standaloneInferMimeType(name: string, isDirectory: boolean): string {
  return inferMimeType(name, isDirectory);
}

export function standaloneIsNativeFs(): boolean {
  return isNativeFilesystemAvailable();
}

export async function standaloneStatPath(relPath: string): Promise<StandaloneStatInfo | null> {
  const clean = normalizePath(relPath);
  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    if (!clean) {
      return {
        path: '',
        name: 'Internal Storage',
        isDirectory: true,
        size: 0,
        modifiedAt: Date.now(),
        createdAt: Date.now(),
      };
    }
    try {
      const st = await Filesystem.stat({ path: clean, directory });
      const mtime = typeof st.mtime === 'number' ? st.mtime : Date.now();
      const ctime = typeof st.ctime === 'number' ? st.ctime : mtime;
      return {
        path: clean,
        name: getBaseName(clean),
        isDirectory: st.type === 'directory',
        size: typeof st.size === 'number' ? st.size : 0,
        modifiedAt: mtime,
        createdAt: ctime,
      };
    } catch {
      return null;
    }
  }

  if (!clean) {
    return {
      path: '',
      name: 'Internal Storage',
      isDirectory: true,
      size: 0,
      modifiedAt: Date.now(),
      createdAt: Date.now(),
    };
  }
  const state = loadState();
  const node = state.virtualFiles[clean];
  if (!node) return null;
  return {
    path: clean,
    name: getBaseName(clean),
    isDirectory: node.isDirectory,
    size: node.size,
    modifiedAt: node.modifiedAt,
    createdAt: node.createdAt,
  };
}

export async function standalonePathExists(relPath: string): Promise<boolean> {
  return (await standaloneStatPath(relPath)) !== null;
}

export async function standaloneReadBytes(relPath: string): Promise<Uint8Array> {
  const clean = normalizePath(relPath);
  if (!clean) {
    throw new Error('File path is required.');
  }
  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    const res = await Filesystem.readFile({ path: clean, directory });
    if (typeof res.data === 'string') {
      return base64ToBytesSafe(res.data);
    }
    if (res.data instanceof Blob) {
      return new Uint8Array(await res.data.arrayBuffer());
    }
    throw new Error(`Unable to read bytes from "${clean}".`);
  }
  const state = loadState();
  const node = state.virtualFiles[clean];
  if (!node || node.isDirectory) {
    throw new Error(`File not found: ${clean}`);
  }
  return node.isBase64 ? base64ToBytesSafe(node.content) : new TextEncoder().encode(node.content);
}

export async function standaloneWriteBytes(
  relPath: string,
  bytes: Uint8Array,
  options?: { asUtf8Text?: boolean }
): Promise<{ path: string; size: number; modifiedAt: number }> {
  const clean = normalizePath(relPath);
  if (!clean) {
    throw new Error('Target file path is required.');
  }
  const now = Date.now();
  const base64 = bytesToBase64Chunked(bytes);

  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    const parent = getParentPath(clean);
    if (parent) {
      await Filesystem.mkdir({ path: parent, directory, recursive: true }).catch(() => {});
    }
    if (options?.asUtf8Text) {
      await Filesystem.writeFile({
        path: clean,
        data: new TextDecoder('utf-8', { fatal: false }).decode(bytes),
        directory,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } else {
      await Filesystem.writeFile({
        path: clean,
        data: base64,
        directory,
        recursive: true,
      });
    }
    return { path: clean, size: bytes.byteLength, modifiedAt: now };
  }

  const state = loadState();
  // Ensure virtual parent directories exist
  const parts = clean.split('/');
  for (let i = 1; i < parts.length; i++) {
    const dirPath = parts.slice(0, i).join('/');
    if (!state.virtualFiles[dirPath]) {
      state.virtualFiles[dirPath] = {
        path: dirPath,
        isDirectory: true,
        content: '',
        size: 0,
        createdAt: now,
        modifiedAt: now,
      };
    }
  }
  const existing = state.virtualFiles[clean];
  if (existing?.isDirectory) {
    throw new Error(`Cannot write file over directory "${clean}".`);
  }
  if (options?.asUtf8Text) {
    state.virtualFiles[clean] = {
      path: clean,
      isDirectory: false,
      content: new TextDecoder('utf-8', { fatal: false }).decode(bytes),
      isBase64: false,
      size: bytes.byteLength,
      createdAt: existing?.createdAt ?? now,
      modifiedAt: now,
    };
  } else {
    state.virtualFiles[clean] = {
      path: clean,
      isDirectory: false,
      content: base64,
      isBase64: true,
      size: bytes.byteLength,
      createdAt: existing?.createdAt ?? now,
      modifiedAt: now,
    };
  }
  saveState(state);
  return { path: clean, size: bytes.byteLength, modifiedAt: now };
}

export async function standaloneMkdir(relPath: string): Promise<void> {
  const clean = normalizePath(relPath);
  if (!clean) return;
  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    await Filesystem.mkdir({ path: clean, directory, recursive: true }).catch(() => {});
    return;
  }
  const state = loadState();
  const now = Date.now();
  const parts = clean.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const dirPath = parts.slice(0, i).join('/');
    if (!state.virtualFiles[dirPath]) {
      state.virtualFiles[dirPath] = {
        path: dirPath,
        isDirectory: true,
        content: '',
        size: 0,
        createdAt: now,
        modifiedAt: now,
      };
    }
  }
  saveState(state);
}

export async function standaloneDeletePath(relPath: string, recursive = true): Promise<void> {
  const clean = normalizePath(relPath);
  if (!clean) {
    throw new Error('Cannot delete storage root.');
  }
  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    const st = await Filesystem.stat({ path: clean, directory }).catch(() => null);
    if (!st) return;
    if (st.type === 'directory') {
      await Filesystem.rmdir({ path: clean, directory, recursive });
    } else {
      await Filesystem.deleteFile({ path: clean, directory });
    }
    return;
  }
  const state = loadState();
  delete state.virtualFiles[clean];
  if (recursive) {
    for (const key of Object.keys(state.virtualFiles)) {
      if (key.startsWith(`${clean}/`)) {
        delete state.virtualFiles[key];
      }
    }
  }
  saveState(state);
}

export async function standaloneRenamePath(fromRel: string, toRel: string): Promise<void> {
  const from = normalizePath(fromRel);
  const to = normalizePath(toRel);
  if (!from || !to) {
    throw new Error('Both source and target paths are required.');
  }
  if (from === to) return;
  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    const parent = getParentPath(to);
    if (parent) {
      await Filesystem.mkdir({ path: parent, directory, recursive: true }).catch(() => {});
    }
    await Filesystem.rename({ from, to, directory, toDirectory: directory });
    return;
  }
  const state = loadState();
  const existing = state.virtualFiles[from];
  if (!existing) {
    throw new Error(`Source not found: ${from}`);
  }
  const toParent = getParentPath(to);
  if (toParent) {
    const now = Date.now();
    const parts = toParent.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const dirPath = parts.slice(0, i).join('/');
      if (!state.virtualFiles[dirPath]) {
        state.virtualFiles[dirPath] = {
          path: dirPath,
          isDirectory: true,
          content: '',
          size: 0,
          createdAt: now,
          modifiedAt: now,
        };
      }
    }
  }
  const nextFiles: Record<string, VirtualFileNode> = {};
  for (const [k, node] of Object.entries(state.virtualFiles)) {
    if (k === from) {
      nextFiles[to] = { ...node, path: to, modifiedAt: Date.now() };
    } else if (k.startsWith(`${from}/`)) {
      const moved = `${to}${k.slice(from.length)}`;
      nextFiles[moved] = { ...node, path: moved };
    } else {
      nextFiles[k] = node;
    }
  }
  state.virtualFiles = nextFiles;
  saveState(state);
}

export async function standaloneListDirEntries(
  dirPath: string,
  includeHidden = true
): Promise<StandaloneStatInfo[]> {
  const cleanDir = normalizePath(dirPath);
  if (isNativeFilesystemAvailable()) {
    const directory = await getNativeBaseDirectory();
    try {
      const res = await Filesystem.readdir({ path: cleanDir, directory });
      const out: StandaloneStatInfo[] = [];
      for (const file of res.files) {
        if (!includeHidden && file.name.startsWith('.')) continue;
        const rel = joinPath(cleanDir, file.name);
        const mtime = typeof file.mtime === 'number' ? file.mtime : Date.now();
        const ctime = typeof file.ctime === 'number' ? file.ctime : mtime;
        out.push({
          path: rel,
          name: file.name,
          isDirectory: file.type === 'directory',
          size: typeof file.size === 'number' ? file.size : 0,
          modifiedAt: mtime,
          createdAt: ctime,
        });
      }
      return out;
    } catch {
      return [];
    }
  }
  const state = loadState();
  const out: StandaloneStatInfo[] = [];
  for (const node of Object.values(state.virtualFiles)) {
    const p = normalizePath(node.path);
    if (!p || getParentPath(p) !== cleanDir) continue;
    const name = getBaseName(p);
    if (!includeHidden && name.startsWith('.')) continue;
    out.push({
      path: p,
      name,
      isDirectory: node.isDirectory,
      size: node.size,
      modifiedAt: node.modifiedAt,
      createdAt: node.createdAt,
    });
  }
  return out;
}

export async function standaloneWalkTree(
  rootRelPath: string,
  options?: { includeHidden?: boolean; maxDepth?: number; maxEntries?: number; skipSystemDirs?: boolean }
): Promise<StandaloneStatInfo[]> {
  const includeHidden = options?.includeHidden ?? true;
  const maxDepth = options?.maxDepth ?? 16;
  const maxEntries = options?.maxEntries ?? 12000;
  const skipSystemDirs = options?.skipSystemDirs ?? false;
  const collected: StandaloneStatInfo[] = [];

  const walk = async (curPath: string, depth: number): Promise<void> => {
    if (depth > maxDepth || collected.length >= maxEntries) return;
    const entries = await standaloneListDirEntries(curPath, includeHidden);
    for (const entry of entries) {
      if (collected.length >= maxEntries) break;
      if (
        skipSystemDirs &&
        entry.isDirectory &&
        (entry.name === NATIVE_TRASH_DIR ||
          entry.name === NATIVE_TEMP_DIR ||
          entry.name === NATIVE_RECOVERY_DIR ||
          entry.name === '.zmanager_vault' ||
          entry.name === '.zmanager_offline_cache')
      ) {
        continue;
      }
      collected.push(entry);
      if (entry.isDirectory && depth < maxDepth) {
        await walk(entry.path, depth + 1);
      }
    }
  };

  await walk(normalizePath(rootRelPath), 0);
  return collected;
}

export function standaloneRecordOperation(
  type: OperationRecord['type'],
  title: string,
  sourcePath: string,
  destinationPath?: string,
  totalBytes = 0
): void {
  const state = loadState();
  addOp(state, type, title, sourcePath, destinationPath, totalBytes);
  saveState(state);
}

export function standaloneUpdateMetadataOnRename(oldPathRaw: string, newPathRaw: string): void {
  const state = loadState();
  const oldPath = normalizePath(oldPathRaw);
  const newPath = normalizePath(newPathRaw);
  const parent = getParentPath(oldPath);
  const newName = getBaseName(newPath);
  const key = scopeKey('local_internal', null, parent);
  if (state.manualOrders[key]) {
    state.manualOrders[key] = state.manualOrders[key].map((row) =>
      row.childItemId === oldPath ? { ...row, childItemId: newPath, updatedAt: Date.now() } : row
    );
  }
  state.favorites = state.favorites.map((fav) => {
    if (fav.storageProviderId !== 'local_internal') return fav;
    if (fav.itemPath === oldPath) return { ...fav, itemPath: newPath, itemName: newName };
    if (fav.itemPath.startsWith(`${oldPath}/`)) {
      return { ...fav, itemPath: `${newPath}${fav.itemPath.slice(oldPath.length)}` };
    }
    return fav;
  });
  state.bookmarks = state.bookmarks.map((bm) => {
    if (bm.storageProviderId !== 'local_internal') return bm;
    const cleanBm = normalizePath(bm.targetPath);
    if (cleanBm === oldPath) return { ...bm, targetPath: newPath };
    if (cleanBm.startsWith(`${oldPath}/`)) {
      return { ...bm, targetPath: `${newPath}${cleanBm.slice(oldPath.length)}` };
    }
    return bm;
  });
  saveState(state);
}

export function standaloneResetVirtualStateForTests(): void {
  const initial = createInitialState();
  saveState(initial);
}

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
    const safeName = validateItemName(name);
    const state = loadState();
    const targetPath = joinPath(parentPath, safeName);
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      if (await nativePathExists(directory, targetPath)) {
        throw new Error(`An item named "${safeName}" already exists.`);
      }
      await Filesystem.mkdir({ path: targetPath, directory, recursive: true });
    } else {
      if (state.virtualFiles[targetPath]) {
        throw new Error(`An item named "${safeName}" already exists.`);
      }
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
    addOp(state, 'copy', `Created folder ${safeName}`, targetPath);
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
    const safeName = validateItemName(name);
    const state = loadState();
    const targetPath = joinPath(parentPath, safeName);
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      if (await nativePathExists(directory, targetPath)) {
        throw new Error(`A file named "${safeName}" already exists.`);
      }
      await Filesystem.writeFile({
        path: targetPath,
        data: content,
        directory,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } else {
      if (state.virtualFiles[targetPath]) {
        throw new Error(`A file named "${safeName}" already exists.`);
      }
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
    addOp(state, 'upload', `Created ${safeName}`, targetPath, undefined, content.length);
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
      const safeName = validateItemName(file.name);
      const rawTargetPath = joinPath(parentPath, safeName);
      const buf = new Uint8Array(await file.arrayBuffer());
      const base64 = bytesToBase64Chunked(buf);

      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        const targetPath = await resolveNativeUniquePath(directory, rawTargetPath);
        await Filesystem.writeFile({
          path: targetPath,
          data: base64,
          directory,
          recursive: true,
        });
        uploaded.push(targetPath);
      } else {
        const targetPath = generateUniqueVirtualPath(state, rawTargetPath);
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
        uploaded.push(targetPath);
      }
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
    const safeName = validateItemName(newName);
    const state = loadState();
    const oldPath = normalizePath(itemPath);
    const parent = getParentPath(oldPath);
    const newPath = joinPath(parent, safeName);

    if (oldPath === newPath) {
      return { path: newPath };
    }

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      if (await nativePathExists(directory, newPath)) {
        throw new Error(`An item named "${safeName}" already exists.`);
      }
      await Filesystem.rename({
        from: oldPath,
        to: newPath,
        directory,
        toDirectory: directory,
      });
    } else {
      const existing = state.virtualFiles[oldPath];
      if (!existing) throw new Error('Item not found');
      if (state.virtualFiles[newPath]) {
        throw new Error(`An item named "${safeName}" already exists.`);
      }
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

    // Preserve manual order slot, favorites, bookmarks, and excluded folders on rename
    const key = scopeKey(providerId, accountId, parent);
    if (state.manualOrders[key]) {
      state.manualOrders[key] = state.manualOrders[key].map((row) =>
        row.childItemId === oldPath ? { ...row, childItemId: newPath, updatedAt: Date.now() } : row
      );
    }
    state.favorites = state.favorites.map((fav) => {
      if (fav.storageProviderId !== providerId) return fav;
      if (fav.itemPath === oldPath) return { ...fav, itemPath: newPath, itemName: safeName };
      if (fav.itemPath.startsWith(`${oldPath}/`)) {
        return { ...fav, itemPath: `${newPath}${fav.itemPath.slice(oldPath.length)}` };
      }
      return fav;
    });
    state.bookmarks = state.bookmarks.map((bm) => {
      if (bm.storageProviderId !== providerId) return bm;
      const cleanBm = normalizePath(bm.targetPath);
      if (cleanBm === oldPath) return { ...bm, targetPath: newPath };
      if (cleanBm.startsWith(`${oldPath}/`)) {
        return { ...bm, targetPath: `${newPath}${cleanBm.slice(oldPath.length)}` };
      }
      return bm;
    });
    state.excludedFolders = state.excludedFolders.map((ex) => {
      const cleanEx = normalizePath(ex);
      if (cleanEx === oldPath) return newPath;
      if (cleanEx.startsWith(`${oldPath}/`)) return `${newPath}${cleanEx.slice(oldPath.length)}`;
      return ex;
    });

    addOp(state, 'rename', `Renamed to ${safeName}`, oldPath, newPath);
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
    const cleanDestDir = normalizePath(payload.destDir);

    for (const rawSrc of payload.sourcePaths) {
      const src = normalizePath(rawSrc);
      const baseName = getBaseName(src);
      let dest = joinPath(cleanDestDir, baseName);

      if (src === dest) {
        if (payload.action === 'move') {
          skipped.push(src);
          continue;
        }
        if (payload.conflictPolicy === 'fail') {
          const err = new Error(`CONFLICT:${baseName}`) as Error & { status?: number; payload?: unknown };
          err.status = 409;
          err.payload = { conflict: true, itemName: baseName };
          throw err;
        }
        if (payload.conflictPolicy === 'skip') {
          skipped.push(src);
          continue;
        }
      }

      if (dest === src || dest.startsWith(`${src}/`)) {
        throw new Error(`Cannot ${payload.action} "${baseName}" inside itself.`);
      }

      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        const exists = await nativePathExists(directory, dest);
        if (exists) {
          if (payload.conflictPolicy === 'fail') {
            const err = new Error(`CONFLICT:${baseName}`) as Error & { status?: number; payload?: unknown };
            err.status = 409;
            err.payload = { conflict: true, itemName: baseName };
            throw err;
          }
          if (payload.conflictPolicy === 'skip') {
            skipped.push(src);
            continue;
          }
          if (payload.conflictPolicy === 'rename') {
            dest = await resolveNativeUniquePath(directory, dest);
          } else if (payload.conflictPolicy === 'replace') {
            const st = await Filesystem.stat({ path: dest, directory }).catch(() => null);
            if (st?.type === 'directory') {
              await Filesystem.rmdir({ path: dest, directory, recursive: true });
            } else {
              await Filesystem.deleteFile({ path: dest, directory }).catch(() => {});
            }
          }
        }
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
        if (state.virtualFiles[dest]) {
          if (payload.conflictPolicy === 'fail') {
            const err = new Error(`CONFLICT:${baseName}`) as Error & { status?: number; payload?: unknown };
            err.status = 409;
            err.payload = { conflict: true, itemName: baseName };
            throw err;
          }
          if (payload.conflictPolicy === 'skip') {
            skipped.push(src);
            continue;
          }
          if (payload.conflictPolicy === 'rename') {
            dest = generateUniqueVirtualPath(state, dest);
          } else if (payload.conflictPolicy === 'replace') {
            delete state.virtualFiles[dest];
            for (const k of Object.keys(state.virtualFiles)) {
              if (k.startsWith(`${dest}/`)) delete state.virtualFiles[k];
            }
          }
        }

        const now = Date.now();
        const matchingEntries = Object.entries(state.virtualFiles).filter(
          ([k]) => k === src || k.startsWith(`${src}/`)
        );
        for (const [origKey, origNode] of matchingEntries) {
          const nextKey = origKey === src ? dest : `${dest}${origKey.slice(src.length)}`;
          state.virtualFiles[nextKey] = { ...origNode, path: nextKey, modifiedAt: now };
        }
        if (payload.action === 'move') {
          for (const [origKey] of matchingEntries) {
            delete state.virtualFiles[origKey];
          }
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
    permanent = false,
    originReason: 'deleted' | 'replaced_original' = 'deleted'
  ): Promise<{ deletedCount: number; recycledCount: number; entries: RecycleBinEntry[] }> {
    const state = loadState();
    let deletedCount = 0;
    let recycledCount = 0;
    const entries: RecycleBinEntry[] = [];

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

        if (permanent) {
          if (isDir) {
            await Filesystem.rmdir({ path: cleanPath, directory, recursive: true });
          } else {
            await Filesystem.deleteFile({ path: cleanPath, directory });
          }
          deletedCount += 1;
        } else {
          const id = makeId('rb');
          const storedBlobName = `${id}_${name}`;
          const trashPath = joinPath(NATIVE_TRASH_DIR, storedBlobName);
          await Filesystem.mkdir({ path: NATIVE_TRASH_DIR, directory, recursive: true }).catch(() => {});
          await Filesystem.rename({
            from: cleanPath,
            to: trashPath,
            directory,
            toDirectory: directory,
          });
          const entry: RecycleBinEntry = {
            id,
            originalPath: cleanPath,
            originalName: name,
            storageProviderId: providerId,
            accountId,
            deletedAt: Date.now(),
            size,
            isDirectory: isDir,
            mimeType: inferMimeType(name, isDir),
            storedBlobName,
            originReason,
          };
          state.recycleBin.unshift(entry);
          entries.push(entry);
          deletedCount += 1;
          recycledCount += 1;
        }
      } else {
        const node = state.virtualFiles[cleanPath];
        if (node) {
          const children: VirtualFileNode[] = [];
          for (const [k, child] of Object.entries(state.virtualFiles)) {
            if (k.startsWith(`${cleanPath}/`)) {
              children.push({ ...child });
            }
          }
          if (!permanent) {
            const id = makeId('rb');
            const entry = {
              id,
              originalPath: cleanPath,
              originalName: name,
              storageProviderId: providerId,
              accountId,
              deletedAt: Date.now(),
              size: node.size,
              isDirectory: node.isDirectory,
              mimeType: inferMimeType(name, node.isDirectory),
              storedBlobName: `${id}_${name}`,
              originReason,
              content: node.content,
              isBase64: node.isBase64,
              children: children.length > 0 ? children : undefined,
            };
            state.recycleBin.unshift(entry);
            entries.push(entry);
            recycledCount += 1;
          }
          delete state.virtualFiles[cleanPath];
          for (const child of children) {
            delete state.virtualFiles[child.path];
          }
          deletedCount += 1;
        }
      }
    }

    addOp(state, 'delete', `Deleted ${deletedCount} item(s)`, paths[0] || '');
    saveState(state);
    return { deletedCount, recycledCount, entries };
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
    const content = node.isBase64 ? decodeBase64ToUtf8(node.content) : node.content;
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
      if (existing?.isDirectory) {
        throw new Error('Cannot write text content to a directory path.');
      }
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
      if (existing?.isDirectory) {
        throw new Error('Cannot write binary content to a directory path.');
      }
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

  async smartSave(payload: {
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
  }): Promise<SmartSaveResult> {
    const cleanOriginal = normalizePath(payload.originalPath);
    const isBinary = typeof payload.base64 === 'string';
    const normalizedBase64 = isBinary
      ? (payload.base64!.includes(',')
          ? payload.base64!.slice(payload.base64!.indexOf(',') + 1)
          : payload.base64!
        ).replace(/\s+/g, '')
      : '';
    const textContent = !isBinary ? payload.content ?? '' : '';
    const byteSize = isBinary
      ? Math.max(
          0,
          Math.floor((normalizedBase64.length * 3) / 4) -
            (normalizedBase64.endsWith('==') ? 2 : normalizedBase64.endsWith('=') ? 1 : 0)
        )
      : new TextEncoder().encode(textContent).byteLength;

    const now = Date.now();

    // Mode 1: Save as New Copy (original untouched, no silent overwrite)
    if (payload.mode === 'copy') {
      const parent = getParentPath(cleanOriginal);
      const { base, ext } = splitBaseAndExt(getBaseName(cleanOriginal));
      const desiredTarget = normalizePath(
        payload.targetPath || joinPath(parent, `${base}_edited${ext}`)
      );
      if (desiredTarget === cleanOriginal) {
        throw new Error('Copy target cannot be the same path as the original file.');
      }

      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        if (!payload.overwriteCopy && (await nativePathExists(directory, desiredTarget))) {
          const err = new Error(`CONFLICT:${getBaseName(desiredTarget)}`) as Error & {
            status?: number;
            payload?: unknown;
          };
          err.status = 409;
          err.payload = { conflict: true, itemName: getBaseName(desiredTarget) };
          throw err;
        }
        await Filesystem.writeFile({
          path: desiredTarget,
          data: isBinary ? normalizedBase64 : textContent,
          directory,
          encoding: isBinary ? undefined : Encoding.UTF8,
          recursive: true,
        });
        const st = await Filesystem.stat({ path: desiredTarget, directory });
        const state = loadState();
        addOp(state, 'smart_save', `Saved copy ${getBaseName(desiredTarget)}`, cleanOriginal, desiredTarget, byteSize);
        saveState(state);
        return {
          ok: true,
          mode: 'copy',
          savedPath: desiredTarget,
          savedName: getBaseName(desiredTarget),
          size: st.size || byteSize,
          modifiedAt: st.mtime || now,
          verified: true,
          message: `Saved new copy "${getBaseName(desiredTarget)}" (original unchanged).`,
        };
      }

      const state = loadState();
      if (!payload.overwriteCopy && state.virtualFiles[desiredTarget]) {
        const err = new Error(`CONFLICT:${getBaseName(desiredTarget)}`) as Error & {
          status?: number;
          payload?: unknown;
        };
        err.status = 409;
        err.payload = { conflict: true, itemName: getBaseName(desiredTarget) };
        throw err;
      }
      state.virtualFiles[desiredTarget] = {
        path: desiredTarget,
        isDirectory: false,
        content: isBinary ? normalizedBase64 : textContent,
        isBase64: isBinary,
        size: byteSize,
        createdAt: now,
        modifiedAt: now,
      };
      addOp(state, 'smart_save', `Saved copy ${getBaseName(desiredTarget)}`, cleanOriginal, desiredTarget, byteSize);
      saveState(state);
      return {
        ok: true,
        mode: 'copy',
        savedPath: desiredTarget,
        savedName: getBaseName(desiredTarget),
        size: byteSize,
        modifiedAt: now,
        verified: true,
        message: `Saved new copy "${getBaseName(desiredTarget)}" (original unchanged).`,
      };
    }

    // Mode 2: Replace Original & Move Original to Trash (8-step verified sequence + rollback)
    const targetPath = normalizePath(payload.targetPath || cleanOriginal);
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const origExists = await nativePathExists(directory, cleanOriginal);
      if (!origExists) {
        throw new Error('Original file is no longer accessible.');
      }
      const tempName = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${getBaseName(targetPath)}`;
      const tempPath = joinPath(NATIVE_TEMP_DIR, tempName);
      await Filesystem.mkdir({ path: NATIVE_TEMP_DIR, directory, recursive: true }).catch(() => {});
      await Filesystem.writeFile({
        path: tempPath,
        data: isBinary ? normalizedBase64 : textContent,
        directory,
        encoding: isBinary ? undefined : Encoding.UTF8,
        recursive: true,
      });
      const tempStat = await Filesystem.stat({ path: tempPath, directory });
      if (byteSize > 0 && (tempStat.size || 0) === 0) {
        await Filesystem.deleteFile({ path: tempPath, directory }).catch(() => {});
        throw new Error('Temporary output verification failed (empty file). Original untouched.');
      }

      // Move original to Trash first (after temp verified!)
      const trashRes = await this.deleteItems(
        payload.providerId,
        payload.accountId,
        [cleanOriginal],
        false,
        'replaced_original'
      );
      const trashEntry = trashRes.entries[0];
      if (!trashEntry) {
        await Filesystem.deleteFile({ path: tempPath, directory }).catch(() => {});
        throw new Error('Failed to move original file to Trash. Original untouched.');
      }

      try {
        if (payload.simulateStep6Failure) {
          throw new Error('Simulated replacement failure after moving original to Trash.');
        }
        await Filesystem.rename({
          from: tempPath,
          to: targetPath,
          directory,
          toDirectory: directory,
        });
        const finalStat = await Filesystem.stat({ path: targetPath, directory });
        const state = loadState();
        addOp(
          state,
          'smart_save',
          `Replaced ${getBaseName(targetPath)} (original in Trash)`,
          cleanOriginal,
          targetPath,
          byteSize
        );
        saveState(state);
        return {
          ok: true,
          mode: 'replace_with_trash',
          savedPath: targetPath,
          savedName: getBaseName(targetPath),
          size: finalStat.size || byteSize,
          modifiedAt: finalStat.mtime || now,
          verified: true,
          trashEntry,
          message: `Replaced "${getBaseName(targetPath)}". Original moved to Z Manager Trash.`,
        };
      } catch (err) {
        let originalRestoredFromTrash = false;
        try {
          const restored = await this.restoreRecycleBin([trashEntry.id], 'rename');
          originalRestoredFromTrash = restored.restored.length > 0;
        } catch {
          originalRestoredFromTrash = false;
        }
        const recoveryPath = joinPath(NATIVE_RECOVERY_DIR, tempName);
        let preserved = false;
        try {
          await Filesystem.mkdir({ path: NATIVE_RECOVERY_DIR, directory, recursive: true }).catch(() => {});
          await Filesystem.rename({ from: tempPath, to: recoveryPath, directory, toDirectory: directory });
          preserved = true;
        } catch {
          preserved = false;
        }
        return {
          ok: false,
          mode: 'replace_with_trash',
          savedPath: preserved ? recoveryPath : targetPath,
          savedName: getBaseName(targetPath),
          size: 0,
          modifiedAt: now,
          verified: false,
          trashEntry: originalRestoredFromTrash ? undefined : trashEntry,
          message: err instanceof Error ? err.message : 'Replacement failed.',
          recovery: {
            trashEntryId: originalRestoredFromTrash ? undefined : trashEntry.id,
            trashOriginalPath: cleanOriginal,
            preservedTempPath: preserved ? recoveryPath : undefined,
            autoRestoredOriginal: originalRestoredFromTrash,
            details: originalRestoredFromTrash
              ? 'Replacement failed. Original was automatically restored and your edited file was preserved in recovery.'
              : 'Replacement failed. Original remains safe in Trash and your edited output was preserved.',
          },
        };
      }
    }

    // Virtual / standalone browser mode
    const state = loadState();
    const origNode = state.virtualFiles[cleanOriginal];
    if (!origNode || origNode.isDirectory) {
      throw new Error('Original file is no longer accessible.');
    }

    // Step 4: Move original to Trash (after preparing validated new payload)
    const trashId = makeId('rb');
    const trashEntry: RecycleBinEntry = {
      id: trashId,
      originalPath: cleanOriginal,
      originalName: getBaseName(cleanOriginal),
      storageProviderId: payload.providerId,
      accountId: payload.accountId,
      deletedAt: now,
      size: origNode.size,
      isDirectory: false,
      mimeType: inferMimeType(getBaseName(cleanOriginal), false),
      storedBlobName: `${trashId}_${getBaseName(cleanOriginal)}`,
      originReason: 'replaced_original',
    };

    state.recycleBin.unshift({
      ...trashEntry,
      content: origNode.content,
      isBase64: origNode.isBase64,
    });
    delete state.virtualFiles[cleanOriginal];

    try {
      if (payload.simulateStep6Failure) {
        throw new Error('Simulated replacement failure after moving original to Trash.');
      }
      if (targetPath !== cleanOriginal && state.virtualFiles[targetPath]) {
        throw new Error(`A file already exists at "${getBaseName(targetPath)}".`);
      }
      state.virtualFiles[targetPath] = {
        path: targetPath,
        isDirectory: false,
        content: isBinary ? normalizedBase64 : textContent,
        isBase64: isBinary,
        size: byteSize,
        createdAt: origNode.createdAt,
        modifiedAt: now,
      };
      addOp(
        state,
        'smart_save',
        `Replaced ${getBaseName(targetPath)} (original in Trash)`,
        cleanOriginal,
        targetPath,
        byteSize
      );
      saveState(state);
      return {
        ok: true,
        mode: 'replace_with_trash',
        savedPath: targetPath,
        savedName: getBaseName(targetPath),
        size: byteSize,
        modifiedAt: now,
        verified: true,
        trashEntry,
        message: `Replaced "${getBaseName(targetPath)}". Original moved to Z Manager Trash.`,
      };
    } catch (err) {
      // Automatic rollback: restore original from Trash & preserve edited output in recovery
      state.virtualFiles[cleanOriginal] = origNode;
      state.recycleBin = state.recycleBin.filter((e) => e.id !== trashId);
      const recoveryPath = joinPath(NATIVE_RECOVERY_DIR, `recovery_${Date.now()}_${getBaseName(targetPath)}`);
      state.virtualFiles[recoveryPath] = {
        path: recoveryPath,
        isDirectory: false,
        content: isBinary ? normalizedBase64 : textContent,
        isBase64: isBinary,
        size: byteSize,
        createdAt: now,
        modifiedAt: now,
      };
      saveState(state);
      return {
        ok: false,
        mode: 'replace_with_trash',
        savedPath: recoveryPath,
        savedName: getBaseName(targetPath),
        size: 0,
        modifiedAt: now,
        verified: false,
        message: err instanceof Error ? err.message : 'Replacement failed.',
        recovery: {
          trashOriginalPath: cleanOriginal,
          preservedTempPath: recoveryPath,
          autoRestoredOriginal: true,
          details:
            'Replacement failed. The original file was automatically restored and your edited version was preserved in recovery.',
        },
      };
    }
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
    const all = await collectFilesRecursive(
      params.providerId,
      params.basePath || '',
      state,
      6,
      3000,
      params.showHidden
    );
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
    for (const [k, rows] of Object.entries(state.manualOrders)) {
      state.manualOrders[k] = rows.map((r) => (r.groupId === id ? { ...r, groupId: null } : r));
    }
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
      base64Data = node.isBase64 ? node.content : bytesToBase64Chunked(new TextEncoder().encode(node.content));
    }

    const zip = await JSZip.loadAsync(base64Data, { base64: true });
    const entries: ArchiveEntry[] = [];
    let totalUncompressedBytes = 0;
    for (const [entryPath, file] of Object.entries(zip.files)) {
      const internalData = (file as unknown as {
        _data?: { uncompressedSize?: number; compressedSize?: number };
      })._data;
      const size = file.dir
        ? 0
        : typeof internalData?.uncompressedSize === 'number'
        ? internalData.uncompressedSize
        : (await file.async('uint8array')).byteLength;
      const compressedSize = file.dir
        ? 0
        : typeof internalData?.compressedSize === 'number'
        ? internalData.compressedSize
        : size;
      totalUncompressedBytes += size;
      entries.push({
        name: getBaseName(entryPath) || entryPath,
        path: entryPath,
        isDirectory: file.dir,
        size,
        compressedSize,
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
    const safeName = validateItemName(payload.archiveName);
    const zip = new JSZip();
    let entryCount = 0;
    const state = loadState();

    const addNativeRecursive = async (
      directory: Directory,
      relPath: string,
      zipRel: string
    ): Promise<void> => {
      const st = await Filesystem.stat({ path: relPath, directory });
      if (st.type === 'directory') {
        const dirListing = await Filesystem.readdir({ path: relPath, directory });
        for (const child of dirListing.files) {
          await addNativeRecursive(
            directory,
            joinPath(relPath, child.name),
            `${zipRel}/${child.name}`
          );
        }
      } else {
        const res = await Filesystem.readFile({ path: relPath, directory });
        if (typeof res.data === 'string') {
          zip.file(zipRel, res.data, { base64: true });
          entryCount += 1;
        }
      }
    };

    for (const rawPath of payload.sourcePaths) {
      const cleanPath = normalizePath(rawPath);
      const name = getBaseName(cleanPath);
      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        await addNativeRecursive(directory, cleanPath, name);
      } else {
        const node = state.virtualFiles[cleanPath];
        if (!node) continue;
        if (node.isDirectory) {
          const prefix = `${cleanPath}/`;
          for (const [k, child] of Object.entries(state.virtualFiles)) {
            if (!child.isDirectory && k.startsWith(prefix)) {
              const relZipPath = `${name}/${k.slice(prefix.length)}`;
              zip.file(relZipPath, child.content, { base64: Boolean(child.isBase64) });
              entryCount += 1;
            }
          }
        } else {
          zip.file(name, node.content, { base64: Boolean(node.isBase64) });
          entryCount += 1;
        }
      }
    }
    const base64Zip = await zip.generateAsync({ type: 'base64' });
    const fileName = safeName.endsWith('.zip') ? safeName : `${safeName}.zip`;
    const outPath = joinPath(payload.destDir, fileName);
    const sizeBytes = Math.floor((base64Zip.length * 3) / 4);

    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.writeFile({ path: outPath, data: base64Zip, directory, recursive: true });
    } else {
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
    conflictPolicy?: 'rename' | 'skip' | 'overwrite' | 'fail';
  }): Promise<{ extractedCount: number; extractedBytes: number }> {
    const cleanArchive = normalizePath(payload.archivePath);
    const conflictPolicy = payload.conflictPolicy || 'rename';
    const state = loadState();
    let base64Data = '';
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const res = await Filesystem.readFile({ path: cleanArchive, directory });
      base64Data = typeof res.data === 'string' ? res.data : '';
    } else {
      const node = state.virtualFiles[cleanArchive];
      if (!node) throw new Error('Archive not found');
      base64Data = node.isBase64 ? node.content : bytesToBase64Chunked(new TextEncoder().encode(node.content));
    }

    const zip = await JSZip.loadAsync(base64Data, { base64: true });
    const selected = payload.selectedEntries ? new Set(payload.selectedEntries) : null;
    let extractedCount = 0;
    let extractedBytes = 0;
    const MAX_STANDALONE_EXTRACT_BYTES = 50 * 1024 * 1024;

    for (const [entryPath, file] of Object.entries(zip.files)) {
      if (file.dir) continue;
      if (selected && !selected.has(entryPath)) continue;
      const normalizedEntry = entryPath.replace(/\\/g, '/');
      if (
        normalizedEntry.startsWith('/') ||
        /^[a-zA-Z]:/.test(normalizedEntry) ||
        normalizedEntry.split('/').some((seg) => seg === '..')
      ) {
        throw new Error(`Blocked unsafe archive entry path: ${entryPath}`);
      }
      let target = joinPath(payload.destDir, normalizedEntry);
      const b64 = await file.async('base64');
      const size = Math.floor((b64.length * 3) / 4);
      if (extractedBytes + size > MAX_STANDALONE_EXTRACT_BYTES) {
        throw new Error('Archive extraction aborted: uncompressed size exceeds 50 MB safety limit.');
      }

      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        if (await nativePathExists(directory, target)) {
          if (conflictPolicy === 'fail') {
            throw new Error(`File already exists at "${target}".`);
          }
          if (conflictPolicy === 'skip') continue;
          if (conflictPolicy === 'rename') {
            target = await resolveNativeUniquePath(directory, target);
          }
        }
        await Filesystem.writeFile({ path: target, data: b64, directory, recursive: true });
      } else {
        if (state.virtualFiles[target]) {
          if (conflictPolicy === 'fail') {
            throw new Error(`File already exists at "${target}".`);
          }
          if (conflictPolicy === 'skip') continue;
          if (conflictPolicy === 'rename') {
            target = generateUniqueVirtualPath(state, target);
          }
        }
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
      }
      extractedCount += 1;
      extractedBytes += size;
    }

    if (!isNativeFilesystemAvailable()) {
      addOp(state, 'extract', `Extracted ${getBaseName(cleanArchive)} (${extractedCount} files)`, cleanArchive, payload.destDir, extractedBytes);
      saveState(state);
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

  async modifyArchiveEntry(payload?: {
    providerId: StorageProviderId;
    accountId: string | null;
    archivePath: string;
    action: 'rename' | 'remove';
    entryPath: string;
    newName?: string;
  }): Promise<{ ok: boolean }> {
    if (!payload) {
      throw new Error('Missing archive modification parameters.');
    }
    const cleanArchive = normalizePath(payload.archivePath);
    const state = loadState();
    let base64Data = '';
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      const res = await Filesystem.readFile({ path: cleanArchive, directory });
      base64Data = typeof res.data === 'string' ? res.data : '';
    } else {
      const node = state.virtualFiles[cleanArchive];
      if (!node) throw new Error('Archive not found.');
      base64Data = node.isBase64 ? node.content : bytesToBase64Chunked(new TextEncoder().encode(node.content));
    }

    const zip = await JSZip.loadAsync(base64Data, { base64: true });
    const entry = zip.file(payload.entryPath);
    if (!entry) {
      throw new Error(`Archive entry "${payload.entryPath}" not found.`);
    }

    if (payload.action === 'remove') {
      zip.remove(payload.entryPath);
    } else if (payload.action === 'rename') {
      const safeNew = validateItemName(payload.newName || '');
      const parentDir = getParentPath(payload.entryPath);
      const nextEntryPath = parentDir ? `${parentDir}/${safeNew}` : safeNew;
      if (zip.file(nextEntryPath)) {
        throw new Error(`Entry "${nextEntryPath}" already exists in the archive.`);
      }
      const data = await entry.async('uint8array');
      zip.file(nextEntryPath, data);
      zip.remove(payload.entryPath);
    }

    const updatedBase64 = await zip.generateAsync({ type: 'base64' });
    const sizeBytes = Math.floor((updatedBase64.length * 3) / 4);
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.writeFile({ path: cleanArchive, data: updatedBase64, directory, recursive: true });
    } else {
      const existing = state.virtualFiles[cleanArchive];
      state.virtualFiles[cleanArchive] = {
        ...existing,
        path: cleanArchive,
        isDirectory: false,
        content: updatedBase64,
        isBase64: true,
        size: sizeBytes,
        createdAt: existing?.createdAt ?? Date.now(),
        modifiedAt: Date.now(),
      };
      saveState(state);
    }
    return { ok: true };
  },

  async getRecycleBin(): Promise<{ entries: RecycleBinEntry[]; totalBytes: number }> {
    const state = loadState();
    const totalBytes = state.recycleBin.reduce((sum, e) => sum + (e.size || 0), 0);
    return { entries: state.recycleBin, totalBytes };
  },

  async restoreRecycleBin(
    ids: string[],
    conflictPolicy: 'rename' | 'replace' | 'skip' = 'rename',
    destDir?: string
  ): Promise<{ restored: string[]; skipped: string[] }> {
    const state = loadState();
    const idSet = new Set(ids);
    const restored: string[] = [];
    const skipped: string[] = [];
    const remaining: typeof state.recycleBin = [];
    const cleanDestDir = destDir !== undefined ? normalizePath(destDir) : undefined;

    for (const entry of state.recycleBin) {
      if (!idSet.has(entry.id)) {
        remaining.push(entry);
        continue;
      }

      let targetPath =
        cleanDestDir !== undefined
          ? joinPath(cleanDestDir, entry.originalName)
          : normalizePath(entry.originalPath);

      if (isNativeFilesystemAvailable()) {
        const directory = await getNativeBaseDirectory();
        const trashPath = joinPath(NATIVE_TRASH_DIR, entry.storedBlobName);
        if (!(await nativePathExists(directory, trashPath))) {
          skipped.push(entry.originalPath);
          continue;
        }
        if (await nativePathExists(directory, targetPath)) {
          if (conflictPolicy === 'skip') {
            skipped.push(targetPath);
            remaining.push(entry);
            continue;
          }
          if (conflictPolicy === 'rename') {
            targetPath = await resolveNativeUniquePath(directory, targetPath);
          } else if (conflictPolicy === 'replace') {
            const st = await Filesystem.stat({ path: targetPath, directory }).catch(() => null);
            if (st?.type === 'directory') {
              await Filesystem.rmdir({ path: targetPath, directory, recursive: true });
            } else {
              await Filesystem.deleteFile({ path: targetPath, directory }).catch(() => {});
            }
          }
        }
        const parent = getParentPath(targetPath);
        if (parent) {
          await Filesystem.mkdir({ path: parent, directory, recursive: true }).catch(() => {});
        }
        await Filesystem.rename({
          from: trashPath,
          to: targetPath,
          directory,
          toDirectory: directory,
        });
        restored.push(targetPath);
      } else if (entry.content !== undefined) {
        if (state.virtualFiles[targetPath]) {
          if (conflictPolicy === 'skip') {
            skipped.push(targetPath);
            remaining.push(entry);
            continue;
          }
          if (conflictPolicy === 'rename') {
            targetPath = generateUniqueVirtualPath(state, targetPath);
          }
        }
        const now = Date.now();
        state.virtualFiles[targetPath] = {
          path: targetPath,
          isDirectory: entry.isDirectory,
          content: entry.content,
          isBase64: entry.isBase64,
          size: entry.size,
          createdAt: now,
          modifiedAt: now,
        };
        if (entry.children && entry.children.length > 0) {
          for (const child of entry.children) {
            const relSuffix = child.path.slice(entry.originalPath.length);
            const restoredChildPath = `${targetPath}${relSuffix}`;
            state.virtualFiles[restoredChildPath] = { ...child, path: restoredChildPath };
          }
        }
        restored.push(targetPath);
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
    const toRemove = state.recycleBin.filter((e) => idSet.has(e.id));
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      for (const entry of toRemove) {
        const trashPath = joinPath(NATIVE_TRASH_DIR, entry.storedBlobName);
        if (entry.isDirectory) {
          await Filesystem.rmdir({ path: trashPath, directory, recursive: true }).catch(() => {});
        } else {
          await Filesystem.deleteFile({ path: trashPath, directory }).catch(() => {});
        }
      }
    }
    state.recycleBin = state.recycleBin.filter((e) => !idSet.has(e.id));
    saveState(state);
    return { removed: toRemove.length };
  },

  async emptyRecycleBin(): Promise<{ removed: number }> {
    const state = loadState();
    const removed = state.recycleBin.length;
    if (isNativeFilesystemAvailable()) {
      const directory = await getNativeBaseDirectory();
      await Filesystem.rmdir({ path: NATIVE_TRASH_DIR, directory, recursive: true }).catch(() => {});
    }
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
    const excludeExtSet = new Set(
      (payload.excludeExtensions || []).map((e) => e.replace(/^\./, '').toLowerCase()).filter(Boolean)
    );
    const excludeFolderList = [...(payload.excludeFolders || []), ...state.excludedFolders]
      .map((f) => normalizePath(f).toLowerCase())
      .filter(Boolean);

    const all = await collectFilesRecursive('local_internal', payload.scopePath || '', state, 3, 200);
    const files = all.filter((i) => {
      if (i.isDirectory || i.size <= 0 || i.size > 5 * 1024 * 1024) return false;
      if (excludeExtSet.has(i.extension.toLowerCase())) return false;
      const lowerPath = i.path.toLowerCase();
      if (excludeFolderList.some((ex) => lowerPath === ex || lowerPath.startsWith(`${ex}/`))) {
        return false;
      }
      return true;
    });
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
    const loadSide = async (
      providerId: StorageProviderId,
      accountId: string | null,
      itemPath: string
    ) => {
      const raw = await this.readRawFileData(providerId, accountId, itemPath);
      const props = await this.getProperties(providerId, accountId, itemPath);
      const bytes = raw.blob
        ? new Uint8Array(await raw.blob.arrayBuffer())
        : raw.base64 !== undefined
        ? base64ToBytesSafe(raw.base64)
        : new TextEncoder().encode(raw.text || '');
      const sampleLen = Math.min(bytes.length, 4096);
      let hasNull = false;
      for (let i = 0; i < sampleLen; i++) {
        if (bytes[i] === 0) {
          hasNull = true;
          break;
        }
      }
      const binaryExts = new Set([
        'png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'zip', 'tar', 'gz', 'mp3', 'mp4', 'wav',
        'docx', 'xlsx', 'pptx', 'apk', 'db', 'sqlite', 'ttf', 'otf', 'woff2', 'mid', 'midi',
      ]);
      const isBinary = hasNull || binaryExts.has(getExtension(props.name));
      const sha256 = await sha256Hex(bytes);
      const text = isBinary ? '' : new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      return { props, sha256, isBinary, text };
    };

    const [left, right] = await Promise.all([
      loadSide(payload.leftProviderId || 'local_internal', payload.leftAccountId || null, payload.leftPath),
      loadSide(payload.rightProviderId || 'local_internal', payload.rightAccountId || null, payload.rightPath),
    ]);

    const diff =
      !left.isBinary && !right.isBinary
        ? computeLineDiff(left.text, right.text)
        : { lines: [], addedCount: 0, removedCount: 0, unchangedCount: 0 };

    return {
      left: {
        name: left.props.name,
        path: left.props.path,
        size: left.props.size,
        modifiedAt: left.props.modifiedAt,
        mimeType: left.props.mimeType,
        sha256: left.sha256,
        isBinary: left.isBinary,
      },
      right: {
        name: right.props.name,
        path: right.props.path,
        size: right.props.size,
        modifiedAt: right.props.modifiedAt,
        mimeType: right.props.mimeType,
        sha256: right.sha256,
        isBinary: right.isBinary,
      },
      identicalContent: left.sha256 === right.sha256,
      sameName: left.props.name === right.props.name,
      sameSize: left.props.size === right.props.size,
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

    const snapshotObj = {
      preferences: state.preferences,
      bookmarks: state.bookmarks,
      favorites: state.favorites,
      manualOrders: state.manualOrders,
      customGroups: state.customGroups,
      associations: state.associations,
      excludedFolders: state.excludedFolders,
    };
    const snapshot = JSON.stringify(snapshotObj);
    const sha256 = await sha256Hex(snapshot);
    const backupId = makeId('bak');
    const backup: BackupRecord = {
      id: backupId,
      filename: `zmanager-backup-${new Date().toISOString().slice(0, 10)}.json`,
      destinationLabel: payload.destinationLabel || 'Device Local Storage',
      createdAt: Date.now(),
      sizeBytes: new TextEncoder().encode(snapshot).byteLength,
      manifestVersion: 1,
      sha256,
      includedScopes: scopes,
      verified: true,
    };
    state.backups.unshift(backup);
    state.backupsData = { ...(state.backupsData || {}), [backupId]: snapshot };
    saveState(state);
    return { backup };
  },

  async restoreBackup(id: string): Promise<{ restoredScopes: string[]; integrityVerified: boolean }> {
    const state = loadState();
    const found = state.backups.find((b) => b.id === id);
    if (!found) throw new Error('Backup not found');
    const rawSnapshot = state.backupsData?.[id];
    if (!rawSnapshot) {
      throw new Error('Backup payload is missing from local storage and cannot be restored.');
    }
    const actualHash = await sha256Hex(rawSnapshot);
    if (actualHash !== found.sha256) {
      throw new Error('Backup SHA-256 integrity verification failed.');
    }
    const parsed = JSON.parse(rawSnapshot) as {
      preferences?: UserPreferences;
      bookmarks?: BookmarkEntry[];
      favorites?: FavoriteEntry[];
      manualOrders?: Record<string, ManualOrderRecord[]>;
      customGroups?: CustomGroup[];
      associations?: AppAssociationRecord[];
      excludedFolders?: string[];
    };
    const scopes = new Set(found.includedScopes);
    if (scopes.has('settings') && parsed.preferences) {
      state.preferences = { ...DEFAULT_USER_PREFERENCES, ...parsed.preferences };
    }
    if (scopes.has('bookmarks_favorites')) {
      if (Array.isArray(parsed.bookmarks)) state.bookmarks = parsed.bookmarks;
      if (Array.isArray(parsed.favorites)) state.favorites = parsed.favorites;
    }
    if (scopes.has('manual_order')) {
      if (parsed.manualOrders) state.manualOrders = parsed.manualOrders;
      if (Array.isArray(parsed.customGroups)) state.customGroups = parsed.customGroups;
    }
    if (scopes.has('app_associations') && Array.isArray(parsed.associations)) {
      state.associations = parsed.associations;
    }
    saveState(state);
    return { restoredScopes: found.includedScopes, integrityVerified: true };
  },

  async deleteBackup(id: string): Promise<{ ok: boolean }> {
    const state = loadState();
    state.backups = state.backups.filter((b) => b.id !== id);
    if (state.backupsData) {
      delete state.backupsData[id];
    }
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
    const nativeCheck = checkNativeRootAvailability();
    if (nativeCheck) {
      return {
        available: nativeCheck.available,
        enabledByUser: state.preferences.rootModeEnabled,
        reason:
          nativeCheck.reason ||
          (nativeCheck.available
            ? 'Root binary detected on device.'
            : 'Device is not rooted (no executable su binary found).'),
      };
    }
    return {
      available: false,
      enabledByUser: state.preferences.rootModeEnabled,
      reason: 'Root access is not detected on this device; standard scoped storage mode is active.',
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
