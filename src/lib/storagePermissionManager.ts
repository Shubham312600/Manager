import type { NativeSafTree, NativeStorageStats } from './capacitorNative';

export type ActiveStorageRootKind =
  | 'external_storage'
  | 'documents'
  | 'app_private_data'
  | 'local_backend';

export type StoragePermissionState =
  | 'granted_all_files'
  | 'scoped_documents'
  | 'app_private_only'
  | 'revoked'
  | 'desktop_local_workspace';

export type StorageRefreshReason =
  | 'initial'
  | 'resume'
  | 'settings_return'
  | 'saf_grant'
  | 'saf_revoke'
  | 'permission_error'
  | 'volume_disconnect'
  | 'manual';

export interface StorageAccessSnapshot {
  isNativeAndroid: boolean;
  activeRoot: ActiveStorageRootKind;
  activeLocationLabel: string;
  activeLocationDescription: string;
  readWriteCapability: 'read_write' | 'read_only' | 'restricted';
  permissionState: StoragePermissionState;
  hasAllFilesAccess: boolean;
  safTrees: NativeSafTree[];
  revokedSafUris: string[];
  sdCardAvailable: boolean;
  usbOtgAvailable: boolean;
  lastCheckedAt: number;
  lastRefreshReason: StorageRefreshReason;
  rootChangedWithoutMigration: boolean;
  recoveryMessage: string | null;
  denialCount: number;
  canAutoPrompt: boolean;
  nextAutoPromptAt: number | null;
}

export interface PersistedSafGrantRecord {
  uri: string;
  label: string;
  canRead: boolean;
  canWrite: boolean;
  grantedAt: number;
  lastVerifiedAt: number;
  explicitlyReleased?: boolean;
}

export interface SafGrantPersistenceStore {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface StoragePermissionProbeAdapter {
  isNativeAndroid: () => boolean;
  hasAllFilesAccess: () => boolean;
  getStorageStats: () => NativeStorageStats | null;
  getPersistedSafTrees: () => NativeSafTree[];
  resolveActiveRoot: () => Promise<{
    root: ActiveStorageRootKind;
    canRead: boolean;
    canWrite: boolean;
  }>;
  invalidateStorageCache: () => void;
  requestAllFilesAccess: () => boolean;
  now?: () => number;
  persistenceStore?: SafGrantPersistenceStore;
}

export const PERMISSION_DENIAL_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes between automatic prompts
export const SAF_GRANT_HISTORY_STORAGE_KEY = 'zmanager_saf_grants_history_v1';

function getDefaultPersistenceStore(): SafGrantPersistenceStore | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // storage unavailable
  }
  return null;
}

export function describeActiveStorageRoot(root: ActiveStorageRootKind): {
  label: string;
  description: string;
} {
  switch (root) {
    case 'external_storage':
      return {
        label: 'Shared Internal Storage',
        description:
          'Full Android shared storage (/storage/emulated/0) via All Files Access.',
      };
    case 'documents':
      return {
        label: 'Scoped Documents Storage',
        description:
          'Android Documents directory (scoped storage). Grant All Files Access or pick SAF folders for full device browsing.',
      };
    case 'app_private_data':
      return {
        label: 'App-Private Storage (Scoped)',
        description:
          'Private app sandbox only (not Shared Internal Storage). Files here stay separate; grant All Files Access or add SAF folders to access shared storage.',
      };
    case 'local_backend':
    default:
      return {
        label: 'Local Managed Workspace',
        description:
          'Local server storage workspace on desktop/web.',
      };
  }
}

export function isStoragePermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /EACCES|EPERM|permission denied|SecurityException|revoked|not writable|access denied/i.test(
    msg
  );
}

export class StoragePermissionManager {
  private adapter: StoragePermissionProbeAdapter;
  private persistenceStore: SafGrantPersistenceStore | null;
  private persistedSafRecords = new Map<string, PersistedSafGrantRecord>();
  private knownSafUris = new Set<string>();
  private lastRoot: ActiveStorageRootKind | null = null;
  private hadAllFilesBefore = false;
  private denialCount = 0;
  private nextAutoPromptAt: number | null = null;
  private snapshot: StorageAccessSnapshot;
  private listeners = new Set<(snap: StorageAccessSnapshot) => void>();

