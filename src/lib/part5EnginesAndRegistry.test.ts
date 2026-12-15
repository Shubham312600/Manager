import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOOL_REGISTRY,
  TOOL_CATEGORIES,
  evaluateToolAvailability,
  validateToolRegistry,
  searchAndFilterTools,
  normalizeToolboxPreferences,
} from './toolsRegistry';
import {
  computeDHashFromRgba,
  dHashHammingDistance,
  dHashSimilarityPercent,
  clusterSimilarImagesByDHash,
} from './perceptualHashEngine';
import { inspectTextBytes, computeLineDiff } from './diffEngine';
import {
  validateExpectedHash,
  compareExpectedHash,
  getAlgorithmSecurityWarning,
  sanitizeManifestRelativePath,
  formatSha256SumsManifest,
  formatJsonIntegrityManifest,
  parseIntegrityManifest,
} from './checksumManifestEngine';
import { DEFAULT_BATCH_RENAME_OPTIONS, planBatchRename } from './batchRenameEngine';
import { parseImageExifAndHeader, verifyExifStripped } from './exifAndMediaEngine';
import {
  detectFileSignature,
  parseHexSearchQuery,
  searchBytesInBuffer,
} from './textCodeToolsEngine';
import {
  analyzeFileSafetyBuffer,
  FILE_SAFETY_DISCLAIMER,
} from './fileSafetyEngine';
import {
  Part5OperationHandle,
  emitStorageMutation,
  getStorageMutationEpoch,
  subscribeStorageMutation,
} from './part5OperationLifecycle';

test('Part 5 Tool Registry uses 7-state capability model, validates cleanly, and registers all 79 tools', () => {
  const validation = validateToolRegistry();
  assert.equal(validation.valid, true, `Registry validation failed: ${validation.issues.join('; ')}`);
  assert.equal(TOOL_REGISTRY.length, 79);

  const webEnv = { isNativeAndroid: false, hasBackendConnection: true };
  const androidEnv = { isNativeAndroid: true, hasBackendConnection: true };

  // New Part 5 tools exist in expected categories
  const safety = TOOL_REGISTRY.find((t) => t.id === 'file_safety_check');
  const devInfo = TOOL_REGISTRY.find((t) => t.id === 'device_system_info');
  const backupVer = TOOL_REGISTRY.find((t) => t.id === 'backup_verifier');
  assert.ok(safety && safety.category === 'security');
  assert.ok(devInfo && devInfo.category === 'storage');
  assert.ok(backupVer && backupVer.category === 'storage');

  // Verify every tool maps to one of the 7 official statuses
  const allowedStates = new Set([
    'implemented',
    'device_test_required',
    'partially_supported',
    'permission_required',
    'credentials_required',
    'unsupported',
    'unavailable',
  ]);
  for (const tool of TOOL_REGISTRY) {
    assert.ok(TOOL_CATEGORIES[tool.category]);
    const w = evaluateToolAvailability(tool, webEnv);
    const a = evaluateToolAvailability(tool, androidEnv);
    assert.ok(allowedStates.has(w.state), `Invalid web state for ${tool.id}: ${w.state}`);
    assert.ok(allowedStates.has(a.state), `Invalid android state for ${tool.id}: ${a.state}`);
  }

  // Search filter by 7-state capability
  const prefs = normalizeToolboxPreferences(undefined);
  const deviceTestTools = searchAndFilterTools({
    query: '',
    statusFilter: 'device_test_required',
    prefs,
    env: androidEnv,
  });
  assert.ok(deviceTestTools.some((t) => t.id === 'installed_apps'));
});

