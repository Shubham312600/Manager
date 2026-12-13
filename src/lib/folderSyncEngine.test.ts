import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFolderSyncPlan,
  compareFolderSnapshots,
  DEFAULT_SYNC_MODE,
  matchesBackupFilters,
  selectBackupsToPruneByRetention,
  type FolderSyncDiffStatus,
} from './folderSyncEngine';

test('DEFAULT_SYNC_MODE is strictly non-destructive preview_only', () => {
  assert.equal(DEFAULT_SYNC_MODE, 'preview_only');
});

test('compareFolderSnapshots classifies all 8 diff states and never treats timestamp equality as proof of identity', () => {
  const lastSyncedAt = 10_000;
  const report = compareFolderSnapshots(
    [
      { relativePath: 'only-src.txt', size: 100, modifiedAt: 5_000 },
      { relativePath: 'same-no-hash.txt', size: 200, modifiedAt: 5_000 },
      { relativePath: 'same-verified.txt', size: 200, modifiedAt: 5_000, sha256: 'aaa111' },
      { relativePath: 'size-diff.txt', size: 300, modifiedAt: 5_000 },
      { relativePath: 'time-diff.txt', size: 400, modifiedAt: 9_000 },
      { relativePath: 'hash-diff.txt', size: 500, modifiedAt: 5_000, sha256: 'src_hash' },
      { relativePath: 'both-edited.txt', size: 600, modifiedAt: 15_000, sha256: 'hash_a' },
      { relativePath: 'locked.txt', size: 700, modifiedAt: 5_000, accessible: false, inaccessibleReason: 'SAF permission revoked' },
    ],
    [
      { relativePath: 'only-dst.txt', size: 150, modifiedAt: 5_000 },
      { relativePath: 'same-no-hash.txt', size: 200, modifiedAt: 5_500 },
      { relativePath: 'same-verified.txt', size: 200, modifiedAt: 5_000, sha256: 'AAA111' },
      { relativePath: 'size-diff.txt', size: 350, modifiedAt: 5_000 },
      { relativePath: 'time-diff.txt', size: 400, modifiedAt: 2_000 },
      { relativePath: 'hash-diff.txt', size: 500, modifiedAt: 5_000, sha256: 'dst_hash' },
      { relativePath: 'both-edited.txt', size: 610, modifiedAt: 16_000, sha256: 'hash_b' },
      { relativePath: 'locked.txt', size: 700, modifiedAt: 5_000 },
    ],
    { timestampToleranceMs: 2000, lastSyncedAt }
  );

  const byPath = new Map(report.entries.map((e) => [e.relativePath, e]));

  const expectedStatuses: Record<string, FolderSyncDiffStatus> = {
    'only-src.txt': 'source_only',
    'only-dst.txt': 'destination_only',
    'same-no-hash.txt': 'same_size_timestamp',
    'same-verified.txt': 'same_size_timestamp',
    'size-diff.txt': 'changed_size',
    'time-diff.txt': 'changed_timestamp',
    'hash-diff.txt': 'checksum_mismatch',
    'both-edited.txt': 'conflict',
    'locked.txt': 'inaccessible',
  };

  for (const [p, expected] of Object.entries(expectedStatuses)) {
    assert.equal(byPath.get(p)?.status, expected, `Expected ${p} to be ${expected}`);
  }

  // Crucial security/correctness invariant: matching size + timestamp WITHOUT checksum is NOT verified identical
  const unverifiedSame = byPath.get('same-no-hash.txt')!;
  assert.equal(unverifiedSame.verifiedIdentical, false);
  assert.equal(unverifiedSame.requiresChecksumForProof, true);

  // Matching size + timestamp + matching SHA-256 IS verified identical
  const verifiedSame = byPath.get('same-verified.txt')!;
  assert.equal(verifiedSame.verifiedIdentical, true);
  assert.equal(verifiedSame.requiresChecksumForProof, false);

  // Matching size + timestamp with differing SHA-256 is checksum_mismatch
  const hashDiff = byPath.get('hash-diff.txt')!;
  assert.equal(hashDiff.status, 'checksum_mismatch');
  assert.equal(hashDiff.verifiedIdentical, false);
});

