import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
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
  INTERNAL_ROOT,
  listLocalDirectory,
  moveToRecycleBin,
  normalizeRelPath,
  permanentlyDeleteRecycleEntries,
  renameItemOnDisk,
  restoreFromRecycleBin,
  safeSaveFileOnDisk,
  scanForDuplicates,
  searchFiles,
} from './server/lib/storageService';
import {
  ARCHIVE_FORMAT_CAPABILITIES,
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
  createWebDavFolder,
  deleteBackup,
  deleteWebDavItem,
  downloadWebDavFile,
  listWebDavDirectory,
  moveWebDavItem,
  runSyncPair,
  uploadWebDavFile,
  verifyAndRestoreBackup,
} from './server/lib/cloudAndBackupService';
import {
  buildContentDisposition,
  redactSensitiveForLogs,
  resolveSafeSubpath,
  validateSingleName,
} from './server/lib/security';
import {
  clearSessionCookie,
  createRateLimiter,
  isAdminPasscodeConfigured,
  issueSessionToken,
  requireAdmin,
  requireAuth,
  revokeSessionToken,
  setSessionCookie,
  verifyAdminPasscode,
  verifyFirebaseIdToken,
} from './server/lib/authMiddleware';

const PORT = Number(process.env.PORT) || 3000;
const APP_VERSION = '1.4.0';

const UPLOAD_MAX_FILE_BYTES = Number(process.env.UPLOAD_MAX_FILE_BYTES) || 50 * 1024 * 1024; // 50 MB
const UPLOAD_MAX_TOTAL_BYTES = Number(process.env.UPLOAD_MAX_TOTAL_BYTES) || 150 * 1024 * 1024; // 150 MB
const UPLOAD_MAX_FILES = Number(process.env.UPLOAD_MAX_FILES) || 20;
const STORAGE_QUOTA_BYTES = Number(process.env.STORAGE_QUOTA_BYTES) || 2 * 1024 * 1024 * 1024; // 2 GB

const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), 'zmanager_uploads');
const activeOperationControllers = new Map<string, AbortController>();

function safeError(err: unknown): string {
  return redactSensitiveForLogs(err instanceof Error ? err.message : String(err));
}

async function computeDirectoryBytes(dirPath: string): Promise<number> {
  let total = 0;
  let visited = 0;
  async function walk(cur: string, depth: number) {
    if (depth > 20 || visited > 25000) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (visited > 25000) break;
      visited++;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        await walk(full, depth + 1);
      } else if (ent.isFile()) {
        const st = await fsp.lstat(full).catch(() => null);
        if (st) total += st.size;
      }
    }
  }
  await walk(dirPath, 0);
  return total;
}

async function moveTempFileToDest(tempPath: string, destPath: string): Promise<void> {
  try {
    await fsp.rename(tempPath, destPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EXDEV') {
      await fsp.copyFile(tempPath, destPath);
      await fsp.unlink(tempPath).catch(() => {});
    } else {
      throw err;
    }
  }
}

