import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppAssociationMode,
  AppAssociationRecord,
  BackupRecord,
  BookmarkEntry,
  CloudAccount,
  CustomGroup,
  FavoriteEntry,
  FolderViewConfig,
  ManualOrderRecord,
  OfflineCacheEntry,
  OperationRecord,
  RecycleBinEntry,
  StorageProviderId,
  SyncHistoryEntry,
  SyncPair,
  UserPreferences,
} from '../../src/types/fileManager';

const DATA_DIR = path.resolve(process.cwd(), 'workspace_data');
const DB_PATH = path.join(DATA_DIR, 'file_manager.db');
const VAULT_KEY_PATH = path.join(DATA_DIR, '.vault_key');

let dbInstance: DatabaseSync | null = null;
let vaultKeyBuffer: Buffer | null = null;

function getVaultKey(): Buffer {
  if (vaultKeyBuffer) return vaultKeyBuffer;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(VAULT_KEY_PATH)) {
    vaultKeyBuffer = fs.readFileSync(VAULT_KEY_PATH);
    if (vaultKeyBuffer.length === 32) return vaultKeyBuffer;
  }
  vaultKeyBuffer = crypto.randomBytes(32);
  fs.writeFileSync(VAULT_KEY_PATH, vaultKeyBuffer, { mode: 0o600 });
  return vaultKeyBuffer;
}

