import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import mime from 'mime-types';
import type {
  DuplicateGroup,
  DuplicateScanErrorItem,
  FileCompareResult,
  OperationItemOutcome,
  RecycleBinEntry,
  SmartSaveMode,
  SmartSaveResult,
  StorageAnalysisReport,
  StorageCapabilities,
  StorageItem,
  StorageLocation,
  StorageProviderId,
  StorageVolumeSummary,
} from '../../src/types/fileManager';
import { computeLineDiff, inspectTextBytes } from '../../src/lib/diffEngine';
import { parseImageExifAndHeader } from '../../src/lib/exifAndMediaEngine';
import {
  deleteRecycleBinRecord,
  getDb,
  insertRecycleBinEntry,
  listBookmarks,
  listExcludedFolders,
  listFavorites,
  listRecycleBin,
  reconcileStaleManualOrder,
  recordOperation,
  removeManualOrderItem,
  updateManualOrderOnRename,
  updateMetadataPathsOnRename,
} from './database';
import { assertRealPathWithinRoot, resolveSafeSubpath, validateSingleName } from './security';

const MAX_WALK_DEPTH = 32;
let storageCacheEpoch = 1;

export function getStorageCacheEpoch(): number {
  return storageCacheEpoch;
}

export function bumpStorageCacheEpoch(): number {
  storageCacheEpoch += 1;
  return storageCacheEpoch;
}

export const STORAGE_BASE = path.resolve(
  process.cwd(),
  process.env.STORAGE_ROOT || 'workspace_storage'
);
export const INTERNAL_ROOT = path.join(STORAGE_BASE, 'internal');
export const RECYCLE_BIN_DIR = path.join(STORAGE_BASE, 'recycle_bin');
export const BACKUPS_DIR = path.join(STORAGE_BASE, 'backups');
export const OFFLINE_CACHE_DIR = path.join(STORAGE_BASE, 'offline_cache');
export const TEMP_SAVE_DIR = path.join(STORAGE_BASE, 'temp_saves');

export const LOCAL_CAPABILITIES: StorageCapabilities = {
  canRead: true,
  canWrite: true,
  canDelete: true,
  canRename: true,
  canCreateFolder: true,
  canSearch: true,
  canRecycle: true,
  canShare: true,
  supportsServerCopy: true,
  supportsStableIds: true,
  supportsHiddenFiles: true,
  supportsOfflineCache: false,
  requiresCredentials: false,
  encryptedTransport: true,
};

export const UNAVAILABLE_REMOVABLE_CAPABILITIES: StorageCapabilities = {
  canRead: false,
  canWrite: false,
  canDelete: false,
  canRename: false,
  canCreateFolder: false,
  canSearch: false,
  canRecycle: false,
  canShare: false,
  supportsServerCopy: false,
  supportsStableIds: false,
  supportsHiddenFiles: false,
  supportsOfflineCache: false,
  requiresCredentials: false,
  encryptedTransport: true,
};

/**
 * Ensures the real local storage directories exist on disk without seeding dummy files.
 */
export async function ensureStorageInitialized(): Promise<void> {
  await fsp.mkdir(INTERNAL_ROOT, { recursive: true });
  await fsp.mkdir(RECYCLE_BIN_DIR, { recursive: true });
  await fsp.mkdir(BACKUPS_DIR, { recursive: true });
  await fsp.mkdir(OFFLINE_CACHE_DIR, { recursive: true });
  await fsp.mkdir(TEMP_SAVE_DIR, { recursive: true });
}

export function getRootDirForProvider(
  providerId: StorageProviderId,
  _accountId: string | null
): string {
  if (providerId === 'local_internal') {
    return INTERNAL_ROOT;
  }
  throw new Error(`Provider "${providerId}" does not map to a local directory root.`);
}

export function normalizeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

export function inferMimeType(fileName: string): string {
  return (mime.lookup(fileName) || 'application/octet-stream').toString();
}

async function computeDirectorySize(
  dirPath: string,
  depth = 0
): Promise<{ bytes: number; fileCount: number }> {
  if (depth > MAX_WALK_DEPTH) return { bytes: 0, fileCount: 0 };
  let bytes = 0;
  let fileCount = 0;
  const entries = await fsp.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dirPath, entry.name);
    const st = await fsp.lstat(full).catch(() => null);
    if (!st || st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      const sub = await computeDirectorySize(full, depth + 1);
      bytes += sub.bytes;
      fileCount += sub.fileCount;
    } else if (st.isFile()) {
      bytes += st.size;
      fileCount++;
    }
  }
  return { bytes, fileCount };
}

export async function getStorageLocations(): Promise<StorageLocation[]> {
  await ensureStorageInitialized();
  const managedStats = await computeDirectorySize(INTERNAL_ROOT);
  let volumeTotal: number | null = null;
  let volumeFree: number | null = null;
  let volumeUsed: number | null = null;

  try {
    const statfs = await fsp.statfs(INTERNAL_ROOT);
    volumeTotal = statfs.blocks * statfs.bsize;
    volumeFree = statfs.bavail * statfs.bsize;
    volumeUsed = volumeTotal - volumeFree;
  } catch {
    volumeTotal = null;
    volumeFree = null;
    volumeUsed = managedStats.bytes;
  }

  return [
    {
      id: 'local_internal',
      providerId: 'local_internal',
      accountId: null,
      label: 'Internal Storage',
      subtitle: `${managedStats.fileCount} managed files on local volume`,
      available: true,
      totalBytes: volumeTotal,
      usedBytes: volumeUsed,
      freeBytes: volumeFree,
      isEstimated: false,
      capabilities: LOCAL_CAPABILITIES,
    },
    {
      id: 'local_sdcard',
      providerId: 'local_sdcard',
      accountId: null,
      label: 'SD Card',
      subtitle: 'Not mounted in web container',
      available: false,
      availabilityReason:
        'Removable SD card access requires Android Storage Access Framework (ACTION_OPEN_DOCUMENT_TREE) on a physical device with an SD card slot.',
      totalBytes: null,
      usedBytes: null,
      freeBytes: null,
      capabilities: UNAVAILABLE_REMOVABLE_CAPABILITIES,
    },
    {
      id: 'local_usb',
      providerId: 'local_usb',
      accountId: null,
      label: 'USB OTG',
      subtitle: 'No USB mass-storage device detected',
      available: false,
      availabilityReason:
        'USB OTG external drives require an Android device with USB Host support and user-granted SAF tree permissions.',
      totalBytes: null,
      usedBytes: null,
      freeBytes: null,
      capabilities: UNAVAILABLE_REMOVABLE_CAPABILITIES,
    },
  ];
}

export async function listLocalDirectory(
  providerId: StorageProviderId,
  accountId: string | null,
  relPath: string,
  showHidden: boolean
): Promise<StorageItem[]> {
  await ensureStorageInitialized();
  const rootDir = getRootDirForProvider(providerId, accountId);
  const cleanRel = normalizeRelPath(relPath);
  const fullDir = resolveSafeSubpath(rootDir, cleanRel);

  const stat = await fsp.stat(fullDir);
  if (!stat.isDirectory()) {
    throw new Error(`"${cleanRel || '/'}" is not a directory.`);
  }

  const db = getDb();
  const favorites = new Set(
    listFavorites(db)
      .filter((f) => f.storageProviderId === providerId && (f.accountId ?? null) === accountId)
      .map((f) => normalizeRelPath(f.itemPath))
  );
  const bookmarks = new Set(
    listBookmarks(db)
      .filter((b) => b.storageProviderId === providerId && (b.accountId ?? null) === accountId)
      .map((b) => normalizeRelPath(b.targetPath))
  );

  const dirEntries = await fsp.readdir(fullDir, { withFileTypes: true });
  const items: StorageItem[] = [];
  const liveIds = new Set<string>();

  for (const entry of dirEntries) {
    const isHidden = entry.name.startsWith('.');
    const itemRel = cleanRel ? `${cleanRel}/${entry.name}` : entry.name;
    liveIds.add(itemRel);
    if (isHidden && !showHidden) continue;

    const fullPath = path.join(fullDir, entry.name);
    const st = await fsp.lstat(fullPath).catch(() => null);
    if (!st || st.isSymbolicLink()) continue;

    const isDirectory = st.isDirectory();
    let childCount: number | undefined;
    if (isDirectory) {
      const children = await fsp.readdir(fullPath).catch(() => []);
      childCount = showHidden ? children.length : children.filter((c) => !c.startsWith('.')).length;
    }

    const ext = isDirectory ? '' : path.extname(entry.name).replace(/^\./, '').toLowerCase();
    const detectedMime = isDirectory
      ? 'inode/directory'
      : (mime.lookup(entry.name) || 'application/octet-stream').toString();

    items.push({
      id: itemRel,
      name: entry.name,
      path: itemRel,
      parentId: cleanRel,
      storageProviderId: providerId,
      accountId,
      isDirectory,
      size: isDirectory ? 0 : st.size,
      modifiedAt: Math.round(st.mtimeMs),
      createdAt: Math.round(st.birthtimeMs || st.ctimeMs),
      extension: ext,
      mimeType: detectedMime,
      isHidden,
      isReadOnly: false,
      syncState: providerId === 'local_internal' ? 'local' : 'downloaded',
      childCount,
      isFavorite: favorites.has(itemRel),
      isBookmarked: bookmarks.has(itemRel),
    });
  }

  // Reconcile externally deleted entries from manual_order safely
  reconcileStaleManualOrder(db, providerId, accountId, cleanRel, liveIds);

  return items;
}