  constructor(adapter: StoragePermissionProbeAdapter) {
    this.adapter = adapter;
    this.persistenceStore = adapter.persistenceStore ?? getDefaultPersistenceStore();
    this.loadPersistedSafHistory();

    const isNative = adapter.isNativeAndroid();
    const initialRoot: ActiveStorageRootKind = isNative ? 'app_private_data' : 'local_backend';
    const desc = describeActiveStorageRoot(initialRoot);
    this.snapshot = {
      isNativeAndroid: isNative,
      activeRoot: initialRoot,
      activeLocationLabel: desc.label,
      activeLocationDescription: desc.description,
      readWriteCapability: 'read_write',
      permissionState: isNative ? 'app_private_only' : 'desktop_local_workspace',
      hasAllFilesAccess: !isNative,
      safTrees: [],
      revokedSafUris: [],
      sdCardAvailable: false,
      usbOtgAvailable: false,
      lastCheckedAt: this.now(),
      lastRefreshReason: 'initial',
      rootChangedWithoutMigration: false,
      recoveryMessage: null,
      denialCount: 0,
      canAutoPrompt: true,
      nextAutoPromptAt: null,
    };
  }

  private now(): number {
    return this.adapter.now ? this.adapter.now() : Date.now();
  }

  private loadPersistedSafHistory(): void {
    if (!this.persistenceStore) return;
    try {
      const raw = this.persistenceStore.getItem(SAF_GRANT_HISTORY_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as PersistedSafGrantRecord[];
      if (!Array.isArray(parsed)) return;
      for (const rec of parsed) {
        if (rec && typeof rec.uri === 'string' && rec.uri.trim()) {
          this.persistedSafRecords.set(rec.uri, rec);
          if (!rec.explicitlyReleased) {
            this.knownSafUris.add(rec.uri);
          }
        }
      }
    } catch {
      // ignore corrupted persistence
    }
  }

  private savePersistedSafHistory(): void {
    if (!this.persistenceStore) return;
    try {
      const records = Array.from(this.persistedSafRecords.values());
      this.persistenceStore.setItem(SAF_GRANT_HISTORY_STORAGE_KEY, JSON.stringify(records));
    } catch {
      // ignore storage quota errors
    }
  }

  public getPersistedSafHistory(): PersistedSafGrantRecord[] {
    return Array.from(this.persistedSafRecords.values());
  }

  /**
   * Marks a SAF tree grant as intentionally released by the user so subsequent
   * refreshes do not misclassify it as an external Android revocation.
   */
  public recordExplicitSafRelease(treeUri: string): void {
    const clean = (treeUri || '').trim();
    if (!clean) return;
    const existing = this.persistedSafRecords.get(clean);
    if (existing) {
      this.persistedSafRecords.set(clean, {
        ...existing,
        explicitlyReleased: true,
        lastVerifiedAt: this.now(),
      });
    }
    this.knownSafUris.delete(clean);
    this.savePersistedSafHistory();
  }

  /**
   * Validates that a target SAF tree URI is still actively persisted by Android
   * and holds required read/write flags BEFORE performing a sensitive operation.
   * Never silently switches to another directory if the grant is missing or revoked.
   */
  public validateSafGrant(
    treeUri: string,
    requireWrite = false
  ): {
    valid: boolean;
    revoked: boolean;
    tree?: NativeSafTree;
    errorCode?: 'NOT_GRANTED' | 'PERMISSION_REVOKED' | 'READ_ONLY_GRANT';
    error?: string;
  } {
    const clean = (treeUri || '').trim();
    if (!clean) {
      return {
        valid: false,
        revoked: false,
        errorCode: 'NOT_GRANTED',
        error: 'No SAF folder URI was provided.',
      };
    }

    const activeTrees = this.adapter.getPersistedSafTrees();
    const match = activeTrees.find((t) => t.uri === clean);
    if (!match) {
      const wasKnown = this.knownSafUris.has(clean) || Boolean(this.persistedSafRecords.get(clean) && !this.persistedSafRecords.get(clean)?.explicitlyReleased);
      return {
        valid: false,
        revoked: wasKnown,
        errorCode: wasKnown ? 'PERMISSION_REVOKED' : 'NOT_GRANTED',
        error: wasKnown
          ? 'Folder access permission was revoked by Android or the storage volume was disconnected. Re-authorize this folder via SAF before retrying.'
          : 'This folder does not have a persisted SAF access grant. Select the folder via Android folder picker first.',
      };
    }

    if (requireWrite && !match.canWrite) {
      return {
        valid: false,
        revoked: false,
        tree: match,
        errorCode: 'READ_ONLY_GRANT',
        error: `SAF grant for "${match.label || clean}" is read-only. Re-grant read/write access to modify files.`,
      };
    }

    return { valid: true, revoked: false, tree: match };
  }

  public getSnapshot(): StorageAccessSnapshot {
    return { ...this.snapshot, safTrees: [...this.snapshot.safTrees], revokedSafUris: [...this.snapshot.revokedSafUris] };
  }

  public subscribe(listener: (snap: StorageAccessSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // isolate subscriber failures
      }
    }
  }