test('buildFolderSyncPlan supports all 5 sync modes and all 6 conflict resolutions non-destructively', () => {
  const report = compareFolderSnapshots(
    [
      { relativePath: 'a.txt', size: 10, modifiedAt: 20_000 },
      { relativePath: 'c.txt', size: 10, modifiedAt: 20_000, sha256: '111' },
    ],
    [
      { relativePath: 'b.txt', size: 20, modifiedAt: 20_000 },
      { relativePath: 'c.txt', size: 15, modifiedAt: 21_000, sha256: '222' },
    ],
    { lastSyncedAt: 10_000 }
  );

  // 1. preview_only performs zero writes
  const preview = buildFolderSyncPlan({ report, mode: 'preview_only' });
  assert.equal(preview.cancelled, false);
  assert.ok(preview.actions.every((a) => a.action === 'skip'));

  // 2. one_way_source_to_dest copies source_only & updates diffs, preserves destination_only
  const s2d = buildFolderSyncPlan({ report, mode: 'one_way_source_to_dest' });
  assert.equal(s2d.actions.find((a) => a.relativePath === 'a.txt')?.action, 'copy_to_dest');
  assert.equal(s2d.actions.find((a) => a.relativePath === 'b.txt')?.action, 'skip');
  assert.equal(s2d.actions.find((a) => a.relativePath === 'c.txt')?.action, 'copy_to_dest');

  // 3. one_way_dest_to_source copies destination_only & updates diffs, preserves source_only
  const d2s = buildFolderSyncPlan({ report, mode: 'one_way_dest_to_source' });
  assert.equal(d2s.actions.find((a) => a.relativePath === 'a.txt')?.action, 'skip');
  assert.equal(d2s.actions.find((a) => a.relativePath === 'b.txt')?.action, 'copy_to_source');
  assert.equal(d2s.actions.find((a) => a.relativePath === 'c.txt')?.action, 'copy_to_source');

  // 4. two_way with each conflict resolution
  assert.equal(
    buildFolderSyncPlan({ report, mode: 'two_way', conflictResolutions: { 'c.txt': 'keep_source' } })
      .actions.find((a) => a.relativePath === 'c.txt')?.action,
    'copy_to_dest'
  );
  assert.equal(
    buildFolderSyncPlan({ report, mode: 'two_way', conflictResolutions: { 'c.txt': 'keep_destination' } })
      .actions.find((a) => a.relativePath === 'c.txt')?.action,
    'copy_to_source'
  );
  assert.equal(
    buildFolderSyncPlan({ report, mode: 'two_way', conflictResolutions: { 'c.txt': 'keep_both' } })
      .actions.find((a) => a.relativePath === 'c.txt')?.action,
    'keep_both'
  );
  assert.equal(
    buildFolderSyncPlan({ report, mode: 'two_way', conflictResolutions: { 'c.txt': 'compare' } })
      .actions.find((a) => a.relativePath === 'c.txt')?.action,
    'needs_compare'
  );
  assert.equal(
    buildFolderSyncPlan({ report, mode: 'two_way', conflictResolutions: { 'c.txt': 'skip' } })
      .actions.find((a) => a.relativePath === 'c.txt')?.action,
    'skip'
  );
  const cancelled = buildFolderSyncPlan({
    report,
    mode: 'two_way',
    conflictResolutions: { 'c.txt': 'cancel' },
  });
  assert.equal(cancelled.cancelled, true);

  // 5. selected_items only plans selected paths
  const selected = buildFolderSyncPlan({
    report,
    mode: 'selected_items',
    selectedPaths: ['a.txt'],
  });
  assert.equal(selected.actions.length, 1);
  assert.equal(selected.actions[0].relativePath, 'a.txt');
});

test('backup glob filters and retention pruning work accurately', () => {
  assert.equal(matchesBackupFilters('docs/report.pdf', ['*.pdf'], ['tmp/**']), true);
  assert.equal(matchesBackupFilters('tmp/draft.pdf', ['*.pdf'], ['tmp/**']), false);
  assert.equal(matchesBackupFilters('notes/readme.txt', ['*.pdf'], []), false);
  assert.equal(matchesBackupFilters('notes/readme.txt', [], ['*.log']), true);
  assert.equal(matchesBackupFilters('logs/app.log', [], ['*.log']), false);

  const backups = [
    { id: 'b1', createdAt: 100 },
    { id: 'b2', createdAt: 300 },
    { id: 'b3', createdAt: 200 },
    { id: 'b4', createdAt: 400 },
  ];
  const toPrune = selectBackupsToPruneByRetention(backups, 2);
  assert.deepEqual(
    toPrune.map((b) => b.id),
    ['b3', 'b1']
  );
  assert.deepEqual(selectBackupsToPruneByRetention(backups, 5), []);
});
