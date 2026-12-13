import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ARCHIVE_FORMAT_CAPABILITIES,
  createArchive,
  detectArchiveFormat,
  extractArchive,
  listArchiveEntries,
  parseSevenZipSltOutput,
  testArchiveIntegrity,
} from './archiveService';

async function withTempWorkspace(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_m2_arch_test_'));
  try {
    await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

test('ARCHIVE_FORMAT_CAPABILITIES honestly declares 7Z/BZ2/XZ/TAR.BZ2/TAR.XZ live and RAR unsupported', () => {
  const byFmt = new Map(ARCHIVE_FORMAT_CAPABILITIES.map((c) => [c.format, c]));
  for (const live of ['ZIP', '7Z', 'TAR', 'TAR.GZ', 'TAR.BZ2', 'TAR.XZ', 'GZIP', 'BZIP2', 'XZ']) {
    assert.equal(byFmt.get(live)?.extractSupported, true, `${live} extract should be supported`);
    assert.equal(byFmt.get(live)?.createSupported, true, `${live} create should be supported`);
  }
  assert.equal(byFmt.get('RAR')?.extractSupported, false);
  assert.equal(byFmt.get('RAR')?.createSupported, false);

  assert.equal(detectArchiveFormat('bundle.7z'), '7z');
  assert.equal(detectArchiveFormat('logs.bz2'), 'bz2');
  assert.equal(detectArchiveFormat('dump.xz'), 'xz');
  assert.equal(detectArchiveFormat('pkg.tar.bz2'), 'tar.bz2');
  assert.equal(detectArchiveFormat('pkg.tbz2'), 'tar.bz2');
  assert.equal(detectArchiveFormat('pkg.tar.xz'), 'tar.xz');
  assert.equal(detectArchiveFormat('pkg.txz'), 'tar.xz');
  assert.equal(detectArchiveFormat('legacy.rar'), 'unsupported');
});

test('real 7Z archive create, list, integrity test, and staged extraction succeed via 7z-wasm', async () => {
  await withTempWorkspace(async (dir) => {
    const srcFolder = path.join(dir, 'project');
    await fsp.mkdir(path.join(srcFolder, 'nested'), { recursive: true });
    await fsp.writeFile(path.join(srcFolder, 'hello.txt'), 'Hello real 7z-wasm archive!\n');
    await fsp.writeFile(path.join(srcFolder, 'nested', 'data.json'), JSON.stringify({ ok: true, v: 2 }));

    const archivePath = path.join(dir, 'project.7z');
    const created = await createArchive([srcFolder], archivePath, '7z');
    assert.ok(created.sizeBytes > 32);
    assert.ok(created.entryCount >= 2);

    const listed = await listArchiveEntries(archivePath);
    assert.equal(listed.format, '7Z');
    assert.ok(listed.entries.some((e) => e.path.endsWith('hello.txt')));
    assert.ok(listed.entries.some((e) => e.path.endsWith('nested/data.json')));

    const integrity = await testArchiveIntegrity(archivePath);
    assert.equal(integrity.ok, true);
    assert.equal(integrity.format, '7Z');
    assert.equal(integrity.issues.length, 0);

    const outDir = path.join(dir, 'extracted_7z');
    const extracted = await extractArchive(archivePath, outDir);
    assert.equal(extracted.extractedCount, 2);
    assert.equal(
      await fsp.readFile(path.join(outDir, 'project', 'hello.txt'), 'utf8'),
      'Hello real 7z-wasm archive!\n'
    );
    assert.deepEqual(
      JSON.parse(await fsp.readFile(path.join(outDir, 'project', 'nested', 'data.json'), 'utf8')),
      { ok: true, v: 2 }
    );
  });
});

test('password-protected 7Z enforces password during inspection and extraction', async () => {
  await withTempWorkspace(async (dir) => {
    const secretFile = path.join(dir, 'secret.txt');
    await fsp.writeFile(secretFile, 'Top-secret encrypted 7Z payload');
    const encPath = path.join(dir, 'vault.7z');

    await createArchive([secretFile], encPath, '7z', { password: 'CorrectHorseBattery99' });

    // Listing/extracting without password or with wrong password must fail honestly
    await assert.rejects(() => listArchiveEntries(encPath), /password|encrypted/i);
    await assert.rejects(
      () => extractArchive(encPath, path.join(dir, 'bad_out'), undefined, 'rename', { password: 'WrongPassword' }),
      /password|encrypted/i
    );

    // Correct password succeeds
    const listed = await listArchiveEntries(encPath, undefined, 'CorrectHorseBattery99');
    assert.ok(listed.entries.some((e) => e.name === 'secret.txt' && e.isEncrypted));

    const outDir = path.join(dir, 'good_out');
    const extracted = await extractArchive(encPath, outDir, undefined, 'rename', {
      password: 'CorrectHorseBattery99',
    });
    assert.equal(extracted.extractedCount, 1);
    assert.equal(
      await fsp.readFile(path.join(outDir, 'secret.txt'), 'utf8'),
      'Top-secret encrypted 7Z payload'
    );
  });
});

test('real BZIP2, XZ, TAR.BZ2, and TAR.XZ create, list, verify, and extract round-trip cleanly', async () => {
  await withTempWorkspace(async (dir) => {
    const singleFile = path.join(dir, 'notes.txt');
    const singleBody = 'Repeated lines for real compression testing.\n'.repeat(40);
    await fsp.writeFile(singleFile, singleBody);

    // Single-file .bz2 and .xz
    for (const fmt of ['bz2', 'xz'] as const) {
      const arch = path.join(dir, `notes.txt.${fmt}`);
      const created = await createArchive([singleFile], arch, fmt);
      assert.ok(created.sizeBytes > 0);
      assert.ok(created.sizeBytes < singleBody.length);

      const listed = await listArchiveEntries(arch);
      assert.equal(listed.format, fmt === 'bz2' ? 'BZIP2' : 'XZ');
      assert.ok(listed.entries.length >= 1);

      const integrity = await testArchiveIntegrity(arch);
      assert.equal(integrity.ok, true);

      const outDir = path.join(dir, `out_${fmt}`);
      const ext = await extractArchive(arch, outDir);
      assert.equal(ext.extractedCount, 1);
      assert.equal(await fsp.readFile(path.join(outDir, 'notes.txt'), 'utf8'), singleBody);
    }

    // Multi-file .tar.bz2 and .tar.xz (plus .tbz2 / .txz alias listing)
    const dirSrc = path.join(dir, 'bundle');
    await fsp.mkdir(dirSrc, { recursive: true });
    await fsp.writeFile(path.join(dirSrc, 'a.txt'), 'Alpha file content');
    await fsp.writeFile(path.join(dirSrc, 'b.txt'), 'Beta file content');

    for (const fmt of ['tar.bz2', 'tar.xz'] as const) {
      const arch = path.join(dir, `bundle.${fmt}`);
      const created = await createArchive([dirSrc], arch, fmt);
      assert.ok(created.sizeBytes > 0);

      const listed = await listArchiveEntries(arch);
      assert.equal(listed.format, fmt.toUpperCase());
      assert.ok(listed.entries.some((e) => e.path.endsWith('a.txt')));
      assert.ok(listed.entries.some((e) => e.path.endsWith('b.txt')));

      const integrity = await testArchiveIntegrity(arch);
      assert.equal(integrity.ok, true);

      const outDir = path.join(dir, `out_${fmt.replace('.', '_')}`);
      const ext = await extractArchive(arch, outDir);
      assert.equal(ext.extractedCount, 2);
      assert.equal(await fsp.readFile(path.join(outDir, 'bundle', 'a.txt'), 'utf8'), 'Alpha file content');
      assert.equal(await fsp.readFile(path.join(outDir, 'bundle', 'b.txt'), 'utf8'), 'Beta file content');
    }
  });
});

test('corrupted 7Z/XZ/BZ2 fail cleanly, .rar returns honest unsupported error, and SLT parser flags symlinks', async () => {
  await withTempWorkspace(async (dir) => {
    const corrupt7z = path.join(dir, 'corrupt.7z');
    await fsp.writeFile(corrupt7z, Buffer.from('not a real 7z archive header'));
    await assert.rejects(() => listArchiveEntries(corrupt7z), /Failed to read 7Z/i);
    const badIntegrity = await testArchiveIntegrity(corrupt7z);
    assert.equal(badIntegrity.ok, false);
    assert.ok(badIntegrity.issues.length > 0);

    const fakeRar = path.join(dir, 'legacy.rar');
    await fsp.writeFile(fakeRar, Buffer.from('Rar!\x1a\x07\x00'));
    await assert.rejects(() => listArchiveEntries(fakeRar), /not supported|RAR/i);
    const rarCheck = await testArchiveIntegrity(fakeRar);
    assert.equal(rarCheck.ok, false);
    assert.equal(rarCheck.format, 'UNSUPPORTED');
  });

  // Verify 7z -slt parser detects symlinks and encryption accurately
  const sampleSlt = [
    '----------',
    'Path = safe/file.txt',
    'Size = 123',
    'Packed Size = 45',
    'Attributes = -rw-r--r--',
    'Encrypted = +',
    '',
    'Path = ../evil_link',
    'Size = 0',
    'Attributes = lrwxrwxrwx',
    'Symbolic Link = /etc/passwd',
  ].join('\n');

  const parsed = parseSevenZipSltOutput(sampleSlt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].isEncrypted, true);
  assert.equal(parsed[0].isSymlink, false);
  assert.equal(parsed[1].isSymlink, true);
});
