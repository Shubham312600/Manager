import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  checkDecompressionBomb,
  redactSensitiveForLogs,
  resolveSafeSubpath,
  validateArchiveEntryPath,
  validateSingleName,
} from './security';
import {
  createArchive,
  extractArchive,
  listArchiveEntries,
  testArchiveIntegrity,
} from './archiveService';
import {
  decryptSecret,
  encryptSecret,
  getDb,
  getManualOrderForFolder,
  saveManualOrderForFolder,
  updateManualOrderOnRename,
} from './database';

test('resolveSafeSubpath blocks path traversal and null bytes', () => {
  const root = '/tmp/storage_root_test';
  assert.equal(resolveSafeSubpath(root, 'Documents/file.txt'), path.resolve(root, 'Documents/file.txt'));
  assert.throws(() => resolveSafeSubpath(root, '../../etc/passwd'), /Path traversal/);
  assert.throws(() => resolveSafeSubpath(root, 'docs/../../../etc/hosts'), /Path traversal/);
  assert.throws(() => resolveSafeSubpath(root, 'bad\0name'), /Invalid path/);
});

test('validateArchiveEntryPath blocks ZIP Slip, absolute paths, and Windows drives', () => {
  const dest = '/tmp/extract_target';
  assert.equal(validateArchiveEntryPath('docs/readme.txt', dest), path.resolve(dest, 'docs/readme.txt'));
  assert.throws(() => validateArchiveEntryPath('../evil.sh', dest), /path traversal/i);
  assert.throws(() => validateArchiveEntryPath('sub/../../evil.sh', dest), /path traversal/i);
  assert.throws(() => validateArchiveEntryPath('/etc/passwd', dest), /absolute path/i);
  assert.throws(() => validateArchiveEntryPath('C:\\Windows\\evil.dll', dest), /absolute path/i);
  assert.throws(() => validateSingleName('../bad'), /cannot contain slashes/i);
});

test('checkDecompressionBomb rejects excessive entries, sizes, and ratios', () => {
  assert.doesNotThrow(() => checkDecompressionBomb(1024, 4096, 0, 1));
  assert.throws(() => checkDecompressionBomb(100, 100, 0, 5001), /entry limit/i);
  assert.throws(
    () => checkDecompressionBomb(1024, 300 * 1024 * 1024, 0, 1),
    /size safeguard/i
  );
  assert.throws(
    () => checkDecompressionBomb(1000, 20 * 1024 * 1024, 0, 1),
    /decompression bomb/i
  );
});

test('redactSensitiveForLogs scrubs credentials from URLs and key-value strings', () => {
  const redacted = redactSensitiveForLogs(
    'Failed connecting https://alice:superSecret123@dav.example.com/files token=abc999'
  );
  assert.ok(!redacted.includes('superSecret123'));
  assert.ok(!redacted.includes('abc999'));
  assert.ok(redacted.includes('[REDACTED]'));
});

test('AES-256-GCM vault encryption round-trips secrets securely', () => {
  const secret = JSON.stringify({ username: 'alice', password: 'correct-horse-battery-staple' });
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.ok(!encrypted.includes('correct-horse-battery-staple'));
  assert.equal(decryptSecret(encrypted), secret);
});

test('real ZIP creation, listing, integrity verification, extraction, and ZIP Slip rejection', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-archive-test-'));
  try {
    const srcFile = path.join(tmpDir, 'hello.txt');
    await fs.writeFile(srcFile, 'Hello Archive World!', 'utf8');
    const zipPath = path.join(tmpDir, 'out.zip');

    const created = await createArchive([srcFile], zipPath, 'zip');
    assert.equal(created.entryCount, 1);

    const listed = await listArchiveEntries(zipPath);
    assert.equal(listed.format, 'ZIP');
    assert.equal(listed.entries.length, 1);
    assert.equal(listed.entries[0].name, 'hello.txt');

    const integrity = await testArchiveIntegrity(zipPath);
    assert.equal(integrity.ok, true);

    const extractDir = path.join(tmpDir, 'extracted');
    const extracted = await extractArchive(zipPath, extractDir);
    assert.equal(extracted.extractedCount, 1);
    const content = await fs.readFile(path.join(extractDir, 'hello.txt'), 'utf8');
    assert.equal(content, 'Hello Archive World!');

    // Craft malicious ZIP with path traversal entry and ensure extraction blocks it
    const badZip = new JSZip();
    badZip.file('../../escaped.txt', 'malicious');
    const badZipPath = path.join(tmpDir, 'malicious.zip');
    await fs.writeFile(badZipPath, await badZip.generateAsync({ type: 'nodebuffer' }));

    await assert.rejects(
      () => extractArchive(badZipPath, extractDir),
      /path traversal|ZIP Slip/i
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('SQLite manual order persists across queries and preserves position on rename', () => {
  const db = getDb(':memory:');
  saveManualOrderForFolder(db, 'local_internal', null, 'Documents', [
    { childItemId: 'Documents/z.txt', orderIndex: 0 },
    { childItemId: 'Documents/a.txt', orderIndex: 1 },
  ]);

  let rows = getManualOrderForFolder(db, 'local_internal', null, 'Documents');
  assert.deepEqual(
    rows.map((r) => r.childItemId),
    ['Documents/z.txt', 'Documents/a.txt']
  );

  updateManualOrderOnRename(
    db,
    'local_internal',
    null,
    'Documents',
    'Documents/z.txt',
    'Documents/b_renamed.txt'
  );
  rows = getManualOrderForFolder(db, 'local_internal', null, 'Documents');
  assert.deepEqual(
    rows.map((r) => ({ id: r.childItemId, idx: r.orderIndex })),
    [
      { id: 'Documents/b_renamed.txt', idx: 0 },
      { id: 'Documents/a.txt', idx: 1 },
    ]
  );
});