  /**
   * Records a user permission denial and enforces cooldown so ZManager never
   * loops or nags the user with repeated prompts.
   */
  public recordPermissionDenial(): StorageAccessSnapshot {
    const now = this.now();
    this.denialCount += 1;
    this.nextAutoPromptAt = now + PERMISSION_DENIAL_COOLDOWN_MS;
    this.snapshot = {
      ...this.snapshot,
      denialCount: this.denialCount,
      canAutoPrompt: false,
      nextAutoPromptAt: this.nextAutoPromptAt,
      recoveryMessage:
        'Storage permission was declined. ZManager remains usable in App-Private Storage (Scoped) or with SAF folders. You can grant access anytime from Settings → Storage Access.',
    };
    this.emit();
    return this.getSnapshot();
  }

  public canShowAutomaticPrompt(): boolean {
    if (!this.adapter.isNativeAndroid()) return false;
    if (this.snapshot.hasAllFilesAccess) return false;
    if (this.nextAutoPromptAt === null) return true;
    return this.now() >= this.nextAutoPromptAt;
  }

  /**
   * Triggers Android All Files Access settings. When `userInitiated` is false,
   * respects denial cooldown to avoid nagging.
   */
  public requestAllFilesAccess(userInitiated = true): { prompted: boolean; reason?: string } {
    if (!this.adapter.isNativeAndroid()) {
      return { prompted: false, reason: 'All Files Access applies only on Android devices.' };
    }
    if (!userInitiated && !this.canShowAutomaticPrompt()) {
      return {
        prompted: false,
        reason: 'Automatic permission prompt suppressed during cooldown after prior denial.',
      };
    }
    const ok = this.adapter.requestAllFilesAccess();
    return { prompted: ok };
  }

