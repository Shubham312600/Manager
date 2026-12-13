import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  md5Bytes,
  computeHashesForBytes,
  encryptBytesAesGcm,
  decryptBytesAesGcm,
  parseX509CertificateBytes,
  analyzeApkBytes,
  compareApkBytes,
} from './standaloneCryptoAndApk';
import { parseWebDavMultiStatusXml } from './standaloneCloudEngine';
import { standaloneToolsApi } from './standaloneToolsEngine';
import {
  standaloneMkdir,
  standalonePathExists,
  standaloneReadBytes,
  standaloneResetVirtualStateForTests,
  standaloneWriteBytes,
} from './standaloneStorage';

const ROOT = process.cwd();

/* ==================== Helper: Minimal Valid DER X.509 Builder ==================== */

function derLen(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  if (len < 0x100) return new Uint8Array([0x81, len]);
  return new Uint8Array([0x82, (len >> 8) & 0xff, len & 0xff]);
}

function derTlv(tag: number, content: Uint8Array): Uint8Array {
  const l = derLen(content.length);
  const out = new Uint8Array(1 + l.length + content.length);
  out[0] = tag;
  out.set(l, 1);
  out.set(content, 1 + l.length);
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function buildMinimalSelfSignedX509Pem(cn = 'ZManager Test Cert'): Uint8Array {
  const enc = new TextEncoder();
  // Version v3 ([0] EXPLICIT INTEGER 2)
  const version = derTlv(0xa0, derTlv(0x02, new Uint8Array([0x02])));
  // Serial INTEGER 0x010203
  const serial = derTlv(0x02, new Uint8Array([0x01, 0x02, 0x03]));
  // Signature algorithm: sha256WithRSAEncryption (1.2.840.113549.1.1.11)
  const sha256RsaOid = derTlv(0x06, new Uint8Array([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]));
  const algId = derTlv(0x30, concatBytes(sha256RsaOid, derTlv(0x05, new Uint8Array(0))));
  // DN: CN=<cn> (OID 2.5.4.3 = 55 04 03)
  const cnOid = derTlv(0x06, new Uint8Array([0x55, 0x04, 0x03]));
  const cnVal = derTlv(0x0c, enc.encode(cn));
  const dn = derTlv(0x30, derTlv(0x31, derTlv(0x30, concatBytes(cnOid, cnVal))));
  // Validity: UTCTime 2025-01-01 to 2035-01-01
  const validity = derTlv(
    0x30,
    concatBytes(
      derTlv(0x17, enc.encode('250101000000Z')),
      derTlv(0x17, enc.encode('350101000000Z'))
    )
  );
  // SPKI: rsaEncryption OID (1.2.840.113549.1.1.1) + dummy BIT STRING
  const rsaOid = derTlv(0x06, new Uint8Array([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]));
  const spkiAlg = derTlv(0x30, concatBytes(rsaOid, derTlv(0x05, new Uint8Array(0))));
  const spkiKey = derTlv(0x03, new Uint8Array([0x00, 0x30, 0x0d, 0x02, 0x06, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x02, 0x03, 0x01, 0x00, 0x01]));
  const spki = derTlv(0x30, concatBytes(spkiAlg, spkiKey));

  const tbs = derTlv(0x30, concatBytes(version, serial, algId, dn, validity, dn, spki));
  const sigBits = derTlv(0x03, new Uint8Array([0x00, 0xde, 0xad, 0xbe, 0xef]));
  const certDer = derTlv(0x30, concatBytes(tbs, algId, sigBits));
  const b64 = Buffer.from(certDer).toString('base64');
  const pem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
  return enc.encode(pem);
}

/* ==================== Helper: Minimal Synthetic APK Builder ==================== */

async function buildSyntheticApk(opts: {
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  debuggable?: boolean;
  permissions: string[];
  abis?: string[];
  extraEntries?: Record<string, string>;
  appendV2Marker?: boolean;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  const permTags = opts.permissions
    .map((p) => `  <uses-permission android:name="${p}" />`)
    .join('\n');
  const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
  package="${opts.packageName}"
  android:versionCode="${opts.versionCode}"
  android:versionName="${opts.versionName}">
  <uses-sdk android:minSdkVersion="${opts.minSdk}" android:targetSdkVersion="${opts.targetSdk}" />
${permTags}
  <application android:label="SampleApp" android:debuggable="${opts.debuggable ? 'true' : 'false'}">
    <activity android:name=".MainActivity" android:exported="true" />
  </application>
</manifest>`;
  zip.file('AndroidManifest.xml', manifestXml);

  // Valid 112-byte DEX header ("dex\n035\0")
  const dex = new Uint8Array(112);
  dex.set(new TextEncoder().encode('dex\n035\0'), 0);
  const dv = new DataView(dex.buffer);
  dv.setUint32(32, 112, true); // file_size
  dv.setUint32(36, 112, true); // header_size
  dv.setUint32(56, 12, true); // string_ids_size
  dv.setUint32(64, 5, true); // type_ids_size
  dv.setUint32(88, 25, true); // method_ids_size
  dv.setUint32(96, 3, true); // class_defs_size
  zip.file('classes.dex', dex);

  for (const abi of opts.abis || []) {
    zip.file(`lib/${abi}/libnative.so`, new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]));
  }
  zip.file('META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\n');
  zip.file('META-INF/CERT.SF', 'Signature-Version: 1.0\n');
  if (opts.extraEntries) {
    for (const [k, v] of Object.entries(opts.extraEntries)) {
      zip.file(k, v);
    }
  }

  const zipBytes = await zip.generateAsync({ type: 'uint8array' });
  if (!opts.appendV2Marker) return zipBytes;

  // Append APK Sig Block 42 magic before EOCD or at end so detector sees v2 marker
  const marker = new TextEncoder().encode('APK Sig Block 42');
  const out = new Uint8Array(zipBytes.length + marker.length);
  out.set(zipBytes, 0);
  out.set(marker, zipBytes.length);
  return out;
}

/* ==================== 1. Crypto, Hashing, X.509 & APK Analyzer Tests ==================== */

test('md5Bytes matches RFC 1321 test vectors and computeHashesForBytes computes all 4 algorithms', async () => {
  const enc = new TextEncoder();
  assert.equal(md5Bytes(enc.encode('')), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5Bytes(enc.encode('abc')), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(md5Bytes(enc.encode('message digest')), 'f96b697d7cb7938d525a2f31aaf161d0');

  const hashes = await computeHashesForBytes(enc.encode('abc'), ['md5', 'sha1', 'sha256', 'sha512']);
  assert.equal(hashes.md5, '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(hashes.sha1, 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(hashes.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hashes.sha512?.length, 128);
});

test('encryptBytesAesGcm / decryptBytesAesGcm round-trip and reject bad passwords or tampering', async () => {
  const plain = new TextEncoder().encode('Top secret ZManager device file payload 🔐');
  await assert.rejects(() => encryptBytesAesGcm(plain, 'short'), /at least 6 characters/i);

  const encrypted = await encryptBytesAesGcm(plain, 'strongPass123!');
  assert.equal(new TextDecoder().decode(encrypted.subarray(0, 6)), 'ZMENC2');

  const decrypted = await decryptBytesAesGcm(encrypted, 'strongPass123!');
  assert.deepEqual(decrypted, plain);

  await assert.rejects(() => decryptBytesAesGcm(encrypted, 'wrongPassword!'), /password is incorrect|corrupted|modified/i);

  const tampered = new Uint8Array(encrypted);
  tampered[tampered.length - 1] ^= 0xff;
  await assert.rejects(() => decryptBytesAesGcm(tampered, 'strongPass123!'), /password is incorrect|corrupted|modified/i);
});

test('parseX509CertificateBytes decodes PEM X.509 subject, issuer, serial, validity, and fingerprints', async () => {
  const pemBytes = buildMinimalSelfSignedX509Pem('ZManager UnitTest CA');
  const cert = await parseX509CertificateBytes(pemBytes, 'test.pem', 'certs/test.pem');
  assert.equal(cert.name, 'test.pem');
  assert.match(cert.subject, /CN=ZManager UnitTest CA/);
  assert.match(cert.issuer, /CN=ZManager UnitTest CA/);
  assert.equal(cert.serialNumber, '10203');
  assert.equal(cert.isCurrentlyValid, true);
  assert.equal(cert.isSelfSigned, true);
  assert.equal(cert.fingerprint256.split(':').length, 32);
  assert.equal(cert.fingerprint.split(':').length, 20);
});

test('analyzeApkBytes and compareApkBytes parse manifest, DEX headers, ABIs, permissions, and diffs', async () => {
  const apkV1 = await buildSyntheticApk({
    packageName: 'com.example.ztest',
    versionName: '1.0.0',
    versionCode: 1,
    minSdk: 24,
    targetSdk: 34,
    debuggable: true,
    permissions: ['android.permission.INTERNET', 'android.permission.CAMERA'],
    abis: ['arm64-v8a'],
    extraEntries: { 'assets/old.txt': 'v1' },
  });
  const apkV2 = await buildSyntheticApk({
    packageName: 'com.example.ztest',
    versionName: '2.0.0',
    versionCode: 2,
    minSdk: 26,
    targetSdk: 35,
    debuggable: false,
    permissions: ['android.permission.INTERNET', 'android.permission.READ_MEDIA_IMAGES'],
    abis: ['arm64-v8a', 'armeabi-v7a'],
    extraEntries: { 'assets/new.txt': 'v2' },
    appendV2Marker: true,
  });

  const report = await analyzeApkBytes('sample-v1.apk', apkV1);
  assert.equal(report.packageName, 'com.example.ztest');
  assert.equal(report.versionName, '1.0.0');
  assert.equal(report.versionCode, '1');
  assert.equal(report.minSdkVersion, 24);
  assert.equal(report.targetSdkVersion, 34);
  assert.equal(report.debuggable, true);
  assert.equal(report.dexFiles.length, 1);
  assert.equal(report.dexFiles[0].methodIdsCount, 25);
  assert.deepEqual(report.nativeLibs.map((n) => n.abi), ['arm64-v8a']);
  assert.ok(report.permissions.some((p) => p.name === 'android.permission.CAMERA'));
  assert.ok(report.signatureSchemesDetected.v1JarSignature);

  const cmp = await compareApkBytes('sample-v1.apk', apkV1, 'sample-v2.apk', apkV2);
  assert.deepEqual(cmp.addedPermissions, ['android.permission.READ_MEDIA_IMAGES']);
  assert.deepEqual(cmp.removedPermissions, ['android.permission.CAMERA']);
  assert.deepEqual(cmp.addedAbis, ['armeabi-v7a']);
  assert.ok(cmp.addedEntriesSample.includes('assets/new.txt'));
  assert.ok(cmp.removedEntriesSample.includes('assets/old.txt'));
});

/* ==================== 2. WebDAV Multi-Status XML Parser Tests ==================== */

test('parseWebDavMultiStatusXml parses collections, files, XML entities, malformed %, and RFC 4331 quotas', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
  <d:multistatus xmlns:d="DAV:">
    <d:response>
      <d:href>/remote.php/dav/files/alice/</d:href>
      <d:propstat>
        <d:prop>
          <d:resourcetype><d:collection/></d:resourcetype>
          <d:quota-used-bytes>1048576</d:quota-used-bytes>
          <d:quota-available-bytes>9437184</d:quota-available-bytes>
        </d:prop>
      </d:propstat>
    </d:response>
    <d:response>
      <d:href>/remote.php/dav/files/alice/Docs%20%26%20Notes/</d:href>
      <d:propstat>
        <d:prop>
          <d:resourcetype><d:collection/></d:resourcetype>
          <d:getlastmodified>Mon, 01 Jan 2026 10:00:00 GMT</d:getlastmodified>
        </d:prop>
      </d:propstat>
    </d:response>
    <d:response>
      <d:href>/remote.php/dav/files/alice/R&amp;D%ZZ_report.pdf</d:href>
      <d:propstat>
        <d:prop>
          <d:resourcetype/>
          <d:getcontentlength>4096</d:getcontentlength>
          <d:getcontenttype>application/pdf</d:getcontenttype>
          <d:getlastmodified>Tue, 02 Jan 2026 12:30:00 GMT</d:getlastmodified>
        </d:prop>
      </d:propstat>
    </d:response>
  </d:multistatus>`;

  const parsed = parseWebDavMultiStatusXml(
    xml,
    'https://cloud.example.com/remote.php/dav/files/alice',
    '',
    'acc_1'
  );
  assert.equal(parsed.quotaUsedBytes, 1048576);
  assert.equal(parsed.quotaAvailableBytes, 9437184);
  assert.equal(parsed.items.length, 2);

  const folder = parsed.items.find((i) => i.isDirectory);
  const file = parsed.items.find((i) => !i.isDirectory);
  assert.equal(folder?.name, 'Docs & Notes');
  assert.equal(folder?.path, 'Docs & Notes');
  assert.equal(file?.name, 'R&D%ZZ_report.pdf');
  assert.equal(file?.size, 4096);
  assert.equal(file?.mimeType, 'application/pdf');
});

/* ==================== 3. End-to-End Standalone Tools Engine Tests ==================== */

test('standaloneToolsApi executes all file, archive, security, and analysis tools end-to-end', async () => {
  standaloneResetVirtualStateForTests();
  standaloneToolsApi.resetVaultIndexForTests();

  const enc = new TextEncoder();

  // Seed files in virtual standalone storage
  await standaloneMkdir('work/empty_sub');
  await standaloneMkdir('sync_left');
  await standaloneMkdir('sync_right');
  await standaloneMkdir('organize_me');

  // PNG magic header with mismatched .txt extension
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  await standaloneWriteBytes('work/disguised.txt', fakePng);
  await standaloneWriteBytes('work/a.txt', enc.encode('alpha content line\nneedle_match_here\n'), { asUtf8Text: true });
  await standaloneWriteBytes('work/b.txt', enc.encode('beta content line\n'), { asUtf8Text: true });
  await standaloneWriteBytes('work/.env.local', enc.encode('SECRET_TOKEN=demo\n'), { asUtf8Text: true });
  await standaloneWriteBytes('work/big.bin', new Uint8Array(6000).fill(0x41));

  // 1) Magic & Hex Inspector
  const magic = await standaloneToolsApi.toolsInspectMagicAndHex('work/disguised.txt', 0, 64);
  assert.ok(magic.signature.expectedExtensions.includes('png'));
  assert.equal(magic.signature.extensionMismatch, true);
  assert.match(magic.hexDump.map((r) => r.hex).join(' '), /89 50 4E 47/i);

  // 2) Batch Rename with circular swap (a.txt <-> b.txt) + Undo
  const ren = await standaloneToolsApi.toolsBatchRename([
    { sourcePath: 'work/a.txt', newName: 'b.txt' },
    { sourcePath: 'work/b.txt', newName: 'a.txt' },
  ]);
  assert.equal(ren.renamed.length, 2);
  assert.match(new TextDecoder().decode(await standaloneReadBytes('work/b.txt')), /alpha content/);
  assert.match(new TextDecoder().decode(await standaloneReadBytes('work/a.txt')), /beta content/);
  // Undo circular swap back
  await standaloneToolsApi.toolsBatchRename(ren.undoOperations);
  assert.match(new TextDecoder().decode(await standaloneReadBytes('work/a.txt')), /alpha content/);

  // 3) Checksums
  const chk = await standaloneToolsApi.toolsComputeChecksums(['work/a.txt'], ['md5', 'sha256']);
  assert.equal(chk.results.length, 1);
  assert.equal(chk.results[0].hashes.sha256?.length, 64);

  // 4) Split & Join with SHA-256 verification
  const split = await standaloneToolsApi.toolsSplitFile({
    sourcePath: 'work/big.bin',
    partSizeBytes: 2048,
    targetFolder: 'work/parts',
  });
  assert.equal(split.parts.length, 3);
  const joined = await standaloneToolsApi.toolsJoinFiles({
    partPaths: split.parts.map((p) => p.path),
    targetPath: 'work/big_rejoined.bin',
    expectedSha256: split.sha256,
  });
  assert.equal(joined.totalBytes, 6000);
  assert.equal(joined.verifiedAgainstManifest, true);

  // 5) Folder Size, Empty Folders + Delete, Large Files, Tree, File Age & Temp
  const sizeRes = await standaloneToolsApi.toolsFolderSize('work');
  assert.ok(sizeRes.totalBytes >= 12000);
  const emptyRes = await standaloneToolsApi.toolsFindEmptyFolders('work');
  assert.ok(emptyRes.emptyFolders.some((f) => f.path === 'work/empty_sub'));
  const delEmpty = await standaloneToolsApi.toolsDeleteEmptyFolders(['work/empty_sub'], true);
  assert.deepEqual(delEmpty.deleted, ['work/empty_sub']);
  const largeRes = await standaloneToolsApi.toolsFindLargeFiles('work', 5000, 10);
  assert.ok(largeRes.files.some((f) => f.name === 'big.bin'));
  const treeRes = await standaloneToolsApi.toolsDirectoryTree('work', 3);
  assert.ok(treeRes.ascii.includes('work'));
  const ageRes = await standaloneToolsApi.toolsFileAgeAndTemp('work');
  assert.ok(ageRes.buckets.length >= 4);

  // 6) Content Search (literal + regex + ReDoS rejection)
  const searchLit = await standaloneToolsApi.toolsContentSearch({ path: 'work', query: 'needle_match' });
  assert.equal(searchLit.matches.length, 1);
  assert.equal(searchLit.matches[0].lineNumber, 2);
  await assert.rejects(
    () => standaloneToolsApi.toolsContentSearch({ path: 'work', query: '(a+)+$', isRegex: true }),
    /Unsafe nested quantifier/i
  );

  // 7) Folder Compare & Sync + Organize Folder
  await standaloneWriteBytes('sync_left/only_l.txt', enc.encode('left'), { asUtf8Text: true });
  await standaloneWriteBytes('sync_left/shared.txt', enc.encode('updated-left'), { asUtf8Text: true });
  await standaloneWriteBytes('sync_right/shared.txt', enc.encode('old'), { asUtf8Text: true });
  await standaloneWriteBytes('sync_right/only_r.txt', enc.encode('right'), { asUtf8Text: true });

  const cmpFolders = await standaloneToolsApi.toolsFolderCompare('sync_left', 'sync_right', true);
  assert.equal(cmpFolders.summary.onlyLeft, 1);
  assert.equal(cmpFolders.summary.onlyRight, 1);
  assert.equal(cmpFolders.summary.different, 1);

  const synced = await standaloneToolsApi.toolsFolderSync({
    sourcePath: 'sync_left',
    targetPath: 'sync_right',
    relativePaths: ['only_l.txt', 'shared.txt'],
    confirmOverwrite: true,
  });
  assert.equal(synced.copied.length, 2);
  assert.equal(new TextDecoder().decode(await standaloneReadBytes('sync_right/only_l.txt')), 'left');

  await standaloneWriteBytes('organize_me/photo.png', fakePng);
  await standaloneWriteBytes('organize_me/readme.md', enc.encode('# hi'), { asUtf8Text: true });
  const orgPreview = await standaloneToolsApi.toolsOrganizeFolder('organize_me', 'by_category', false);
  assert.equal(orgPreview.applied, false);
  assert.equal(orgPreview.plan.length, 2);
  const orgApplied = await standaloneToolsApi.toolsOrganizeFolder('organize_me', 'by_category', true);
  assert.equal(orgApplied.movedCount, 2);
  assert.equal(await standalonePathExists('organize_me/Images/photo.png'), true);
  assert.equal(await standalonePathExists('organize_me/Documents/readme.md'), true);

  // 8) Archive Capabilities, Search, Compare, Benchmark, Batch Extract
  const caps = await standaloneToolsApi.getArchiveCapabilities();
  assert.ok(caps.capabilities.some((c) => c.format === 'ZIP' && c.extractSupported));

  const z1 = new JSZip();
  z1.file('docs/guide.txt', 'hello guide');
  z1.file('common.txt', 'same');
  await standaloneWriteBytes('work/arc1.zip', await z1.generateAsync({ type: 'uint8array' }));

  const z2 = new JSZip();
  z2.file('docs/extra.txt', 'extra file');
  z2.file('common.txt', 'same');
  await standaloneWriteBytes('work/arc2.zip', await z2.generateAsync({ type: 'uint8array' }));

  const arcSearch = await standaloneToolsApi.toolsArchiveSearch('work', 'guide');
  assert.equal(arcSearch.matches.length, 1);
  assert.equal(arcSearch.matches[0].entryName, 'docs/guide.txt');

  const arcCmp = await standaloneToolsApi.toolsArchiveCompare('work/arc1.zip', 'work/arc2.zip');
  assert.equal(arcCmp.summary.onlyLeft, 1);
  assert.equal(arcCmp.summary.onlyRight, 1);
  assert.equal(arcCmp.summary.same, 1);

  const bench = await standaloneToolsApi.toolsArchiveBenchmark('work/big.bin');
  assert.equal(bench.results.length, 4);
  assert.ok(bench.results[3].compressedBytes < bench.originalBytes);

  const batchExt = await standaloneToolsApi.toolsArchiveBatchExtract(['work/arc1.zip'], 'work/extracted', true);
  assert.equal(batchExt.results[0].ok, true);
  assert.equal(await standalonePathExists('work/extracted/arc1/docs/guide.txt'), true);

  // 9) Encrypt / Decrypt File & Secure Vault Lifecycle
  const encRes = await standaloneToolsApi.toolsEncryptFile({
    sourcePath: 'work/a.txt',
    password: 'vaultPassword99',
  });
  assert.equal(encRes.outputPath, 'work/a.txt.zmenc');
  const decRes = await standaloneToolsApi.toolsDecryptFile({
    sourcePath: 'work/a.txt.zmenc',
    password: 'vaultPassword99',
    outputPath: 'work/a_decrypted.txt',
  });
  assert.equal(decRes.outputPath, 'work/a_decrypted.txt');
  assert.deepEqual(await standaloneReadBytes('work/a_decrypted.txt'), await standaloneReadBytes('work/a.txt'));

  const locked = await standaloneToolsApi.toolsLockVault({
    sourcePath: 'work/b.txt',
    password: 'vaultPassword99',
    label: 'Secret B',
    removeOriginal: false,
  });
  const listed = await standaloneToolsApi.toolsListVault();
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].label, 'Secret B');

  const unlocked = await standaloneToolsApi.toolsUnlockVault({
    vaultId: locked.item.id,
    password: 'vaultPassword99',
    destinationFolder: 'work/restored',
  });
  assert.equal(unlocked.restoredPath, 'work/restored/b.txt');
  assert.match(new TextDecoder().decode(await standaloneReadBytes('work/restored/b.txt')), /beta content/);

  const delVault = await standaloneToolsApi.toolsDeleteVaultItem(locked.item.id, true);
  assert.equal(delVault.remaining, 0);

  // 10) Sensitive Files & Hidden Files
  const sensitive = await standaloneToolsApi.toolsFindSensitiveFiles('work');
  assert.ok(sensitive.findings.some((f) => f.name === '.env.local'));
  const hidden = await standaloneToolsApi.toolsListHiddenFiles('work');
  assert.ok(hidden.hidden.some((h) => h.name === '.env.local'));
});

