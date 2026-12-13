import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import mime from 'mime-types';
import type {
  DuplicateGroup,
  FileCompareResult,
  RecycleBinEntry,
  SmartSaveMode,
  SmartSaveResult,
  StorageAnalysisReport,
  StorageCapabilities,
  StorageItem,
  StorageLocation,
  StorageProviderId,
} from '../../src/types/fileManager';
import { computeLineDiff } from '../../src/lib/diffEngine';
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
          // Cross-device fallback
          await fsp.cp(srcFull, targetFull, { recursive: true, force: true });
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

export async function hashFileSha256(fullPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(fullPath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * Real SHA-256 Duplicate Finder (Spec §15).
 * Step 1: Collect files (respecting excluded folders & extensions).
 * Step 2: Filter candidates by identical file size.
 * Step 3: Stream candidates through SHA-256 and group byte-identical files.
 */
export async function scanForDuplicates(params: {
  scopeRelPath?: string;
  excludeExtensions?: string[];
  excludeFolders?: string[];
}): Promise<{
  scannedFiles: number;
  groups: DuplicateGroup[];
  totalWastedBytes: number;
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

  const bySize = new Map<number, Array<{ full: string; rel: string; name: string; mtime: number }>>();
  let scannedFiles = 0;

  async function walk(dirFull: string, relPrefix: string, depth = 0): Promise<void> {
    if (depth > MAX_WALK_DEPTH) return;
    if (relPrefix && excludeFolders.has(relPrefix)) return;
    const entries = await fsp.readdir(dirFull, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = path.join(dirFull, entry.name);
      const st = await fsp.lstat(full).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        await walk(full, rel, depth + 1);
      } else if (st.isFile()) {
        const ext = path.extname(entry.name).replace(/^\./, '').toLowerCase();
        if (excludeExts.has(ext)) continue;
        if (st.size === 0) continue;
        scannedFiles++;
        const bucket = bySize.get(st.size) ?? [];
        bucket.push({ full, rel, name: entry.name, mtime: Math.round(st.mtimeMs) });
        bySize.set(st.size, bucket);
      }
    }
  }

  await walk(startFull, startRel, 0);

  const byHash = new Map<string, DuplicateGroup>();
  for (const [size, candidates] of bySize.entries()) {
    if (candidates.length < 2) continue;
    for (const cand of candidates) {
      const sha256 = await hashFileSha256(cand.full);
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
      });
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

  return { scannedFiles, groups, totalWastedBytes };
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

/**
 * Real File Comparison (Spec §16): metadata + SHA-256 hash + line-level diff for text files.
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

  const [leftStat, rightStat, leftHash, rightHash] = await Promise.all([
    fsp.stat(leftFull),
    fsp.stat(rightFull),
    hashFileSha256(leftFull),
    hashFileSha256(rightFull),
  ]);

  if (leftStat.isDirectory() || rightStat.isDirectory()) {
    throw new Error('File comparison requires two files, not directories.');
  }

  const MAX_DIFF_BYTES = 2 * 1024 * 1024;
  const leftBuf =
    leftStat.size <= MAX_DIFF_BYTES ? await fsp.readFile(leftFull) : Buffer.alloc(0);
  const rightBuf =
    rightStat.size <= MAX_DIFF_BYTES ? await fsp.readFile(rightFull) : Buffer.alloc(0);

  const leftBinary = leftStat.size > MAX_DIFF_BYTES || isLikelyBinary(leftBuf);
  const rightBinary = rightStat.size > MAX_DIFF_BYTES || isLikelyBinary(rightBuf);

  let diffLines: FileCompareResult['diffLines'] = [];
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  let note: string | undefined;

  if (leftBinary || rightBinary) {
    note =
      leftStat.size > MAX_DIFF_BYTES || rightStat.size > MAX_DIFF_BYTES
        ? 'One or both files exceed the 2 MB inline text diff safeguard. Showing SHA-256 and metadata comparison.'
        : 'Binary file detected. Showing cryptographic SHA-256 digest and metadata comparison instead of text diff.';
  } else {
    const diff = computeLineDiff(leftBuf.toString('utf8'), rightBuf.toString('utf8'));
    diffLines = diff.lines;
    addedCount = diff.addedCount;
    removedCount = diff.removedCount;
    unchangedCount = diff.unchangedCount;
    if (diff.truncated) {
      note = 'Diff truncated at 1,500 lines to maintain responsive performance.';
    }
  }

  return {
    left: {
      name: path.basename(leftFull),
      path: cleanLeft,
      size: leftStat.size,
      modifiedAt: Math.round(leftStat.mtimeMs),
      mimeType: (mime.lookup(leftFull) || 'application/octet-stream').toString(),
      sha256: leftHash,
      isBinary: leftBinary,
    },
    right: {
      name: path.basename(rightFull),
      path: cleanRight,
      size: rightStat.size,
      modifiedAt: Math.round(rightStat.mtimeMs),
      mimeType: (mime.lookup(rightFull) || 'application/octet-stream').toString(),
      sha256: rightHash,
      isBinary: rightBinary,
    },
    identicalContent: leftHash === rightHash,
    sameName: path.basename(leftFull) === path.basename(rightFull),
    sameSize: leftStat.size === rightStat.size,
    diffLines,
    addedCount,
    removedCount,
    unchangedCount,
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

export async function analyzeStorage(): Promise<StorageAnalysisReport> {
  await ensureStorageInitialized();
  const categoriesMap = new Map<
    string,
    { key: string; label: string; bytes: number; fileCount: number; color: string }
  >();
  const allFiles: StorageAnalysisReport['largestFiles'] = [];
  const folderSizes: StorageAnalysisReport['largestFolders'] = [];
  const emptyFolders: NonNullable<StorageAnalysisReport['emptyFolders']> = [];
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

  async function walk(dirFull: string, relPrefix: string, depth = 0): Promise<{ bytes: number; count: number }> {
    if (depth > MAX_WALK_DEPTH) return { bytes: 0, count: 0 };
    const entries = await fsp.readdir(dirFull, { withFileTypes: true }).catch(() => []);
    let folderBytes = 0;
    let itemCount = 0;

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dirFull, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const st = await fsp.lstat(full).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        totalFolders++;
        const sub = await walk(full, rel, depth + 1);
        folderBytes += sub.bytes;
        itemCount += sub.count + 1;
        folderSizes.push({ path: rel, name: entry.name, size: sub.bytes, itemCount: sub.count });
        if (sub.count === 0) {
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
    return { bytes: folderBytes, count: itemCount };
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

  const dupScan = await scanForDuplicates({});
  const recycleStats = await computeDirectorySize(RECYCLE_BIN_DIR);
  const offlineStats = await computeDirectorySize(OFFLINE_CACHE_DIR);

  return {
    scannedAt: Date.now(),
    volumeTotalBytes,
    volumeFreeBytes,
    managedUsedBytes,
    isVolumeEstimated: volumeTotalBytes === null,
    totalFiles,
    totalFolders,
    categories: Array.from(categoriesMap.values()).sort((a, b) => b.bytes - a.bytes),
    largestFiles: allFiles.sort((a, b) => b.size - a.size).slice(0, 15),
    largestFolders: folderSizes.sort((a, b) => b.size - a.size).slice(0, 10),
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
