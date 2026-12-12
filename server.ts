import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import mime from 'mime-types';
import { createServer as createViteServer } from 'vite';
import type {
  FolderViewConfig,
  StorageProviderId,
  SyncPair,
} from './src/types/fileManager';
import {
  addBookmark,
  addExcludedFolder,
  assignItemToCustomGroup,
  createCustomGroup,
  DEFAULT_PREFERENCES,
  deleteAppAssociation,
  deleteBookmark,
  deleteCloudAccount,
  deleteCustomGroup,
  deleteSyncPair,
  getCustomGroupsForFolder,
  getDb,
  getFolderViewConfig,
  getManualOrderForFolder,
  getUserPreferences,
  listAppAssociations,
  listBackupHistory,
  listBookmarks,
  listCloudAccounts,
  listExcludedFolders,
  listFavorites,
  listOfflineCache,
  listOperations,
  listRecycleBin,
  listSyncHistory,
  listSyncPairs,
  recordOperation,
  removeExcludedFolder,
  renameBookmark,
  reorderBookmarks,
  resetAllAppAssociations,
  saveCloudAccount,
  saveFolderViewConfig,
  saveManualOrderForFolder,
  saveSyncPair,
  toggleFavorite,
  updateUserPreferences,
  upsertAppAssociation,
} from './server/lib/database';
import {
  analyzeStorage,
  compareTwoFiles,
  copyOrMoveItems,
  createFileOnDisk,
  createFolderOnDisk,
  ensureStorageInitialized,
  getRecentFiles,
  getRootDirForProvider,
  getStorageLocations,
  hashFileSha256,
  listLocalDirectory,
  moveToRecycleBin,
  normalizeRelPath,
  permanentlyDeleteRecycleEntries,
  renameItemOnDisk,
  restoreFromRecycleBin,
  scanForDuplicates,
  searchFiles,
} from './server/lib/storageService';
import {
  createArchive,
  extractArchive,
  listArchiveEntries,
  modifyZipEntry,
  testArchiveIntegrity,
  type SupportedArchiveFormat,
} from './server/lib/archiveService';
import {
  cacheRemoteFileOffline,
  clearOfflineCache,
  CLOUD_PROVIDER_CATALOG,
  configureCloudAccount,
  createVersionedBackup,
  deleteBackup,
  listWebDavDirectory,
  runSyncPair,
  verifyAndRestoreBackup,
} from './server/lib/cloudAndBackupService';
import { redactSensitiveForLogs, resolveSafeSubpath, validateSingleName } from './server/lib/security';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  await ensureStorageInitialized();
  const db = getDb();

  const app = express();
  app.use(express.json({ limit: '50mb' }));

  const defaultAllowedOrigins = new Set([
    'https://localhost',
    'https://arched-axle-n6t0w.web.app',
    'http://localhost',
    'capacitor://localhost',
    'http://localhost:3000',
    ...(process.env.CORS_ALLOWED_ORIGINS || '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  ]);

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && defaultAllowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 },
  });

  /* ==================== Overview & Locations ==================== */

  app.get('/api/overview', async (_req, res) => {
    try {
      const [locations, recentFiles, analysis] = await Promise.all([
        getStorageLocations(),
        getRecentFiles(12),
        analyzeStorage(),
      ]);
      res.json({
        locations,
        recentFiles,
        favorites: listFavorites(db),
        bookmarks: listBookmarks(db),
        cloudAccounts: listCloudAccounts(db),
        operations: listOperations(db, 20),
        recycleBinCount: listRecycleBin(db).length,
        preferences: getUserPreferences(db),
        analysis,
      });
    } catch (err) {
      res.status(500).json({ error: redactSensitiveForLogs((err as Error).message) });
    }
  });

  app.get('/api/locations', async (_req, res) => {
    try {
      const locations = await getStorageLocations();
      res.json({ locations });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  /* ==================== File Browsing & Operations ==================== */

  app.get('/api/files', async (req, res) => {
    try {
      const providerId = (req.query.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.query.accountId ? String(req.query.accountId) : null;
      const relPath = normalizeRelPath(String(req.query.path || ''));
      const prefs = getUserPreferences(db);
      const showHidden =
        req.query.showHidden !== undefined
          ? req.query.showHidden === 'true'
          : prefs.showHiddenFiles;

      let items;
      if (providerId === 'cloud_webdav') {
        const account = listCloudAccounts(db).find((a) => a.id === accountId);
        if (!account) {
          return res.status(404).json({ error: 'WebDAV account not found.' });
        }
        items = await listWebDavDirectory(account, relPath);
      } else {
        items = await listLocalDirectory(providerId, accountId, relPath, showHidden);
      }

      const scopeKey = `${providerId}:${accountId ?? ''}:${relPath}`;
      const manualOrder = getManualOrderForFolder(db, providerId, accountId, relPath);
      const customGroups = getCustomGroupsForFolder(db, providerId, accountId, relPath);
      const defaultViewConfig: FolderViewConfig = {
        orderingMode: prefs.defaultOrderingMode,
        autoSortField: 'name',
        autoSortDirection: 'asc',
        foldersFirstInAuto: true,
        viewMode: prefs.defaultViewMode,
        gridColumns: prefs.gridColumns,
      };
      const viewConfig = getFolderViewConfig(db, scopeKey, defaultViewConfig);

      res.json({
        providerId,
        accountId,
        path: relPath,
        items,
        manualOrder,
        customGroups,
        viewConfig,
      });
    } catch (err) {
      res.status(400).json({ error: redactSensitiveForLogs((err as Error).message) });
    }
  });

  app.post('/api/files/folder', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        parentPath = '',
        name,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        parentPath?: string;
        name: string;
      };
      const createdPath = await createFolderOnDisk(providerId, accountId, parentPath, name);
      res.json({ path: createdPath });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/file', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        parentPath = '',
        name,
        content = '',
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        parentPath?: string;
        name: string;
        content?: string;
      };
      const createdPath = await createFileOnDisk(providerId, accountId, parentPath, name, content);
      res.json({ path: createdPath });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/upload', upload.array('files', 20), async (req, res) => {
    try {
      const providerId = (req.body.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.body.accountId ? String(req.body.accountId) : null;
      const parentPath = normalizeRelPath(String(req.body.parentPath || ''));
      const rootDir = getRootDirForProvider(providerId, accountId);
      const destDir = resolveSafeSubpath(rootDir, parentPath);
      await fsp.mkdir(destDir, { recursive: true });

      const uploadedFiles = (req.files as Express.Multer.File[]) || [];
      if (uploadedFiles.length === 0) {
        return res.status(400).json({ error: 'No files provided for upload.' });
      }

      const saved: string[] = [];
      let totalBytes = 0;
      for (const file of uploadedFiles) {
        const safeName = validateSingleName(file.originalname);
        const destFull = resolveSafeSubpath(destDir, safeName);
        await fsp.writeFile(destFull, file.buffer);
        saved.push(parentPath ? `${parentPath}/${safeName}` : safeName);
        totalBytes += file.size;
      }

      recordOperation(db, {
        id: crypto.randomUUID(),
        type: 'upload',
        title: `Uploaded ${saved.length} file(s) to /${parentPath}`,
        sourcePath: 'Local Browser Upload',
        destinationPath: parentPath || '/',
        status: 'completed',
        progress: 100,
        totalBytes,
        processedBytes: totalBytes,
        createdAt: Date.now(),
        completedAt: Date.now(),
      });

      res.json({ uploaded: saved });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/rename', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        itemPath,
        newName,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        itemPath: string;
        newName: string;
      };
      const nextPath = await renameItemOnDisk(providerId, accountId, itemPath, newName);
      res.json({ path: nextPath });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/transfer', async (req, res) => {
    try {
      const result = await copyOrMoveItems({
        action: req.body.action === 'move' ? 'move' : 'copy',
        sourceProviderId: req.body.sourceProviderId || 'local_internal',
        sourceAccountId: req.body.sourceAccountId ?? null,
        sourcePaths: req.body.sourcePaths || [],
        destProviderId: req.body.destProviderId || 'local_internal',
        destAccountId: req.body.destAccountId ?? null,
        destDirRel: req.body.destDir || '',
        conflictPolicy: req.body.conflictPolicy || 'fail',
      });
      res.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.startsWith('CONFLICT:')) {
        return res.status(409).json({ conflict: true, itemName: msg.slice('CONFLICT:'.length) });
      }
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/files/delete', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        paths = [],
        permanent = false,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        paths: string[];
        permanent?: boolean;
      };
      const result = await moveToRecycleBin(providerId, accountId, paths, permanent);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/files/content', async (req, res) => {
    try {
      const providerId = (req.query.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.query.accountId ? String(req.query.accountId) : null;
      const relPath = normalizeRelPath(String(req.query.path || ''));
      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const stat = await fsp.stat(fullPath);
      if (stat.isDirectory()) {
        return res.status(400).json({ error: 'Cannot open a directory in the text editor.' });
      }
      const MAX_EDITOR_BYTES = 5 * 1024 * 1024;
      if (stat.size > MAX_EDITOR_BYTES) {
        return res.status(413).json({
          error: `File exceeds the 5 MB built-in editor safeguard (${Math.round(
            stat.size / (1024 * 1024)
          )} MB). Download or open externally.`,
        });
      }
      const buf = await fsp.readFile(fullPath);
      const lineEnding = buf.toString('utf8').includes('\r\n') ? 'CRLF' : 'LF';
      res.json({
        path: relPath,
        name: path.basename(fullPath),
        size: stat.size,
        modifiedAt: Math.round(stat.mtimeMs),
        encoding: 'UTF-8',
        lineEnding,
        readOnly: false,
        content: buf.toString('utf8'),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/files/content', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        itemPath,
        content,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        itemPath: string;
        content: string;
      };
      const rootDir = getRootDirForProvider(providerId, accountId);
      const cleanRel = normalizeRelPath(itemPath);
      const fullPath = resolveSafeSubpath(rootDir, cleanRel);
      await fsp.mkdir(path.dirname(fullPath), { recursive: true });
      const tempPath = `${fullPath}.tmp_${Date.now()}`;
      await fsp.writeFile(tempPath, content, 'utf8');
      await fsp.rename(tempPath, fullPath);
      const stat = await fsp.stat(fullPath);
      res.json({ path: cleanRel, size: stat.size, modifiedAt: Math.round(stat.mtimeMs) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/files/binary', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        itemPath,
        base64,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        itemPath: string;
        base64: string;
      };
      if (!itemPath || typeof base64 !== 'string') {
        return res.status(400).json({ error: 'itemPath and base64 payload are required.' });
      }
      const rootDir = getRootDirForProvider(providerId, accountId);
      const cleanRel = normalizeRelPath(itemPath);
      const fullPath = resolveSafeSubpath(rootDir, cleanRel);
      await fsp.mkdir(path.dirname(fullPath), { recursive: true });
      const cleanedBase64 = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
      const buf = Buffer.from(cleanedBase64.replace(/\s+/g, ''), 'base64');
      const tempPath = `${fullPath}.tmp_${Date.now()}`;
      await fsp.writeFile(tempPath, buf);
      await fsp.rename(tempPath, fullPath);
      const stat = await fsp.stat(fullPath);
      res.json({ path: cleanRel, size: stat.size, modifiedAt: Math.round(stat.mtimeMs) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/files/raw', async (req, res) => {
    try {
      const providerId = (req.query.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.query.accountId ? String(req.query.accountId) : null;
      const relPath = normalizeRelPath(String(req.query.path || ''));
      const download = req.query.download === '1';
      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const stat = await fsp.stat(fullPath);
      if (stat.isDirectory()) {
        return res.status(400).json({ error: 'Cannot stream a directory.' });
      }
      const detectedMime = (mime.lookup(fullPath) || 'application/octet-stream').toString();
      res.setHeader('Content-Type', detectedMime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const filename = path.basename(fullPath).replace(/"/g, '');
      res.setHeader(
        'Content-Disposition',
        `${download ? 'attachment' : 'inline'}; filename="${filename}"`
      );
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  const uidNameCache = new Map<number, string>();
  const gidNameCache = new Map<number, string>();
  try {
    if (fs.existsSync('/etc/passwd')) {
      for (const line of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) {
        const parts = line.split(':');
        if (parts.length >= 3 && parts[0]) {
          const id = Number(parts[2]);
          if (Number.isFinite(id)) uidNameCache.set(id, parts[0]);
        }
      }
    }
    if (fs.existsSync('/etc/group')) {
      for (const line of fs.readFileSync('/etc/group', 'utf8').split('\n')) {
        const parts = line.split(':');
        if (parts.length >= 3 && parts[0]) {
          const id = Number(parts[2]);
          if (Number.isFinite(id)) gidNameCache.set(id, parts[0]);
        }
      }
    }
  } catch {
    // Ignore non-POSIX hosts
  }

  async function walkRecursiveStats(
    dirPath: string,
    acc: { size: number; fileCount: number; folderCount: number; visited: number },
    depth = 0
  ): Promise<void> {
    if (depth > 20 || acc.visited > 20000) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (acc.visited > 20000) break;
      acc.visited++;
      const childPath = path.join(dirPath, ent.name);
      if (ent.isDirectory()) {
        acc.folderCount++;
        await walkRecursiveStats(childPath, acc, depth + 1);
      } else {
        acc.fileCount++;
        try {
          const st = await fsp.lstat(childPath);
          acc.size += st.size;
        } catch {
          // Ignore transient unreadable entries
        }
      }
    }
  }

  async function walkRecursiveApply(
    dirPath: string,
    applyToSubFiles: boolean,
    applyToSubFolders: boolean,
    fn: (entryPath: string, isDir: boolean) => Promise<void>,
    acc: { count: number; visited: number },
    depth = 0
  ): Promise<void> {
    if (depth > 20 || acc.visited > 20000) return;
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (acc.visited > 20000) break;
      acc.visited++;
      const childPath = path.join(dirPath, ent.name);
      if (ent.isDirectory()) {
        if (applyToSubFolders) {
          await fn(childPath, true);
          acc.count++;
        }
        if (applyToSubFiles || applyToSubFolders) {
          await walkRecursiveApply(
            childPath,
            applyToSubFiles,
            applyToSubFolders,
            fn,
            acc,
            depth + 1
          );
        }
      } else if (applyToSubFiles) {
        await fn(childPath, false);
        acc.count++;
      }
    }
  }

  function formatModeSymbolicServer(modeBits: number, isDirectory: boolean): string {
    const r = (b: number) => (modeBits & b ? 'r' : '-');
    const w = (b: number) => (modeBits & b ? 'w' : '-');
    const ox = modeBits & 0o4000 ? (modeBits & 0o100 ? 's' : 'S') : modeBits & 0o100 ? 'x' : '-';
    const gx = modeBits & 0o2000 ? (modeBits & 0o010 ? 's' : 'S') : modeBits & 0o010 ? 'x' : '-';
    const tx = modeBits & 0o1000 ? (modeBits & 0o001 ? 't' : 'T') : modeBits & 0o001 ? 'x' : '-';
    return `${isDirectory ? 'd' : '-'}${r(0o400)}${w(0o200)}${ox}${r(0o040)}${w(0o020)}${gx}${r(0o004)}${w(0o002)}${tx}`;
  }

  app.get('/api/files/properties', async (req, res) => {
    try {
      const providerId = (req.query.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.query.accountId ? String(req.query.accountId) : null;
      const relPath = normalizeRelPath(String(req.query.path || ''));
      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const stat = await fsp.stat(fullPath);
      const isDirectory = stat.isDirectory();
      const sha256 = isDirectory ? null : await hashFileSha256(fullPath);

      let totalSize = stat.size;
      let fileCount = 0;
      let folderCount = 0;
      if (isDirectory) {
        const acc = { size: 0, fileCount: 0, folderCount: 0, visited: 0 };
        await walkRecursiveStats(fullPath, acc);
        totalSize = acc.size;
        fileCount = acc.fileCount;
        folderCount = acc.folderCount;
      }

      const modeBits = stat.mode & 0o7777;
      const permissions = modeBits.toString(8).padStart(4, '0');
      const parentRel = relPath.includes('/')
        ? relPath.slice(0, relPath.lastIndexOf('/'))
        : '';
      const parentPath = parentRel ? `/Internal Storage/${parentRel}/` : '/Internal Storage/';

      res.json({
        name: path.basename(fullPath),
        path: relPath,
        parentPath,
        storageProviderId: providerId,
        isDirectory,
        size: totalSize,
        modifiedAt: Math.round(stat.mtimeMs),
        createdAt: Math.round(stat.birthtimeMs || stat.ctimeMs),
        mimeType: isDirectory
          ? 'inode/directory'
          : (mime.lookup(fullPath) || 'application/octet-stream').toString(),
        sha256,
        permissions,
        symbolicMode: formatModeSymbolicServer(modeBits, isDirectory),
        ownerUid: stat.uid,
        ownerName: uidNameCache.get(stat.uid) || String(stat.uid),
        groupGid: stat.gid,
        groupName: gidNameCache.get(stat.gid) || String(stat.gid),
        fileCount,
        folderCount,
      });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/modify-time', async (req, res) => {
    try {
      const providerId = (req.body.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.body.accountId ? String(req.body.accountId) : null;
      const relPath = normalizeRelPath(String(req.body.path || ''));
      const modifiedAt = Number(req.body.modifiedAt);
      const applyToSubFiles = Boolean(req.body.applyToSubFiles);
      const applyToSubFolders = Boolean(req.body.applyToSubFolders);

      if (!Number.isFinite(modifiedAt) || modifiedAt <= 0) {
        return res.status(400).json({ error: 'Invalid modification timestamp.' });
      }

      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const st = await fsp.stat(fullPath);
      const targetDate = new Date(modifiedAt);
      await fsp.utimes(fullPath, targetDate, targetDate);

      const acc = { count: 1, visited: 0 };
      if (st.isDirectory() && (applyToSubFiles || applyToSubFolders)) {
        await walkRecursiveApply(
          fullPath,
          applyToSubFiles,
          applyToSubFolders,
          async (entryPath) => {
            await fsp.utimes(entryPath, targetDate, targetDate);
          },
          acc
        );
      }

      res.json({ ok: true, updatedCount: acc.count, modifiedAt: Math.round(modifiedAt) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/permissions', async (req, res) => {
    try {
      const providerId = (req.body.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.body.accountId ? String(req.body.accountId) : null;
      const relPath = normalizeRelPath(String(req.body.path || ''));
      const modeOctal = String(req.body.modeOctal || '').trim();
      const applyToSubFiles = Boolean(req.body.applyToSubFiles);
      const applyToSubFolders = Boolean(req.body.applyToSubFolders);

      if (!/^[0-7]{3,4}$/.test(modeOctal)) {
        return res.status(400).json({ error: 'Invalid octal permission mode (expected 3 or 4 octal digits).' });
      }
      const modeNum = parseInt(modeOctal, 8) & 0o7777;

      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const st = await fsp.stat(fullPath);
      await fsp.chmod(fullPath, modeNum);

      const acc = { count: 1, visited: 0 };
      if (st.isDirectory() && (applyToSubFiles || applyToSubFolders)) {
        await walkRecursiveApply(
          fullPath,
          applyToSubFiles,
          applyToSubFolders,
          async (entryPath) => {
            await fsp.chmod(entryPath, modeNum);
          },
          acc
        );
      }

      res.json({
        ok: true,
        updatedCount: acc.count,
        permissions: modeNum.toString(8).padStart(4, '0'),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/owner', async (req, res) => {
    try {
      const providerId = (req.body.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.body.accountId ? String(req.body.accountId) : null;
      const relPath = normalizeRelPath(String(req.body.path || ''));
      const uid = Number(req.body.uid);
      const gid = Number(req.body.gid);
      const applyToSubFiles = Boolean(req.body.applyToSubFiles);
      const applyToSubFolders = Boolean(req.body.applyToSubFolders);

      if (!Number.isInteger(uid) || uid < 0 || !Number.isInteger(gid) || gid < 0) {
        return res.status(400).json({ error: 'Invalid owner UID or group GID.' });
      }

      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const st = await fsp.stat(fullPath);
      await fsp.chown(fullPath, uid, gid);

      const acc = { count: 1, visited: 0 };
      if (st.isDirectory() && (applyToSubFiles || applyToSubFolders)) {
        await walkRecursiveApply(
          fullPath,
          applyToSubFiles,
          applyToSubFolders,
          async (entryPath) => {
            await fsp.chown(entryPath, uid, gid);
          },
          acc
        );
      }

      res.json({ ok: true, updatedCount: acc.count, uid, gid });
    } catch (err) {
      res.status(400).json({
        error:
          (err as NodeJS.ErrnoException)?.code === 'EPERM'
            ? 'Changing owner/group requires elevated root permissions on this host.'
            : (err as Error).message,
      });
    }
  });

  app.get('/api/search', async (req, res) => {
    try {
      const results = await searchFiles({
        providerId: (req.query.providerId as StorageProviderId) || 'local_internal',
        accountId: req.query.accountId ? String(req.query.accountId) : null,
        baseRelPath: String(req.query.basePath || ''),
        query: String(req.query.q || ''),
        category: req.query.category ? String(req.query.category) : undefined,
        minSize: req.query.minSize ? Number(req.query.minSize) : undefined,
        maxSize: req.query.maxSize ? Number(req.query.maxSize) : undefined,
        showHidden: req.query.showHidden === 'true',
      });
      res.json({ results });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  /* ==================== Manual Ordering, Groups & Folder Config ==================== */

  app.put('/api/manual-order', (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        parentFolderId = '',
        orderedItems = [],
      } = req.body as {
        providerId: StorageProviderId;
        accountId: string | null;
        parentFolderId: string;
        orderedItems: Array<{ childItemId: string; orderIndex: number; groupId?: string | null }>;
      };
      saveManualOrderForFolder(
        db,
        providerId,
        accountId,
        normalizeRelPath(parentFolderId),
        orderedItems
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/folder-config', (req, res) => {
    try {
      const { providerId = 'local_internal', accountId = null, parentFolderId = '', config } =
        req.body as {
          providerId: StorageProviderId;
          accountId: string | null;
          parentFolderId: string;
          config: FolderViewConfig;
        };
      const scopeKey = `${providerId}:${accountId ?? ''}:${normalizeRelPath(parentFolderId)}`;
      saveFolderViewConfig(db, scopeKey, config);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/custom-groups', (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        parentFolderId = '',
        name,
        color = '#3b82f6',
      } = req.body as {
        providerId: StorageProviderId;
        accountId: string | null;
        parentFolderId: string;
        name: string;
        color?: string;
      };
      if (!name?.trim()) return res.status(400).json({ error: 'Group name is required.' });
      const group = createCustomGroup(
        db,
        providerId,
        accountId,
        normalizeRelPath(parentFolderId),
        name.trim(),
        color
      );
      res.json({ group });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/custom-groups/:id', (req, res) => {
    try {
      deleteCustomGroup(db, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/custom-groups/assign', (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        parentFolderId = '',
        childItemId,
        groupId,
      } = req.body as {
        providerId: StorageProviderId;
        accountId: string | null;
        parentFolderId: string;
        childItemId: string;
        groupId: string | null;
      };
      assignItemToCustomGroup(
        db,
        providerId,
        accountId,
        normalizeRelPath(parentFolderId),
        childItemId,
        groupId
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  /* ==================== Archive Engine ==================== */

  app.get('/api/archives/list', async (req, res) => {
    try {
      const providerId = (req.query.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.query.accountId ? String(req.query.accountId) : null;
      const relPath = normalizeRelPath(String(req.query.path || ''));
      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const info = await listArchiveEntries(fullPath);
      res.json(info);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/archives/create', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        sourcePaths = [],
        destDir = '',
        archiveName,
        format = 'zip',
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        sourcePaths: string[];
        destDir: string;
        archiveName: string;
        format: SupportedArchiveFormat;
      };
      const safeName = validateSingleName(archiveName);
      const rootDir = getRootDirForProvider(providerId, accountId);
      const srcFulls = sourcePaths.map((p) => resolveSafeSubpath(rootDir, normalizeRelPath(p)));
      const cleanDest = normalizeRelPath(destDir);
      const finalName =
        format === 'zip' && !safeName.endsWith('.zip')
          ? `${safeName}.zip`
          : format === 'tar' && !safeName.endsWith('.tar')
          ? `${safeName}.tar`
          : format === 'tar.gz' && !safeName.endsWith('.tar.gz') && !safeName.endsWith('.tgz')
          ? `${safeName}.tar.gz`
          : safeName;
      const destRel = cleanDest ? `${cleanDest}/${finalName}` : finalName;
      const destFull = resolveSafeSubpath(rootDir, destRel);

      const result = await createArchive(srcFulls, destFull, format);
      recordOperation(db, {
        id: crypto.randomUUID(),
        type: 'compress',
        title: `Created archive ${finalName} (${format.toUpperCase()})`,
        sourcePath: sourcePaths.join(', '),
        destinationPath: destRel,
        status: 'completed',
        progress: 100,
        totalBytes: result.sizeBytes,
        processedBytes: result.sizeBytes,
        createdAt: Date.now(),
        completedAt: Date.now(),
      });
      res.json({ path: destRel, ...result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/archives/extract', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        archivePath,
        destDir = '',
        selectedEntries,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        archivePath: string;
        destDir: string;
        selectedEntries?: string[];
      };
      const rootDir = getRootDirForProvider(providerId, accountId);
      const archiveFull = resolveSafeSubpath(rootDir, normalizeRelPath(archivePath));
      const destFull = resolveSafeSubpath(rootDir, normalizeRelPath(destDir));
      const result = await extractArchive(archiveFull, destFull, selectedEntries);

      recordOperation(db, {
        id: crypto.randomUUID(),
        type: 'extract',
        title: `Extracted ${path.basename(archiveFull)} (${result.extractedCount} files)`,
        sourcePath: archivePath,
        destinationPath: normalizeRelPath(destDir) || '/',
        status: 'completed',
        progress: 100,
        totalBytes: result.extractedBytes,
        processedBytes: result.extractedBytes,
        createdAt: Date.now(),
        completedAt: Date.now(),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/archives/test', async (req, res) => {
    try {
      const { providerId = 'local_internal', accountId = null, archivePath } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        archivePath: string;
      };
      const rootDir = getRootDirForProvider(providerId, accountId);
      const archiveFull = resolveSafeSubpath(rootDir, normalizeRelPath(archivePath));
      const report = await testArchiveIntegrity(archiveFull);
      res.json(report);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/archives/modify', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        archivePath,
        action,
        entryPath,
        newName,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        archivePath: string;
        action: 'rename' | 'remove';
        entryPath: string;
        newName?: string;
      };
      const rootDir = getRootDirForProvider(providerId, accountId);
      const archiveFull = resolveSafeSubpath(rootDir, normalizeRelPath(archivePath));
      await modifyZipEntry(archiveFull, action, entryPath, newName);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  /* ==================== Recycle Bin ==================== */

  app.get('/api/recycle-bin', (_req, res) => {
    const entries = listRecycleBin(db);
    const totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
    res.json({ entries, totalBytes });
  });

  app.post('/api/recycle-bin/restore', async (req, res) => {
    try {
      const { ids = [], conflictPolicy = 'rename' } = req.body as {
        ids: string[];
        conflictPolicy?: 'rename' | 'replace' | 'skip';
      };
      const result = await restoreFromRecycleBin(ids, conflictPolicy);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/recycle-bin/delete', async (req, res) => {
    try {
      const { ids = [] } = req.body as { ids: string[] };
      const removed = await permanentlyDeleteRecycleEntries(ids);
      res.json({ removed });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/recycle-bin/empty', async (_req, res) => {
    try {
      const allIds = listRecycleBin(db).map((e) => e.id);
      const removed = await permanentlyDeleteRecycleEntries(allIds);
      res.json({ removed });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  /* ==================== Duplicates, Comparison & Storage Analyzer ==================== */

  app.post('/api/duplicates/scan', async (req, res) => {
    try {
      const result = await scanForDuplicates({
        scopeRelPath: req.body.scopePath || '',
        excludeExtensions: req.body.excludeExtensions || [],
        excludeFolders: req.body.excludeFolders || [],
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/compare', async (req, res) => {
    try {
      const {
        leftProviderId = 'local_internal',
        leftAccountId = null,
        leftPath,
        rightProviderId = 'local_internal',
        rightAccountId = null,
        rightPath,
      } = req.body as {
        leftProviderId?: StorageProviderId;
        leftAccountId?: string | null;
        leftPath: string;
        rightProviderId?: StorageProviderId;
        rightAccountId?: string | null;
        rightPath: string;
      };
      const result = await compareTwoFiles(
        leftProviderId,
        leftAccountId,
        leftPath,
        rightProviderId,
        rightAccountId,
        rightPath
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/storage-analysis', async (_req, res) => {
    try {
      const report = await analyzeStorage();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  /* ==================== Bookmarks & Favorites ==================== */

  app.get('/api/bookmarks', (_req, res) => {
    res.json({ bookmarks: listBookmarks(db) });
  });

  app.post('/api/bookmarks', (req, res) => {
    try {
      const bookmark = addBookmark(db, {
        label: String(req.body.label || 'Folder'),
        storageProviderId: req.body.storageProviderId || 'local_internal',
        accountId: req.body.accountId ?? null,
        targetPath: normalizeRelPath(String(req.body.targetPath || '')),
      });
      res.json({ bookmark });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/bookmarks/reorder', (req, res) => {
    try {
      reorderBookmarks(db, req.body.orderedIds || []);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/bookmarks/:id', (req, res) => {
    try {
      renameBookmark(db, req.params.id, String(req.body.label || '').trim());
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/bookmarks/:id', (req, res) => {
    deleteBookmark(db, req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/favorites', (_req, res) => {
    res.json({ favorites: listFavorites(db) });
  });

  app.post('/api/favorites/toggle', (req, res) => {
    try {
      const result = toggleFavorite(db, {
        storageProviderId: req.body.storageProviderId || 'local_internal',
        accountId: req.body.accountId ?? null,
        itemPath: normalizeRelPath(String(req.body.itemPath || '')),
        itemName: String(req.body.itemName || ''),
        isDirectory: Boolean(req.body.isDirectory),
        mimeType: String(req.body.mimeType || 'application/octet-stream'),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  /* ==================== App Associations (Spec §46) ==================== */

  app.get('/api/app-associations', (_req, res) => {
    res.json({ associations: listAppAssociations(db) });
  });

  app.put('/api/app-associations', (req, res) => {
    try {
      const record = upsertAppAssociation(db, {
        fileTypeKey: String(req.body.fileTypeKey),
        extension: String(req.body.extension || ''),
        mimeType: String(req.body.mimeType || 'application/octet-stream'),
        handlerId: req.body.handlerId ?? null,
        handlerLabel: req.body.handlerLabel ?? null,
        mode: req.body.mode,
      });
      res.json({ association: record });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/app-associations/:id', (req, res) => {
    deleteAppAssociation(db, req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/app-associations/reset-all', (_req, res) => {
    resetAllAppAssociations(db);
    res.json({ ok: true });
  });

  /* ==================== Cloud, Sync, Offline Cache & Backups ==================== */

  app.get('/api/cloud/catalog', (_req, res) => {
    res.json({ providers: CLOUD_PROVIDER_CATALOG });
  });

  app.get('/api/cloud/accounts', (_req, res) => {
    res.json({ accounts: listCloudAccounts(db) });
  });

  app.post('/api/cloud/accounts', async (req, res) => {
    try {
      const account = await configureCloudAccount(req.body);
      res.json({ account });
    } catch (err) {
      res.status(400).json({ error: redactSensitiveForLogs((err as Error).message) });
    }
  });

  app.post('/api/cloud/accounts/:id/default', (req, res) => {
    const account = listCloudAccounts(db).find((a) => a.id === req.params.id);
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    saveCloudAccount(db, { ...account, isDefaultUpload: true });
    res.json({ ok: true });
  });

  app.delete('/api/cloud/accounts/:id', (req, res) => {
    deleteCloudAccount(db, req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/sync/pairs', (_req, res) => {
    res.json({ pairs: listSyncPairs(db), history: listSyncHistory(db) });
  });

  app.post('/api/sync/pairs', (req, res) => {
    try {
      const pair: SyncPair = {
        id: crypto.randomUUID(),
        name: String(req.body.name || 'Folder Sync').trim(),
        localPath: normalizeRelPath(String(req.body.localPath || '')),
        remoteProviderId: req.body.remoteProviderId,
        remoteAccountId: String(req.body.remoteAccountId),
        remotePath: normalizeRelPath(String(req.body.remotePath || '')),
        direction: req.body.direction || 'two_way',
        conflictPolicy: req.body.conflictPolicy || 'review',
        scheduleMinutes: Number(req.body.scheduleMinutes || 0),
        paused: false,
        lastRunAt: null,
        lastStatus: 'Not yet run',
        createdAt: Date.now(),
      };
      saveSyncPair(db, pair);
      res.json({ pair });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/sync/pairs/:id/pause', (req, res) => {
    const pair = listSyncPairs(db).find((p) => p.id === req.params.id);
    if (!pair) return res.status(404).json({ error: 'Sync pair not found.' });
    const updated = { ...pair, paused: Boolean(req.body.paused) };
    saveSyncPair(db, updated);
    res.json({ pair: updated });
  });

  app.post('/api/sync/pairs/:id/run', async (req, res) => {
    try {
      const result = await runSyncPair(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/sync/pairs/:id', (req, res) => {
    deleteSyncPair(db, req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/offline-cache', (_req, res) => {
    const entries = listOfflineCache(db);
    res.json({ entries, totalBytes: entries.reduce((s, e) => s + e.size, 0) });
  });

  app.post('/api/offline-cache/pin', async (req, res) => {
    try {
      const resPin = await cacheRemoteFileOffline(
        req.body.providerId,
        req.body.accountId,
        req.body.remotePath
      );
      res.json(resPin);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/offline-cache/clear', async (_req, res) => {
    await clearOfflineCache();
    res.json({ ok: true });
  });

  app.get('/api/backups', (_req, res) => {
    res.json({ backups: listBackupHistory(db) });
  });

  app.post('/api/backups', async (req, res) => {
    try {
      const backup = await createVersionedBackup({
        includeSettings: Boolean(req.body.includeSettings),
        includeBookmarksFavorites: Boolean(req.body.includeBookmarksFavorites),
        includeManualOrder: Boolean(req.body.includeManualOrder),
        includeAppAssociations: Boolean(req.body.includeAppAssociations),
        includeSyncConfig: Boolean(req.body.includeSyncConfig),
        destinationLabel: req.body.destinationLabel,
      });
      res.json({ backup });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/backups/:id/restore', async (req, res) => {
    try {
      const result = await verifyAndRestoreBackup(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/backups/:id', async (req, res) => {
    await deleteBackup(req.params.id);
    res.json({ ok: true });
  });

  /* ==================== Operations, Preferences, Exclusions & Root ==================== */

  app.get('/api/operations', (_req, res) => {
    res.json({ operations: listOperations(db, 100) });
  });

  app.get('/api/preferences', (_req, res) => {
    res.json({ preferences: getUserPreferences(db) });
  });

  app.put('/api/preferences', (req, res) => {
    const prefs = updateUserPreferences(db, req.body);
    res.json({ preferences: prefs });
  });

  app.get('/api/excluded-folders', (_req, res) => {
    res.json({ folders: listExcludedFolders(db) });
  });

  app.post('/api/excluded-folders', (req, res) => {
    const folder = normalizeRelPath(String(req.body.path || ''));
    if (!folder) return res.status(400).json({ error: 'Folder path is required.' });
    addExcludedFolder(db, folder);
    res.json({ folders: listExcludedFolders(db) });
  });

  app.delete('/api/excluded-folders', (req, res) => {
    removeExcludedFolder(db, normalizeRelPath(String(req.query.path || '')));
    res.json({ folders: listExcludedFolders(db) });
  });

  app.get('/api/root-status', (_req, res) => {
    const prefs = getUserPreferences(db);
    res.json({
      available: false,
      enabledByUser: prefs.rootModeEnabled,
      reason:
        'Root (su) authorization is isolated and unavailable in this non-rooted web runtime. Ordinary file management continues in normal mode.',
    });
  });

  // Fallback for Vite dev / production static serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Silence unused default preferences import warning
  void DEFAULT_PREFERENCES;

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nexus File Manager running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