test('Part 5 Perceptual 64-bit dHash clusters visually similar RGBA images and separates dissimilar ones', () => {
  const makeGradientRgba = (width: number, height: number, offset: number, invert = false) => {
    const buf = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const base = Math.round(((x + y) / (width + height)) * 220) + offset;
        const v = Math.max(0, Math.min(255, invert ? 255 - base : base));
        const idx = (y * width + x) * 4;
        buf[idx] = v;
        buf[idx + 1] = v;
        buf[idx + 2] = v;
        buf[idx + 3] = 255;
      }
    }
    return buf;
  };

  const hashA = computeDHashFromRgba(makeGradientRgba(18, 16, 0), 18, 16);
  const hashA2 = computeDHashFromRgba(makeGradientRgba(36, 32, 4), 36, 32); // resized & slightly brighter
  const hashB = computeDHashFromRgba(makeGradientRgba(18, 16, 0, true), 18, 16); // inverted

  assert.equal(hashA.length, 16);
  const distSimilar = dHashHammingDistance(hashA, hashA2);
  const distInverted = dHashHammingDistance(hashA, hashB);
  assert.ok(distSimilar <= 4, `Expected small Hamming distance for similar images, got ${distSimilar}`);
  assert.ok(distInverted >= 48, `Expected large Hamming distance for inverted images, got ${distInverted}`);
  assert.ok(dHashSimilarityPercent(distSimilar) >= 90);

  const clustered = clusterSimilarImagesByDHash(
    [
      {
        path: 'photos/a.jpg',
        parentPath: 'photos',
        name: 'a.jpg',
        size: 1000,
        modifiedAt: 10,
        dHashHex: hashA,
        width: 18,
        height: 16,
      },
      {
        path: 'photos/a_copy.jpg',
        parentPath: 'photos',
        name: 'a_copy.jpg',
        size: 900,
        modifiedAt: 20,
        dHashHex: hashA2,
        width: 36,
        height: 32,
      },
      {
        path: 'photos/b.jpg',
        parentPath: 'photos',
        name: 'b.jpg',
        size: 1000,
        modifiedAt: 30,
        dHashHex: hashB,
        width: 18,
        height: 16,
      },
    ],
    8
  );
  assert.equal(clustered.length, 1);
  assert.equal(clustered[0].items.length, 2);
  assert.ok(clustered[0].maxHammingDistance <= 8);
  assert.ok(clustered[0].items[1].similarityPercent >= 87);
});

test('Part 5 Text byte inspection accurately detects UTF-8 BOM, LF, CRLF, Mixed EOL, lossy UTF-8, and computes line diffs', () => {
  const utf8BomCrlf = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('a\r\nb\r\n', 'utf8')]);
  const info1 = inspectTextBytes(utf8BomCrlf);
  assert.equal(info1.hasUtf8Bom, true);
  assert.equal(info1.lineEnding, 'CRLF');
  assert.equal(info1.encoding, 'UTF-8 (with BOM)');
  assert.equal(info1.crlfCount, 2);

  const mixedBytes = new Uint8Array(Buffer.from('line1\r\nline2\nline3', 'utf8'));
  const info2 = inspectTextBytes(mixedBytes);
  assert.equal(info2.hasUtf8Bom, false);
  assert.equal(info2.lineEnding, 'Mixed');

  const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0x80, 0x41]);
  const info3 = inspectTextBytes(invalidUtf8);
  assert.ok(info3.encoding.toLowerCase().includes('lossy'));

  const diff = computeLineDiff('a\nb\nc', 'a\nx\nc');
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.unchangedCount, 2);
});

test('Part 5 Checksum & Integrity Manifest Engine validates expected hashes, warns on weak algorithms, and blocks path traversal', () => {
  const validSha256 = 'a'.repeat(64);
  const vOk = validateExpectedHash(validSha256);
  assert.equal(vOk.valid, true);
  assert.equal(vOk.inferredAlgorithm, 'sha256');

  const vBadHex = validateExpectedHash('zzzz' + 'a'.repeat(60));
  assert.equal(vBadHex.valid, false);
  assert.ok(vBadHex.error);

  const vBadLen = validateExpectedHash('abcdef1234');
  assert.equal(vBadLen.valid, false);

  assert.ok(getAlgorithmSecurityWarning('md5'));
  assert.ok(getAlgorithmSecurityWarning('sha1'));
  assert.equal(getAlgorithmSecurityWarning('sha256'), null);

  const cmpMatch = compareExpectedHash(validSha256, validSha256.toUpperCase(), 'sha256');
  assert.equal(cmpMatch.status, 'match');

  const cmpMismatch = compareExpectedHash(validSha256, 'b'.repeat(64), 'sha256');
  assert.equal(cmpMismatch.status, 'mismatch');

  const cmpBadFmt = compareExpectedHash(validSha256, 'not-a-hash', 'sha256');
  assert.equal(cmpBadFmt.status, 'invalid_format');

  // Path traversal rejection in manifest paths
  assert.equal(sanitizeManifestRelativePath('../secret.txt').safePath, null);
  assert.equal(sanitizeManifestRelativePath('/etc/passwd').safePath, null);
  assert.equal(sanitizeManifestRelativePath('C:\\Windows\\win.ini').safePath, null);
  assert.equal(sanitizeManifestRelativePath('docs/report.pdf').safePath, 'docs/report.pdf');

  // Format & round-trip parse SHA256SUMS and JSON manifests
  const shaSums = formatSha256SumsManifest(
    [{ path: 'docs/report.pdf', hash: validSha256, size: 120 }],
    'sha256'
  );
  const parsedSums = parseIntegrityManifest(
    `${shaSums}\n${validSha256}  ../evil.txt\nmalformed_line\n`,
    'sha256'
  );
  assert.equal(parsedSums.format, 'sha256sums');
  assert.equal(parsedSums.rows[0].safePath, 'docs/report.pdf');
  assert.equal(parsedSums.rows[1].safePath, null);
  assert.ok(parsedSums.rows[1].malformedReason);
  assert.ok(parsedSums.rows[2].malformedReason);

  const jsonManifest = formatJsonIntegrityManifest(
    [{ path: 'notes/a.txt', hash: validSha256, size: 42 }],
    'sha256'
  );
  const parsedJson = parseIntegrityManifest(jsonManifest, 'sha256');
  assert.equal(parsedJson.format, 'zmanager_json');
  assert.equal(parsedJson.rows.length, 1);
  assert.equal(parsedJson.rows[0].safePath, 'notes/a.txt');
});