export function encryptSecret(plaintext: string): string {
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function decryptSecret(ciphertextB64: string): string {
  const key = getVaultKey();
  const raw = Buffer.from(ciphertextB64, 'base64');
  if (raw.length < 28) {
    throw new Error('Encrypted payload is corrupted or truncated.');
  }
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const encrypted = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export const CURRENT_SCHEMA_VERSION = 4;

export interface MigrationStep {
  version: number;
  name: string;
  apply: (db: DatabaseSync) => void;
}

export interface MigrationRunOptions {
  dbFilePath?: string;
  customSteps?: MigrationStep[];
}

export interface MigrationResult {
  previousVersion: number;
  currentVersion: number;
  appliedVersions: number[];
  backupPath: string | null;
}

const BUILTIN_MIGRATIONS: MigrationStep[] = [
  {
    version: 1,
    name: 'initial_core_schema',
    apply: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS manual_order (
          id TEXT PRIMARY KEY,
          storage_provider_id TEXT NOT NULL,
          account_id TEXT NOT NULL DEFAULT '',
          parent_folder_id TEXT NOT NULL,
          child_item_id TEXT NOT NULL,
          order_index INTEGER NOT NULL,
          group_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE(storage_provider_id, account_id, parent_folder_id, child_item_id)
        );
        CREATE INDEX IF NOT EXISTS idx_manual_order_scope
          ON manual_order(storage_provider_id, account_id, parent_folder_id, order_index);

        CREATE TABLE IF NOT EXISTS custom_groups (
          id TEXT PRIMARY KEY,
          storage_provider_id TEXT NOT NULL,
          account_id TEXT NOT NULL DEFAULT '',
          parent_folder_id TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          order_index INTEGER NOT NULL,
          collapsed INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_custom_groups_scope
          ON custom_groups(storage_provider_id, account_id, parent_folder_id, order_index);

        CREATE TABLE IF NOT EXISTS folder_view_config (
          scope_key TEXT PRIMARY KEY,
          ordering_mode TEXT NOT NULL DEFAULT 'manual',
          auto_sort_field TEXT NOT NULL DEFAULT 'name',
          auto_sort_direction TEXT NOT NULL DEFAULT 'asc',
          folders_first INTEGER NOT NULL DEFAULT 1,
          view_mode TEXT NOT NULL DEFAULT 'list',
          grid_columns INTEGER NOT NULL DEFAULT 4,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS bookmarks (
          id TEXT PRIMARY KEY,
          label TEXT NOT NULL,
          storage_provider_id TEXT NOT NULL,
          account_id TEXT,
          target_path TEXT NOT NULL,
          order_index INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS favorites (
          id TEXT PRIMARY KEY,
          storage_provider_id TEXT NOT NULL,
          account_id TEXT,
          item_path TEXT NOT NULL,
          item_name TEXT NOT NULL,
          is_directory INTEGER NOT NULL,
          mime_type TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          UNIQUE(storage_provider_id, account_id, item_path)
        );

        CREATE TABLE IF NOT EXISTS recycle_bin (
          id TEXT PRIMARY KEY,
          original_path TEXT NOT NULL,
          original_name TEXT NOT NULL,
          storage_provider_id TEXT NOT NULL,
          account_id TEXT,
          deleted_at INTEGER NOT NULL,
          size INTEGER NOT NULL,
          is_directory INTEGER NOT NULL,
          mime_type TEXT NOT NULL,
          stored_blob_name TEXT NOT NULL,
          origin_reason TEXT NOT NULL DEFAULT 'deleted'
        );

        CREATE TABLE IF NOT EXISTS operation_history (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          source_path TEXT NOT NULL,
          destination_path TEXT,
          status TEXT NOT NULL,
          progress INTEGER NOT NULL,
          total_bytes INTEGER NOT NULL,
          processed_bytes INTEGER NOT NULL,
          error_message TEXT,
          created_at INTEGER NOT NULL,
          completed_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS user_preferences (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS excluded_folders (
          path TEXT PRIMARY KEY,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cloud_accounts (
          id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL,
          provider_name TEXT NOT NULL,
          display_name TEXT NOT NULL,
          account_identity TEXT NOT NULL,
          endpoint_url TEXT,
          status TEXT NOT NULL,
          status_detail TEXT NOT NULL,
          is_default_upload INTEGER NOT NULL DEFAULT 0,
          is_encrypted_transport INTEGER NOT NULL DEFAULT 1,
          host_key_fingerprint TEXT,
          last_synced_at INTEGER,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS credential_vault (
          account_id TEXT PRIMARY KEY,
          encrypted_payload TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY(account_id) REFERENCES cloud_accounts(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS sync_pairs (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          local_path TEXT NOT NULL,
          remote_provider_id TEXT NOT NULL,
          remote_account_id TEXT NOT NULL,
          remote_path TEXT NOT NULL,
          direction TEXT NOT NULL,
          conflict_policy TEXT NOT NULL,
          schedule_minutes INTEGER NOT NULL DEFAULT 0,
          paused INTEGER NOT NULL DEFAULT 0,
          last_run_at INTEGER,
          last_status TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sync_history (
          id TEXT PRIMARY KEY,
          sync_pair_id TEXT NOT NULL,
          sync_pair_name TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          completed_at INTEGER NOT NULL,
          uploaded_count INTEGER NOT NULL,
          downloaded_count INTEGER NOT NULL,
          conflict_count INTEGER NOT NULL,
          status TEXT NOT NULL,
          summary TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS offline_cache (
          id TEXT PRIMARY KEY,
          storage_provider_id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          remote_path TEXT NOT NULL,
          item_name TEXT NOT NULL,
          size INTEGER NOT NULL,
          cached_at INTEGER NOT NULL,
          sync_state TEXT NOT NULL,
          UNIQUE(storage_provider_id, account_id, remote_path)
        );

        CREATE TABLE IF NOT EXISTS backup_history (
          id TEXT PRIMARY KEY,
          filename TEXT NOT NULL,
          destination_label TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          size_bytes INTEGER NOT NULL,
          manifest_version INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          included_scopes TEXT NOT NULL,
          verified INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS app_associations (
          id TEXT PRIMARY KEY,
          file_type_key TEXT NOT NULL UNIQUE,
          extension TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          handler_id TEXT,
          handler_label TEXT,
          mode TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: 'recycle_bin_origin_reason',
    apply: (db) => {
      const recycleCols = db.prepare('PRAGMA table_info(recycle_bin)').all() as Array<{ name: string }>;
      if (!recycleCols.some((c) => c.name === 'origin_reason')) {
        db.exec("ALTER TABLE recycle_bin ADD COLUMN origin_reason TEXT NOT NULL DEFAULT 'deleted';");
      }
    },
  },
  {
    version: 3,
    name: 'cloud_accounts_allow_local_network',
    apply: (db) => {
      const cloudCols = db.prepare('PRAGMA table_info(cloud_accounts)').all() as Array<{ name: string }>;
      if (!cloudCols.some((c) => c.name === 'allow_local_network')) {
        db.exec('ALTER TABLE cloud_accounts ADD COLUMN allow_local_network INTEGER NOT NULL DEFAULT 0;');
      }
    },
  },
  {
    version: 4,
    name: 'migration_audit_tracking',
    apply: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS migration_audit (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at INTEGER NOT NULL
        );
      `);
    },
  },
];

function hasMigrationAuditTable(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'migration_audit'")
    .get() as { name?: string } | undefined;
  return Boolean(row?.name);
}

export function getDb(customPath?: string): DatabaseSync {
  if (!customPath && dbInstance) return dbInstance;
  if (!customPath) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const resolvedPath = customPath || DB_PATH;
  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db, resolvedPath !== ':memory:' ? { dbFilePath: resolvedPath } : undefined);
  if (!customPath) dbInstance = db;
  return db;
}

export function runMigrations(
  db: DatabaseSync,
  options?: MigrationRunOptions
): MigrationResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY
    );
  `);

  const row = db.prepare('SELECT MAX(version) as v FROM schema_version').get() as {
    v: number | null;
  };
  const previousVersion = row?.v ?? 0;

  const allSteps = [...BUILTIN_MIGRATIONS, ...(options?.customSteps ?? [])].sort(
    (a, b) => a.version - b.version
  );
  const pendingSteps = allSteps.filter((step) => step.version > previousVersion);

  let backupPath: string | null = null;
  if (
    pendingSteps.length > 0 &&
    previousVersion > 0 &&
    options?.dbFilePath &&
    options.dbFilePath !== ':memory:' &&
    fs.existsSync(options.dbFilePath)
  ) {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Non-WAL databases ignore checkpoint
    }
    const candidate = `${options.dbFilePath}.v${previousVersion}.${Date.now()}.bak`;
    fs.copyFileSync(options.dbFilePath, candidate);
    backupPath = candidate;
  }

  const appliedVersions: number[] = [];
  let currentVersion = previousVersion;

  for (const step of pendingSteps) {
    db.exec('BEGIN IMMEDIATE');
    try {
      step.apply(db);
      db.prepare('INSERT OR REPLACE INTO schema_version(version) VALUES (?)').run(step.version);
      if (hasMigrationAuditTable(db)) {
        db.prepare(
          'INSERT OR REPLACE INTO migration_audit(version, name, applied_at) VALUES (?, ?, ?)'
        ).run(step.version, step.name, Date.now());
      }
      db.exec('COMMIT');
      appliedVersions.push(step.version);
      currentVersion = step.version;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error if transaction already aborted
      }
      throw err;
    }
  }

  return {
    previousVersion,
    currentVersion,
    appliedVersions,
    backupPath,
  };
}

/* ==================== Manual Ordering DAO ==================== */

export function getManualOrderForFolder(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string
): ManualOrderRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM manual_order
       WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ?
       ORDER BY order_index ASC`
    )
    .all(providerId, accountId ?? '', parentFolderId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    storageProviderId: r.storage_provider_id as StorageProviderId,
    accountId: r.account_id ? String(r.account_id) : null,
    parentFolderId: String(r.parent_folder_id),
    childItemId: String(r.child_item_id),
    orderIndex: Number(r.order_index),
    groupId: r.group_id ? String(r.group_id) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

export function saveManualOrderForFolder(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string,
  orderedItems: Array<{ childItemId: string; orderIndex: number; groupId?: string | null }>
): void {
  const now = Date.now();
  const acct = accountId ?? '';

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = new Map<string, { id: string; createdAt: number; groupId: string | null }>();
    const rows = db
      .prepare(
        `SELECT id, child_item_id, created_at, group_id FROM manual_order
         WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ?`
      )
      .all(providerId, acct, parentFolderId) as Array<Record<string, unknown>>;

    for (const r of rows) {
      existing.set(String(r.child_item_id), {
        id: String(r.id),
        createdAt: Number(r.created_at),
        groupId: r.group_id ? String(r.group_id) : null,
      });
    }

    const upsert = db.prepare(`
      INSERT INTO manual_order (
        id, storage_provider_id, account_id, parent_folder_id, child_item_id,
        order_index, group_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(storage_provider_id, account_id, parent_folder_id, child_item_id)
      DO UPDATE SET order_index = excluded.order_index, group_id = excluded.group_id, updated_at = excluded.updated_at
    `);

    for (const entry of orderedItems) {
      const prev = existing.get(entry.childItemId);
      const groupId = entry.groupId !== undefined ? entry.groupId : prev?.groupId ?? null;
      upsert.run(
        prev?.id ?? crypto.randomUUID(),
        providerId,
        acct,
        parentFolderId,
        entry.childItemId,
        entry.orderIndex,
        groupId,
        prev?.createdAt ?? now,
        now
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateManualOrderOnRename(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string,
  oldChildId: string,
  newChildId: string
): void {
  const acct = accountId ?? '';
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE manual_order
       SET child_item_id = ?, updated_at = ?
       WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ? AND child_item_id = ?`
    ).run(newChildId, now, providerId, acct, parentFolderId, oldChildId);

    // Also update parent_folder_id references if a folder itself was renamed
    const oldPrefix = oldChildId;
    const rows = db
      .prepare(
        `SELECT id, parent_folder_id, child_item_id FROM manual_order
         WHERE storage_provider_id = ? AND account_id = ?
           AND (parent_folder_id = ? OR parent_folder_id LIKE ?)`
      )
      .all(providerId, acct, oldPrefix, `${oldPrefix}/%`) as Array<Record<string, unknown>>;

    for (const r of rows) {
      const oldParent = String(r.parent_folder_id);
      const newParent =
        oldParent === oldPrefix ? newChildId : newChildId + oldParent.slice(oldPrefix.length);
      const oldChild = String(r.child_item_id);
      const newChild = oldChild.startsWith(`${oldPrefix}/`)
        ? newChildId + oldChild.slice(oldPrefix.length)
        : oldChild;
      db.prepare(
        `UPDATE manual_order SET parent_folder_id = ?, child_item_id = ?, updated_at = ? WHERE id = ?`
      ).run(newParent, newChild, now, String(r.id));
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateMetadataPathsOnRename(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  oldRelPath: string,
  newRelPath: string,
  newBaseName: string
): void {
  const acct = accountId ?? null;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Update exact and child favorites
    const favRows = db
      .prepare(
        `SELECT id, item_path FROM favorites
         WHERE storage_provider_id = ? AND COALESCE(account_id, '') = COALESCE(?, '')
           AND (item_path = ? OR item_path LIKE ?)`
      )
      .all(providerId, acct, oldRelPath, `${oldRelPath}/%`) as Array<{ id: string; item_path: string }>;
    for (const r of favRows) {
      const nextPath =
        r.item_path === oldRelPath ? newRelPath : newRelPath + r.item_path.slice(oldRelPath.length);
      const nextName = r.item_path === oldRelPath ? newBaseName : path.posix.basename(nextPath);
      db.prepare('UPDATE favorites SET item_path = ?, item_name = ? WHERE id = ?').run(
        nextPath,
        nextName,
        r.id
      );
    }

    // Update exact and child bookmarks
    const bmRows = db
      .prepare(
        `SELECT id, target_path FROM bookmarks
         WHERE storage_provider_id = ? AND COALESCE(account_id, '') = COALESCE(?, '')
           AND (target_path = ? OR target_path LIKE ?)`
      )
      .all(providerId, acct, oldRelPath, `${oldRelPath}/%`) as Array<{ id: string; target_path: string }>;
    for (const r of bmRows) {
      const nextPath =
        r.target_path === oldRelPath
          ? newRelPath
          : newRelPath + r.target_path.slice(oldRelPath.length);
      db.prepare('UPDATE bookmarks SET target_path = ? WHERE id = ?').run(nextPath, r.id);
    }

    // Update excluded folders if local_internal
    if (providerId === 'local_internal') {
      const exRows = db
        .prepare('SELECT path FROM excluded_folders WHERE path = ? OR path LIKE ?')
        .all(oldRelPath, `${oldRelPath}/%`) as Array<{ path: string }>;
      for (const r of exRows) {
        const nextPath =
          r.path === oldRelPath ? newRelPath : newRelPath + r.path.slice(oldRelPath.length);
        db.prepare('UPDATE excluded_folders SET path = ? WHERE path = ?').run(nextPath, r.path);
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function removeManualOrderItem(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string,
  childItemId: string
): void {
  db.prepare(
    `DELETE FROM manual_order
     WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ? AND child_item_id = ?`
  ).run(providerId, accountId ?? '', parentFolderId, childItemId);
}

export function reconcileStaleManualOrder(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string,
  liveChildIds: Set<string>
): void {
  const existing = getManualOrderForFolder(db, providerId, accountId, parentFolderId);
  const stale = existing.filter((r) => !liveChildIds.has(r.childItemId));
  if (stale.length === 0) return;

  const surviving = existing
    .filter((r) => liveChildIds.has(r.childItemId))
    .sort((a, b) => a.orderIndex - b.orderIndex);

  const acct = accountId ?? '';
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const s of stale) {
      db.prepare('DELETE FROM manual_order WHERE id = ?').run(s.id);
    }
    const upd = db.prepare('UPDATE manual_order SET order_index = ?, updated_at = ? WHERE id = ?');
    surviving.forEach((rec, idx) => {
      if (rec.orderIndex !== idx) {
        upd.run(idx, now, rec.id);
      }
    });
    // touch acct to satisfy lint
    void acct;
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/* ==================== Custom Groups DAO ==================== */

export function getCustomGroupsForFolder(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string
): CustomGroup[] {
  const rows = db
    .prepare(
      `SELECT * FROM custom_groups
       WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ?
       ORDER BY order_index ASC`
    )
    .all(providerId, accountId ?? '', parentFolderId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    storageProviderId: r.storage_provider_id as StorageProviderId,
    accountId: r.account_id ? String(r.account_id) : null,
    parentFolderId: String(r.parent_folder_id),
    name: String(r.name),
    color: String(r.color),
    orderIndex: Number(r.order_index),
    collapsed: Boolean(r.collapsed),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

export function createCustomGroup(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string,
  name: string,
  color: string
): CustomGroup {
  const acct = accountId ?? '';
  const now = Date.now();
  const maxRow = db
    .prepare(
      `SELECT MAX(order_index) as m FROM custom_groups
       WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ?`
    )
    .get(providerId, acct, parentFolderId) as { m: number | null };
  const orderIndex = maxRow?.m !== null && maxRow?.m !== undefined ? Number(maxRow.m) + 1 : 0;
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO custom_groups (id, storage_provider_id, account_id, parent_folder_id, name, color, order_index, collapsed, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(id, providerId, acct, parentFolderId, name, color, orderIndex, now, now);

  return {
    id,
    storageProviderId: providerId,
    accountId,
    parentFolderId,
    name,
    color,
    orderIndex,
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function deleteCustomGroup(db: DatabaseSync, groupId: string): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE manual_order SET group_id = NULL WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM custom_groups WHERE id = ?').run(groupId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function assignItemToCustomGroup(
  db: DatabaseSync,
  providerId: StorageProviderId,
  accountId: string | null,
  parentFolderId: string,
  childItemId: string,
  groupId: string | null
): void {
  const acct = accountId ?? '';
  const now = Date.now();
  const existing = db
    .prepare(
      `SELECT id FROM manual_order
       WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ? AND child_item_id = ?`
    )
    .get(providerId, acct, parentFolderId, childItemId) as { id: string } | undefined;

  if (existing) {
    db.prepare('UPDATE manual_order SET group_id = ?, updated_at = ? WHERE id = ?').run(
      groupId,
      now,
      existing.id
    );
  } else {
    const maxRow = db
      .prepare(
        `SELECT MAX(order_index) as m FROM manual_order
         WHERE storage_provider_id = ? AND account_id = ? AND parent_folder_id = ?`
      )
      .get(providerId, acct, parentFolderId) as { m: number | null };
    const nextIdx = maxRow?.m !== null && maxRow?.m !== undefined ? Number(maxRow.m) + 1 : 0;
    db.prepare(
      `INSERT INTO manual_order (id, storage_provider_id, account_id, parent_folder_id, child_item_id, order_index, group_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), providerId, acct, parentFolderId, childItemId, nextIdx, groupId, now, now);
  }
}

/* ==================== Folder View Config DAO ==================== */

export function getFolderViewConfig(
  db: DatabaseSync,
  scopeKey: string,
  defaults: FolderViewConfig
): FolderViewConfig {
  const r = db
    .prepare('SELECT * FROM folder_view_config WHERE scope_key = ?')
    .get(scopeKey) as Record<string, unknown> | undefined;
  if (!r) return defaults;
  return {
    orderingMode: r.ordering_mode as FolderViewConfig['orderingMode'],
    autoSortField: r.auto_sort_field as FolderViewConfig['autoSortField'],
    autoSortDirection: r.auto_sort_direction as FolderViewConfig['autoSortDirection'],
    foldersFirstInAuto: Boolean(r.folders_first),
    viewMode: r.view_mode as FolderViewConfig['viewMode'],
    gridColumns: Number(r.grid_columns),
  };
}

export function saveFolderViewConfig(
  db: DatabaseSync,
  scopeKey: string,
  config: FolderViewConfig
): void {
  db.prepare(
    `INSERT INTO folder_view_config (scope_key, ordering_mode, auto_sort_field, auto_sort_direction, folders_first, view_mode, grid_columns, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(scope_key) DO UPDATE SET
       ordering_mode = excluded.ordering_mode,
       auto_sort_field = excluded.auto_sort_field,
       auto_sort_direction = excluded.auto_sort_direction,
       folders_first = excluded.folders_first,
       view_mode = excluded.view_mode,
       grid_columns = excluded.grid_columns,
       updated_at = excluded.updated_at`
  ).run(
    scopeKey,
    config.orderingMode,
    config.autoSortField,
    config.autoSortDirection,
    config.foldersFirstInAuto ? 1 : 0,
    config.viewMode,
    config.gridColumns,
    Date.now()
  );
}

/* ==================== Preferences DAO ==================== */

export const DEFAULT_CLOUD_SETTINGS = {
  defaultUploadProvider: 'auto' as const,
  defaultDownloadBehavior: 'internal_downloads' as const,
  autoSyncEnabled: false,
  wifiOnlySync: true,
  backgroundSyncEnabled: false,
  maxUploadRateKbps: 0,
  maxDownloadRateKbps: 0,
  conflictPolicy: 'keep_both' as const,
  notificationsEnabled: true,
  backupDestination: 'local_vault' as const,
  storageWarningThresholdPercent: 85,
};

export const DEFAULT_TOOLBOX_PREFERENCES = {
  favorites: [] as string[],
  recentUsage: [] as Array<{ toolId: string; lastUsedAt: number; launchCount: number }>,
  disabledToolIds: [] as string[],
  categoryOrder: [
    'files',
    'apk',
    'archive',
    'media',
    'network',
    'security',
    'code',
    'storage',
  ] as const,
  recentSearches: [] as string[],
};

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'dark',
  showHiddenFiles: false,
  defaultOrderingMode: 'manual',
  defaultViewMode: 'list',
  gridColumns: 4,
  recycleBinRetentionDays: 30,
  rootModeEnabled: false,
  confirmBeforeDelete: true,
  maxOfflineCacheMb: 512,
  recentClearedAt: 0,
  cloudSettings: DEFAULT_CLOUD_SETTINGS,
  toolboxPreferences: {
    favorites: [],
    recentUsage: [],
    disabledToolIds: [],
    categoryOrder: [...DEFAULT_TOOLBOX_PREFERENCES.categoryOrder],
    recentSearches: [],
  },
};

export function getUserPreferences(db: DatabaseSync): UserPreferences {
  const rows = db.prepare('SELECT key, value FROM user_preferences').all() as Array<{
    key: string;
    value: string;
  }>;
  const prefs: Record<string, unknown> = {
    ...DEFAULT_PREFERENCES,
    cloudSettings: { ...DEFAULT_CLOUD_SETTINGS },
    toolboxPreferences: {
      ...DEFAULT_TOOLBOX_PREFERENCES,
      favorites: [],
      recentUsage: [],
      disabledToolIds: [],
      categoryOrder: [...DEFAULT_TOOLBOX_PREFERENCES.categoryOrder],
      recentSearches: [],
    },
  };
  for (const row of rows) {
    let parsed: unknown = row.value;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = row.value;
    }
    if (row.key === 'cloudSettings' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      prefs.cloudSettings = { ...DEFAULT_CLOUD_SETTINGS, ...(parsed as Record<string, unknown>) };
    } else if (
      row.key === 'toolboxPreferences' &&
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
    ) {
      prefs.toolboxPreferences = {
        ...DEFAULT_TOOLBOX_PREFERENCES,
        categoryOrder: [...DEFAULT_TOOLBOX_PREFERENCES.categoryOrder],
        ...(parsed as Record<string, unknown>),
      };
    } else {
      prefs[row.key] = parsed;
    }
  }
  return prefs as unknown as UserPreferences;
}

export const ALLOWED_PREFERENCE_KEYS = new Set(Object.keys(DEFAULT_PREFERENCES));

export function updateUserPreferences(
  db: DatabaseSync,
  patch: Partial<UserPreferences>
): UserPreferences {
  const stmt = db.prepare(
    'INSERT INTO user_preferences(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined && ALLOWED_PREFERENCE_KEYS.has(k)) {
      stmt.run(k, JSON.stringify(v));
    }
  }
  return getUserPreferences(db);
}

/* ==================== Bookmarks & Favorites DAO ==================== */

export function listBookmarks(db: DatabaseSync): BookmarkEntry[] {
  const rows = db
    .prepare('SELECT * FROM bookmarks ORDER BY order_index ASC, created_at ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    label: String(r.label),
    storageProviderId: r.storage_provider_id as StorageProviderId,
    accountId: r.account_id ? String(r.account_id) : null,
    targetPath: String(r.target_path),
    orderIndex: Number(r.order_index),
    createdAt: Number(r.created_at),
  }));
}

export function addBookmark(
  db: DatabaseSync,
  input: Omit<BookmarkEntry, 'id' | 'orderIndex' | 'createdAt'>
): BookmarkEntry {
  const maxRow = db.prepare('SELECT MAX(order_index) as m FROM bookmarks').get() as {
    m: number | null;
  };
  const orderIndex = maxRow?.m !== null && maxRow?.m !== undefined ? Number(maxRow.m) + 1 : 0;
  const entry: BookmarkEntry = {
    id: crypto.randomUUID(),
    ...input,
    orderIndex,
    createdAt: Date.now(),
  };
  db.prepare(
    `INSERT INTO bookmarks (id, label, storage_provider_id, account_id, target_path, order_index, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.label,
    entry.storageProviderId,
    entry.accountId,
    entry.targetPath,
    entry.orderIndex,
    entry.createdAt
  );
  return entry;
}

export function reorderBookmarks(db: DatabaseSync, orderedIds: string[]): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    const stmt = db.prepare('UPDATE bookmarks SET order_index = ? WHERE id = ?');
    orderedIds.forEach((id, idx) => stmt.run(idx, id));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function renameBookmark(db: DatabaseSync, id: string, label: string): void {
  db.prepare('UPDATE bookmarks SET label = ? WHERE id = ?').run(label, id);
}

export function deleteBookmark(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id);
}

export function listFavorites(db: DatabaseSync): FavoriteEntry[] {
  const rows = db
    .prepare('SELECT * FROM favorites ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    storageProviderId: r.storage_provider_id as StorageProviderId,
    accountId: r.account_id ? String(r.account_id) : null,
    itemPath: String(r.item_path),
    itemName: String(r.item_name),
    isDirectory: Boolean(r.is_directory),
    mimeType: String(r.mime_type),
    createdAt: Number(r.created_at),
  }));
}

export function toggleFavorite(
  db: DatabaseSync,
  input: Omit<FavoriteEntry, 'id' | 'createdAt'>
): { favorited: boolean; entry?: FavoriteEntry } {
  const existing = db
    .prepare(
      `SELECT id FROM favorites
       WHERE storage_provider_id = ? AND COALESCE(account_id, '') = COALESCE(?, '') AND item_path = ?`
    )
    .get(input.storageProviderId, input.accountId ?? null, input.itemPath) as
    | { id: string }
    | undefined;

  if (existing) {
    db.prepare('DELETE FROM favorites WHERE id = ?').run(existing.id);
    return { favorited: false };
  }

  const entry: FavoriteEntry = {
    id: crypto.randomUUID(),
    ...input,
    createdAt: Date.now(),
  };
  db.prepare(
    `INSERT INTO favorites (id, storage_provider_id, account_id, item_path, item_name, is_directory, mime_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.storageProviderId,
    entry.accountId,
    entry.itemPath,
    entry.itemName,
    entry.isDirectory ? 1 : 0,
    entry.mimeType,
    entry.createdAt
  );
  return { favorited: true, entry };
}

/* ==================== App Associations DAO (Spec §46.6) ==================== */

export function listAppAssociations(db: DatabaseSync): AppAssociationRecord[] {
  const rows = db
    .prepare('SELECT * FROM app_associations ORDER BY extension ASC, file_type_key ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    fileTypeKey: String(r.file_type_key),
    extension: String(r.extension),
    mimeType: String(r.mime_type),
    handlerId: r.handler_id ? String(r.handler_id) : null,
    handlerLabel: r.handler_label ? String(r.handler_label) : null,
    mode: r.mode as AppAssociationMode,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

export function upsertAppAssociation(
  db: DatabaseSync,
  input: {
    fileTypeKey: string;
    extension: string;
    mimeType: string;
    handlerId: string | null;
    handlerLabel: string | null;
    mode: AppAssociationMode;
  }
): AppAssociationRecord {
  const now = Date.now();
  const existing = db
    .prepare('SELECT id, created_at FROM app_associations WHERE file_type_key = ?')
    .get(input.fileTypeKey) as { id: string; created_at: number } | undefined;

  const id = existing?.id ?? crypto.randomUUID();
  const createdAt = existing?.created_at ?? now;

  db.prepare(
    `INSERT INTO app_associations (id, file_type_key, extension, mime_type, handler_id, handler_label, mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(file_type_key) DO UPDATE SET
       extension = excluded.extension,
       mime_type = excluded.mime_type,
       handler_id = excluded.handler_id,
       handler_label = excluded.handler_label,
       mode = excluded.mode,
       updated_at = excluded.updated_at`
  ).run(
    id,
    input.fileTypeKey,
    input.extension,
    input.mimeType,
    input.handlerId,
    input.handlerLabel,
    input.mode,
    createdAt,
    now
  );

  return {
    id,
    ...input,
    createdAt,
    updatedAt: now,
  };
}

export function deleteAppAssociation(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM app_associations WHERE id = ?').run(id);
}

export function resetAllAppAssociations(db: DatabaseSync): void {
  db.prepare('DELETE FROM app_associations').run();
}

/* ==================== Recycle Bin DAO ==================== */

export function listRecycleBin(db: DatabaseSync): RecycleBinEntry[] {
  const rows = db
    .prepare('SELECT * FROM recycle_bin ORDER BY deleted_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    originalPath: String(r.original_path),
    originalName: String(r.original_name),
    storageProviderId: r.storage_provider_id as StorageProviderId,
    accountId: r.account_id ? String(r.account_id) : null,
    deletedAt: Number(r.deleted_at),
    size: Number(r.size),
    isDirectory: Boolean(r.is_directory),
    mimeType: String(r.mime_type),
    storedBlobName: String(r.stored_blob_name),
    originReason:
      r.origin_reason === 'replaced_original' ? 'replaced_original' : 'deleted',
  }));
}

export function insertRecycleBinEntry(db: DatabaseSync, entry: RecycleBinEntry): void {
  db.prepare(
    `INSERT INTO recycle_bin (id, original_path, original_name, storage_provider_id, account_id, deleted_at, size, is_directory, mime_type, stored_blob_name, origin_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.originalPath,
    entry.originalName,
    entry.storageProviderId,
    entry.accountId,
    entry.deletedAt,
    entry.size,
    entry.isDirectory ? 1 : 0,
    entry.mimeType,
    entry.storedBlobName,
    entry.originReason ?? 'deleted'
  );
}

export function deleteRecycleBinRecord(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM recycle_bin WHERE id = ?').run(id);
}

/* ==================== Operations History DAO ==================== */

export function recordOperation(db: DatabaseSync, op: OperationRecord): void {
  db.prepare(
    `INSERT INTO operation_history (id, type, title, source_path, destination_path, status, progress, total_bytes, processed_bytes, error_message, created_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       progress = excluded.progress,
       processed_bytes = excluded.processed_bytes,
       error_message = excluded.error_message,
       completed_at = excluded.completed_at`
  ).run(
    op.id,
    op.type,
    op.title,
    op.sourcePath,
    op.destinationPath ?? null,
    op.status,
    op.progress,
    op.totalBytes,
    op.processedBytes,
    op.errorMessage ?? null,
    op.createdAt,
    op.completedAt ?? null
  );
}

export function listOperations(db: DatabaseSync, limit = 100): OperationRecord[] {
  const rows = db
    .prepare('SELECT * FROM operation_history ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    type: r.type as OperationRecord['type'],
    title: String(r.title),
    sourcePath: String(r.source_path),
    destinationPath: r.destination_path ? String(r.destination_path) : undefined,
    status: r.status as OperationRecord['status'],
    progress: Number(r.progress),
    totalBytes: Number(r.total_bytes),
    processedBytes: Number(r.processed_bytes),
    errorMessage: r.error_message ? String(r.error_message) : null,
    createdAt: Number(r.created_at),
    completedAt: r.completed_at ? Number(r.completed_at) : null,
  }));
}

/* ==================== Cloud Accounts, Sync, Offline Cache, Backups DAO ==================== */

export function listCloudAccounts(db: DatabaseSync): CloudAccount[] {
  const rows = db
    .prepare('SELECT * FROM cloud_accounts ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    providerId: r.provider_id as StorageProviderId,
    providerName: String(r.provider_name),
    displayName: String(r.display_name),
    accountIdentity: String(r.account_identity),
    endpointUrl: r.endpoint_url ? String(r.endpoint_url) : null,
    status: r.status as CloudAccount['status'],
    statusDetail: String(r.status_detail),
    isDefaultUpload: Boolean(r.is_default_upload),
    isEncryptedTransport: Boolean(r.is_encrypted_transport),
    allowLocalNetwork: Boolean(r.allow_local_network),
    hostKeyFingerprint: r.host_key_fingerprint ? String(r.host_key_fingerprint) : null,
    lastSyncedAt: r.last_synced_at ? Number(r.last_synced_at) : null,
    createdAt: Number(r.created_at),
  }));
}

export function saveCloudAccount(
  db: DatabaseSync,
  account: CloudAccount,
  secretPayload?: Record<string, string>
): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (account.isDefaultUpload) {
      db.prepare('UPDATE cloud_accounts SET is_default_upload = 0').run();
    }
    db.prepare(
      `INSERT INTO cloud_accounts (
        id, provider_id, provider_name, display_name, account_identity, endpoint_url,
        status, status_detail, is_default_upload, is_encrypted_transport, allow_local_network,
        host_key_fingerprint, last_synced_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        display_name = excluded.display_name,
        account_identity = excluded.account_identity,
        endpoint_url = excluded.endpoint_url,
        status = excluded.status,
        status_detail = excluded.status_detail,
        is_default_upload = excluded.is_default_upload,
        is_encrypted_transport = excluded.is_encrypted_transport,
        allow_local_network = excluded.allow_local_network,
        host_key_fingerprint = excluded.host_key_fingerprint,
        last_synced_at = excluded.last_synced_at`
    ).run(
      account.id,
      account.providerId,
      account.providerName,
      account.displayName,
      account.accountIdentity,
      account.endpointUrl ?? null,
      account.status,
      account.statusDetail,
      account.isDefaultUpload ? 1 : 0,
      account.isEncryptedTransport ? 1 : 0,
      account.allowLocalNetwork ? 1 : 0,
      account.hostKeyFingerprint ?? null,
      account.lastSyncedAt ?? null,
      account.createdAt
    );

    if (secretPayload) {
      const encrypted = encryptSecret(JSON.stringify(secretPayload));
      db.prepare(
        `INSERT INTO credential_vault (account_id, encrypted_payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET
           encrypted_payload = excluded.encrypted_payload,
           updated_at = excluded.updated_at`
      ).run(account.id, encrypted, Date.now());
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getAccountCredentials(
  db: DatabaseSync,
  accountId: string
): Record<string, string> | null {
  const row = db
    .prepare('SELECT encrypted_payload FROM credential_vault WHERE account_id = ?')
    .get(accountId) as { encrypted_payload: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(decryptSecret(row.encrypted_payload)) as Record<string, string>;
  } catch {
    return null;
  }
}

export function deleteCloudAccount(db: DatabaseSync, accountId: string): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM credential_vault WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM cloud_accounts WHERE id = ?').run(accountId);
    db.prepare('DELETE FROM sync_pairs WHERE remote_account_id = ?').run(accountId);
    db.prepare('DELETE FROM offline_cache WHERE account_id = ?').run(accountId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listSyncPairs(db: DatabaseSync): SyncPair[] {
  const rows = db
    .prepare('SELECT * FROM sync_pairs ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    localPath: String(r.local_path),
    remoteProviderId: r.remote_provider_id as StorageProviderId,
    remoteAccountId: String(r.remote_account_id),
    remotePath: String(r.remote_path),
    direction: r.direction as SyncPair['direction'],
    conflictPolicy: r.conflict_policy as SyncPair['conflictPolicy'],
    scheduleMinutes: Number(r.schedule_minutes),
    paused: Boolean(r.paused),
    lastRunAt: r.last_run_at ? Number(r.last_run_at) : null,
    lastStatus: r.last_status ? String(r.last_status) : null,
    createdAt: Number(r.created_at),
  }));
}

export function saveSyncPair(db: DatabaseSync, pair: SyncPair): void {
  db.prepare(
    `INSERT INTO sync_pairs (id, name, local_path, remote_provider_id, remote_account_id, remote_path, direction, conflict_policy, schedule_minutes, paused, last_run_at, last_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       direction = excluded.direction,
       conflict_policy = excluded.conflict_policy,
       schedule_minutes = excluded.schedule_minutes,
       paused = excluded.paused,
       last_run_at = excluded.last_run_at,
       last_status = excluded.last_status`
  ).run(
    pair.id,
    pair.name,
    pair.localPath,
    pair.remoteProviderId,
    pair.remoteAccountId,
    pair.remotePath,
    pair.direction,
    pair.conflictPolicy,
    pair.scheduleMinutes,
    pair.paused ? 1 : 0,
    pair.lastRunAt ?? null,
    pair.lastStatus ?? null,
    pair.createdAt
  );
}

export function deleteSyncPair(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM sync_pairs WHERE id = ?').run(id);
}

export function insertSyncHistory(db: DatabaseSync, entry: SyncHistoryEntry): void {
  db.prepare(
    `INSERT INTO sync_history (id, sync_pair_id, sync_pair_name, started_at, completed_at, uploaded_count, downloaded_count, conflict_count, status, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.syncPairId,
    entry.syncPairName,
    entry.startedAt,
    entry.completedAt,
    entry.uploadedCount,
    entry.downloadedCount,
    entry.conflictCount,
    entry.status,
    entry.summary
  );
}

export function listSyncHistory(db: DatabaseSync): SyncHistoryEntry[] {
  const rows = db
    .prepare('SELECT * FROM sync_history ORDER BY completed_at DESC LIMIT 50')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    syncPairId: String(r.sync_pair_id),
    syncPairName: String(r.sync_pair_name),
    startedAt: Number(r.started_at),
    completedAt: Number(r.completed_at),
    uploadedCount: Number(r.uploaded_count),
    downloadedCount: Number(r.downloaded_count),
    conflictCount: Number(r.conflict_count),
    status: r.status as SyncHistoryEntry['status'],
    summary: String(r.summary),
  }));
}

export function listOfflineCache(db: DatabaseSync): OfflineCacheEntry[] {
  const rows = db
    .prepare('SELECT * FROM offline_cache ORDER BY cached_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    storageProviderId: r.storage_provider_id as StorageProviderId,
    accountId: String(r.account_id),
    remotePath: String(r.remote_path),
    itemName: String(r.item_name),
    size: Number(r.size),
    cachedAt: Number(r.cached_at),
    syncState: r.sync_state as OfflineCacheEntry['syncState'],
  }));
}

export function listBackupHistory(db: DatabaseSync): BackupRecord[] {
  const rows = db
    .prepare('SELECT * FROM backup_history ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => {
    let includedScopes: string[] = [];
    try {
      const parsed = JSON.parse(String(r.included_scopes));
      if (Array.isArray(parsed)) {
        includedScopes = parsed.map(String);
      }
    } catch {
      includedScopes = [];
    }
    return {
      id: String(r.id),
      filename: String(r.filename),
      destinationLabel: String(r.destination_label),
      createdAt: Number(r.created_at),
      sizeBytes: Number(r.size_bytes),
      manifestVersion: Number(r.manifest_version),
      sha256: String(r.sha256),
      includedScopes,
      verified: Boolean(r.verified),
    };
  });
}

export function insertBackupRecord(db: DatabaseSync, rec: BackupRecord): void {
  db.prepare(
    `INSERT INTO backup_history (id, filename, destination_label, created_at, size_bytes, manifest_version, sha256, included_scopes, verified)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    rec.id,
    rec.filename,
    rec.destinationLabel,
    rec.createdAt,
    rec.sizeBytes,
    rec.manifestVersion,
    rec.sha256,
    JSON.stringify(rec.includedScopes),
    rec.verified ? 1 : 0
  );
}

export function deleteBackupRecord(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM backup_history WHERE id = ?').run(id);
}

export function listExcludedFolders(db: DatabaseSync): string[] {
  const rows = db.prepare('SELECT path FROM excluded_folders ORDER BY path ASC').all() as Array<{
    path: string;
  }>;
  return rows.map((r) => r.path);
}

export function addExcludedFolder(db: DatabaseSync, folderPath: string): void {
  db.prepare('INSERT OR IGNORE INTO excluded_folders (path, created_at) VALUES (?, ?)').run(
    folderPath,
    Date.now()
  );
}

export function removeExcludedFolder(db: DatabaseSync, folderPath: string): void {
  db.prepare('DELETE FROM excluded_folders WHERE path = ?').run(folderPath);
}
