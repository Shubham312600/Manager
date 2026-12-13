import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import JSZip from 'jszip';
import { createApp } from '../../server';
import { INTERNAL_ROOT } from './storageService';
import { stopLanShare } from './lanShareService';

let server: Server;
let baseUrl = '';
let adminToken = '';
let userToken = '';
const TEST_DIR = `_tools_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
const TEST_DIR_FULL = path.join(INTERNAL_ROOT, TEST_DIR);

async function apiFetch(
  endpoint: string,
  options: { method?: string; token?: string | null; body?: unknown } = {}
) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test.before(async () => {
  const app = await createApp({ skipVite: true });
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
    server.once('error', reject);
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  // Obtain admin & standard user tokens via trusted handshake
  const adminRes = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ZManager-Client': 'web-app' },
    body: JSON.stringify({ requestedRole: 'admin' }),
  });
  assert.equal(adminRes.status, 200);
  const adminJson = (await adminRes.json()) as { token: string };
  adminToken = adminJson.token;

  const userRes = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ZManager-Client': 'web-app' },
    body: JSON.stringify({ requestedRole: 'user' }),
  });
  assert.equal(userRes.status, 200);
  const userJson = (await userRes.json()) as { token: string };
  userToken = userJson.token;

  await fs.mkdir(TEST_DIR_FULL, { recursive: true });
});

test.after(async () => {
  await stopLanShare();
  await fs.rm(TEST_DIR_FULL, { recursive: true, force: true }).catch(() => {});
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('All /api/tools/* endpoints require authentication and mutating endpoints enforce admin RBAC', async () => {
  const unauth = await apiFetch('/api/tools/folder-size');
  assert.equal(unauth.status, 401);

  const userRename = await apiFetch('/api/tools/batch-rename', {
    method: 'POST',
    token: userToken,
    body: { operations: [] },
  });
  assert.equal(userRename.status, 403);

  const userEncrypt = await apiFetch('/api/tools/security/encrypt', {
    method: 'POST',
    token: userToken,
    body: { sourcePath: `${TEST_DIR}/a.txt`, password: 'strongpassword' },
  });
  assert.equal(userEncrypt.status, 403);

  const userLan = await apiFetch('/api/tools/lan-share/start', {
    method: 'POST',
    token: userToken,
    body: { folderPath: TEST_DIR },
  });
  assert.equal(userLan.status, 403);
});

test('Path traversal is blocked across all file, security, APK, and LAN share tool routes', async () => {
  const traversalChecksum = await apiFetch('/api/tools/checksum', {
    method: 'POST',
    token: adminToken,
    body: { paths: ['../../etc/passwd'], algorithms: ['sha256'] },
  });
  assert.equal(traversalChecksum.status, 400);

  const traversalInspect = await apiFetch('/api/tools/inspect-magic?path=../../etc/passwd', {
    token: adminToken,
  });
  assert.equal(traversalInspect.status, 400);

  const traversalEncrypt = await apiFetch('/api/tools/security/encrypt', {
    method: 'POST',
    token: adminToken,
    body: { sourcePath: '../../etc/passwd', password: 'strongpassword' },
  });
  assert.equal(traversalEncrypt.status, 400);

  const traversalLan = await apiFetch('/api/tools/lan-share/start', {
    method: 'POST',
    token: adminToken,
    body: { folderPath: '../../etc' },
  });
  assert.equal(traversalLan.status, 400);
});

test('Batch Rename supports atomic swaps and 1-click Undo', async () => {
  const aPath = path.join(TEST_DIR_FULL, 'alpha.txt');
  const bPath = path.join(TEST_DIR_FULL, 'beta.txt');
  await fs.writeFile(aPath, 'A-content', 'utf8');
  await fs.writeFile(bPath, 'B-content', 'utf8');

  // Swap alpha.txt <-> beta.txt (tests two-phase temp staging)
  const swapRes = await apiFetch('/api/tools/batch-rename', {
    method: 'POST',
    token: adminToken,
    body: {
      operations: [
        { sourcePath: `${TEST_DIR}/alpha.txt`, newName: 'beta.txt' },
        { sourcePath: `${TEST_DIR}/beta.txt`, newName: 'alpha.txt' },
      ],
    },
  });
  assert.equal(swapRes.status, 200);
  assert.equal(await fs.readFile(aPath, 'utf8'), 'B-content');
  assert.equal(await fs.readFile(bPath, 'utf8'), 'A-content');

  // Undo swap
  const undoRes = await apiFetch('/api/tools/batch-rename', {
    method: 'POST',
    token: adminToken,
    body: { operations: swapRes.json.undoOperations },
  });
  assert.equal(undoRes.status, 200);
  assert.equal(await fs.readFile(aPath, 'utf8'), 'A-content');
});

test('Streaming checksums, File Splitter & Joiner with SHA-256 verification work end-to-end', async () => {
  const data = crypto.randomBytes(5000);
  const srcRel = `${TEST_DIR}/payload.bin`;
  await fs.writeFile(path.join(INTERNAL_ROOT, srcRel), data);
  const expectedSha256 = crypto.createHash('sha256').update(data).digest('hex');

  const hashRes = await apiFetch('/api/tools/checksum', {
    method: 'POST',
    token: adminToken,
    body: { paths: [srcRel], algorithms: ['md5', 'sha1', 'sha256', 'sha512'] },
  });
  assert.equal(hashRes.status, 200);
  assert.equal(hashRes.json.results[0].hashes.sha256, expectedSha256);

  const splitRes = await apiFetch('/api/tools/split', {
    method: 'POST',
    token: adminToken,
    body: { sourcePath: srcRel, partSizeBytes: 2048 },
  });
  assert.equal(splitRes.status, 200);
  assert.equal(splitRes.json.parts.length, 3);
  assert.equal(splitRes.json.sha256, expectedSha256);

  // Wrong expected hash is rejected
  const badJoin = await apiFetch('/api/tools/join', {
    method: 'POST',
    token: adminToken,
    body: {
      partPaths: splitRes.json.parts.map((p: { path: string }) => p.path),
      targetPath: `${TEST_DIR}/bad_join.bin`,
      expectedSha256: '0'.repeat(64),
    },
  });
  assert.equal(badJoin.status, 400);

  // Valid join verifies SHA-256 and reconstructs exact bytes
  const okJoin = await apiFetch('/api/tools/join', {
    method: 'POST',
    token: adminToken,
    body: {
      partPaths: splitRes.json.parts.map((p: { path: string }) => p.path),
      targetPath: `${TEST_DIR}/rejoined.bin`,
      expectedSha256,
    },
  });
  assert.equal(okJoin.status, 200);
  assert.equal(okJoin.json.verifiedAgainstManifest, true);
  assert.equal(Buffer.compare(await fs.readFile(path.join(INTERNAL_ROOT, `${TEST_DIR}/rejoined.bin`)), data), 0);
});

test('AES-256-GCM encryption/decryption and Secure Vault reject wrong passphrases and round-trip cleanly', async () => {
  const secretRel = `${TEST_DIR}/secret_note.txt`;
  const secretText = 'Top secret Manager test payload 2026!';
  await fs.writeFile(path.join(INTERNAL_ROOT, secretRel), secretText, 'utf8');

  const encRes = await apiFetch('/api/tools/security/encrypt', {
    method: 'POST',
    token: adminToken,
    body: { sourcePath: secretRel, password: 'CorrectHorseBattery99!' },
  });
  assert.equal(encRes.status, 200);
  assert.equal(encRes.json.outputPath, `${secretRel}.zmenc`);

  // Wrong passphrase fails
  const wrongDec = await apiFetch('/api/tools/security/decrypt', {
    method: 'POST',
    token: adminToken,
    body: {
      sourcePath: `${secretRel}.zmenc`,
      password: 'WrongPassword123',
      outputPath: `${TEST_DIR}/wrong.txt`,
    },
  });
  assert.equal(wrongDec.status, 400);

  // Correct passphrase restores exact plaintext
  const okDec = await apiFetch('/api/tools/security/decrypt', {
    method: 'POST',
    token: adminToken,
    body: {
      sourcePath: `${secretRel}.zmenc`,
      password: 'CorrectHorseBattery99!',
      outputPath: `${TEST_DIR}/restored_note.txt`,
    },
  });
  assert.equal(okDec.status, 200);
  assert.equal(await fs.readFile(path.join(INTERNAL_ROOT, `${TEST_DIR}/restored_note.txt`), 'utf8'), secretText);

  // Secure Vault lock, unlock, and delete
  const lockRes = await apiFetch('/api/tools/security/vault/lock', {
    method: 'POST',
    token: adminToken,
    body: { sourcePath: secretRel, password: 'VaultMasterPass!42', label: 'Test Vault Item' },
  });
  assert.equal(lockRes.status, 200);
  const vaultId = lockRes.json.item.id as string;

  const unlockRes = await apiFetch('/api/tools/security/vault/unlock', {
    method: 'POST',
    token: adminToken,
    body: {
      vaultId,
      password: 'VaultMasterPass!42',
      destinationFolder: `${TEST_DIR}/vault_out`,
      confirmOverwrite: true,
    },
  });
  assert.equal(unlockRes.status, 200);
  assert.equal(
    await fs.readFile(path.join(INTERNAL_ROOT, unlockRes.json.restoredPath), 'utf8'),
    secretText
  );

  const delRes = await apiFetch(`/api/tools/security/vault/${vaultId}?confirm=true`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delRes.status, 200);
});

test('Static APK Analyzer inspects AndroidManifest, DEX binary headers, and native ABIs', async () => {
  const zip = new JSZip();
  zip.file(
    'AndroidManifest.xml',
    '<?xml version="1.0" encoding="utf-8"?><manifest package="com.test.sample" android:versionName="2.1.0" android:versionCode="21"><uses-sdk android:minSdkVersion="24" android:targetSdkVersion="35"/><uses-permission android:name="android.permission.CAMERA"/><uses-permission android:name="android.permission.INTERNET"/></manifest>'
  );
  // Build valid 112-byte DEX 035 header
  const dex = Buffer.alloc(112);
  dex.write('dex\n035\0', 0, 'ascii');
  dex.writeUInt32LE(112, 32); // fileSize
  dex.writeUInt32LE(42, 56); // stringIds
  dex.writeUInt32LE(128, 88); // methodIds
  dex.writeUInt32LE(16, 96); // classDefs
  zip.file('classes.dex', dex);
  zip.file('lib/arm64-v8a/libnative.so', Buffer.from('ELF_BINARY_STUB'));

  const apkRel = `${TEST_DIR}/sample.apk`;
  await fs.writeFile(path.join(INTERNAL_ROOT, apkRel), await zip.generateAsync({ type: 'nodebuffer' }));

  const res = await apiFetch('/api/tools/apk/analyze', {
    method: 'POST',
    token: adminToken,
    body: { path: apkRel },
  });
  assert.equal(res.status, 200);
  const report = res.json.report;
  assert.equal(report.packageName, 'com.test.sample');
  assert.equal(report.versionName, '2.1.0');
  assert.equal(report.permissions.length, 2);
  assert.equal(report.dexFiles[0].version, '035');
  assert.equal(report.dexFiles[0].methodIdsCount, 128);
  assert.equal(report.nativeLibs[0].abi, 'arm64-v8a');
});

test('Token-protected LAN Share server enforces interface binding, authentication, and shuts down cleanly', async () => {
  await fs.writeFile(path.join(TEST_DIR_FULL, 'shared_doc.txt'), 'Hello LAN!', 'utf8');
  const { selectEligibleLanInterfaces, startLanShare } = await import('./lanShareService');
  const hasLanIface = selectEligibleLanInterfaces().length > 0;

  // Root path must always be rejected
  const rootRes = await apiFetch('/api/tools/lan-share/start', {
    method: 'POST',
    token: adminToken,
    body: { folderPath: '', ttlMinutes: 5 },
  });
  assert.equal(rootRes.status, 400);

  let host = '127.0.0.1';
  let port = 0;
  let token = '';

  if (hasLanIface) {
    const startRes = await apiFetch('/api/tools/lan-share/start', {
      method: 'POST',
      token: adminToken,
      body: { folderPath: TEST_DIR, ttlMinutes: 5 },
    });
    assert.equal(startRes.status, 200);
    const st = startRes.json.status as { bindAddress: string; port: number; token: string };
    host = st.bindAddress;
    port = st.port;
    token = st.token;
  } else {
    // In single-interface / link-local containers, API must fail closed rather than binding 0.0.0.0
    const startRes = await apiFetch('/api/tools/lan-share/start', {
      method: 'POST',
      token: adminToken,
      body: { folderPath: TEST_DIR, ttlMinutes: 5 },
    });
    assert.equal(startRes.status, 400);
    assert.match(String(startRes.json.error || ''), /No eligible private Wi-Fi\/Ethernet LAN interface/i);

    const localStatus = await startLanShare({
      folderRelPath: TEST_DIR,
      ttlMinutes: 5,
      bindHostOverride: '127.0.0.1',
    });
    host = localStatus.bindAddress || '127.0.0.1';
    port = localStatus.port || 0;
    token = localStatus.token || '';
  }

  assert.ok(port > 0 && token.length >= 20);

  // Without token -> 401
  const noTokenRes = await fetch(`http://${host}:${port}/`);
  assert.equal(noTokenRes.status, 401);

  // With valid token -> 200 & downloadable file
  const okListing = await fetch(`http://${host}:${port}/?token=${encodeURIComponent(token)}`);
  assert.equal(okListing.status, 200);
  assert.ok((await okListing.text()).includes('shared_doc.txt'));

  const dl = await fetch(
    `http://${host}:${port}/download?file=shared_doc.txt&token=${encodeURIComponent(token)}`
  );
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), 'Hello LAN!');

  const stopRes = await apiFetch('/api/tools/lan-share/stop', {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(stopRes.status, 200);
  assert.equal(stopRes.json.status.active, false);
});