/* ==================== 4. API Client Standalone Routing Contract Test ==================== */

test('src/lib/api.ts routes every API method through withFallback and never trips offline banner in Android standalone mode', () => {
  const apiSource = fs.readFileSync(path.join(ROOT, 'src/lib/api.ts'), 'utf8');
  const apiExportIdx = apiSource.indexOf('export const api = {');
  assert.ok(apiExportIdx > 0, 'Expected export const api = { in src/lib/api.ts');
  const apiObjectBody = apiSource.slice(apiExportIdx);

  // Check health clears offline state on standalone Android
  assert.match(
    apiObjectBody,
    /checkHealth:\s*async[\s\S]*?if \(useNativeDeviceStorage\)\s*\{[\s\S]*?markBackendConnected\(\)/,
    'checkHealth() must call markBackendConnected() in standalone mode so the offline banner never conflicts with the connected toast'
  );

  // markBackendUnreachable must never trip offline state in standalone mode
  const helperSection = apiSource.slice(0, apiExportIdx);
  assert.match(
    helperSection,
    /function markBackendUnreachable[\s\S]*?if \(useNativeDeviceStorage\)\s*\{[\s\S]*?markBackendConnected\(\)/,
    'markBackendUnreachable() must return early and keep connected state when useNativeDeviceStorage is active'
  );

  // Every request( call inside export const api = { ... } must be inside a withFallback(...) wrapper
  const lines = apiObjectBody.split(/\r?\n/);
  const bareRequests: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/\brequest(?:<[^>]+>)?\(/.test(line)) {
      const windowText = lines.slice(Math.max(0, i - 18), i + 1).join('\n');
      if (!windowText.includes('withFallback(')) {
        bareRequests.push(`line ${i + 1}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(
    bareRequests,
    [],
    `Found unwired bare request() calls inside api object that would fail on Android APK: ${bareRequests.join('; ')}`
  );
});