test('Part 5 Batch Rename Engine supports timestamps, missing-timestamp rejection, whitespace cleanup, custom patterns, reserved OS names, 255-byte limit, and case-insensitive collisions', () => {
  const ts = Date.UTC(2026, 5, 15, 9, 30, 0);
  const plan = planBatchRename(
    [
      { path: 'dir/  My   File  .txt', name: '  My   File  .txt', isDirectory: false, modifiedAt: ts },
    ],
    {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      trimWhitespace: true,
      collapseSpaces: true,
      timestampMode: 'prefix_date',
    }
  );
  assert.equal(plan.conflictCount, 0);
  assert.equal(plan.items[0].newName, '2026-06-15_My File.txt');

  // Missing timestamp blocks rename cleanly instead of inventing today's date
  const missingTs = planBatchRename(
    [{ path: 'dir/doc.txt', name: 'doc.txt', isDirectory: false }],
    { ...DEFAULT_BATCH_RENAME_OPTIONS, timestampMode: 'suffix_date' }
  );
  assert.equal(missingTs.conflictCount, 1);
  assert.match(missingTs.items[0].conflict || '', /timestamp/i);

  // Safe custom pattern
  const patterned = planBatchRename(
    [{ path: 'img/photo.jpg', name: 'photo.jpg', isDirectory: false, modifiedAt: ts }],
    {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      customPattern: '{YYYY}{MM}{DD}_{name}_{n}.{ext}',
      startNumber: 5,
      numberPadding: 3,
    }
  );
  assert.equal(patterned.conflictCount, 0);
  assert.equal(patterned.items[0].newName, '20260615_photo_005.jpg');

  // Reserved Windows/FAT name blocked
  const reserved = planBatchRename(
    [{ path: 'dir/notes.txt', name: 'notes.txt', isDirectory: false }],
    { ...DEFAULT_BATCH_RENAME_OPTIONS, findText: 'notes', replaceText: 'CON' }
  );
  assert.equal(reserved.conflictCount, 1);
  assert.match(reserved.items[0].conflict || '', /reserved/i);

  // >255 UTF-8 bytes blocked
  const tooLong = planBatchRename(
    [{ path: 'dir/a.txt', name: 'a.txt', isDirectory: false }],
    { ...DEFAULT_BATCH_RENAME_OPTIONS, prefix: 'x'.repeat(260) }
  );
  assert.equal(tooLong.conflictCount, 1);
  assert.match(tooLong.items[0].conflict || '', /255/);

  // Case-insensitive collision detection
  const caseCollide = planBatchRename(
    [
      { path: 'dir/Alpha.txt', name: 'Alpha.txt', isDirectory: false },
      { path: 'dir/beta.txt', name: 'beta.txt', isDirectory: false },
    ],
    { ...DEFAULT_BATCH_RENAME_OPTIONS, findText: 'beta', replaceText: 'alpha' }
  );
  assert.equal(caseCollide.conflictCount, 2);
});

test('Part 5 EXIF Parser handles malformed/truncated/cyclic JPEG segments safely and verifyExifStripped confirms clean output', () => {
  // Truncated JPEG APP1 Exif header with cyclic / out-of-bounds IFD offset
  const malformedJpeg = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe1, 0x00, 0x22, // APP1 length = 34 bytes (2 length bytes + 6 Exif\0\0 + 26 TIFF bytes)
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // Exif\0\0 (6 bytes)
    0x49, 0x49, 0x2a, 0x00, // Little-endian TIFF (4 bytes, tiffOffset 0..3)
    0x08, 0x00, 0x00, 0x00, // IFD0 offset = 8 (4 bytes, tiffOffset 4..7)
    0x01, 0x00, // 1 entry (2 bytes, tiffOffset 8..9)
    0x69, 0x87, // ExifIFD pointer tag 0x8769 (2 bytes, tiffOffset 10..11)
    0x04, 0x00, // LONG (2 bytes, tiffOffset 12..13)
    0x01, 0x00, 0x00, 0x00, // count 1 (4 bytes, tiffOffset 14..17)
    0x08, 0x00, 0x00, 0x00, // Cyclic offset back to 8! (4 bytes, tiffOffset 18..21)
    0x00, 0x00, 0x00, 0x00, // next IFD offset = 0 (4 bytes, tiffOffset 22..25)
    0xff, 0xd9, // EOI
  ]);
  const parsedMalformed = parseImageExifAndHeader(malformedJpeg);
  assert.equal(parsedMalformed.format, 'JPEG');
  assert.equal(parsedMalformed.hasExif, true);
  assert.ok(parsedMalformed.parseWarnings.length > 0, 'Expected cycle/bounds warning on cyclic EXIF IFD');

  // Minimal clean JPEG (SOI + EOI, no APP1)
  const cleanJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const stripCheck = verifyExifStripped(cleanJpeg);
  assert.equal(stripCheck.verified, true);
  assert.equal(stripCheck.hasExif, false);
  assert.equal(stripCheck.hasGpsData, false);
  assert.equal(stripCheck.remainingTags, 0);
});

