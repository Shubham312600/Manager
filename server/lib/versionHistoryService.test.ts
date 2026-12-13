import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { INTERNAL_ROOT } from './storageService';
import {
  createFileVersionSnapshot,
  deleteFileVersion,
  listFileVersions,
  restoreFileVersion,
} from './versionHistoryService';

test('File Version History supports snapshotting, SHA-256 deduplication, non-destructive restore, restore-as-copy, delete, and traversal rejection', async () => {
  const relDir = `__ver_hist_test_${Date.now()}`;
  const absDir = path.join(INTERNAL_ROOT, relDir);
  const relFile = `${relDir}/notes.txt`;
  const absFile = path.join(INTERNAL_ROOT, relFile);
  const createdVersionIds: string[] = [];

  await fs.mkdir(absDir, { recursive: true });
  await fs.writeFile(absFile, 'version-one-content', 'utf8');

  try {
    // 1. Initial snapshot
    const snap1 = await createFileVersionSnapshot(relFile, 'Initial draft');
    assert.equal(snap1.deduplicated, false);
    assert.equal(snap1.version.relPath, relFile);
    assert.equal(snap1.version.note, 'Initial draft');
    createdVersionIds.push(snap1.version.id);

    // 2. Identical content deduplicates cleanly
    const snap1Dup = await createFileVersionSnapshot(relFile, 'Duplicate check');
    assert.equal(snap1Dup.deduplicated, true);
    assert.equal(snap1Dup.version.id, snap1.version.id);

    // 3. Modify file and create second snapshot
    await fs.writeFile(absFile, 'version-two-updated', 'utf8');
    const snap2 = await createFileVersionSnapshot(relFile, 'Second revision');
    assert.equal(snap2.deduplicated, false);
    assert.notEqual(snap2.version.sha256, snap1.version.sha256);
    createdVersionIds.push(snap2.version.id);

    // 4. List versions scoped to file
    const listed = await listFileVersions(relFile);
    assert.equal(listed.versions.length, 2);
    assert.match(listed.scopeNote, /local storage/i);

    // 5. Restore-as-copy preserves current file and creates new file
    const copyRes = await restoreFileVersion(snap1.version.id, { restoreAsCopy: true });
    assert.notEqual(copyRes.restoredPath, relFile);
    assert.equal(copyRes.preRestoreSnapshotId, null);
    const copiedContent = await fs.readFile(path.join(INTERNAL_ROOT, copyRes.restoredPath), 'utf8');
    assert.equal(copiedContent, 'version-one-content');
    const currentStillV2 = await fs.readFile(absFile, 'utf8');
    assert.equal(currentStillV2, 'version-two-updated');

    // 6. Modify live file again, then restore v1 in-place -> auto-snapshots live v3 before overwriting
    await fs.writeFile(absFile, 'version-three-unsaved', 'utf8');
    const inPlaceRes = await restoreFileVersion(snap1.version.id, { restoreAsCopy: false });
    assert.equal(inPlaceRes.restoredPath, relFile);
    assert.ok(inPlaceRes.preRestoreSnapshotId, 'In-place restore must auto-snapshot live file first');
    createdVersionIds.push(inPlaceRes.preRestoreSnapshotId!);
    const restoredLive = await fs.readFile(absFile, 'utf8');
    assert.equal(restoredLive, 'version-one-content');

    // 7. Reject path traversal & invalid version IDs
    await assert.rejects(() => createFileVersionSnapshot('../../etc/passwd'), /Path|root|ENOENT|snapshot/i);
    await assert.rejects(() => restoreFileVersion('../evil'), /Invalid version ID/i);
    await assert.rejects(() => deleteFileVersion('bad-id'), /Invalid version ID/i);

    // 8. Delete created snapshots cleanly
    for (const vid of createdVersionIds) {
      const del = await deleteFileVersion(vid);
      assert.equal(del.ok, true);
    }
    const afterDelete = await listFileVersions(relFile);
    assert.equal(afterDelete.versions.length, 0);
  } finally {
    for (const vid of createdVersionIds) {
      await deleteFileVersion(vid).catch(() => {});
    }
    await fs.rm(absDir, { recursive: true, force: true });
  }
});
