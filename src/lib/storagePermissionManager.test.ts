import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERMISSION_DENIAL_COOLDOWN_MS,
  StoragePermissionManager,
  describeActiveStorageRoot,
  isStoragePermissionError,
  type ActiveStorageRootKind,
} from './storagePermissionManager';
import type { NativeSafTree, NativeStorageStats } from './capacitorNative';

function createHarness() {
  let nowMs = 1_700_000_000_000;
  let allFiles = false;
  let activeRoot: ActiveStorageRootKind = 'app_private_data';
  let canRead = true;
  let canWrite = true;
  let safTrees: NativeSafTree[] = [];
  let stats: NativeStorageStats = {
    internal: { path: '/storage/emulated/0', totalBytes: 64e9, freeBytes: 32e9, usedBytes: 32e9 },
    sdCard: { path: '/storage/1234-5678', totalBytes: 128e9, freeBytes: 80e9, usedBytes: 48e9 },
    usbOtg: undefined,
  };
  let invalidations = 0;
  let promptCalls = 0;

  const manager = new StoragePermissionManager({
    isNativeAndroid: () => true,
    hasAllFilesAccess: () => allFiles,
    getStorageStats: () => stats,
    getPersistedSafTrees: () => safTrees,
    resolveActiveRoot: async () => ({ root: activeRoot, canRead, canWrite }),
    invalidateStorageCache: () => {
      invalidations += 1;
    },
    requestAllFilesAccess: () => {
      promptCalls += 1;
      return true;
    },
    now: () => nowMs,
  });

  return {
    manager,
    setNow: (ms: number) => {
      nowMs = ms;
    },
    advanceMs: (delta: number) => {
      nowMs += delta;
    },
    setAllFiles: (val: boolean) => {
      allFiles = val;
    },
    setActiveRoot: (root: ActiveStorageRootKind, read = true, write = true) => {
      activeRoot = root;
      canRead = read;
      canWrite = write;
    },
    setSafTrees: (trees: NativeSafTree[]) => {
      safTrees = trees;
    },
    setStats: (next: NativeStorageStats) => {
      stats = next;
    },
    getInvalidations: () => invalidations,
    getPromptCalls: () => promptCalls,
  };
}

test('StoragePermissionManager honestly labels App-Private Storage vs Shared Internal Storage', () => {
  const appPrivate = describeActiveStorageRoot('app_private_data');
  assert.equal(appPrivate.label, 'App-Private Storage (Scoped)');
  assert.doesNotMatch(appPrivate.label, /^Shared Internal Storage$/i);

  const shared = describeActiveStorageRoot('external_storage');
  assert.equal(shared.label, 'Shared Internal Storage');

  assert.equal(isStoragePermissionError(new Error('EACCES: permission denied')), true);
  assert.equal(isStoragePermissionError(new Error('SecurityException: revoked')), true);
  assert.equal(isStoragePermissionError(new Error('Network timeout')), false);
});

test('StoragePermissionManager handles initial denial, cooldown (no nagging), grant after denial, and Settings revocation', async () => {
  const h = createHarness();

  // Initial state: no All Files Access -> App-Private Storage (Scoped)
  const snap1 = await h.manager.refresh('initial');
  assert.equal(snap1.activeRoot, 'app_private_data');
  assert.equal(snap1.activeLocationLabel, 'App-Private Storage (Scoped)');
  assert.equal(snap1.permissionState, 'app_private_only');
  assert.equal(h.getInvalidations(), 1);

  // User declines permission -> cooldown suppresses automatic nagging prompts
  const deniedSnap = h.manager.recordPermissionDenial();
  assert.equal(deniedSnap.denialCount, 1);
  assert.equal(deniedSnap.canAutoPrompt, false);
  const autoBlocked = h.manager.requestAllFilesAccess(false);
  assert.equal(autoBlocked.prompted, false);
  assert.equal(h.getPromptCalls(), 0);

  // Explicit user-initiated click in Settings is always allowed
  const manualPrompt = h.manager.requestAllFilesAccess(true);
  assert.equal(manualPrompt.prompted, true);
  assert.equal(h.getPromptCalls(), 1);

  // After cooldown passes, automatic prompt becomes eligible again
  h.advanceMs(PERMISSION_DENIAL_COOLDOWN_MS + 1000);
  assert.equal(h.manager.canShowAutomaticPrompt(), true);

  // User grants All Files Access and returns to app (resume)
  h.setAllFiles(true);
  h.setActiveRoot('external_storage', true, true);
  const grantedSnap = await h.manager.refresh('resume');
  assert.equal(grantedSnap.activeRoot, 'external_storage');
  assert.equal(grantedSnap.activeLocationLabel, 'Shared Internal Storage');
  assert.equal(grantedSnap.permissionState, 'granted_all_files');
  assert.equal(grantedSnap.rootChangedWithoutMigration, true);
  assert.equal(grantedSnap.denialCount, 0);
  assert.equal(h.getInvalidations(), 2);

  // Permission revoked later in Android Settings -> cache invalidated, switched safely without migrating files
  h.setAllFiles(false);
  h.setActiveRoot('app_private_data', true, true);
  const revokedSnap = await h.manager.refresh('settings_return');
  assert.equal(revokedSnap.permissionState, 'revoked');
  assert.equal(revokedSnap.activeRoot, 'app_private_data');
  assert.equal(revokedSnap.rootChangedWithoutMigration, true);
  assert.match(revokedSnap.recoveryMessage || '', /revoked/i);
  assert.match(revokedSnap.recoveryMessage || '', /without moving existing files/i);
  assert.equal(h.getInvalidations(), 3);
});

