import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import {
  INTERNAL_ROOT,
  BACKUPS_DIR,
  ensureStorageInitialized,
  analyzeStorage,
  scanForDuplicates,
  revalidateAndCleanupDuplicates,
  compareTwoFiles,
  getStorageCacheEpoch,
  bumpStorageCacheEpoch,
  copyOrMoveItems,
} from './storageService';
import {
  applyBatchRename,
  getLastBatchRenameJournal,
  undoVerifiedBatchRename,
  generateIntegrityManifest,
  verifyIntegrityManifest,
  searchHexPattern,
} from './toolsService';
import { runFileSafetyCheck } from './fileSafetyService';
import { analyzeApkBuffer } from './apkAnalyzerService';
import {
  redactDiagnosticText,
  redactEndpointUrl,
  classifyHttpStatus,
  classifyNetworkError,
  DIAGNOSTIC_REDACTION_POLICY,
} from './networkDiagnosticsService';
import { getHostDeviceDiagnostics } from './deviceDiagnosticsService';
import {
  createVersionedBackup,
  verifyBackupArchive,
  previewBackupRestore,
  verifyAndRestoreBackup,
  getBackupRecoveryState,
  deleteBackup,
} from './cloudAndBackupService';
import { getDb } from './database';

const SUITE_DIR = `_part5_suite_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
const SUITE_FULL = path.join(INTERNAL_ROOT, SUITE_DIR);
const createdBackupIds: string[] = [];

test.before(async () => {
  await ensureStorageInitialized();
  await fs.mkdir(SUITE_FULL, { recursive: true });
});

test.after(async () => {
  await fs.rm(SUITE_FULL, { recursive: true, force: true }).catch(() => {});
  for (const id of createdBackupIds) {
    await deleteBackup(id).catch(() => {});
  }
});

test('Part 5 Storage Analyzer reports honest coverage, supports cancellation, and invalidates cache epoch', async () => {
  const sub = path.join(SUITE_FULL, 'analyzer');
  await fs.mkdir(sub, { recursive: true });
  await fs.writeFile(path.join(sub, 'alpha.txt'), 'hello world'.repeat(100));
  await fs.writeFile(path.join(sub, 'beta.bin'), Buffer.alloc(4096, 7));

  const epochBefore = getStorageCacheEpoch();
  const report = await analyzeStorage();
  assert.ok(report.totalFiles >= 2);
  assert.ok(report.managedUsedBytes >= 4096);
  assert.equal(report.coverage, 'complete');
  assert.ok((report.coverageNote || '').length > 0);
  assert.ok((report.volumes || []).length >= 1);
  assert.equal(report.cacheEpoch, epochBefore);

  bumpStorageCacheEpoch();
  assert.equal(getStorageCacheEpoch(), epochBefore + 1);

  // Pre-aborted cancellation returns partial/cancelled report cleanly
  const ac = new AbortController();
  ac.abort();
  const cancelledReport = await analyzeStorage({ signal: ac.signal });
  assert.equal(cancelledReport.cancelled, true);
  assert.equal(cancelledReport.coverage, 'partial');
});

test('Part 5 Duplicate Finder handles zero-byte toggle, >=64KB head+tail pre-filter, and SHA-256 revalidation before cleanup', async () => {
  const dupDir = path.join(SUITE_FULL, 'dups');
  await fs.mkdir(dupDir, { recursive: true });

  // Zero-byte files
  await fs.writeFile(path.join(dupDir, 'empty1.txt'), '');
  await fs.writeFile(path.join(dupDir, 'empty2.txt'), '');

  // Identical >64KB files
  const bigBuf = crypto.randomBytes(70 * 1024);
  await fs.writeFile(path.join(dupDir, 'big_a.bin'), bigBuf);
  await fs.writeFile(path.join(dupDir, 'big_b.bin'), bigBuf);

  // Same size & same head+tail, different middle byte -> must NOT be grouped as duplicate
  const diffMid = Buffer.from(bigBuf);
  diffMid[35 * 1024] ^= 0xff;
  await fs.writeFile(path.join(dupDir, 'big_diff_mid.bin'), diffMid);

  const scanNoZero = await scanForDuplicates({
    scopeRelPath: `${SUITE_DIR}/dups`,
    includeZeroByte: false,
  });
  assert.equal(scanNoZero.groups.length, 1);
  assert.equal(scanNoZero.groups[0].files.length, 2);
  assert.equal(scanNoZero.totalReclaimableBytes, bigBuf.length);

  const scanWithZero = await scanForDuplicates({
    scopeRelPath: `${SUITE_DIR}/dups`,
    includeZeroByte: true,
  });
  assert.equal(scanWithZero.groups.length, 2);

  // Mutate big_b.bin AFTER scan -> revalidateAndCleanupDuplicates MUST skip it instead of deleting changed content
  const expectedSha = scanNoZero.groups[0].sha256;
  await fs.writeFile(path.join(dupDir, 'big_b.bin'), Buffer.from('user edited content!'));

  const cleanup = await revalidateAndCleanupDuplicates({
    targets: [
      {
        path: `${SUITE_DIR}/dups/big_b.bin`,
        expectedSha256: expectedSha,
        keepSurvivorPath: `${SUITE_DIR}/dups/big_a.bin`,
      },
    ],
    permanent: false,
  });
  assert.equal(cleanup.cleanedPaths.length, 0);
  assert.equal(cleanup.skippedPaths.length, 1);
  assert.equal(cleanup.outcomes[0].status, 'skipped');
  assert.match(cleanup.outcomes[0].reason || '', /changed|size|hash|sha/i);
});

test('Part 5 File Comparison reports exact verdict, UTF-8 BOM, CRLF vs LF, and PNG dimensions', async () => {
  const cmpDir = path.join(SUITE_FULL, 'compare');
  await fs.mkdir(cmpDir, { recursive: true });

  const leftText = `${SUITE_DIR}/compare/left.txt`;
  const rightText = `${SUITE_DIR}/compare/right.txt`;
  await fs.writeFile(
    path.join(INTERNAL_ROOT, leftText),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\r\nb\r\n')])
  );
  await fs.writeFile(path.join(INTERNAL_ROOT, rightText), Buffer.from('a\nb\n'));

  const textRes = await compareTwoFiles(
    'local_internal',
    null,
    leftText,
    'local_internal',
    null,
    rightText
  );
  assert.equal(textRes.verdict, 'different');
  assert.equal(textRes.left.hasUtf8Bom, true);
  assert.equal(textRes.left.lineEnding, 'CRLF');
  assert.equal(textRes.right.lineEnding, 'LF');
  assert.equal(textRes.bomDifference, true);
  assert.equal(textRes.lineEndingDifference, true);

  // Minimal PNG header 640x480 identical comparison
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
  png.writeUInt32BE(640, 16);
  png.writeUInt32BE(480, 20);
  const p1 = `${SUITE_DIR}/compare/img1.png`;
  const p2 = `${SUITE_DIR}/compare/img2.png`;
  await fs.writeFile(path.join(INTERNAL_ROOT, p1), png);
  await fs.writeFile(path.join(INTERNAL_ROOT, p2), png);

  const pngRes = await compareTwoFiles(
    'local_internal',
    null,
    p1,
    'local_internal',
    null,
    p2
  );
  assert.equal(pngRes.verdict, 'equal');
  assert.equal(pngRes.identicalContent, true);
  assert.equal(pngRes.left.imageDimensions?.width, 640);
  assert.equal(pngRes.left.imageDimensions?.height, 480);
});

test('Part 5 Integrity Manifest generation/verification distinguishes verified, changed, missing, and traversal-malformed entries', async () => {
  const mDir = path.join(SUITE_FULL, 'manifest');
  await fs.mkdir(mDir, { recursive: true });
  const f1 = `${SUITE_DIR}/manifest/one.txt`;
  const f2 = `${SUITE_DIR}/manifest/two.txt`;
  await fs.writeFile(path.join(INTERNAL_ROOT, f1), 'stable content');
  await fs.writeFile(path.join(INTERNAL_ROOT, f2), 'original content');

  const gen = await generateIntegrityManifest([f1, f2], 'sha256sums', 'sha256');
  assert.equal(gen.entryCount, 2);

  // Tamper with f2, append a missing file and a traversal attempt
  await fs.writeFile(path.join(INTERNAL_ROOT, f2), 'tampered content!');
  const augmented = `${gen.manifestText}\n${'0'.repeat(64)}  ${SUITE_DIR}/manifest/missing.txt\n${'a'.repeat(64)}  ../escape.txt\n`;
  const verified = await verifyIntegrityManifest(augmented, '', 'sha256');
  assert.equal(verified.verifiedCount, 1);
  assert.equal(verified.changedCount, 1);
  assert.equal(verified.missingCount, 1);
  assert.equal(verified.malformedCount, 1);
  assert.equal(verified.overallStatus, 'partially_verified');
});

test('Part 5 Batch Rename persists undo journal and verified undo skips externally modified files', async () => {
  const rDir = path.join(SUITE_FULL, 'rename');
  await fs.mkdir(rDir, { recursive: true });
  const aPath = `${SUITE_DIR}/rename/a.txt`;
  const bPath = `${SUITE_DIR}/rename/b.txt`;
  await fs.writeFile(path.join(INTERNAL_ROOT, aPath), 'file-a');
  await fs.writeFile(path.join(INTERNAL_ROOT, bPath), 'file-b');

  const applied = await applyBatchRename([
    { sourcePath: aPath, newName: 'a_renamed.txt' },
    { sourcePath: bPath, newName: 'b_renamed.txt' },
  ]);
  assert.equal(applied.renamed.length, 2);
  assert.ok(applied.journalId);

  const journal = await getLastBatchRenameJournal();
  assert.ok(journal);
  assert.equal(journal.journalId, applied.journalId);
  assert.equal(journal.status, 'committed');

  // Modify b_renamed.txt externally before undo -> undo must revert a_renamed.txt and SKIP b_renamed.txt
  await fs.writeFile(
    path.join(INTERNAL_ROOT, `${SUITE_DIR}/rename/b_renamed.txt`),
    'modified-after-rename-extra-bytes'
  );

  const undone = await undoVerifiedBatchRename(applied.journalId);
  assert.equal(undone.reverted.length, 1);
  assert.equal(undone.skipped.length, 1);

  // Verify copyOrMoveItems moves cleanly with SHA-256 verification
  const moveDstDir = `${SUITE_DIR}/rename/moved`;
  await fs.mkdir(path.join(INTERNAL_ROOT, moveDstDir), { recursive: true });
  await copyOrMoveItems({
    action: 'move',
    sourceProviderId: 'local_internal',
    sourceAccountId: null,
    sourcePaths: [aPath],
    destProviderId: 'local_internal',
    destAccountId: null,
    destDirRel: moveDstDir,
    conflictPolicy: 'replace',
  });
  const movedContent = await fs.readFile(path.join(INTERNAL_ROOT, `${moveDstDir}/a.txt`), 'utf8');
  assert.equal(movedContent, 'file-a');
});

test('Part 5 Bounded Hex/ASCII search and File Safety Check ZIP traversal audit work without executing or extracting', async () => {
  const sDir = path.join(SUITE_FULL, 'safety');
  await fs.mkdir(sDir, { recursive: true });

  // Bounded hex search
  const binRel = `${SUITE_DIR}/safety/sample.bin`;
  const binData = Buffer.concat([
    Buffer.alloc(32, 0),
    Buffer.from('ZMANAGER_MAGIC', 'ascii'),
    Buffer.alloc(32, 0),
  ]);
  await fs.writeFile(path.join(INTERNAL_ROOT, binRel), binData);
  const hexRes = await searchHexPattern(binRel, 'ZMANAGER_MAGIC', 'ascii', 10);
  assert.equal(hexRes.matches.length, 1);
  assert.equal(hexRes.matches[0].offset, 32);

  // Create ZIP with path traversal entry and nested archive entry
  const zip = new JSZip();
  zip.file('../evil_escape.sh', '#!/bin/sh\necho hi');
  zip.file('nested.zip', Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
  const zipRel = `${SUITE_DIR}/safety/suspicious.zip`;
  await fs.writeFile(path.join(INTERNAL_ROOT, zipRel), zipBuf);

  const safety = await runFileSafetyCheck(zipRel);
  assert.match(safety.disclaimer, /not antivirus/i);
  assert.equal(safety.riskSummary, 'elevated_risk');
  assert.ok(safety.indicators.some((f) => f.code === 'archive_path_traversal'));
  assert.ok(safety.indicators.some((f) => f.code === 'archive_nested_containers'));
});

test('Part 5 APK Analyzer validates malformed DEX header bounds, v1-v4 schemes, trusted publisher mismatch, and compatibility', async () => {
  const zip = new JSZip();
  // Create a malformed classes.dex whose header claims stringIdsOff beyond EOF
  const badDex = Buffer.alloc(120, 0);
  Buffer.from('dex\n035\0', 'ascii').copy(badDex, 0);
  badDex.writeUInt32LE(120, 32); // file_size
  badDex.writeUInt32LE(0x70, 36); // header_size = 112
  badDex.writeUInt32LE(500, 56); // string_ids_size = 500
  badDex.writeUInt32LE(999999, 60); // string_ids_off far out of bounds
  zip.file('classes.dex', badDex);
  zip.file('lib/arm64-v8a/libdemo.so', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]));

  const apkBuf = await zip.generateAsync({ type: 'nodebuffer' });
  const report = await analyzeApkBuffer('test_malformed.apk', apkBuf, {
    trustedPublisherSha256: 'a'.repeat(64),
    deviceSdk: 26,
    deviceAbis: ['armeabi-v7a'],
  });

  assert.equal(report.dexFiles.length, 1);
  assert.equal(report.dexFiles[0].isDecompiled, false);
  assert.equal(report.dexFiles[0].headerValid, false);
  assert.ok(report.dexFiles[0].validationWarnings.length > 0);
  assert.equal(report.signatureSchemesDetected.schemes.v1, 'absent');
  assert.equal(report.signatureSchemesDetected.trustedPublisherComparison?.status, 'no_certificate_parsed');
  assert.equal(report.deviceCompatibility?.compatible, false);
  assert.ok(report.deviceCompatibility?.warnings.some((w) => w.includes('ABI')));
});

test('Part 5 Network Diagnostics redacts all secrets/tokens/cookies/signed URLs and Device Diagnostics separates host RAM vs app process memory', async () => {
  assert.match(DIAGNOSTIC_REDACTION_POLICY, /redaction/i);

  const leaky =
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig\nCookie: session=topsecret123\nhttps://alice:SuperSecretPass@dav.example.com/files?X-Amz-Signature=deadbeef99&token=xyz123';
  const redacted = redactDiagnosticText(leaky);
  assert.ok(!redacted.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!redacted.includes('topsecret123'));
  assert.ok(!redacted.includes('SuperSecretPass'));
  assert.ok(!redacted.includes('deadbeef99'));
  assert.ok(!redacted.includes('xyz123'));

  const redactedUrl = redactEndpointUrl(
    'https://user:hunter2@storage.example.com/bucket?token=secret999&page=2'
  );
  assert.ok(!redactedUrl.includes('hunter2'));
  assert.ok(!redactedUrl.includes('secret999'));
  assert.ok(redactedUrl.includes('page=2'));

  assert.equal(classifyHttpStatus(401).status, 'auth_failed_401');
  assert.equal(classifyHttpStatus(403).status, 'forbidden_403');
  assert.equal(classifyHttpStatus(429).status, 'rate_limited_429');
  assert.equal(classifyHttpStatus(503).status, 'server_error_5xx');
  assert.equal(
    classifyNetworkError(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })).status,
    'timeout'
  );
  assert.equal(classifyNetworkError(new Error('unable to verify leaf certificate')).status, 'tls_error');

  const diag = await getHostDeviceDiagnostics('2.10.0');
  assert.equal(diag.app.versionName, '2.10.0');
  assert.equal(diag.app.versionCode, 28);
  assert.ok((diag.memory.deviceTotalBytes || 0) > 0);
  assert.ok((diag.memory.appProcessUsedBytes || 0) > 0);
  assert.match(diag.privacyNotice, /IMEI|hardware/i);
});

test('Part 5 Backup Verifier, Read-Only Dry-Run Preview, and Confirmed Staged Restore with Pre-Restore Safety Snapshot', async () => {
  const backup = await createVersionedBackup({
    includeSettings: true,
    includeBookmarksFavorites: true,
    includeManualOrder: true,
    includeAppAssociations: false,
    includeSyncConfig: false,
    destinationLabel: 'part5_test_backup',
  });
  createdBackupIds.push(backup.id);

  // 1. Valid archive verification
  const verified = await verifyBackupArchive(backup.id);
  assert.equal(verified.status, 'valid');
  assert.equal(verified.issues.length, 0);

  // 2. Read-only Dry-Run Preview does NOT mutate DB
  const db = getDb();
  const countBefore = (db.prepare('SELECT COUNT(*) as c FROM bookmarks').get() as { c: number }).c;
  const preview = await previewBackupRestore(backup.id);
  assert.equal(preview.canRestore, true);
  assert.ok(preview.items.length >= 1);
  const countAfterPreview = (db.prepare('SELECT COUNT(*) as c FROM bookmarks').get() as { c: number }).c;
  assert.equal(countAfterPreview, countBefore);

  // 3. Reject restore if confirmOverwrite is explicitly false
  await assert.rejects(
    () => verifyAndRestoreBackup(backup.id, { confirmOverwrite: false }),
    /confirmOverwrite/i
  );

  // 4. Confirmed restore succeeds, writes pre-restore snapshot, and updates recovery journal
  const restored = await verifyAndRestoreBackup(backup.id, { confirmOverwrite: true });
  assert.equal(restored.integrityVerified, true);
  assert.ok(restored.preRestoreSnapshotPath);
  const recovery = await getBackupRecoveryState();
  assert.equal(recovery.hasPendingRecovery, false);
  assert.equal(recovery.stage, 'completed');

  // 5. Corrupt archive fails verification cleanly
  const archiveFull = path.join(BACKUPS_DIR, backup.filename);
  const originalZip = await fs.readFile(archiveFull);
  try {
    await fs.writeFile(archiveFull, Buffer.from('corrupt-not-a-zip'));
    const corruptReport = await verifyBackupArchive(backup.id);
    assert.equal(corruptReport.status, 'invalid');
    assert.ok(corruptReport.issues.length > 0);
  } finally {
    await fs.writeFile(archiveFull, originalZip);
  }
});