  /**
   * Invalidates cached native directory state, re-probes All Files Access,
   * active root, removable volumes, and persisted SAF grants (including grants
   * remembered across app restarts). Never automatically moves user files when
   * active root changes.
   */
  public async refresh(reason: StorageRefreshReason = 'manual'): Promise<StorageAccessSnapshot> {
    const now = this.now();
    this.adapter.invalidateStorageCache();

    const isNative = this.adapter.isNativeAndroid();
    if (!isNative) {
      const desc = describeActiveStorageRoot('local_backend');
      this.snapshot = {
        ...this.snapshot,
        isNativeAndroid: false,
        activeRoot: 'local_backend',
        activeLocationLabel: desc.label,
        activeLocationDescription: desc.description,
        readWriteCapability: 'read_write',
        permissionState: 'desktop_local_workspace',
        hasAllFilesAccess: true,
        safTrees: [],
        revokedSafUris: [],
        lastCheckedAt: now,
        lastRefreshReason: reason,
        rootChangedWithoutMigration: false,
        recoveryMessage: null,
        canAutoPrompt: false,
      };
      this.emit();
      return this.getSnapshot();
    }

    const hasAllFiles = this.adapter.hasAllFilesAccess();
    const stats = this.adapter.getStorageStats();
    const currentTrees = this.adapter.getPersistedSafTrees();
    const currentTreeUris = new Set(currentTrees.map((t) => t.uri));

    // Detect SAF folder grants revoked externally (including across app restarts/reboots)
    const revokedSafUris: string[] = [];
    if (reason !== 'saf_revoke') {
      for (const prevUri of this.knownSafUris) {
        if (!currentTreeUris.has(prevUri)) {
          revokedSafUris.push(prevUri);
        }
      }
    }

    // Update durable SAF grant history
    for (const tree of currentTrees) {
      const existing = this.persistedSafRecords.get(tree.uri);
      this.persistedSafRecords.set(tree.uri, {
        uri: tree.uri,
        label: tree.label || existing?.label || tree.uri,
        canRead: Boolean(tree.canRead),
        canWrite: Boolean(tree.canWrite),
        grantedAt: existing?.grantedAt ?? (tree.persistedTime || now),
        lastVerifiedAt: now,
        explicitlyReleased: false,
      });
    }
    if (reason === 'saf_revoke') {
      for (const prevUri of this.knownSafUris) {
        if (!currentTreeUris.has(prevUri)) {
          const existing = this.persistedSafRecords.get(prevUri);
          if (existing) {
            this.persistedSafRecords.set(prevUri, {
              ...existing,
              explicitlyReleased: true,
              lastVerifiedAt: now,
            });
          }
        }
      }
    }
    this.knownSafUris = currentTreeUris;
    this.savePersistedSafHistory();

    const resolved = await this.adapter.resolveActiveRoot();
    const rootChanged = this.lastRoot !== null && this.lastRoot !== resolved.root;
    const wasRevoked = this.hadAllFilesBefore && !hasAllFiles;

    if (hasAllFiles) {
      // Clear denial cooldown once granted
      this.denialCount = 0;
      this.nextAutoPromptAt = null;
    }

    this.hadAllFilesBefore = hasAllFiles;
    this.lastRoot = resolved.root;

    let permissionState: StoragePermissionState;
    if (wasRevoked) {
      permissionState = 'revoked';
    } else if (hasAllFiles && resolved.root === 'external_storage') {
      permissionState = 'granted_all_files';
    } else if (resolved.root === 'documents') {
      permissionState = 'scoped_documents';
    } else {
      permissionState = 'app_private_only';
    }

    const readWriteCapability: StorageAccessSnapshot['readWriteCapability'] =
      resolved.canRead && resolved.canWrite
        ? 'read_write'
        : resolved.canRead
        ? 'read_only'
        : 'restricted';

    let recoveryMessage: string | null = null;
    if (wasRevoked) {
      recoveryMessage =
        'All Files Access was revoked in Android Settings. ZManager switched to App-Private Storage (Scoped) without moving existing files. Re-grant permission in Settings → Storage Access to browse Shared Internal Storage.';
    } else if (revokedSafUris.length > 0) {
      recoveryMessage = `${revokedSafUris.length} persisted folder grant(s) were revoked by Android. Re-grant folder access via SAF to resume browsing those directories.`;
    } else if (reason === 'permission_error') {
      recoveryMessage =
        'A storage permission error occurred. Cached storage handles were invalidated and refreshed.';
    } else if (rootChanged) {
      recoveryMessage =
        'Active storage root changed. Existing files remain safely in their original location (no automatic file migration).';
    }

    const desc = describeActiveStorageRoot(resolved.root);
    this.snapshot = {
      isNativeAndroid: true,
      activeRoot: resolved.root,
      activeLocationLabel: desc.label,
      activeLocationDescription: desc.description,
      readWriteCapability,
      permissionState,
      hasAllFilesAccess: hasAllFiles,
      safTrees: currentTrees,
      revokedSafUris,
      sdCardAvailable: Boolean(stats?.sdCard),
      usbOtgAvailable: Boolean(stats?.usbOtg),
      lastCheckedAt: now,
      lastRefreshReason: reason,
      rootChangedWithoutMigration: rootChanged,
      recoveryMessage,
      denialCount: this.denialCount,
      canAutoPrompt: !hasAllFiles && (this.nextAutoPromptAt === null || now >= this.nextAutoPromptAt),
      nextAutoPromptAt: this.nextAutoPromptAt,
    };

    this.emit();
    return this.getSnapshot();
  }

  /**
   * Handles removable SD Card / USB OTG disconnection mid-operation cleanly
   * without corrupting state or losing data.
   */
  public async handleRemovableVolumeDisconnect(
    volumeLabel: 'SD Card' | 'USB OTG',
    operationName = 'file operation'
  ): Promise<StorageAccessSnapshot> {
    const snap = await this.refresh('volume_disconnect');
    this.snapshot = {
      ...snap,
      recoveryMessage: `${volumeLabel} was disconnected during ${operationName}. Operation halted cleanly; reconnect the volume or re-grant SAF access to retry.`,
    };
    this.emit();
    return this.getSnapshot();
  }
}