export async function createApp(options?: { skipVite?: boolean }): Promise<express.Express> {
  await ensureStorageInitialized();
  await fsp.mkdir(TEMP_UPLOAD_DIR, { recursive: true });
  const db = getDb();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50mb' }));

  const isProduction = process.env.NODE_ENV === 'production';
  const configuredOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  // Keep development and production CORS policies cleanly separated
  const defaultAllowedOrigins = new Set(
    isProduction
      ? ['https://localhost', 'capacitor://localhost', ...configuredOrigins]
      : [
          'https://localhost',
          'http://localhost',
          'capacitor://localhost',
          'http://localhost:3000',
          'http://127.0.0.1:3000',
          'http://localhost:5173',
          'http://127.0.0.1:5173',
          ...configuredOrigins,
        ]
  );

  // Security headers + CORS for /api
  app.use('/api', (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');

    const origin = req.headers.origin;
    if (origin && defaultAllowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-ZManager-Client');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // Rate limiters
  const authRateLimiter = createRateLimiter({ bucket: 'auth', windowMs: 60_000, maxRequests: 30 });
  const generalRateLimiter = createRateLimiter({ bucket: 'api', windowMs: 60_000, maxRequests: 600 });
  const uploadRateLimiter = createRateLimiter({ bucket: 'upload', windowMs: 60_000, maxRequests: 30 });
  const archiveRateLimiter = createRateLimiter({ bucket: 'archive', windowMs: 60_000, maxRequests: 25 });
  const scanRateLimiter = createRateLimiter({ bucket: 'scan', windowMs: 60_000, maxRequests: 20 });

  /* ==================== Public Health & Authentication Routes ==================== */

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: APP_VERSION });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      authRequired: true,
      adminPasscodeRequired: isAdminPasscodeConfigured(),
      version: APP_VERSION,
    });
  });

  app.post('/api/auth/session', authRateLimiter, async (req, res) => {
    try {
      const { firebaseIdToken, passcode, requestedRole } = (req.body || {}) as {
        firebaseIdToken?: string;
        passcode?: string;
        requestedRole?: 'user' | 'admin';
      };

      const hasWebClientHeader = req.headers['x-zmanager-client'] === 'web-app';
      const passcodeRequired = isAdminPasscodeConfigured();

      if (typeof firebaseIdToken === 'string' && firebaseIdToken.trim()) {
        const fbPrincipal = await verifyFirebaseIdToken(firebaseIdToken.trim());
        if (!fbPrincipal) {
          return res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
        }
        let role = fbPrincipal.role;
        if (passcodeRequired && typeof passcode === 'string' && passcode.trim()) {
          if (!verifyAdminPasscode(passcode.trim())) {
            return res.status(401).json({ error: 'Invalid administrator passcode.' });
          }
          role = 'admin';
        }
        if (requestedRole === 'user') {
          role = 'user';
        }
        const issued = issueSessionToken(fbPrincipal.sub, role, { email: fbPrincipal.email });
        setSessionCookie(res, issued.token);
        return res.json({
          token: issued.token,
          role,
          sub: fbPrincipal.sub,
          email: fbPrincipal.email ?? null,
          expiresAt: issued.expiresAt,
        });
      }

      if (typeof passcode === 'string' && passcode.trim()) {
        if (!passcodeRequired) {
          return res.status(400).json({ error: 'ADMIN_PASSCODE is not configured on this server.' });
        }
        if (!verifyAdminPasscode(passcode.trim())) {
          return res.status(401).json({ error: 'Invalid administrator passcode.' });
        }
        const issued = issueSessionToken('local_admin', 'admin');
        setSessionCookie(res, issued.token);
        return res.json({
          token: issued.token,
          role: 'admin',
          sub: 'local_admin',
          expiresAt: issued.expiresAt,
        });
      }

      if (!hasWebClientHeader) {
        return res.status(401).json({
          error: 'Authentication credentials or trusted client handshake required.',
        });
      }

      if (passcodeRequired) {
        if (requestedRole === 'admin') {
          return res.status(403).json({
            error: 'Administrator passcode required to elevate session to admin role.',
          });
        }
        const issued = issueSessionToken('workspace_user', 'user');
        setSessionCookie(res, issued.token);
        return res.json({
          token: issued.token,
          role: 'user',
          sub: 'workspace_user',
          expiresAt: issued.expiresAt,
        });
      }

      // Single-user local workspace / preview mode without ADMIN_PASSCODE
      const allowAutoAdmin =
        process.env.NODE_ENV !== 'production' || process.env.API_ALLOW_AUTO_ADMIN === 'true';
      const role =
        requestedRole === 'user' ? 'user' : allowAutoAdmin ? 'admin' : 'user';
      const issued = issueSessionToken(role === 'admin' ? 'workspace_owner' : 'workspace_user', role);
      setSessionCookie(res, issued.token);
      return res.json({
        token: issued.token,
        role,
        sub: role === 'admin' ? 'workspace_owner' : 'workspace_user',
        expiresAt: issued.expiresAt,
      });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      revokeSessionToken(authHeader.slice('Bearer '.length).trim());
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // All remaining /api routes strictly require authentication & rate limiting
  app.use('/api', generalRateLimiter, requireAuth);

  // Streaming disk-backed upload handler (never buffers large uploads in RAM)
  const uploadStorage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdir(TEMP_UPLOAD_DIR, { recursive: true }, (err) => cb(err, TEMP_UPLOAD_DIR));
    },
    filename: (_req, _file, cb) => {
      cb(null, `upload_${Date.now()}_${crypto.randomUUID()}`);
    },
  });

  const upload = multer({
    storage: uploadStorage,
    limits: {
      fileSize: UPLOAD_MAX_FILE_BYTES,
      files: UPLOAD_MAX_FILES,
    },
  });

  function cleanupMulterTempFiles(files: Express.Multer.File[] | undefined): Promise<void[]> {
    if (!files || files.length === 0) return Promise.resolve([]);
    return Promise.all(
      files.map((f) => (f.path ? fsp.unlink(f.path).catch(() => {}) : Promise.resolve()))
    );
  }

  function findWebDavAccount(accountId: string | null) {
    if (!accountId) return null;
    return listCloudAccounts(db).find(
      (a) => a.id === accountId && a.providerId === 'cloud_webdav'
    ) ?? null;
  }

  /* ==================== Overview & Locations ==================== */

  app.get('/api/overview', async (_req, res) => {
    try {
      const prefs = getUserPreferences(db);
      const [locations, rawRecent, analysis] = await Promise.all([
        getStorageLocations(),
        getRecentFiles(20),
        analyzeStorage(),
      ]);
      const clearedAt = Number(prefs.recentClearedAt || 0);
      const recentFiles = clearedAt > 0
        ? rawRecent.filter((f) => f.modifiedAt > clearedAt).slice(0, 12)
        : rawRecent.slice(0, 12);

      res.json({
        locations,
        recentFiles,
        favorites: listFavorites(db),
        bookmarks: listBookmarks(db),
        cloudAccounts: listCloudAccounts(db),
        operations: listOperations(db, 20),
        recycleBinCount: listRecycleBin(db).length,
        preferences: prefs,
        analysis,
      });
    } catch (err) {
      res.status(500).json({ error: safeError(err) });
    }
  });

  app.post('/api/recent/clear', (_req, res) => {
    try {
      const prefs = updateUserPreferences(db, { recentClearedAt: Date.now() });
      res.json({ ok: true, recentClearedAt: prefs.recentClearedAt });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.get('/api/locations', async (_req, res) => {
    try {
      const locations = await getStorageLocations();
      res.json({ locations });
    } catch (err) {
      res.status(500).json({ error: safeError(err) });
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
        const account = findWebDavAccount(accountId);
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
      res.status(400).json({ error: safeError(err) });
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
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Folder name is required.' });
      }
      if (providerId === 'cloud_webdav') {
        const account = findWebDavAccount(accountId);
        if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
        const createdPath = await createWebDavFolder(account, parentPath, name);
        return res.json({ path: createdPath });
      }
      const createdPath = await createFolderOnDisk(providerId, accountId, parentPath, name);
      res.json({ path: createdPath });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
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
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'File name is required.' });
      }
      if (providerId === 'cloud_webdav') {
        const account = findWebDavAccount(accountId);
        if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
        const createdPath = await uploadWebDavFile(
          account,
          parentPath,
          name,
          typeof content === 'string' ? content : '',
          (mime.lookup(name) || 'text/plain; charset=utf-8').toString()
        );
        return res.json({ path: createdPath });
      }
      const createdPath = await createFileOnDisk(providerId, accountId, parentPath, name, content);
      res.json({ path: createdPath });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/files/upload', uploadRateLimiter, (req, res) => {
    upload.array('files', UPLOAD_MAX_FILES)(req, res, async (multerErr) => {
      const uploadedFiles = (req.files as Express.Multer.File[]) || [];
      if (multerErr) {
        await cleanupMulterTempFiles(uploadedFiles);
        const status =
          multerErr instanceof multer.MulterError && multerErr.code === 'LIMIT_FILE_SIZE'
            ? 413
            : 400;
        return res.status(status).json({ error: safeError(multerErr) });
      }

      try {
        const providerId = (req.body.providerId as StorageProviderId) || 'local_internal';
        const accountId = req.body.accountId ? String(req.body.accountId) : null;
        const parentPath = normalizeRelPath(String(req.body.parentPath || ''));

        if (uploadedFiles.length === 0) {
          return res.status(400).json({ error: 'No files provided for upload.' });
        }

        const totalIncomingBytes = uploadedFiles.reduce((sum, f) => sum + (f.size || 0), 0);
        if (totalIncomingBytes > UPLOAD_MAX_TOTAL_BYTES) {
          return res.status(413).json({
            error: `Total upload size exceeds limit (${Math.round(
              UPLOAD_MAX_TOTAL_BYTES / (1024 * 1024)
            )} MB per request).`,
          });
        }

        if (providerId === 'cloud_webdav') {
          const account = findWebDavAccount(accountId);
          if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
          const saved: string[] = [];
          for (const file of uploadedFiles) {
            const safeName = validateSingleName(file.originalname);
            const buf = await fsp.readFile(file.path);
            const rel = await uploadWebDavFile(
              account,
              parentPath,
              safeName,
              buf,
              file.mimetype || (mime.lookup(safeName) || 'application/octet-stream').toString()
            );
            saved.push(rel);
          }
          return res.json({ uploaded: saved });
        }

        // Enforce workspace storage quota before moving files into storage
        const usedBytes = await computeDirectoryBytes(INTERNAL_ROOT);
        if (usedBytes + totalIncomingBytes > STORAGE_QUOTA_BYTES) {
          return res.status(507).json({
            error: `Upload rejected: workspace storage quota (${Math.round(
              STORAGE_QUOTA_BYTES / (1024 * 1024)
            )} MB) would be exceeded.`,
          });
        }

        const rootDir = getRootDirForProvider(providerId, accountId);
        const destDir = resolveSafeSubpath(rootDir, parentPath);
        await fsp.mkdir(destDir, { recursive: true });

        const saved: string[] = [];
        for (const file of uploadedFiles) {
          const safeName = validateSingleName(file.originalname);
          let finalName = safeName;
          let destFull = resolveSafeSubpath(destDir, finalName);
          if (fs.existsSync(destFull)) {
            const lower = safeName.toLowerCase();
            const doubleExt = ['.tar.gz', '.tar.bz2', '.tar.xz'].find((e) => lower.endsWith(e));
            const ext = doubleExt || path.extname(safeName);
            const base = ext ? safeName.slice(0, safeName.length - ext.length) : safeName;
            let counter = 1;
            while (fs.existsSync(destFull)) {
              finalName = `${base} (${counter})${ext}`;
              destFull = resolveSafeSubpath(destDir, finalName);
              counter++;
            }
          }
          await moveTempFileToDest(file.path, destFull);
          saved.push(parentPath ? `${parentPath}/${finalName}` : finalName);
        }

        recordOperation(db, {
          id: crypto.randomUUID(),
          type: 'upload',
          title: `Uploaded ${saved.length} file(s) to /${parentPath}`,
          sourcePath: 'Local Browser Upload',
          destinationPath: parentPath || '/',
          status: 'completed',
          progress: 100,
          totalBytes: totalIncomingBytes,
          processedBytes: totalIncomingBytes,
          createdAt: Date.now(),
          completedAt: Date.now(),
        });

        res.json({ uploaded: saved });
      } catch (err) {
        res.status(400).json({ error: safeError(err) });
      } finally {
        await cleanupMulterTempFiles(uploadedFiles);
      }
    });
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
      if (providerId === 'cloud_webdav') {
        const account = findWebDavAccount(accountId);
        if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
        const nextPath = await moveWebDavItem(account, itemPath, newName);
        return res.json({ path: nextPath });
      }
      const nextPath = await renameItemOnDisk(providerId, accountId, itemPath, newName);
      res.json({ path: nextPath });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/files/transfer', async (req, res) => {
    try {
      const result = await copyOrMoveItems({
        action: req.body.action === 'move' ? 'move' : 'copy',
        sourceProviderId: req.body.sourceProviderId || 'local_internal',
        sourceAccountId: req.body.sourceAccountId ?? null,
        sourcePaths: Array.isArray(req.body.sourcePaths) ? req.body.sourcePaths : [],
        destProviderId: req.body.destProviderId || 'local_internal',
        destAccountId: req.body.destAccountId ?? null,
        destDirRel: req.body.destDir || '',
        conflictPolicy: req.body.conflictPolicy || 'fail',
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('CONFLICT:')) {
        return res.status(409).json({ conflict: true, itemName: msg.slice('CONFLICT:'.length) });
      }
      res.status(400).json({ error: safeError(err) });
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
      if (!Array.isArray(paths) || paths.length === 0) {
        return res.status(400).json({ error: 'At least one item path is required.' });
      }
      if (providerId === 'cloud_webdav') {
        const account = findWebDavAccount(accountId);
        if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
        for (const p of paths) {
          await deleteWebDavItem(account, p);
        }
        return res.json({ deletedCount: paths.length, recycledCount: 0 });
      }
      const result = await moveToRecycleBin(providerId, accountId, paths, permanent);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.get('/api/files/content', async (req, res) => {
    try {
      const providerId = (req.query.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.query.accountId ? String(req.query.accountId) : null;
      const relPath = normalizeRelPath(String(req.query.path || ''));
      const MAX_EDITOR_BYTES = 5 * 1024 * 1024;

      if (providerId === 'cloud_webdav') {
        const account = findWebDavAccount(accountId);
        if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
        const dl = await downloadWebDavFile(account, relPath);
        if (dl.buffer.length > MAX_EDITOR_BYTES) {
          return res.status(413).json({ error: 'Remote file exceeds 5 MB built-in editor safeguard.' });
        }
        const text = dl.buffer.toString('utf8');
        return res.json({
          path: relPath,
          name: dl.filename,
          size: dl.buffer.length,
          modifiedAt: Date.now(),
          encoding: 'UTF-8',
          lineEnding: text.includes('\r\n') ? 'CRLF' : 'LF',
          readOnly: false,
          content: text,
        });
      }

      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const stat = await fsp.stat(fullPath);
      if (stat.isDirectory()) {
        return res.status(400).json({ error: 'Cannot open a directory in the text editor.' });
      }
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.put('/api/files/content', async (req, res) => {
    let tempPath: string | null = null;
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
      if (!itemPath || typeof content !== 'string') {
        return res.status(400).json({ error: 'itemPath and text content are required.' });
      }

      if (providerId === 'cloud_webdav') {
        const account = findWebDavAccount(accountId);
        if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
        const cleanRel = normalizeRelPath(itemPath);
        const parent = cleanRel.includes('/') ? cleanRel.slice(0, cleanRel.lastIndexOf('/')) : '';
        const name = path.posix.basename(cleanRel);
        await uploadWebDavFile(
          account,
          parent,
          name,
          content,
          (mime.lookup(name) || 'text/plain; charset=utf-8').toString()
        );
        return res.json({ path: cleanRel, size: Buffer.byteLength(content, 'utf8'), modifiedAt: Date.now() });
      }

      const rootDir = getRootDirForProvider(providerId, accountId);
      const cleanRel = normalizeRelPath(itemPath);
      const fullPath = resolveSafeSubpath(rootDir, cleanRel);
      if (fs.existsSync(fullPath)) {
        const existingStat = await fsp.lstat(fullPath);
        if (existingStat.isDirectory()) {
          return res.status(400).json({ error: 'Cannot write text content to a directory path.' });
        }
      }
      await fsp.mkdir(path.dirname(fullPath), { recursive: true });
      tempPath = `${fullPath}.tmp_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
      await fsp.writeFile(tempPath, content, 'utf8');
      await fsp.rename(tempPath, fullPath);
      tempPath = null;
      const stat = await fsp.stat(fullPath);
      res.json({ path: cleanRel, size: stat.size, modifiedAt: Math.round(stat.mtimeMs) });
    } catch (err) {
      if (tempPath) {
        await fsp.unlink(tempPath).catch(() => {});
      }
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.put('/api/files/binary', async (req, res) => {
    let tempPath: string | null = null;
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
      if (fs.existsSync(fullPath)) {
        const existingStat = await fsp.lstat(fullPath);
        if (existingStat.isDirectory()) {
          return res.status(400).json({ error: 'Cannot write binary data to a directory path.' });
        }
      }
      await fsp.mkdir(path.dirname(fullPath), { recursive: true });
      const cleanedBase64 = (base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64).replace(
        /\s+/g,
        ''
      );
      if (cleanedBase64.length > 0 && !/^[A-Za-z0-9+/]*={0,2}$/.test(cleanedBase64)) {
        return res.status(400).json({ error: 'Invalid base64 binary payload.' });
      }
      const buf = Buffer.from(cleanedBase64, 'base64');
      tempPath = `${fullPath}.tmp_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
      await fsp.writeFile(tempPath, buf);
      await fsp.rename(tempPath, fullPath);
      tempPath = null;
      const stat = await fsp.stat(fullPath);
      res.json({ path: cleanRel, size: stat.size, modifiedAt: Math.round(stat.mtimeMs) });
    } catch (err) {
      if (tempPath) {
        await fsp.unlink(tempPath).catch(() => {});
      }
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/files/smart-save', async (req, res) => {
    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        originalPath,
        mode = 'copy',
        targetPath,
        content,
        base64,
        overwriteCopy = false,
        simulateStep6Failure = false,
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        originalPath: string;
        mode: 'copy' | 'replace_with_trash';
        targetPath?: string;
        content?: string;
        base64?: string;
        overwriteCopy?: boolean;
        formatLabel?: string;
        simulateStep6Failure?: boolean;
      };
      if (!originalPath) {
        return res.status(400).json({ error: 'originalPath is required for Smart Save.' });
      }
      if (mode !== 'copy' && mode !== 'replace_with_trash') {
        return res.status(400).json({ error: 'Invalid Smart Save mode.' });
      }
      let data: Buffer;
      if (typeof base64 === 'string') {
        const cleaned = (base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64).replace(
          /\s+/g,
          ''
        );
        if (cleaned.length > 0 && !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
          return res.status(400).json({ error: 'Invalid base64 binary payload.' });
        }
        data = Buffer.from(cleaned, 'base64');
      } else if (typeof content === 'string') {
        data = Buffer.from(content, 'utf8');
      } else {
        return res.status(400).json({ error: 'Either content or base64 payload is required.' });
      }

      // Security: fault-injection test hook is strictly disabled outside NODE_ENV === 'test'
      const allowFailureSimulation = process.env.NODE_ENV === 'test' && Boolean(simulateStep6Failure);

      const result = await safeSaveFileOnDisk({
        providerId,
        accountId,
        originalPath,
        mode,
        targetPath,
        data,
        allowAutoUniqueCopy: Boolean(req.body?.allowAutoUniqueCopy || overwriteCopy),
        simulateStep6Failure: allowFailureSimulation,
      });

      if (!result.ok) {
        return res.status(500).json(result);
      }
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('CONFLICT:')) {
        return res.status(409).json({
          conflict: true,
          itemName: msg.slice('CONFLICT:'.length),
          error: `A file already exists at "${msg.slice('CONFLICT:'.length)}". Choose a different name or allow overwrite.`,
        });
      }
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.get('/api/files/raw', async (req, res) => {
    try {
      const providerId = (req.query.providerId as StorageProviderId) || 'local_internal';
      const accountId = req.query.accountId ? String(req.query.accountId) : null;
      const relPath = normalizeRelPath(String(req.query.path || ''));
      const download = req.query.download === '1';

      if (providerId === 'cloud_webdav') {
        const account = findWebDavAccount(accountId);
        if (!account) return res.status(404).json({ error: 'WebDAV account not found.' });
        const dl = await downloadWebDavFile(account, relPath);
        res.setHeader('Content-Type', dl.contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
          'Content-Disposition',
          buildContentDisposition(download ? 'attachment' : 'inline', dl.filename)
        );
        res.setHeader('Content-Length', String(dl.buffer.length));
        return res.end(dl.buffer);
      }

      const rootDir = getRootDirForProvider(providerId, accountId);
      const fullPath = resolveSafeSubpath(rootDir, relPath);
      const stat = await fsp.stat(fullPath);
      if (stat.isDirectory()) {
        return res.status(400).json({ error: 'Cannot stream a directory.' });
      }
      const detectedMime = (mime.lookup(fullPath) || 'application/octet-stream').toString();
      res.setHeader('Content-Type', detectedMime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader(
        'Content-Disposition',
        buildContentDisposition(download ? 'attachment' : 'inline', path.basename(fullPath))
      );

      const rangeHeader = req.headers.range;
      let start = 0;
      let end = Math.max(0, stat.size - 1);
      if (rangeHeader && stat.size > 0 && !download) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (match) {
          const parsedStart = match[1] ? Number(match[1]) : 0;
          const parsedEnd = match[2] ? Number(match[2]) : stat.size - 1;
          if (
            !Number.isFinite(parsedStart) ||
            !Number.isFinite(parsedEnd) ||
            parsedStart < 0 ||
            parsedStart >= stat.size ||
            parsedEnd < parsedStart
          ) {
            res.setHeader('Content-Range', `bytes */${stat.size}`);
            return res.status(416).end();
          }
          start = parsedStart;
          end = Math.min(parsedEnd, stat.size - 1);
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Content-Length', String(end - start + 1));
        }
      } else {
        res.setHeader('Content-Length', String(stat.size));
      }

      if (stat.size === 0) {
        return res.end();
      }

      const stream = fs.createReadStream(fullPath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed while streaming file content.' });
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
    } catch (err) {
      res.status(404).json({ error: safeError(err) });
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
      const providerRootLabel: Record<string, string> = {
        local_internal: 'Internal Storage',
        local_sdcard: 'SD Card',
        local_usb: 'USB OTG',
        cloud_gdrive: 'Google Drive',
        cloud_webdav: 'WebDAV',
        cloud_dropbox: 'Dropbox',
        cloud_onedrive: 'OneDrive',
        cloud_sftp: 'SFTP',
        cloud_s3: 'S3 Storage',
      };
      const rootLabel = providerRootLabel[providerId] || 'Storage';
      const parentPath = parentRel ? `/${rootLabel}/${parentRel}/` : `/${rootLabel}/`;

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
      res.status(404).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/files/permissions', requireAdmin, async (req, res) => {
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/files/owner', requireAdmin, async (req, res) => {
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
            : safeError(err),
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
      res.status(400).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.delete('/api/custom-groups/:id', (req, res) => {
    try {
      deleteCustomGroup(db, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  /* ==================== Archive Engine ==================== */

  app.get('/api/archives/capabilities', (_req, res) => {
    res.json({ capabilities: ARCHIVE_FORMAT_CAPABILITIES });
  });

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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/archives/create', archiveRateLimiter, async (req, res) => {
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
          : format === 'gz' && !safeName.endsWith('.gz')
          ? `${safeName}.gz`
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/archives/extract', archiveRateLimiter, async (req, res) => {
    const operationId =
      typeof req.body?.operationId === 'string' && req.body.operationId.trim()
        ? req.body.operationId.trim()
        : crypto.randomUUID();
    const controller = new AbortController();
    activeOperationControllers.set(operationId, controller);

    try {
      const {
        providerId = 'local_internal',
        accountId = null,
        archivePath,
        destDir = '',
        selectedEntries,
        conflictPolicy = 'rename',
      } = req.body as {
        providerId?: StorageProviderId;
        accountId?: string | null;
        archivePath: string;
        destDir: string;
        selectedEntries?: string[];
        conflictPolicy?: 'rename' | 'skip' | 'overwrite' | 'fail';
      };
      const rootDir = getRootDirForProvider(providerId, accountId);
      const archiveFull = resolveSafeSubpath(rootDir, normalizeRelPath(archivePath));
      const destFull = resolveSafeSubpath(rootDir, normalizeRelPath(destDir));
      const result = await extractArchive(archiveFull, destFull, selectedEntries, conflictPolicy, {
        signal: controller.signal,
      });

      recordOperation(db, {
        id: operationId,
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
      res.json({ operationId, ...result });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    } finally {
      activeOperationControllers.delete(operationId);
    }
  });

  app.post('/api/archives/test', archiveRateLimiter, async (req, res) => {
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/archives/modify', archiveRateLimiter, async (req, res) => {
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
      res.status(400).json({ error: safeError(err) });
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
      const {
        ids = [],
        conflictPolicy = 'rename',
        destDir,
      } = req.body as {
        ids: string[];
        conflictPolicy?: 'rename' | 'replace' | 'skip';
        destDir?: string;
      };
      const result = await restoreFromRecycleBin(ids, conflictPolicy, destDir);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/recycle-bin/delete', async (req, res) => {
    try {
      const { ids = [] } = req.body as { ids: string[] };
      const removed = await permanentlyDeleteRecycleEntries(ids);
      res.json({ removed });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/recycle-bin/empty', async (_req, res) => {
    try {
      const allIds = listRecycleBin(db).map((e) => e.id);
      const removed = await permanentlyDeleteRecycleEntries(allIds);
      res.json({ removed });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  /* ==================== Duplicates, Comparison & Storage Analyzer ==================== */

  app.post('/api/duplicates/scan', scanRateLimiter, async (req, res) => {
    try {
      const result = await scanForDuplicates({
        scopeRelPath: req.body.scopePath || '',
        excludeExtensions: req.body.excludeExtensions || [],
        excludeFolders: req.body.excludeFolders || [],
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.get('/api/storage-analysis', scanRateLimiter, async (_req, res) => {
    try {
      const report = await analyzeStorage();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.put('/api/bookmarks/reorder', (req, res) => {
    try {
      reorderBookmarks(db, req.body.orderedIds || []);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.put('/api/bookmarks/:id', (req, res) => {
    try {
      renameBookmark(db, req.params.id, String(req.body.label || '').trim());
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  /* ==================== App Associations ==================== */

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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.delete('/api/app-associations/:id', (req, res) => {
    deleteAppAssociation(db, req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/app-associations/reset-all', requireAdmin, (_req, res) => {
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

  app.post('/api/cloud/accounts', requireAdmin, async (req, res) => {
    try {
      const account = await configureCloudAccount(req.body);
      res.json({ account });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/cloud/accounts/:id/default', requireAdmin, (req, res) => {
    const account = listCloudAccounts(db).find((a) => a.id === req.params.id);
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    saveCloudAccount(db, { ...account, isDefaultUpload: true });
    res.json({ ok: true });
  });

  app.delete('/api/cloud/accounts/:id', requireAdmin, (req, res) => {
    deleteCloudAccount(db, req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/sync/pairs', (_req, res) => {
    res.json({ pairs: listSyncPairs(db), history: listSyncHistory(db) });
  });

  app.post('/api/sync/pairs', requireAdmin, (req, res) => {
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.put('/api/sync/pairs/:id/pause', requireAdmin, (req, res) => {
    const pair = listSyncPairs(db).find((p) => p.id === req.params.id);
    if (!pair) return res.status(404).json({ error: 'Sync pair not found.' });
    const updated = { ...pair, paused: Boolean(req.body.paused) };
    saveSyncPair(db, updated);
    res.json({ pair: updated });
  });

  app.post('/api/sync/pairs/:id/run', requireAdmin, async (req, res) => {
    try {
      const result = await runSyncPair(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.delete('/api/sync/pairs/:id', requireAdmin, (req, res) => {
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/offline-cache/clear', async (_req, res) => {
    await clearOfflineCache();
    res.json({ ok: true });
  });

  app.get('/api/backups', (_req, res) => {
    res.json({ backups: listBackupHistory(db) });
  });

  app.post('/api/backups', requireAdmin, async (req, res) => {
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
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.post('/api/backups/:id/restore', requireAdmin, async (req, res) => {
    try {
      const result = await verifyAndRestoreBackup(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.delete('/api/backups/:id', requireAdmin, async (req, res) => {
    await deleteBackup(req.params.id);
    res.json({ ok: true });
  });

  /* ==================== Operations, Preferences, Exclusions & Root ==================== */

  app.get('/api/operations', (_req, res) => {
    res.json({ operations: listOperations(db, 100) });
  });

  app.post('/api/operations/:id/cancel', (req, res) => {
    const controller = activeOperationControllers.get(req.params.id);
    if (!controller) {
      return res.status(404).json({ error: 'No active cancellable operation with that ID.' });
    }
    controller.abort();
    activeOperationControllers.delete(req.params.id);
    res.json({ ok: true, cancelled: true });
  });

  app.get('/api/preferences', (_req, res) => {
    res.json({ preferences: getUserPreferences(db) });
  });

  app.put('/api/preferences', requireAdmin, (req, res) => {
    const prefs = updateUserPreferences(db, req.body);
    res.json({ preferences: prefs });
  });

  app.get('/api/excluded-folders', (_req, res) => {
    res.json({ folders: listExcludedFolders(db) });
  });

  app.post('/api/excluded-folders', requireAdmin, (req, res) => {
    const folder = normalizeRelPath(String(req.body.path || ''));
    if (!folder) return res.status(400).json({ error: 'Folder path is required.' });
    addExcludedFolder(db, folder);
    res.json({ folders: listExcludedFolders(db) });
  });

  app.delete('/api/excluded-folders', requireAdmin, (req, res) => {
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
  if (!options?.skipVite) {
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
  }

  void DEFAULT_PREFERENCES;
  return app;
}

const isDirectEntry =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd && (!process.env.API_SESSION_SECRET || process.env.API_SESSION_SECRET.trim().length < 16)) {
    console.warn(
      '[ZManager] Warning: Running in production without API_SESSION_SECRET (>=16 chars). Using an ephemeral per-process secret.'
    );
  }
  createApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(
          `ZManager v${APP_VERSION} running locally at http://localhost:${PORT} (${isProd ? 'production' : 'development'} mode)`
        );
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