export async function createFolderOnDisk(
  providerId: StorageProviderId,
  accountId: string | null,
  parentRelPath: string,
  folderName: string
): Promise<string> {
  const safeName = validateSingleName(folderName);
  const rootDir = getRootDirForProvider(providerId, accountId);
  const cleanParent = normalizeRelPath(parentRelPath);
  const targetRel = cleanParent ? `${cleanParent}/${safeName}` : safeName;
  const targetFull = resolveSafeSubpath(rootDir, targetRel);

  if (fs.existsSync(targetFull)) {
    throw new Error(`An item named "${safeName}" already exists in this folder.`);
  }
  await fsp.mkdir(targetFull, { recursive: false });
  bumpStorageCacheEpoch();
  return targetRel;
}

export async function createFileOnDisk(
  providerId: StorageProviderId,
  accountId: string | null,
  parentRelPath: string,
  fileName: string,
  content = ''
): Promise<string> {
  const safeName = validateSingleName(fileName);
  const rootDir = getRootDirForProvider(providerId, accountId);
  const cleanParent = normalizeRelPath(parentRelPath);
  const targetRel = cleanParent ? `${cleanParent}/${safeName}` : safeName;
  const targetFull = resolveSafeSubpath(rootDir, targetRel);

  if (fs.existsSync(targetFull)) {
    throw new Error(`A file named "${safeName}" already exists in this folder.`);
  }
  await fsp.writeFile(targetFull, content, 'utf8');
  bumpStorageCacheEpoch();
  return targetRel;
}

export async function renameItemOnDisk(
  providerId: StorageProviderId,
  accountId: string | null,
  itemRelPath: string,
  newName: string
): Promise<string> {
  const safeName = validateSingleName(newName);
  const rootDir = getRootDirForProvider(providerId, accountId);
  const cleanItem = normalizeRelPath(itemRelPath);
  if (!cleanItem) {
    throw new Error('Cannot rename the storage root directory.');
  }
  const oldFull = resolveSafeSubpath(rootDir, cleanItem);
  const parentRel = normalizeRelPath(path.posix.dirname(cleanItem) === '.' ? '' : path.posix.dirname(cleanItem));
  const nextRel = parentRel ? `${parentRel}/${safeName}` : safeName;
  const nextFull = resolveSafeSubpath(rootDir, nextRel);

  if (!fs.existsSync(oldFull)) {
    throw new Error('Source item does not exist.');
  }
  await assertRealPathWithinRoot(rootDir, oldFull);
  if (fs.existsSync(nextFull)) {
    throw new Error(`An item named "${safeName}" already exists.`);
  }

  await fsp.rename(oldFull, nextFull);

  // Preserve manual order position, favorites, bookmarks, and excluded folders on rename
  const db = getDb();
  updateManualOrderOnRename(db, providerId, accountId, parentRel, cleanItem, nextRel);
  updateMetadataPathsOnRename(db, providerId, accountId, cleanItem, nextRel, safeName);

  recordOperation(db, {
    id: crypto.randomUUID(),
    type: 'rename',
    title: `Renamed "${path.posix.basename(cleanItem)}" to "${safeName}"`,
    sourcePath: cleanItem,
    destinationPath: nextRel,
    status: 'completed',
    progress: 100,
    totalBytes: 0,
    processedBytes: 0,
    createdAt: Date.now(),
    completedAt: Date.now(),
  });

  bumpStorageCacheEpoch();
  return nextRel;
}

async function resolveConflictTarget(
  destDirFull: string,
  baseName: string,
  conflictPolicy: 'replace' | 'skip' | 'rename' | 'fail'
): Promise<{ targetFull: string; finalName: string; skipped: boolean; needsReplace: boolean }> {
  const initialFull = path.join(destDirFull, baseName);
  if (!fs.existsSync(initialFull)) {
    return { targetFull: initialFull, finalName: baseName, skipped: false, needsReplace: false };
  }

  if (conflictPolicy === 'skip') {
    return { targetFull: initialFull, finalName: baseName, skipped: true, needsReplace: false };
  }
  if (conflictPolicy === 'fail') {
    const err = new Error(`CONFLICT:${baseName}`);
    throw err;
  }
  if (conflictPolicy === 'replace') {
    // Do NOT delete initialFull here before copy/move succeeds — return needsReplace flag
    return { targetFull: initialFull, finalName: baseName, skipped: false, needsReplace: true };
  }

  // rename: append (1), (2), ... preserving double extensions like .tar.gz
  const doubleExtMatch = baseName.match(/\.(tar\.gz|tar\.bz2|tar\.xz)$/i);
  const ext = doubleExtMatch ? doubleExtMatch[0] : path.extname(baseName);
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;
  let counter = 1;
  while (counter < 1000) {
    const candidate = `${stem} (${counter})${ext}`;
    const candidateFull = path.join(destDirFull, candidate);
    if (!fs.existsSync(candidateFull)) {
      return { targetFull: candidateFull, finalName: candidate, skipped: false, needsReplace: false };
    }
    counter++;
  }
  throw new Error('Could not generate unique filename.');
}

export async function copyOrMoveItems(params: {
  action: 'copy' | 'move';
  sourceProviderId: StorageProviderId;
  sourceAccountId: string | null;
  sourcePaths: string[];
  destProviderId: StorageProviderId;
  destAccountId: string | null;
  destDirRel: string;
  conflictPolicy: 'replace' | 'skip' | 'rename' | 'fail';
}): Promise<{ processed: string[]; skipped: string[] }> {
  const srcRoot = getRootDirForProvider(params.sourceProviderId, params.sourceAccountId);
  const dstRoot = getRootDirForProvider(params.destProviderId, params.destAccountId);
  const cleanDestDir = normalizeRelPath(params.destDirRel);
  const destDirFull = resolveSafeSubpath(dstRoot, cleanDestDir);

  await fsp.mkdir(destDirFull, { recursive: true });

  const db = getDb();
  const opId = crypto.randomUUID();
  const startedAt = Date.now();
  const processed: string[] = [];
  const skipped: string[] = [];
  let totalBytes = 0;

  for (const rawSrc of params.sourcePaths) {
    const cleanSrc = normalizeRelPath(rawSrc);
    if (!cleanSrc) {
      throw new Error(`Cannot ${params.action} the storage root directory.`);
    }
    const srcFull = resolveSafeSubpath(srcRoot, cleanSrc);
    await assertRealPathWithinRoot(srcRoot, srcFull);
    const stat = await fsp.lstat(srcFull);
    totalBytes += stat.isDirectory() ? (await computeDirectorySize(srcFull)).bytes : stat.size;
  }

  for (const rawSrc of params.sourcePaths) {
    const cleanSrc = normalizeRelPath(rawSrc);
    if (!cleanSrc) {
      throw new Error(`Cannot ${params.action} the storage root directory.`);
    }
    const srcFull = resolveSafeSubpath(srcRoot, cleanSrc);
    const baseName = path.basename(srcFull);

    // Prevent copying/moving a folder inside itself
    if (destDirFull === srcFull || destDirFull.startsWith(srcFull + path.sep)) {
      throw new Error(`Cannot ${params.action} folder "${baseName}" into itself.`);
    }

    // Prevent self-move data loss when source is already in destDir
    const candidateSame = path.join(destDirFull, baseName);
    if (params.action === 'move' && path.resolve(srcFull) === path.resolve(candidateSame)) {
      skipped.push(cleanSrc);
      continue;
    }

    const { targetFull, finalName, skipped: isSkipped, needsReplace } = await resolveConflictTarget(
      destDirFull,
      baseName,
      params.conflictPolicy
    );

    if (isSkipped) {
      skipped.push(cleanSrc);
      continue;
    }

    if (params.action === 'copy') {
      if (needsReplace && path.resolve(srcFull) === path.resolve(targetFull)) {
        // Never overwrite a file with itself on copy
        skipped.push(cleanSrc);
        continue;
      }
      const stageTarget = needsReplace
        ? `${targetFull}.zm_stage_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        : targetFull;
      try {
        await fsp.cp(srcFull, stageTarget, { recursive: true, errorOnExist: false, force: true });
        if (needsReplace) {
          await fsp.rm(targetFull, { recursive: true, force: true });
          await fsp.rename(stageTarget, targetFull);
        }
      } catch (err) {
        if (needsReplace && fs.existsSync(stageTarget)) {
          await fsp.rm(stageTarget, { recursive: true, force: true }).catch(() => {});
        }
        throw err;
      }
    } else {
      const backupExisting = needsReplace
        ? `${targetFull}.zm_old_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        : null;
      try {
        if (backupExisting) {
          await fsp.rename(targetFull, backupExisting);
        }
        try {
          await fsp.rename(srcFull, targetFull);
        } catch {
          // Cross-device move fallback: verify destination integrity before removing source
          const srcStat = await fsp.lstat(srcFull);
          const expectedHash = srcStat.isFile() ? await hashFileSha256(srcFull) : null;
          await fsp.cp(srcFull, targetFull, { recursive: true, force: true });
          const dstStat = await fsp.lstat(targetFull);
          if (srcStat.isFile()) {
            if (!dstStat.isFile() || dstStat.size !== srcStat.size) {
              await fsp.rm(targetFull, { recursive: true, force: true }).catch(() => {});
              throw new Error('Cross-device move failed size verification; source preserved.');
            }
            const dstHash = await hashFileSha256(targetFull);
            if (dstHash !== expectedHash) {
              await fsp.rm(targetFull, { recursive: true, force: true }).catch(() => {});
              throw new Error('Cross-device move failed SHA-256 verification; source preserved.');
            }
          }
          await fsp.rm(srcFull, { recursive: true, force: true });
        }
        if (backupExisting && fs.existsSync(backupExisting)) {
          await fsp.rm(backupExisting, { recursive: true, force: true }).catch(() => {});
        }
      } catch (err) {
        if (backupExisting && fs.existsSync(backupExisting) && !fs.existsSync(targetFull)) {
          await fsp.rename(backupExisting, targetFull).catch(() => {});
        }
        throw err;
      }
      const oldParent = normalizeRelPath(
        path.posix.dirname(cleanSrc) === '.' ? '' : path.posix.dirname(cleanSrc)
      );
      removeManualOrderItem(db, params.sourceProviderId, params.sourceAccountId, oldParent, cleanSrc);
    }

    processed.push(cleanDestDir ? `${cleanDestDir}/${finalName}` : finalName);
  }

  recordOperation(db, {
    id: opId,
    type: params.action,
    title: `${params.action === 'copy' ? 'Copied' : 'Moved'} ${processed.length} item(s) to /${cleanDestDir}`,
    sourcePath: params.sourcePaths.join(', '),
    destinationPath: cleanDestDir || '/',
    status: 'completed',
    progress: 100,
    totalBytes,
    processedBytes: totalBytes,
    createdAt: startedAt,
    completedAt: Date.now(),
  });

  if (processed.length > 0) {
    bumpStorageCacheEpoch();
  }

  return { processed, skipped };
}

