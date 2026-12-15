import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { INTERNAL_ROOT } from './storageService';
import {
  analyzeApkBuffer,
  classifyAndroidPermission,
  compareApkFiles,
  parseElfHeader,
} from './apkAnalyzerService';
import { findSensitiveFiles } from './toolsService';

function buildMinimalElf64Aarch64(): Buffer {
  const buf = Buffer.alloc(64, 0);
  buf[0] = 0x7f;
  buf[1] = 0x45;
  buf[2] = 0x4c;
  buf[3] = 0x46;
  buf[4] = 2; // ELF64
  buf[5] = 1; // Little-Endian
  buf[6] = 1; // ELF version
  buf.writeUInt16LE(3, 16); // ET_DYN
  buf.writeUInt16LE(183, 18); // AArch64
  buf.writeUInt16LE(5, 56); // e_phnum
  buf.writeUInt16LE(18, 60); // e_shnum
  return buf;
}

function buildMinimalDexWithStringsAndClass(): Buffer {
  const str1 = 'Lcom/example/demo/MainActivity;';
  const str2 = 'https://api.example.com/v1';

  const strIdsOff = 112;
  const typeIdsOff = strIdsOff + 8;
  const classDefsOff = typeIdsOff + 4;
  const dataStart = classDefsOff + 32;

  const s1Bytes = Buffer.concat([Buffer.from([str1.length]), Buffer.from(str1, 'utf8'), Buffer.from([0])]);
  const s2Bytes = Buffer.concat([Buffer.from([str2.length]), Buffer.from(str2, 'utf8'), Buffer.from([0])]);

  const totalSize = dataStart + s1Bytes.length + s2Bytes.length;
  const buf = Buffer.alloc(totalSize, 0);

  buf.write('dex\n035\0', 0, 'ascii');
  buf.writeUInt32LE(totalSize, 32);
  buf.writeUInt32LE(112, 36);
  buf.writeUInt32LE(0x12345678, 40);
  buf.writeUInt32LE(2, 56);
  buf.writeUInt32LE(strIdsOff, 60);
  buf.writeUInt32LE(1, 64);
  buf.writeUInt32LE(typeIdsOff, 68);
  buf.writeUInt32LE(1, 96);
  buf.writeUInt32LE(classDefsOff, 100);

  const s1Off = dataStart;
  const s2Off = dataStart + s1Bytes.length;
  buf.writeUInt32LE(s1Off, strIdsOff);
  buf.writeUInt32LE(s2Off, strIdsOff + 4);
  buf.writeUInt32LE(0, typeIdsOff);
  buf.writeUInt32LE(0, classDefsOff);

  s1Bytes.copy(buf, s1Off);
  s2Bytes.copy(buf, s2Off);
  return buf;
}

test('parseElfHeader parses ELF64 AArch64 shared library headers and rejects invalid bytes', () => {
  const elf = parseElfHeader(buildMinimalElf64Aarch64());
  assert.ok(elf);
  assert.equal(elf.isValidElf, true);
  assert.equal(elf.bits, 'ELF64');
  assert.equal(elf.endianness, 'Little-Endian');
  assert.match(elf.machine, /AArch64|ARM64/i);
  assert.match(elf.elfType, /Shared|ET_DYN/i);
  assert.equal(elf.programHeaderCount, 5);
  assert.equal(elf.sectionHeaderCount, 18);

  assert.equal(parseElfHeader(Buffer.from('not-an-elf-binary')), null);
});

test('classifyAndroidPermission classifies all 6 Android protection categories with honest grantStatusNote', () => {
  const normal = classifyAndroidPermission('android.permission.INTERNET');
  assert.equal(normal.severity, 'normal');
  assert.match(normal.grantStatusNote, /Manifest declaration only/i);

  const dangerous = classifyAndroidPermission('android.permission.CAMERA');
  assert.equal(dangerous.severity, 'dangerous');

  const special = classifyAndroidPermission('android.permission.MANAGE_EXTERNAL_STORAGE');
  assert.equal(special.severity, 'special');

  const signature = classifyAndroidPermission('android.permission.WRITE_SECURE_SETTINGS');
  assert.equal(signature.severity, 'signature');

  const custom = classifyAndroidPermission('com.acme.app.permission.INTERNAL_SYNC');
  assert.equal(custom.severity, 'custom');

  const unknown = classifyAndroidPermission('android.permission.SOME_FUTURE_UNKNOWN_PERM');
  assert.equal(unknown.severity, 'unknown');
});