test('StoragePermissionManager detects revoked SAF grants and handles SD Card disconnect cleanly', async () => {
  const h = createHarness();
  const safUri = 'content://com.android.externalstorage.documents/tree/primary%3ADownloads';

  h.setSafTrees([
    {
      uri: safUri,
      label: 'Downloads',
      canRead: true,
      canWrite: true,
      persistedTime: 1_700_000_000_000,
    },
  ]);
  const withSaf = await h.manager.refresh('saf_grant');
  assert.equal(withSaf.safTrees.length, 1);
  assert.equal(withSaf.revokedSafUris.length, 0);
  assert.equal(withSaf.sdCardAvailable, true);

  // Android revokes the SAF URI externally
  h.setSafTrees([]);
  const afterRevoke = await h.manager.refresh('resume');
  assert.deepEqual(afterRevoke.revokedSafUris, [safUri]);
  assert.match(afterRevoke.recoveryMessage || '', /revoked by Android/i);

  // SD Card disconnected mid-operation
  h.setStats({
    internal: { path: '/storage/emulated/0', totalBytes: 64e9, freeBytes: 32e9, usedBytes: 32e9 },
    sdCard: undefined,
    usbOtg: undefined,
  });
  const afterDisconnect = await h.manager.handleRemovableVolumeDisconnect('SD Card', 'copy');
  assert.equal(afterDisconnect.sdCardAvailable, false);
  assert.match(afterDisconnect.recoveryMessage || '', /SD Card was disconnected during copy/i);
});

test('StoragePermissionManager persists SAF grants across restarts, distinguishes external revocation from explicit release, and validates grants before operations', async () => {
  const backingStore = new Map<string, string>();
  const persistenceStore = {
    getItem: (key: string) => backingStore.get(key) ?? null,
    setItem: (key: string, value: string) => {
      backingStore.set(key, value);
    },
  };

  const safUriA = 'content://com.android.externalstorage.documents/tree/primary%3AProjects';
  const safUriB = 'content://com.android.externalstorage.documents/tree/1234-5678%3ABackups';
  const readOnlyUri = 'content://com.android.externalstorage.documents/tree/primary%3AReadOnlyDocs';

  let currentTrees: NativeSafTree[] = [
    { uri: safUriA, label: 'Projects', canRead: true, canWrite: true, persistedTime: 1_700_000_000_000 },
    { uri: safUriB, label: 'Backups', canRead: true, canWrite: true, persistedTime: 1_700_000_000_100 },
    { uri: readOnlyUri, label: 'ReadOnlyDocs', canRead: true, canWrite: false, persistedTime: 1_700_000_000_200 },
  ];

  const makeManager = () =>
    new StoragePermissionManager({
      isNativeAndroid: () => true,
      hasAllFilesAccess: () => false,
      getStorageStats: () => ({
        internal: { path: '/storage/emulated/0', totalBytes: 64e9, freeBytes: 32e9, usedBytes: 32e9 },
      }),
      getPersistedSafTrees: () => currentTrees,
      resolveActiveRoot: async () => ({ root: 'app_private_data', canRead: true, canWrite: true }),
      invalidateStorageCache: () => {},
      requestAllFilesAccess: () => true,
      persistenceStore,
    });

  // Session 1: grant 3 SAF folders and explicitly release safUriB
  const session1 = makeManager();
  await session1.refresh('saf_grant');
  assert.equal(session1.getPersistedSafHistory().length, 3);

  // Pre-operation validation checks
  assert.equal(session1.validateSafGrant(safUriA, true).valid, true);
  const roCheck = session1.validateSafGrant(readOnlyUri, true);
  assert.equal(roCheck.valid, false);
  assert.equal(roCheck.errorCode, 'READ_ONLY_GRANT');
  assert.equal(session1.validateSafGrant(readOnlyUri, false).valid, true);
  const unknownCheck = session1.validateSafGrant('content://unknown/tree/foo', false);
  assert.equal(unknownCheck.valid, false);
  assert.equal(unknownCheck.errorCode, 'NOT_GRANTED');

  // Explicitly release safUriB
  session1.recordExplicitSafRelease(safUriB);
  currentTrees = currentTrees.filter((t) => t.uri !== safUriB);
  await session1.refresh('saf_revoke');

  // Simulate app restart after Android externally revokes safUriA
  currentTrees = currentTrees.filter((t) => t.uri !== safUriA);
  const session2 = makeManager();
  const afterRestart = await session2.refresh('initial');

  // safUriA should be flagged as externally revoked across restart; safUriB was explicitly released so NOT flagged
  assert.deepEqual(afterRestart.revokedSafUris, [safUriA]);
  assert.match(afterRestart.recoveryMessage || '', /revoked by Android/i);

  const revokedCheck = session2.validateSafGrant(safUriA, false);
  assert.equal(revokedCheck.valid, false);
  assert.equal(revokedCheck.revoked, true);
  assert.equal(revokedCheck.errorCode, 'PERMISSION_REVOKED');

  const releasedCheck = session2.validateSafGrant(safUriB, false);
  assert.equal(releasedCheck.valid, false);
  assert.equal(releasedCheck.revoked, false);
  assert.equal(releasedCheck.errorCode, 'NOT_GRANTED');
});