export async function moveToRecycleBin(
  providerId: StorageProviderId,
  accountId: string | null,
  relPaths: string[],
  permanent = false,
  originReason: 'deleted' | 'replaced_original' = 'deleted'
): Promise<{ deletedCount: number; recycledCount: number; entries: RecycleBinEntry[] }> {
  await ensureStorageInitialized();
  const rootDir = getRootDirForProvider(providerId, accountId);
  const db = getDb();
  let deletedCount = 0;
  let recycledCount = 0;
  let totalBytes = 0;
  const createdEntries: RecycleBinEntry[] = [];

  for (const raw of relPaths) {
    const cleanRel = normalizeRelPath(raw);
    if (!cleanRel) {
      throw new Error('Cannot delete the storage root directory.');
    }
    const fullPath = resolveSafeSubpath(rootDir, cleanRel);
    if (!fs.existsSync(fullPath)) continue;
    await assertRealPathWithinRoot(rootDir, fullPath);

    const st = await fsp.lstat(fullPath);
    const isDirectory = st.isDirectory();
    const size = isDirectory ? (await computeDirectorySize(fullPath)).bytes : st.size;
    totalBytes += size;
    const baseName = path.basename(fullPath);
    const parentRel = normalizeRelPath(
      path.posix.dirname(cleanRel) === '.' ? '' : path.posix.dirname(cleanRel)
    );

    if (permanent) {
      await fsp.rm(fullPath, { recursive: true, force: true });
      deletedCount++;
    } else {
      const id = crypto.randomUUID();
      const storedBlobName = `${id}_${baseName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const binDest = path.join(RECYCLE_BIN_DIR, storedBlobName);
      try {
        await fsp.rename(fullPath, binDest);
      } catch {
        await fsp.cp(fullPath, binDest, { recursive: true });
        await fsp.rm(fullPath, { recursive: true, force: true });
      }
      const entry: RecycleBinEntry = {
        id,
        originalPath: cleanRel,
        originalName: baseName,
        storageProviderId: providerId,
        accountId,
        deletedAt: Date.now(),
        size,
        isDirectory,
        mimeType: isDirectory
          ? 'inode/directory'
          : (mime.lookup(baseName) || 'application/octet-stream').toString(),
        storedBlobName,
        originReason,
      };
      insertRecycleBinEntry(db, entry);
      createdEntries.push(entry);
      recycledCount++;
    }

    removeManualOrderItem(db, providerId, accountId, parentRel, cleanRel);
  }

  recordOperation(db, {
    id: crypto.randomUUID(),
    type: 'delete',
    title: permanent
      ? `Permanently deleted ${deletedCount} item(s)`
      : originReason === 'replaced_original'
        ? `Archived ${recycledCount} replaced original(s) to Trash`
        : `Moved ${recycledCount} item(s) to Recycle Bin`,
    sourcePath: relPaths.join(', '),
    status: 'completed',
    progress: 100,
    totalBytes,
    processedBytes: totalBytes,
    createdAt: Date.now(),
    completedAt: Date.now(),
  });

  if (deletedCount > 0 || recycledCount > 0) {
    bumpStorageCacheEpoch();
  }

  return { deletedCount, recycledCount, entries: createdEntries };
}

/**
 * Safe, verified Two-Method Smart Save System:
 * - mode === 'copy': Never silently overwrites existing destination. Writes to temp, verifies, moves into destination, verifies.
 * - mode === 'replace_with_trash': 8-step verified replacement sequence with automatic Trash rollback & recovery preservation on failure.
 */
export async function safeSaveFileOnDisk(params: {
  providerId: StorageProviderId;
  accountId: string | null;
  originalPath: string;
  targetPath?: string;
  mode: SmartSaveMode;
  data: Buffer;
  allowEmpty?: boolean;
  allowAutoUniqueCopy?: boolean;
  /** Test-only hook to simulate failure at step 6 (moving temp into original path) for verifying rollback recovery */
  simulateStep6Failure?: boolean;
}): Promise<SmartSaveResult> {
  await ensureStorageInitialized();
  const rootDir = getRootDirForProvider(params.providerId, params.accountId);
  const cleanOriginal = normalizeRelPath(params.originalPath);
  const originalFull = resolveSafeSubpath(rootDir, cleanOriginal);
  const db = getDb();

  if (!params.allowEmpty && params.data.length === 0) {
    throw new Error('Refusing to save empty output buffer (0 bytes).');
  }

  // Helper to write & verify temp output inside app-controlled TEMP_SAVE_DIR
  const tempId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const tempFull = path.join(TEMP_SAVE_DIR, `zm_edit_${tempId}.tmp`);

  const writeAndVerifyTemp = async (): Promise<number> => {
    await fsp.writeFile(tempFull, params.data);
    const st = await fsp.stat(tempFull);
    if (!st.isFile() || st.size !== params.data.length) {
      throw new Error('Temporary edited output failed integrity/size verification.');
    }
    // Verify readability by opening and reading first bytes
    const fh = await fsp.open(tempFull, 'r');
    try {
      const probe = Buffer.alloc(Math.min(64, st.size));
      if (probe.length > 0) {
        const readRes = await fh.read(probe, 0, probe.length, 0);
        if (readRes.bytesRead !== probe.length) {
          throw new Error('Temporary edited output could not be read back cleanly.');
        }
      }
    } finally {
      await fh.close();
    }
    return st.size;
  };

  if (params.mode === 'copy') {
    const rawTarget = normalizeRelPath(params.targetPath || cleanOriginal);
    const baseName = validateSingleName(path.posix.basename(rawTarget));
    const parentRel = normalizeRelPath(
      path.posix.dirname(rawTarget) === '.' ? '' : path.posix.dirname(rawTarget)
    );
    const destDirFull = resolveSafeSubpath(rootDir, parentRel);
    await fsp.mkdir(destDirFull, { recursive: true });

    const initialFull = path.join(destDirFull, baseName);
    let finalFull = initialFull;
    let finalName = baseName;

    if (fs.existsSync(initialFull)) {
      if (!params.allowAutoUniqueCopy) {
        const err = new Error(`CONFLICT:${baseName}`);
        throw err;
      }
      const resolved = await resolveConflictTarget(destDirFull, baseName, 'rename');
      finalFull = resolved.targetFull;
      finalName = resolved.finalName;
    }

    try {
      await writeAndVerifyTemp();
      try {
        await fsp.rename(tempFull, finalFull);
      } catch {
        await fsp.copyFile(tempFull, finalFull);
        await fsp.unlink(tempFull).catch(() => {});
      }
      const verifiedStat = await fsp.stat(finalFull);
      if (!verifiedStat.isFile() || verifiedStat.size !== params.data.length) {
        throw new Error('Saved copy failed final verification.');
      }
      const savedRel = parentRel ? `${parentRel}/${finalName}` : finalName;
      recordOperation(db, {
        id: crypto.randomUUID(),
        type: 'smart_save',
        title: `Saved new copy "${finalName}"`,
        sourcePath: cleanOriginal,
        destinationPath: savedRel,
        status: 'completed',
        progress: 100,
        totalBytes: verifiedStat.size,
        processedBytes: verifiedStat.size,
        createdAt: Date.now(),
        completedAt: Date.now(),
      });
      return {
        ok: true,
        mode: 'copy',
        savedPath: savedRel,
        savedName: finalName,
        size: verifiedStat.size,
        modifiedAt: Math.round(verifiedStat.mtimeMs),
        verified: true,
        message: `Saved new copy "${finalName}" (original unchanged).`,
      };
    } catch (err) {
      if (fs.existsSync(tempFull)) {
        await fsp.unlink(tempFull).catch(() => {});
      }
      throw err;
    }
  }

  // ==================== MODE: replace_with_trash (8-Step Safe Sequence) ====================
  // Step 1: Identify exact original path and verify access
  if (!fs.existsSync(originalFull)) {
    throw new Error('Original file no longer exists at its source location.');
  }
  const origStat = await fsp.stat(originalFull);
  if (origStat.isDirectory()) {
    throw new Error('Cannot replace a directory with a file.');
  }
  await fsp.access(path.dirname(originalFull), fs.constants.W_OK);

  // Step 2 & 3: Write edited output to controlled temp location & verify readability/size
  try {
    await writeAndVerifyTemp();
  } catch (err) {
    if (fs.existsSync(tempFull)) {
      await fsp.unlink(tempFull).catch(() => {});
    }
    throw new Error(
      `Edited output could not be written or verified (${(err as Error).message}). Original file was left completely untouched.`
    );
  }

  // Step 4: Move original into Z Manager Trash with originReason = 'replaced_original'
  let trashEntry: RecycleBinEntry;
  try {
    const trashRes = await moveToRecycleBin(
      params.providerId,
      params.accountId,
      [cleanOriginal],
      false,
      'replaced_original'
    );
    if (trashRes.entries.length === 0) {
      throw new Error('Original file was not recorded in Trash.');
    }
    trashEntry = trashRes.entries[0];
  } catch (err) {
    // Original was NOT replaced; clean temp or leave original untouched
    if (fs.existsSync(tempFull)) {
      await fsp.unlink(tempFull).catch(() => {});
    }
    throw new Error(
      `Could not safely move original file to Trash (${(err as Error).message}). Original file was not replaced. Use "Save as New Copy" instead.`
    );
  }

  // Step 5: Verify original is safely present in Trash
  const trashBlobFull = resolveSafeSubpath(RECYCLE_BIN_DIR, trashEntry.storedBlobName);
  if (!fs.existsSync(trashBlobFull)) {
    throw new Error('Verification failed: original file was not found inside Z Manager Trash.');
  }

  // Step 6: Move verified edited temp output to original location using original filename
  // Guard against a new file unexpectedly appearing at destination
  try {
    if (params.simulateStep6Failure) {
      throw new Error('Simulated storage write interruption at Step 6.');
    }
    if (fs.existsSync(originalFull)) {
      throw new Error(
        'Another file unexpectedly appeared at the destination path. Refusing to silently overwrite it.'
      );
    }
    try {
      await fsp.rename(tempFull, originalFull);
    } catch {
      await fsp.copyFile(tempFull, originalFull);
      await fsp.unlink(tempFull).catch(() => {});
    }

    // Step 7: Verify replacement exists and can be reopened
    const repStat = await fsp.stat(originalFull);
    if (!repStat.isFile() || repStat.size !== params.data.length) {
      throw new Error('Replacement file size did not match verified edited output.');
    }
    const fh = await fsp.open(originalFull, 'r');
    await fh.close();

    // Step 8: Only now report success
    const baseName = path.basename(originalFull);
    recordOperation(db, {
      id: crypto.randomUUID(),
      type: 'smart_save',
      title: `Replaced "${baseName}" (original archived to Trash)`,
      sourcePath: cleanOriginal,
      destinationPath: cleanOriginal,
      status: 'completed',
      progress: 100,
      totalBytes: repStat.size,
      processedBytes: repStat.size,
      createdAt: Date.now(),
      completedAt: Date.now(),
    });

    return {
      ok: true,
      mode: 'replace_with_trash',
      savedPath: cleanOriginal,
      savedName: baseName,
      size: repStat.size,
      modifiedAt: Math.round(repStat.mtimeMs),
      verified: true,
      trashEntry,
      message: `Replaced "${baseName}". Original moved to Z Manager Trash.`,
    };
  } catch (step6Err) {
    // Mandatory Failure & Recovery Rule: attempt automatic restore from Trash
    let autoRestored = false;
    try {
      if (!fs.existsSync(originalFull) && fs.existsSync(trashBlobFull)) {
        try {
          await fsp.rename(trashBlobFull, originalFull);
        } catch {
          await fsp.cp(trashBlobFull, originalFull, { recursive: true });
          await fsp.rm(trashBlobFull, { recursive: true, force: true });
        }
        deleteRecycleBinRecord(db, trashEntry.id);
        autoRestored = fs.existsSync(originalFull);
      }
    } catch {
      autoRestored = false;
    }

    // Preserve edited temp output in a readable recovery path if it still exists
    let preservedTempRel: string | undefined;
    if (fs.existsSync(tempFull)) {
      const recoveryName = `${path.basename(cleanOriginal, path.extname(cleanOriginal))}_recovered_${Date.now()}${path.extname(cleanOriginal)}`;
      const recoveryRel = `.zmanager_recovery/${recoveryName}`;
      try {
        const recoveryFull = resolveSafeSubpath(rootDir, recoveryRel);
        await fsp.mkdir(path.dirname(recoveryFull), { recursive: true });
        try {
          await fsp.rename(tempFull, recoveryFull);
        } catch {
          await fsp.copyFile(tempFull, recoveryFull);
          await fsp.unlink(tempFull).catch(() => {});
        }
        preservedTempRel = recoveryRel;
      } catch {
        preservedTempRel = path.basename(tempFull);
      }
    }

    return {
      ok: false,
      mode: 'replace_with_trash',
      savedPath: preservedTempRel || cleanOriginal,
      savedName: path.basename(cleanOriginal),
      size: 0,
      modifiedAt: Date.now(),
      verified: false,
      trashEntry: autoRestored ? undefined : trashEntry,
      recovery: {
        trashEntryId: autoRestored ? undefined : trashEntry.id,
        trashOriginalPath: cleanOriginal,
        preservedTempPath: preservedTempRel,
        autoRestoredOriginal: autoRestored,
        details: autoRestored
          ? `Replacement failed (${(step6Err as Error).message}). Your original file was automatically restored to "${cleanOriginal}".`
          : `Replacement failed (${(step6Err as Error).message}). Automatic restore did not complete — your original remains safely in Z Manager Trash and your edited output was preserved.`,
      },
      message: autoRestored
        ? `Replacement failed and original was automatically restored.`
        : `Replacement failed. Original is safe in Trash and edited copy was preserved.`,
    };
  }
}

export async function restoreFromRecycleBin(
  entryIds: string[],
  conflictPolicy: 'rename' | 'replace' | 'skip' = 'rename',
  destDirRel?: string
): Promise<{ restored: string[]; skipped: string[] }> {
  const db = getDb();
  const entries = listRecycleBin(db).filter((e) => entryIds.includes(e.id));
  const restored: string[] = [];
  const skipped: string[] = [];

  for (const entry of entries) {
    const blobFull = resolveSafeSubpath(RECYCLE_BIN_DIR, entry.storedBlobName);
    if (!fs.existsSync(blobFull)) {
      deleteRecycleBinRecord(db, entry.id);
      continue;
    }

    const rootDir = getRootDirForProvider(entry.storageProviderId, entry.accountId);
    const targetParent =
      destDirRel !== undefined
        ? normalizeRelPath(destDirRel)
        : normalizeRelPath(
            path.posix.dirname(entry.originalPath) === '.' ? '' : path.posix.dirname(entry.originalPath)
          );
    const destDirFull = resolveSafeSubpath(rootDir, targetParent);
    await fsp.mkdir(destDirFull, { recursive: true });

    const { targetFull, finalName, skipped: isSkipped, needsReplace } = await resolveConflictTarget(
      destDirFull,
      entry.originalName,
      conflictPolicy
    );

    if (isSkipped) {
      skipped.push(entry.originalPath);
      continue;
    }

    const backupExisting = needsReplace
      ? `${targetFull}.zm_restore_old_${Date.now()}`
      : null;
    try {
      if (backupExisting) {
        await fsp.rename(targetFull, backupExisting);
      }
      try {
        await fsp.rename(blobFull, targetFull);
      } catch {
        await fsp.cp(blobFull, targetFull, { recursive: true });
        await fsp.rm(blobFull, { recursive: true, force: true });
      }
      if (backupExisting && fs.existsSync(backupExisting)) {
        await fsp.rm(backupExisting, { recursive: true, force: true }).catch(() => {});
      }
      deleteRecycleBinRecord(db, entry.id);
      restored.push(targetParent ? `${targetParent}/${finalName}` : finalName);
    } catch (err) {
      if (backupExisting && fs.existsSync(backupExisting) && !fs.existsSync(targetFull)) {
        await fsp.rename(backupExisting, targetFull).catch(() => {});
      }
      throw err;
    }
  }

  recordOperation(db, {
    id: crypto.randomUUID(),
    type: 'restore',
    title: `Restored ${restored.length} item(s) from Recycle Bin`,
    sourcePath: 'Recycle Bin',
    destinationPath: restored.join(', '),
    status: 'completed',
    progress: 100,
    totalBytes: 0,
    processedBytes: 0,
    createdAt: Date.now(),
    completedAt: Date.now(),
  });

  return { restored, skipped };
}

export async function permanentlyDeleteRecycleEntries(entryIds: string[]): Promise<number> {
  const db = getDb();
  const entries = listRecycleBin(db).filter((e) => entryIds.includes(e.id));
  let removed = 0;
  for (const entry of entries) {
    const blobFull = resolveSafeSubpath(RECYCLE_BIN_DIR, entry.storedBlobName);
    if (fs.existsSync(blobFull)) {
      await fsp.rm(blobFull, { recursive: true, force: true });
    }
    deleteRecycleBinRecord(db, entry.id);
    removed++;
  }
  return removed;
}

export async function hashFileSha256WithSize(
  fullPath: string,
  signal?: AbortSignal
): Promise<{ sha256: string; bytesRead: number }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Operation cancelled.'));
      return;
    }
    const hash = crypto.createHash('sha256');
    let bytesRead = 0;
    const stream = fs.createReadStream(fullPath, { highWaterMark: 64 * 1024 });
    const onAbort = () => {
      stream.destroy(new Error('Operation cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    stream.on('data', (chunk) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      bytesRead += buf.length;
      hash.update(buf);
    });
    stream.on('end', () => {
      signal?.removeEventListener('abort', onAbort);
      resolve({ sha256: hash.digest('hex'), bytesRead });
    });
    stream.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
  });
}

export async function hashFileSha256(fullPath: string, signal?: AbortSignal): Promise<string> {
  const { sha256 } = await hashFileSha256WithSize(fullPath, signal);
  return sha256;
}

async function computePartialFingerprint(fullPath: string, fileSize: number): Promise<string> {
  const SAMPLE_SIZE = 4096;
  const fh = await fsp.open(fullPath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const headBuf = Buffer.alloc(Math.min(SAMPLE_SIZE, fileSize));
    const headRead = await fh.read(headBuf, 0, headBuf.length, 0);
    hash.update(headBuf.subarray(0, headRead.bytesRead));
    if (fileSize > SAMPLE_SIZE) {
      const tailOffset = Math.max(SAMPLE_SIZE, fileSize - SAMPLE_SIZE);
      const tailLen = fileSize - tailOffset;
      const tailBuf = Buffer.alloc(tailLen);
      const tailRead = await fh.read(tailBuf, 0, tailLen, tailOffset);
      hash.update(tailBuf.subarray(0, tailRead.bytesRead));
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

/**
 * Part 5 Real Staged SHA-256 Duplicate Finder:
 * 1. Walk accessible files, recording read/permission errors as 'unknown' (never silently dropped).
 * 2. Handle zero-byte files explicitly (separate zero-byte group with 0 reclaimable bytes).
 * 3. Group non-empty candidates by identical byte size.
 * 4. For large candidate groups (>= 64 KB), apply a fast head+tail partial fingerprint pre-filter.
 * 5. Stream surviving candidates through bounded chunked SHA-256 with cooperative cancellation.
 */
export async function scanForDuplicates(params: {
  scopeRelPath?: string;
  excludeExtensions?: string[];
  excludeFolders?: string[];
  includeZeroByte?: boolean;
  signal?: AbortSignal;
}): Promise<{
  scannedAt: number;
  scannedFiles: number;
  hashedFiles: number;
  zeroByteFilesCount: number;
  groups: DuplicateGroup[];
  zeroByteGroup: DuplicateGroup | null;
  totalWastedBytes: number;
  totalReclaimableBytes: number;
  unknownErrors: DuplicateScanErrorItem[];
  cancelled: boolean;
  cacheEpoch: number;
}> {
  await ensureStorageInitialized();
  const db = getDb();
  const persistedExcludes = listExcludedFolders(db);
  const excludeFolders = new Set(
    [...persistedExcludes, ...(params.excludeFolders || [])].map((p) => normalizeRelPath(p))
  );
  const excludeExts = new Set(
    (params.excludeExtensions || []).map((e) => e.trim().toLowerCase().replace(/^\./, ''))
  );

  const startRel = normalizeRelPath(params.scopeRelPath || '');
  const startFull = resolveSafeSubpath(INTERNAL_ROOT, startRel);

  const bySize = new Map<
    number,
    Array<{ full: string; rel: string; name: string; mtime: number; size: number }>
  >();
  const zeroByteFiles: Array<{ path: string; name: string; modifiedAt: number; parentPath: string; size: number }> = [];
  const unknownErrors: DuplicateScanErrorItem[] = [];
  let scannedFiles = 0;
  let hashedFiles = 0;
  let cancelled = false;

  async function walk(dirFull: string, relPrefix: string, depth = 0): Promise<void> {
    if (params.signal?.aborted) {
      cancelled = true;
      return;
    }
    if (depth > MAX_WALK_DEPTH) return;
    if (relPrefix && excludeFolders.has(relPrefix)) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dirFull, { withFileTypes: true });
    } catch (err) {
      unknownErrors.push({
        path: relPrefix || '/',
        reason: err instanceof Error ? err.message : 'Directory unreadable or permission denied.',
        classification: 'unknown',
      });
      return;
    }
    for (const entry of entries) {
      if (params.signal?.aborted) {
        cancelled = true;
        return;
      }
      if (entry.isSymbolicLink()) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = path.join(dirFull, entry.name);
      let st: fs.Stats;
      try {
        st = await fsp.lstat(full);
      } catch (err) {
        unknownErrors.push({
          path: rel,
          reason: err instanceof Error ? err.message : 'Unable to stat entry.',
          classification: 'unknown',
        });
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        await walk(full, rel, depth + 1);
      } else if (st.isFile()) {
        const ext = path.extname(entry.name).replace(/^\./, '').toLowerCase();
        if (excludeExts.has(ext)) continue;
        scannedFiles++;
        if (st.size === 0) {
          zeroByteFiles.push({
            path: rel,
            name: entry.name,
            modifiedAt: Math.round(st.mtimeMs),
            parentPath: normalizeRelPath(
              path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel)
            ),
            size: 0,
          });
          continue;
        }
        const bucket = bySize.get(st.size) ?? [];
        bucket.push({ full, rel, name: entry.name, mtime: Math.round(st.mtimeMs), size: st.size });
        bySize.set(st.size, bucket);
      }
    }
  }

  await walk(startFull, startRel, 0);

  const byHash = new Map<string, DuplicateGroup>();
  const PARTIAL_FILTER_MIN_BYTES = 64 * 1024;

  for (const [size, candidates] of bySize.entries()) {
    if (params.signal?.aborted) {
      cancelled = true;
      break;
    }
    if (candidates.length < 2) continue;

    // Stage 2: Partial fingerprint pre-filter for large files
    let toFullHash = candidates;
    if (size >= PARTIAL_FILTER_MIN_BYTES) {
      const partialBuckets = new Map<string, typeof candidates>();
      for (const cand of candidates) {
        if (params.signal?.aborted) {
          cancelled = true;
          break;
        }
        try {
          const partial = await computePartialFingerprint(cand.full, size);
          const list = partialBuckets.get(partial) ?? [];
          list.push(cand);
          partialBuckets.set(partial, list);
        } catch (err) {
          unknownErrors.push({
            path: cand.rel,
            reason: err instanceof Error ? err.message : 'Unable to read file header/tail.',
            classification: 'unknown',
          });
        }
      }
      toFullHash = [];
      for (const list of partialBuckets.values()) {
        if (list.length >= 2) toFullHash.push(...list);
      }
    }

    // Stage 3: Full streaming SHA-256 verification
    for (const cand of toFullHash) {
      if (params.signal?.aborted) {
        cancelled = true;
        break;
      }
      try {
        const { sha256, bytesRead } = await hashFileSha256WithSize(cand.full, params.signal);
        if (bytesRead !== size) {
          unknownErrors.push({
            path: cand.rel,
            reason: `File size changed during scan (expected ${size} bytes, read ${bytesRead} bytes).`,
            classification: 'unknown',
          });
          continue;
        }
        hashedFiles++;
        let group = byHash.get(sha256);
        if (!group) {
          group = { sha256, size, wastedBytes: 0, files: [] };
          byHash.set(sha256, group);
        }
        group.files.push({
          path: cand.rel,
          name: cand.name,
          modifiedAt: cand.mtime,
          parentPath: normalizeRelPath(
            path.posix.dirname(cand.rel) === '.' ? '' : path.posix.dirname(cand.rel)
          ),
          size,
        });
      } catch (err) {
        if (params.signal?.aborted) {
          cancelled = true;
          break;
        }
        unknownErrors.push({
          path: cand.rel,
          reason: err instanceof Error ? err.message : 'Read error while computing SHA-256.',
          classification: 'unknown',
        });
      }
    }
  }

  const groups: DuplicateGroup[] = [];
  let totalWastedBytes = 0;
  for (const g of byHash.values()) {
    if (g.files.length >= 2) {
      g.wastedBytes = g.size * (g.files.length - 1);
      totalWastedBytes += g.wastedBytes;
      groups.push(g);
    }
  }
  groups.sort((a, b) => b.wastedBytes - a.wastedBytes);

  const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const zeroByteGroup: DuplicateGroup | null =
    zeroByteFiles.length >= 2
      ? {
          sha256: EMPTY_SHA256,
          size: 0,
          wastedBytes: 0,
          isZeroByte: true,
          files: zeroByteFiles,
        }
      : null;

  if (params.includeZeroByte && zeroByteGroup) {
    groups.push(zeroByteGroup);
  }

  return {
    scannedAt: Date.now(),
    scannedFiles,
    hashedFiles,
    zeroByteFilesCount: zeroByteFiles.length,
    groups,
    zeroByteGroup,
    totalWastedBytes,
    totalReclaimableBytes: totalWastedBytes,
    unknownErrors,
    cancelled,
    cacheEpoch: getStorageCacheEpoch(),
  };
}

/**
 * Revalidates candidate duplicate files against their expected SHA-256 immediately before
 * moving them to Trash (or deleting) so files mutated after the scan are never blindly removed.
 */
export async function revalidateAndCleanupDuplicates(params: {
  targets: Array<{ path: string; expectedSha256: string; keepSurvivorPath?: string }>;
  permanent?: boolean;
}): Promise<{
  outcomes: OperationItemOutcome[];
  cleanedPaths: string[];
  skippedPaths: string[];
  reclaimedBytes: number;
}> {
  await ensureStorageInitialized();
  const outcomes: OperationItemOutcome[] = [];
  const verifiedToClean: Array<{ path: string; size: number }> = [];
  const skippedPaths: string[] = [];

  for (const target of params.targets) {
    const cleanRel = normalizeRelPath(target.path);
    if (!cleanRel) {
      outcomes.push({ itemPath: target.path, status: 'failed', reason: 'Invalid empty path.' });
      continue;
    }
    try {
      const fullPath = resolveSafeSubpath(INTERNAL_ROOT, cleanRel);
      await assertRealPathWithinRoot(INTERNAL_ROOT, fullPath);
      const st = await fsp.lstat(fullPath);
      if (!st.isFile()) {
        skippedPaths.push(cleanRel);
        outcomes.push({ itemPath: cleanRel, status: 'skipped', reason: 'Target is no longer a regular file.' });
        continue;
      }
      const { sha256 } = await hashFileSha256WithSize(fullPath);
      if (sha256.toLowerCase() !== target.expectedSha256.trim().toLowerCase()) {
        skippedPaths.push(cleanRel);
        outcomes.push({
          itemPath: cleanRel,
          status: 'skipped',
          reason: 'File changed after scan (SHA-256 mismatch); skipped to prevent unintended data loss.',
        });
        continue;
      }
      if (target.keepSurvivorPath) {
        const survivorFull = resolveSafeSubpath(INTERNAL_ROOT, normalizeRelPath(target.keepSurvivorPath));
        if (!fs.existsSync(survivorFull)) {
          skippedPaths.push(cleanRel);
          outcomes.push({
            itemPath: cleanRel,
            status: 'skipped',
            reason: 'Designated surviving copy no longer exists; refused to delete last verified copy.',
          });
          continue;
        }
        const survivorHash = await hashFileSha256(survivorFull);
        if (survivorHash.toLowerCase() !== target.expectedSha256.trim().toLowerCase()) {
          skippedPaths.push(cleanRel);
          outcomes.push({
            itemPath: cleanRel,
            status: 'skipped',
            reason: 'Designated surviving copy was modified; refused to delete candidate duplicate.',
          });
          continue;
        }
      }
      verifiedToClean.push({ path: cleanRel, size: st.size });
    } catch (err) {
      outcomes.push({
        itemPath: cleanRel,
        status: 'failed',
        reason: err instanceof Error ? err.message : 'Unable to revalidate file.',
      });
    }
  }

  let reclaimedBytes = 0;
  const cleanedPaths: string[] = [];
  if (verifiedToClean.length > 0) {
    await moveToRecycleBin(
      'local_internal',
      null,
      verifiedToClean.map((v) => v.path),
      Boolean(params.permanent),
      'deleted'
    );
    for (const v of verifiedToClean) {
      reclaimedBytes += v.size;
      cleanedPaths.push(v.path);
      outcomes.push({
        itemPath: v.path,
        status: 'succeeded',
        bytesProcessed: v.size,
      });
    }
  }

  return { outcomes, cleanedPaths, skippedPaths, reclaimedBytes };
}

function isLikelyBinary(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 8192);
  let nonText = 0;
  for (let i = 0; i < sampleLen; i++) {
    const byte = buffer[i];
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32)) nonText++;
  }
  return sampleLen > 0 && nonText / sampleLen > 0.15;
}

async function readImageDimensionsIfApplicable(
  fullPath: string,
  mimeType: string
): Promise<{ width: number; height: number; format: string } | null> {
  if (!mimeType.startsWith('image/')) return null;
  try {
    const fh = await fsp.open(fullPath, 'r');
    try {
      const head = Buffer.alloc(65536);
      const { bytesRead } = await fh.read(head, 0, head.length, 0);
      const parsed = parseImageExifAndHeader(new Uint8Array(head.buffer, head.byteOffset, bytesRead));
      if (parsed.width && parsed.height) {
        return { width: parsed.width, height: parsed.height, format: parsed.format };
      }
      return null;
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/**
 * Part 5 Real File Comparison:
 * - Streaming SHA-256 + verified byte-count guard (never reports 'equal' on incomplete read)
 * - UTF-8 BOM & line-ending (LF/CRLF/CR/Mixed) preservation & reporting
 * - Binary vs. text classification & large-file inline diff safeguard
 * - Image dimension/format comparison when comparing images
 * - Explicit verdict: 'equal' | 'different' | 'unable_to_compare'
 */
export async function compareTwoFiles(
  leftProviderId: StorageProviderId,
  leftAccountId: string | null,
  leftRelPath: string,
  rightProviderId: StorageProviderId,
  rightAccountId: string | null,
  rightRelPath: string
): Promise<FileCompareResult> {
  const leftRoot = getRootDirForProvider(leftProviderId, leftAccountId);
  const rightRoot = getRootDirForProvider(rightProviderId, rightAccountId);
  const cleanLeft = normalizeRelPath(leftRelPath);
  const cleanRight = normalizeRelPath(rightRelPath);
  const leftFull = resolveSafeSubpath(leftRoot, cleanLeft);
  const rightFull = resolveSafeSubpath(rightRoot, cleanRight);

  const [leftStat, rightStat] = await Promise.all([fsp.stat(leftFull), fsp.stat(rightFull)]);
  if (leftStat.isDirectory() || rightStat.isDirectory()) {
    throw new Error('File comparison requires two files, not directories.');
  }

  const [leftHashRes, rightHashRes] = await Promise.all([
    hashFileSha256WithSize(leftFull),
    hashFileSha256WithSize(rightFull),
  ]);

  const leftIncomplete = leftHashRes.bytesRead !== leftStat.size;
  const rightIncomplete = rightHashRes.bytesRead !== rightStat.size;
  const leftMime = (mime.lookup(leftFull) || 'application/octet-stream').toString();
  const rightMime = (mime.lookup(rightFull) || 'application/octet-stream').toString();

  const [leftImgDims, rightImgDims] = await Promise.all([
    readImageDimensionsIfApplicable(leftFull, leftMime),
    readImageDimensionsIfApplicable(rightFull, rightMime),
  ]);

  const MAX_DIFF_BYTES = 2 * 1024 * 1024;
  const leftBuf =
    !leftIncomplete && leftStat.size <= MAX_DIFF_BYTES ? await fsp.readFile(leftFull) : Buffer.alloc(0);
  const rightBuf =
    !rightIncomplete && rightStat.size <= MAX_DIFF_BYTES ? await fsp.readFile(rightFull) : Buffer.alloc(0);

  const leftBinary = leftStat.size > MAX_DIFF_BYTES || isLikelyBinary(leftBuf);
  const rightBinary = rightStat.size > MAX_DIFF_BYTES || isLikelyBinary(rightBuf);

  let diffLines: FileCompareResult['diffLines'] = [];
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  let note: string | undefined;
  let leftTextMeta: ReturnType<typeof inspectTextBytes> | null = null;
  let rightTextMeta: ReturnType<typeof inspectTextBytes> | null = null;

  if (leftIncomplete || rightIncomplete) {
    note =
      'One or both files changed or returned an incomplete read during hashing; unable to verify equality reliably.';
  } else if (leftBinary || rightBinary) {
    note =
      leftStat.size > MAX_DIFF_BYTES || rightStat.size > MAX_DIFF_BYTES
        ? 'One or both files exceed the 2 MB inline text diff safeguard. Showing full streaming SHA-256 and metadata comparison.'
        : 'Binary file detected. Showing cryptographic SHA-256 digest and metadata comparison instead of text diff.';
  } else {
    leftTextMeta = inspectTextBytes(new Uint8Array(leftBuf.buffer, leftBuf.byteOffset, leftBuf.byteLength));
    rightTextMeta = inspectTextBytes(new Uint8Array(rightBuf.buffer, rightBuf.byteOffset, rightBuf.byteLength));
    const diff = computeLineDiff(leftTextMeta.decodedText, rightTextMeta.decodedText);
    diffLines = diff.lines;
    addedCount = diff.addedCount;
    removedCount = diff.removedCount;
    unchangedCount = diff.unchangedCount;
    const notes: string[] = [];
    if (diff.truncated) {
      notes.push('Diff truncated at 1,500 lines to maintain responsive performance.');
    }
    if (leftTextMeta.hasUtf8Bom !== rightTextMeta.hasUtf8Bom) {
      notes.push(
        `UTF-8 BOM differs (Left: ${leftTextMeta.hasUtf8Bom ? 'BOM present' : 'no BOM'}, Right: ${rightTextMeta.hasUtf8Bom ? 'BOM present' : 'no BOM'}).`
      );
    }
    if (leftTextMeta.lineEnding !== rightTextMeta.lineEnding) {
      notes.push(
        `Line endings differ (Left: ${leftTextMeta.lineEnding}, Right: ${rightTextMeta.lineEnding}).`
      );
    }
    if (notes.length > 0) note = notes.join(' ');
  }

  const identicalContent =
    !leftIncomplete &&
    !rightIncomplete &&
    leftStat.size === rightStat.size &&
    leftHashRes.sha256 === rightHashRes.sha256;

  const verdict: FileCompareResult['verdict'] =
    leftIncomplete || rightIncomplete
      ? 'unable_to_compare'
      : identicalContent
      ? 'equal'
      : 'different';

  return {
    left: {
      name: path.basename(leftFull),
      path: cleanLeft,
      size: leftStat.size,
      modifiedAt: Math.round(leftStat.mtimeMs),
      mimeType: leftMime,
      sha256: leftHashRes.sha256,
      isBinary: leftBinary,
      hasUtf8Bom: leftTextMeta?.hasUtf8Bom,
      lineEnding: leftTextMeta?.lineEnding,
      encoding: leftTextMeta?.encoding ?? (leftBinary ? 'Binary' : 'UTF-8'),
      readIncomplete: leftIncomplete,
      imageDimensions: leftImgDims,
    },
    right: {
      name: path.basename(rightFull),
      path: cleanRight,
      size: rightStat.size,
      modifiedAt: Math.round(rightStat.mtimeMs),
      mimeType: rightMime,
      sha256: rightHashRes.sha256,
      isBinary: rightBinary,
      hasUtf8Bom: rightTextMeta?.hasUtf8Bom,
      lineEnding: rightTextMeta?.lineEnding,
      encoding: rightTextMeta?.encoding ?? (rightBinary ? 'Binary' : 'UTF-8'),
      readIncomplete: rightIncomplete,
      imageDimensions: rightImgDims,
    },
    verdict,
    identicalContent,
    sameName: path.basename(leftFull) === path.basename(rightFull),
    sameSize: leftStat.size === rightStat.size,
    diffLines,
    addedCount,
    removedCount,
    unchangedCount,
    lineEndingDifference:
      leftTextMeta && rightTextMeta ? leftTextMeta.lineEnding !== rightTextMeta.lineEnding : false,
    bomDifference:
      leftTextMeta && rightTextMeta ? leftTextMeta.hasUtf8Bom !== rightTextMeta.hasUtf8Bom : false,
    note,
  };
}

function classifyCategory(ext: string, mimeType: string): { key: string; label: string; color: string } {
  if (mimeType.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic'].includes(ext)) {
    return { key: 'images', label: 'Images', color: '#ec4899' };
  }
  if (mimeType.startsWith('video/') || ['mp4', 'mkv', 'webm', 'mov', 'avi'].includes(ext)) {
    return { key: 'videos', label: 'Videos', color: '#8b5cf6' };
  }
  if (mimeType.startsWith('audio/') || ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'].includes(ext)) {
    return { key: 'audio', label: 'Music', color: '#10b981' };
  }
  if (['apk', 'aab', 'xapk', 'apkm'].includes(ext)) {
    return { key: 'apps', label: 'Apps', color: '#06b6d4' };
  }
  if (['zip', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'rar'].includes(ext)) {
    return { key: 'archives', label: 'Archives', color: '#f59e0b' };
  }
  if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'rtf'].includes(ext)) {
    return { key: 'documents', label: 'Documents', color: '#3b82f6' };
  }
  if (['js', 'ts', 'tsx', 'jsx', 'kt', 'java', 'py', 'json', 'xml', 'html', 'css', 'yaml', 'yml', 'sql'].includes(ext)) {
    return { key: 'code', label: 'Code & Config', color: '#0ea5e9' };
  }
  return { key: 'other', label: 'Others', color: '#64748b' };
}

export async function analyzeStorage(options?: {
  signal?: AbortSignal;
}): Promise<StorageAnalysisReport> {
  await ensureStorageInitialized();
  const categoriesMap = new Map<
    string,
    { key: string; label: string; bytes: number; fileCount: number; color: string }
  >();
  const allFiles: StorageAnalysisReport['largestFiles'] = [];
  const folderSizes: StorageAnalysisReport['largestFolders'] = [];
  const emptyFolders: NonNullable<StorageAnalysisReport['emptyFolders']> = [];
  const inaccessibleEntries: Array<{ path: string; reason: string }> = [];
  const skippedLocations: Array<{ path: string; reason: string }> = [];
  const nowMs = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const ageBuckets: NonNullable<StorageAnalysisReport['ageBuckets']> = [
    { key: 'under_7d', label: 'Last 7 days', fileCount: 0, bytes: 0 },
    { key: '7d_to_30d', label: '7 – 30 days', fileCount: 0, bytes: 0 },
    { key: '30d_to_180d', label: '30 – 180 days', fileCount: 0, bytes: 0 },
    { key: 'over_180d', label: 'Older than 180 days', fileCount: 0, bytes: 0 },
  ];
  let totalFiles = 0;
  let totalFolders = 0;
  let managedUsedBytes = 0;
  let cancelled = false;

  async function walk(
    dirFull: string,
    relPrefix: string,
    depth = 0
  ): Promise<{ bytes: number; count: number; isPartial: boolean }> {
    if (options?.signal?.aborted) {
      cancelled = true;
      return { bytes: 0, count: 0, isPartial: true };
    }
    if (depth > MAX_WALK_DEPTH) {
      skippedLocations.push({
        path: relPrefix || '/',
        reason: `Exceeded maximum traversal depth (${MAX_WALK_DEPTH}).`,
      });
      return { bytes: 0, count: 0, isPartial: true };
    }
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dirFull, { withFileTypes: true });
    } catch (err) {
      inaccessibleEntries.push({
        path: relPrefix || '/',
        reason: err instanceof Error ? err.message : 'Directory inaccessible or permission denied.',
      });
      return { bytes: 0, count: 0, isPartial: true };
    }

    let folderBytes = 0;
    let itemCount = 0;
    let isPartial = false;

    for (const entry of entries) {
      if (options?.signal?.aborted) {
        cancelled = true;
        isPartial = true;
        break;
      }
      const full = path.join(dirFull, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        skippedLocations.push({ path: rel, reason: 'Symbolic link skipped to prevent loops/escapes.' });
        isPartial = true;
        continue;
      }
      let st: fs.Stats;
      try {
        st = await fsp.lstat(full);
      } catch (err) {
        inaccessibleEntries.push({
          path: rel,
          reason: err instanceof Error ? err.message : 'Unable to read entry metadata.',
        });
        isPartial = true;
        continue;
      }
      if (st.isSymbolicLink()) {
        skippedLocations.push({ path: rel, reason: 'Symbolic link skipped to prevent loops/escapes.' });
        isPartial = true;
        continue;
      }
      if (st.isDirectory()) {
        totalFolders++;
        const sub = await walk(full, rel, depth + 1);
        folderBytes += sub.bytes;
        itemCount += sub.count + 1;
        if (sub.isPartial) isPartial = true;
        folderSizes.push({
          path: rel,
          name: entry.name,
          size: sub.bytes,
          itemCount: sub.count,
          isPartial: sub.isPartial,
          modifiedAt: Math.round(st.mtimeMs),
        });
        if (sub.count === 0 && !sub.isPartial) {
          emptyFolders.push({
            path: rel,
            name: entry.name,
            modifiedAt: Math.round(st.mtimeMs),
          });
        }
      } else if (st.isFile()) {
        totalFiles++;
        itemCount++;
        folderBytes += st.size;
        managedUsedBytes += st.size;

        const ageDays = Math.max(0, (nowMs - st.mtimeMs) / DAY_MS);
        const bucketIdx = ageDays < 7 ? 0 : ageDays < 30 ? 1 : ageDays < 180 ? 2 : 3;
        ageBuckets[bucketIdx].fileCount++;
        ageBuckets[bucketIdx].bytes += st.size;

        const ext = path.extname(entry.name).replace(/^\./, '').toLowerCase();
        const mimeType = (mime.lookup(entry.name) || 'application/octet-stream').toString();
        const lowerRel = rel.toLowerCase();
        const cat =
          lowerRel.startsWith('download/') || lowerRel.startsWith('downloads/')
            ? { key: 'downloads', label: 'Downloads', color: '#6366f1' }
            : classifyCategory(ext, mimeType);
        const existing = categoriesMap.get(cat.key) ?? { ...cat, bytes: 0, fileCount: 0 };
        existing.bytes += st.size;
        existing.fileCount++;
        categoriesMap.set(cat.key, existing);

        allFiles.push({
          path: rel,
          name: entry.name,
          size: st.size,
          mimeType,
          modifiedAt: Math.round(st.mtimeMs),
        });
      }
    }
    return { bytes: folderBytes, count: itemCount, isPartial };
  }

  await walk(INTERNAL_ROOT, '', 0);

  let volumeTotalBytes: number | null = null;
  let volumeFreeBytes: number | null = null;
  try {
    const sf = await fsp.statfs(INTERNAL_ROOT);
    volumeTotalBytes = sf.blocks * sf.bsize;
    volumeFreeBytes = sf.bavail * sf.bsize;
  } catch {
    // unavailable
  }

  const volumes: StorageVolumeSummary[] = [
    {
      id: 'host_volume',
      label: 'Host Filesystem Volume (Whole Volume)',
      scope: 'whole_volume',
      totalBytes: volumeTotalBytes,
      freeBytes: volumeFreeBytes,
      usedBytes:
        volumeTotalBytes !== null && volumeFreeBytes !== null
          ? Math.max(0, volumeTotalBytes - volumeFreeBytes)
          : null,
      isEstimated: volumeTotalBytes === null,
      note: 'Includes OS and other applications outside ZManager workspace.',
    },
    {
      id: 'app_accessible_internal',
      label: 'ZManager Accessible Internal Workspace',
      scope: 'app_accessible',
      totalBytes: volumeTotalBytes,
      freeBytes: volumeFreeBytes,
      usedBytes: managedUsedBytes,
      isEstimated: false,
      note: 'Exact recursive sum of accessible files scanned inside ZManager managed internal root.',
    },
  ];

  const dupScan = cancelled
    ? { totalWastedBytes: 0 }
    : await scanForDuplicates({ signal: options?.signal });
  const recycleStats = await computeDirectorySize(RECYCLE_BIN_DIR);
  const offlineStats = await computeDirectorySize(OFFLINE_CACHE_DIR);

  const isPartialCoverage =
    cancelled || inaccessibleEntries.length > 0 || skippedLocations.length > 0;
  const coverageNote = cancelled
    ? 'Scan was cancelled before completion; totals represent partial results.'
    : isPartialCoverage
    ? `Partial scan: ${inaccessibleEntries.length} inaccessible entry(s) and ${skippedLocations.length} skipped location(s).`
    : 'Complete scan of all app-accessible files inside the internal storage root (whole-volume host capacity is reported separately).';

  return {
    scannedAt: Date.now(),
    volumeTotalBytes,
    volumeFreeBytes,
    managedUsedBytes,
    isVolumeEstimated: volumeTotalBytes === null,
    totalFiles,
    totalFolders,
    coverage: isPartialCoverage ? 'partial' : 'complete',
    coverageNote,
    inaccessibleEntries: inaccessibleEntries.slice(0, 100),
    skippedLocations: skippedLocations.slice(0, 100),
    volumes,
    cancelled,
    cacheEpoch: getStorageCacheEpoch(),
    categories: Array.from(categoriesMap.values()).sort((a, b) => b.bytes - a.bytes),
    largestFiles: allFiles.sort((a, b) => b.size - a.size).slice(0, 50),
    largestFolders: folderSizes.sort((a, b) => b.size - a.size).slice(0, 50),
    duplicateWastedBytes: dupScan.totalWastedBytes,
    recycleBinBytes: recycleStats.bytes,
    offlineCacheBytes: offlineStats.bytes,
    emptyFolders: emptyFolders.slice(0, 50),
    ageBuckets,
  };
}

export async function searchFiles(params: {
  providerId: StorageProviderId;
  accountId: string | null;
  baseRelPath: string;
  query: string;
  category?: string;
  minSize?: number;
  maxSize?: number;
  showHidden?: boolean;
}): Promise<StorageItem[]> {
  const rootDir = getRootDirForProvider(params.providerId, params.accountId);
  const cleanBase = normalizeRelPath(params.baseRelPath);
  const baseFull = resolveSafeSubpath(rootDir, cleanBase);
  const q = params.query.trim().toLowerCase();
  const results: StorageItem[] = [];

  async function walk(dirFull: string, relPrefix: string, depth = 0): Promise<void> {
    if (depth > MAX_WALK_DEPTH || results.length >= 250) return;
    const entries = await fsp.readdir(dirFull, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (results.length >= 250) break;
      if (entry.isSymbolicLink()) continue;
      const isHidden = entry.name.startsWith('.');
      if (isHidden && !params.showHidden) continue;

      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = path.join(dirFull, entry.name);
      const st = await fsp.lstat(full).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;

      const isDirectory = st.isDirectory();
      const ext = isDirectory ? '' : path.extname(entry.name).replace(/^\./, '').toLowerCase();
      const mimeType = isDirectory
        ? 'inode/directory'
        : (mime.lookup(entry.name) || 'application/octet-stream').toString();

      let matches = !q || entry.name.toLowerCase().includes(q) || ext === q;
      if (matches && params.category && params.category !== 'all') {
        if (isDirectory) {
          matches = false;
        } else if (params.category === 'downloads') {
          const lowerRel = rel.toLowerCase();
          matches = lowerRel.startsWith('download/') || lowerRel.startsWith('downloads/');
        } else {
          matches = classifyCategory(ext, mimeType).key === params.category;
        }
      }
      if (matches && params.minSize !== undefined && !isDirectory && st.size < params.minSize) {
        matches = false;
      }
      if (matches && params.maxSize !== undefined && !isDirectory && st.size > params.maxSize) {
        matches = false;
      }

      if (matches) {
        results.push({
          id: rel,
          name: entry.name,
          path: rel,
          parentId: relPrefix,
          storageProviderId: params.providerId,
          accountId: params.accountId,
          isDirectory,
          size: isDirectory ? 0 : st.size,
          modifiedAt: Math.round(st.mtimeMs),
          createdAt: Math.round(st.birthtimeMs || st.ctimeMs),
          extension: ext,
          mimeType,
          isHidden,
          isReadOnly: false,
          syncState: params.providerId === 'local_internal' ? 'local' : 'downloaded',
        });
      }

      if (isDirectory) {
        await walk(full, rel, depth + 1);
      }
    }
  }

  await walk(baseFull, cleanBase, 0);
  return results;
}

export async function getRecentFiles(limit = 20): Promise<StorageItem[]> {
  await ensureStorageInitialized();
  const files: StorageItem[] = [];

  async function walk(dirFull: string, relPrefix: string, depth = 0): Promise<void> {
    if (depth > MAX_WALK_DEPTH) return;
    const entries = await fsp.readdir(dirFull, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const full = path.join(dirFull, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const st = await fsp.lstat(full).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        await walk(full, rel, depth + 1);
      } else {
        const ext = path.extname(entry.name).replace(/^\./, '').toLowerCase();
        files.push({
          id: rel,
          name: entry.name,
          path: rel,
          parentId: relPrefix,
          storageProviderId: 'local_internal',
          accountId: null,
          isDirectory: false,
          size: st.size,
          modifiedAt: Math.round(st.mtimeMs),
          createdAt: Math.round(st.birthtimeMs || st.ctimeMs),
          extension: ext,
          mimeType: (mime.lookup(entry.name) || 'application/octet-stream').toString(),
          isHidden: false,
          isReadOnly: false,
          syncState: 'local',
        });
      }
    }
  }

  await walk(INTERNAL_ROOT, '', 0);
  return files.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, limit);
}