test('toolboxPreferences persist via /api/preferences', async () => {
  const beforeRes = await apiFetch('/api/preferences', { token: adminToken });
  const originalToolboxPrefs = beforeRes.json.preferences?.toolboxPreferences;

  try {
    const putRes = await apiFetch('/api/preferences', {
      method: 'PUT',
      token: adminToken,
      body: {
        toolboxPreferences: {
          favorites: ['apk_analyzer', 'json_tools'],
          recentUsage: [{ toolId: 'apk_analyzer', lastUsedAt: 1700000000000, launchCount: 3 }],
          disabledToolIds: [],
          categoryOrder: ['apk', 'files', 'archive', 'media', 'network', 'security', 'code', 'storage'],
          recentSearches: ['APK'],
        },
      },
    });
    assert.equal(putRes.status, 200);
    assert.deepEqual(putRes.json.preferences.toolboxPreferences.favorites, [
      'apk_analyzer',
      'json_tools',
    ]);

    const getRes = await apiFetch('/api/preferences', { token: adminToken });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.preferences.toolboxPreferences.recentUsage[0].launchCount, 3);
  } finally {
    if (originalToolboxPrefs) {
      await apiFetch('/api/preferences', {
        method: 'PUT',
        token: adminToken,
        body: { toolboxPreferences: originalToolboxPrefs },
      });
    }
  }
});