test('Part 5 File Safety Check & Hex Search detect spoofed/double-extension/polyglot/script files with explicit non-antivirus disclaimer', () => {
  // ELF executable disguised as invoice.pdf.exe
  const elfBytes = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0]);
  const report = analyzeFileSafetyBuffer({
    name: 'invoice.pdf.exe',
    path: 'downloads/invoice.pdf.exe',
    size: elfBytes.length,
    headBytes: elfBytes,
  });
  assert.equal(report.disclaimer, FILE_SAFETY_DISCLAIMER);
  assert.match(report.disclaimer, /not antivirus/i);
  assert.ok(report.riskSummary === 'elevated_risk' || report.riskSummary === 'caution');
  assert.ok(report.indicators.some((f) => f.code === 'double_extension'));
  assert.ok(report.indicators.some((f) => f.code === 'executable_format'));

  // SVG with active <script>
  const svgBytes = new Uint8Array(
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8')
  );
  const svgReport = analyzeFileSafetyBuffer({
    name: 'logo.svg',
    path: 'images/logo.svg',
    size: svgBytes.length,
    headBytes: svgBytes,
  });
  assert.ok(svgReport.indicators.some((f) => f.code === 'markup_active_script'));

  // Polyglot indicator: JPEG magic followed by embedded ZIP local header
  const polyglot = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x00, 0x00, 0x00, 0x00, 0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00,
  ]);
  const sig = detectFileSignature(polyglot, 'pic.jpg');
  assert.ok(sig.polyglotSuspicion, 'Expected polyglot indicator for ZIP embedded inside JPEG');

  // Hex & ASCII search helpers
  const needle = parseHexSearchQuery('50 4B 03 04', 'hex');
  assert.equal(needle.length, 4);
  const matches = searchBytesInBuffer(polyglot, needle, 0, 10);
  assert.equal(matches.length, 1);
  assert.equal(matches[0], 16);
});

test('Part 5 Operation Lifecycle supports progress, cancellation, partial outcomes, and storage mutation cache-invalidation bus', async () => {
  const handle = new Part5OperationHandle({
    toolId: 'duplicate_finder',
    title: 'Scanning duplicates',
    totalItems: 3,
  });
  handle.start('Scanning');
  handle.recordOutcome({ itemPath: 'a.txt', status: 'succeeded' });
  handle.recordOutcome({ itemPath: 'b.txt', status: 'skipped', reason: 'Changed after scan' });
  handle.recordOutcome({ itemPath: 'c.txt', status: 'failed', reason: 'EACCES' });
  const snap = await handle.finish();
  assert.equal(snap.status, 'partially_completed');
  assert.equal(snap.outcomes.filter((o) => o.status === 'succeeded').length, 1);
  assert.equal(snap.outcomes.filter((o) => o.status === 'skipped').length, 1);
  assert.equal(snap.outcomes.filter((o) => o.status === 'failed').length, 1);

  const cancelHandle = new Part5OperationHandle({
    toolId: 'storage_analyzer',
    title: 'Analyzing',
    totalItems: 10,
  });
  cancelHandle.start('Walking directories');
  cancelHandle.cancel();
  assert.equal(cancelHandle.signal.aborted, true);
  const cancelSnap = await cancelHandle.finish();
  assert.equal(cancelSnap.status, 'cancelled');

  // Cache invalidation bus
  const beforeEpoch = getStorageMutationEpoch();
  let seenEpoch = 0;
  const unsub = subscribeStorageMutation((evt) => {
    seenEpoch = evt.epoch;
  });
  const evt = emitStorageMutation('unit_test');
  unsub();
  assert.equal(evt.epoch, beforeEpoch + 1);
  assert.equal(seenEpoch, beforeEpoch + 1);
});