test('analyzeApkBuffer parses ELF headers, DEX class/string pools, 3-stage signature trust, and compares APKs honestly', async () => {
  const zip1 = new JSZip();
  zip1.file('classes.dex', buildMinimalDexWithStringsAndClass());
  zip1.file('lib/arm64-v8a/libsample.so', buildMinimalElf64Aarch64());
  zip1.file('META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\n');
  const apk1Buf = await zip1.generateAsync({ type: 'nodebuffer' });

  const report = await analyzeApkBuffer('sample_v1.apk', apk1Buf);
  assert.equal(report.dexFiles.length, 1);
  assert.equal(report.dexFiles[0].classDefsCount, 1);
  assert.ok((report.dexFiles[0].sampleClasses || []).some((c) => c.includes('com.example.demo.MainActivity')));
  assert.ok((report.dexFiles[0].sampleStrings || []).some((s) => s.includes('https://api.example.com/v1')));

  assert.equal(report.nativeLibs.length, 1);
  assert.equal(report.nativeLibs[0].abi, 'arm64-v8a');
  assert.equal(report.nativeLibs[0].libraries[0].elf?.bits, 'ELF64');
  assert.match(report.nativeLibs[0].libraries[0].elf?.machine || '', /AArch64|ARM64/i);

  // 3-stage signature trust must never falsely claim cryptographic verification
  assert.equal(report.signatureSchemesDetected.cryptographicallyVerified, false);
  assert.equal(report.signatureSchemesDetected.signerTrustState, 'unsigned');

  // Compare two APK files on disk
  const tmpDir = path.join(INTERNAL_ROOT, `__apk_cmp_test_${Date.now()}`);
  await fs.mkdir(tmpDir, { recursive: true });
  const p1 = path.join(tmpDir, 'v1.apk');
  const p2 = path.join(tmpDir, 'v2.apk');
  try {
    await fs.writeFile(p1, apk1Buf);
    const zip2 = new JSZip();
    zip2.file('classes.dex', buildMinimalDexWithStringsAndClass());
    zip2.file('lib/arm64-v8a/libsample.so', buildMinimalElf64Aarch64());
    zip2.file('assets/extra.txt', 'hello');
    const apk2Buf = await zip2.generateAsync({ type: 'nodebuffer' });
    await fs.writeFile(p2, apk2Buf);

    const cmp = await compareApkFiles(p1, p2);
    assert.ok(cmp.addedEntriesSample.includes('assets/extra.txt'));
    assert.equal(cmp.signingCertChanged, false);
    assert.deepEqual(cmp.left.certFingerprints, []);
    assert.deepEqual(cmp.right.certFingerprints, []);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('findSensitiveFiles supports custom patterns, folder exclusions, and opt-in local content scanning', async () => {
  const relDir = `__sens_scan_test_${Date.now()}`;
  const absDir = path.join(INTERNAL_ROOT, relDir);
  await fs.mkdir(path.join(absDir, 'ignored_dir'), { recursive: true });
  await fs.writeFile(path.join(absDir, '.env'), 'PORT=3000\n', 'utf8');
  await fs.writeFile(path.join(absDir, 'ignored_dir', 'secret.key'), 'ignored', 'utf8');
  await fs.writeFile(path.join(absDir, 'custom_corp_backup.dat'), 'plain text', 'utf8');
  const syntheticPemHeader = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
  const syntheticPemFooter = '-----END ' + 'RSA PRIVATE KEY-----';
  await fs.writeFile(
    path.join(absDir, 'notes.txt'),
    `${syntheticPemHeader}\nMIIEowIBAAKCAQEAtest\n${syntheticPemFooter}\n`,
    'utf8'
  );

  try {
    const filenameOnly = await findSensitiveFiles(relDir, {
      excludeFolders: ['ignored_dir'],
      customPatterns: ['corp_backup'],
      scanContent: false,
    });
    assert.ok(filenameOnly.findings.some((m) => m.name === '.env' && m.matchSource === 'filename'));
    assert.ok(filenameOnly.findings.some((m) => m.name === 'custom_corp_backup.dat' && m.matchSource === 'filename'));
    assert.ok(!filenameOnly.findings.some((m) => m.name === 'secret.key'), 'Excluded folder should be skipped');
    assert.ok(!filenameOnly.findings.some((m) => m.name === 'notes.txt'), 'Content scan should be off by default');
    assert.match(filenameOnly.falsePositiveNote, /heuristic|false positive/i);

    const withContent = await findSensitiveFiles(relDir, {
      excludeFolders: ['ignored_dir'],
      scanContent: true,
    });
    assert.ok(
      withContent.findings.some((m) => m.name === 'notes.txt' && m.matchSource === 'content'),
      'Opt-in content scan should flag embedded PEM private key block'
    );
  } finally {
    await fs.rm(absDir, { recursive: true, force: true });
  }
});
