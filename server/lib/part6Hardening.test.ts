import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../server';
import { resetRateLimiters } from './authMiddleware';
import {
  CURRENT_SCHEMA_VERSION,
  runMigrations,
  type MigrationStep,
} from './database';
import {
  configureCloudAccount,
  parseWebDavMultiStatus,
} from './cloudAndBackupService';
import {
  SECURE_VAULT_DIR,
  lockFileIntoVault,
  recoverVaultItems,
  unlockVaultFile,
  deleteVaultItem,
} from './toolsService';
import { INTERNAL_ROOT } from './storageService';
import {
  parseWebDavMultiStatusXml,
  readResponseBytesBounded,
  standaloneCloudApi,
} from '../../src/lib/standaloneCloudEngine';
import { standaloneApi } from '../../src/lib/standaloneStorage';
import {
  VIRTUALIZATION_THRESHOLD,
  computeVirtualWindow,
} from '../../src/lib/virtualList';

async function startTestServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = await createApp({ skipVite: true });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test('Part 6 Auth & Transport: rejects malformed/forged tokens, revokes cookie sessions on logout, and enforces 4 MB default JSON limit', async () => {
  resetRateLimiters();
  const prevPasscode = process.env.ADMIN_PASSCODE;
  process.env.ADMIN_PASSCODE = 'Part6AdminSecret!2026';

  const srv = await startTestServer();
  try {
    // 1. Malformed & forged tokens rejected
    for (const badHeader of [
      'Bearer not-a-valid-token',
      'Bearer zm1.invalidpayload.invalidsignature',
      'Basic dXNlcjpwYXNz',
    ]) {
      const res = await fetch(`${srv.baseUrl}/api/overview`, {
        headers: { Authorization: badHeader },
      });
      assert.equal(res.status, 401, `Expected 401 for Authorization=${badHeader}`);
    }

    // 2. Session issue sets zm_session cookie + returns Bearer token
    const sessionRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZManager-Client': 'web-app',
      },
      body: JSON.stringify({}),
    });
    assert.equal(sessionRes.status, 200);
    const setCookieHeader = sessionRes.headers.get('set-cookie') || '';
    const cookieMatch = setCookieHeader.match(/zm_session=([^;]+)/);
    assert.ok(cookieMatch?.[1], 'Session endpoint must issue zm_session cookie');
    const cookiePair = `zm_session=${cookieMatch[1]}`;
    const { token } = (await sessionRes.json()) as { token: string; role: string };

    // Cookie auth is CSRF-scoped strictly to GET /api/files/raw (must NOT authenticate /api/overview)
    const csrfBlockedCookie = await fetch(`${srv.baseUrl}/api/overview`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(csrfBlockedCookie.status, 401, 'Cookie must not authenticate general API routes');

    // Cookie auth IS accepted on GET /api/files/raw before logout (returns 400/404 for nonexistent file, not 401)
    const rawBeforeLogout = await fetch(
      `${srv.baseUrl}/api/files/raw?providerId=local_internal&path=nonexistent_part6_probe.txt`,
      { headers: { Cookie: cookiePair } }
    );
    assert.notEqual(rawBeforeLogout.status, 401, 'Cookie auth should be accepted on /api/files/raw before logout');

    // 3. Logout with Cookie revokes the session token immediately
    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutCookie = await fetch(
      `${srv.baseUrl}/api/files/raw?providerId=local_internal&path=nonexistent_part6_probe.txt`,
      { headers: { Cookie: cookiePair } }
    );
    assert.equal(afterLogoutCookie.status, 401, 'Cookie token must be rejected on /api/files/raw after logout');

    const afterLogoutBearer = await fetch(`${srv.baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterLogoutBearer.status, 401, 'Bearer token must also be rejected after logout');

    // 4. Default JSON limit (4 MB) blocks oversized non-file payloads with 413
    const freshSessionRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZManager-Client': 'web-app',
      },
      body: JSON.stringify({}),
    });
    const freshSession = (await freshSessionRes.json()) as { token: string };
    const oversizedJson = JSON.stringify({ label: 'A'.repeat(4_500_000) });
    const oversizedRes = await fetch(`${srv.baseUrl}/api/bookmarks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${freshSession.token}`,
        'Content-Type': 'application/json',
      },
      body: oversizedJson,
    });
    assert.equal(
      oversizedRes.status,
      413,
      `Expected 413 Payload Too Large for >4MB non-file JSON route, got ${oversizedRes.status}`
    );
  } finally {
    await srv.close();
    if (prevPasscode === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPasscode;
  }
});

test('Part 6 Secure Vault: rejects tampered ciphertext & wrong passphrase, recovers corrupt index, and verifies restored SHA-256', async () => {
  const testDirRel = `part6_vault_test_${crypto.randomBytes(4).toString('hex')}`;
  const testDirFull = path.join(INTERNAL_ROOT, testDirRel);
  const srcRel = `${testDirRel}/confidential.txt`;
  const srcFull = path.join(INTERNAL_ROOT, srcRel);
  const restoreDirRel = `${testDirRel}/restored`;
  const passphrase = 'VaultStrongPassphrase!2026';
  const payloadText = 'Confidential Part 6 Vault Payload ' + 'Z'.repeat(2048);

  let createdVaultId: string | null = null;
  try {
    await fsp.mkdir(testDirFull, { recursive: true });
    await fsp.writeFile(srcFull, payloadText, 'utf8');

    const record = await lockFileIntoVault(srcRel, passphrase, 'Part 6 Test Item', false);
    createdVaultId = record.id;
    assert.equal(record.algorithm, 'AES-256-GCM');
    assert.ok(record.ciphertextSha256 && record.ciphertextSha256.length === 64);

    // 1. Wrong passphrase must fail decryption
    await assert.rejects(
      () => unlockVaultFile(record.id, 'WrongPassphrase!999', restoreDirRel, false, 'fail'),
      /decrypt|passphrase|password|corrupt|unable/i
    );

    // 2. Valid unlock verifies post-write SHA-256 and respects conflict policy
    const unlocked1 = await unlockVaultFile(record.id, passphrase, restoreDirRel, false, 'fail');
    const restoredFull1 = path.join(INTERNAL_ROOT, unlocked1.restoredPath);
    assert.equal(await fsp.readFile(restoredFull1, 'utf8'), payloadText);

    // Conflict policy 'fail' blocks overwrite
    await assert.rejects(
      () => unlockVaultFile(record.id, passphrase, restoreDirRel, false, 'fail'),
      /already exists/i
    );

    // Conflict policy 'rename' restores safely without overwriting
    const unlocked2 = await unlockVaultFile(record.id, passphrase, restoreDirRel, false, 'rename');
    assert.notEqual(unlocked2.restoredPath, unlocked1.restoredPath);
    assert.equal(await fsp.readFile(path.join(INTERNAL_ROOT, unlocked2.restoredPath), 'utf8'), payloadText);

    // 3. Corrupt vault-index.json + stray .tmp blob handled cleanly by recoverVaultItems()
    const indexPath = path.join(SECURE_VAULT_DIR, 'vault-index.json');
    const strayTmp = path.join(SECURE_VAULT_DIR, 'stray_part6.tmp');
    await fsp.writeFile(strayTmp, 'partial', 'utf8');
    await fsp.writeFile(indexPath, '{"corrupt": [', 'utf8');

    const recovery = await recoverVaultItems();
    assert.ok(recovery.cleanedTempCount >= 1, 'Expected stray temp file to be cleaned');
    assert.ok(
      recovery.items.some((i) => i.id === record.id),
      'Expected locked blob to be recovered after corrupt index'
    );
    assert.equal(fs.existsSync(strayTmp), false);

    // 4. Tampered ciphertext fails AES-256-GCM authentication
    const blobPath = path.join(SECURE_VAULT_DIR, `${record.id}.zmenc`);
    const rawBlob = await fsp.readFile(blobPath);
    rawBlob[rawBlob.length - 1] ^= 0xff;
    await fsp.writeFile(blobPath, rawBlob);

    await assert.rejects(
      () => unlockVaultFile(record.id, passphrase, restoreDirRel, true, 'overwrite'),
      /decrypt|passphrase|password|corrupt|unable/i
    );
  } finally {
    if (createdVaultId) {
      await deleteVaultItem(createdVaultId, true).catch(() => {});
    }
    await fsp.rm(testDirFull, { recursive: true, force: true }).catch(() => {});
  }
});

test('Part 6 WebDAV Security & Failure Matrix: blocks cross-origin/traversal hrefs, malformed XML, truncated streams, and resolves same-size conflicts', async () => {
  const baseEndpoint = 'https://dav.example.com/dav/root';
  const maliciousXml = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/root/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>https://evil.example.net/dav/root/stolen.txt</D:href>
    <D:propstat><D:prop><D:getcontentlength>12</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/other-tenant/secret.txt</D:href>
    <D:propstat><D:prop><D:getcontentlength>12</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/root/../escape.txt</D:href>
    <D:propstat><D:prop><D:getcontentlength>12</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/root/safe.txt</D:href>
    <D:propstat><D:prop><D:getcontentlength>42</D:getcontentlength><D:getetag>"e1"</D:getetag></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</D:multistatus>`;

  // 1. Server parser drops cross-origin, base-path-escaped, and traversal entries
  const serverItems = parseWebDavMultiStatus(maliciousXml, baseEndpoint, '', 'acc_1');
  assert.deepEqual(
    serverItems.map((i) => i.path),
    ['safe.txt']
  );

  // 2. Standalone parser fails closed on cross-origin, base-path escape, traversal, and malformed/truncated XML
  const wrapResp = (href: string) =>
    `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>${href}</D:href><D:propstat><D:prop><D:getcontentlength>12</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`;
  assert.throws(
    () => parseWebDavMultiStatusXml(wrapResp('https://evil.example.net/dav/root/stolen.txt'), baseEndpoint, '', 'acc_1'),
    /origin/i
  );
  assert.throws(
    () => parseWebDavMultiStatusXml(wrapResp('/other-tenant/secret.txt'), baseEndpoint, '', 'acc_1'),
    /escaped|base/i
  );
  assert.throws(
    () => parseWebDavMultiStatusXml(wrapResp('/dav/root/../escape.txt'), baseEndpoint, '', 'acc_1'),
    /traversal|invalid|escaped/i
  );
  const validStandalone = parseWebDavMultiStatusXml(wrapResp('/dav/root/safe.txt'), baseEndpoint, '', 'acc_1');
  assert.deepEqual(
    validStandalone.items.map((i) => i.path),
    ['safe.txt']
  );
  assert.throws(
    () => parseWebDavMultiStatusXml('<D:multistatus><D:response><D:href>/dav/root/a.txt</D:href>', baseEndpoint, '', 'acc_1'),
    /truncated|multistatus|valid/i
  );

  // 3. Bounded stream reader rejects truncated Content-Length and oversized streams
  const truncatedRes = new Response('short', {
    status: 200,
    headers: { 'Content-Length': '500' },
  });
  await assert.rejects(
    () => readResponseBytesBounded(truncatedRes, 1024),
    /incomplete|truncated|expected bytes/i
  );

  const oversizedRes = new Response('A'.repeat(2048), {
    status: 200,
  });
  await assert.rejects(
    () => readResponseBytesBounded(oversizedRes, 512),
    /exceeds|limit/i
  );

  // 4. Server SSRF protection still blocks loopback 127.0.0.1 even with allowLocalNetwork: true
  await assert.rejects(
    () =>
      configureCloudAccount({
        providerId: 'cloud_webdav',
        displayName: 'Blocked Loopback',
        accountIdentity: 'tester@loopback',
        endpointUrl: 'http://127.0.0.1:8080/dav',
        username: 'tester',
        password: 'secret',
        allowLocalNetwork: true,
        allowInsecureHttp: true,
      }),
    /Loopback|blocked/i
  );

  // 5. Full HTTPS WebDAV failure matrix (401/429/500/abort), same-size conflict resolution & idempotent re-run
  const memLocal = new Map<string, string>();
  const memSession = new Map<string, string>();
  const makeStorage = (m: Map<string, string>) => ({
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => m.set(k, String(v)),
    removeItem: (k: string) => m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    get length() {
      return m.size;
    },
  });
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;

  const remoteFiles = new Map<string, { content: Uint8Array; etag: string; mtime: string }>();
  const nowUtc = new Date().toUTCString();
  remoteFiles.set('note.txt', {
    content: new TextEncoder().encode('RRRR-REMOTE-DATA'), // 16 bytes
    etag: '"rem-etag-1"',
    mtime: nowUtc,
  });
  let forcedMode: number | 'abort' | null = null;

  (globalThis as Record<string, unknown>).window = {
    localStorage: makeStorage(memLocal),
    sessionStorage: makeStorage(memSession),
  };

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (forcedMode === 'abort') {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    }
    if (typeof forcedMode === 'number') {
      return new Response(`Forced HTTP ${forcedMode}`, { status: forcedMode });
    }
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const u = new URL(urlStr);
    const method = (init?.method || 'GET').toUpperCase();
    const rel = decodeURIComponent(u.pathname).replace(/^\/dav\/?/, '').replace(/\/+$/, '');

    if (method === 'PROPFIND') {
      const entries = [
        `<D:response><D:href>/dav/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
      ];
      for (const [name, meta] of remoteFiles.entries()) {
        entries.push(
          `<D:response><D:href>/dav/${encodeURIComponent(name)}</D:href><D:propstat><D:prop><D:getcontentlength>${meta.content.length}</D:getcontentlength><D:getetag>${meta.etag}</D:getetag><D:getlastmodified>${meta.mtime}</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
        );
      }
      return new Response(
        `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${entries.join('')}</D:multistatus>`,
        { status: 207, headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
      );
    }
    if (method === 'GET') {
      const item = remoteFiles.get(rel);
      if (!item) return new Response('Not found', { status: 404 });
      return new Response(Buffer.from(item.content), {
        status: 200,
        headers: { 'Content-Length': String(item.content.length) },
      });
    }
    if (method === 'PUT') {
      const bytes =
        init?.body instanceof Uint8Array
          ? init.body
          : typeof init?.body === 'string'
            ? new TextEncoder().encode(init.body)
            : new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
      remoteFiles.set(rel, {
        content: bytes,
        etag: `"etag-${bytes.length}-${Date.now()}"`,
        mtime: new Date().toUTCString(),
      });
      return new Response('', { status: 201 });
    }
    return new Response('Method Not Allowed', { status: 405 });
  }) as typeof fetch;

  try {
    standaloneCloudApi.resetCloudStateForTests();
    const syncFolder = 'part6_sync_folder';
    await standaloneApi.createFolder('local_internal', null, '', syncFolder);
    // Same exact 16-byte size as remote, different content -> must detect conflict!
    await standaloneApi.createFile('local_internal', null, syncFolder, 'note.txt', 'LLLL-LOCAL!-DATA');

    const { account } = await standaloneCloudApi.addCloudAccount({
      providerId: 'cloud_webdav',
      displayName: 'Part 6 HTTPS WebDAV',
      accountIdentity: 'tester@dav.example.com',
      endpointUrl: 'https://dav.example.com/dav',
      username: 'tester',
      password: 'secret',
    });

    const { pair } = await standaloneCloudApi.createSyncPair({
      name: 'Part 6 Conflict Sync',
      localPath: syncFolder,
      remoteProviderId: 'cloud_webdav',
      remoteAccountId: account.id,
      remotePath: '',
      direction: 'two_way',
      conflictPolicy: 'keep_both',
      scheduleMinutes: 0,
    });

    // First run detects same-size different-content conflict and creates conflict copy via staged verified write
    const firstRun = await standaloneCloudApi.runSyncPair(pair.id);
    assert.ok(
      firstRun.history.status === 'completed' || firstRun.history.status === 'conflicts',
      `Unexpected sync status: ${firstRun.history.status}`
    );
    assert.ok(firstRun.history.conflictCount >= 1, 'Same-size different-content must trigger conflict');
    const dirListing = await standaloneApi.listDirectory('local_internal', null, syncFolder);
    assert.ok(
      dirListing.items.some((i) => i.name.includes('conflict')),
      `Expected conflict copy alongside note.txt, found: ${dirListing.items.map((i) => i.name).join(', ')}`
    );

    // Idempotent second run produces zero redundant uploads/downloads/conflicts
    const secondRun = await standaloneCloudApi.runSyncPair(pair.id);
    assert.equal(secondRun.history.status, 'completed');
    assert.equal(secondRun.history.conflictCount, 0, 'Idempotent re-run must not recreate conflicts');
    assert.equal(secondRun.history.uploadedCount, 0);
    assert.equal(secondRun.history.downloadedCount, 0);

    // Failure matrix: 401, 429, 500, and timeout/abort must fail cleanly without deleting local files
    for (const mode of [401, 429, 500, 'abort'] as const) {
      forcedMode = mode;
      const errRun = await standaloneCloudApi.runSyncPair(pair.id);
      assert.equal(errRun.history.status, 'failed', `Expected failed sync on mode=${mode}`);
      const afterErrListing = await standaloneApi.listDirectory('local_internal', null, syncFolder);
      assert.ok(
        afterErrListing.items.some((i) => i.name === 'note.txt'),
        `Local note.txt must remain intact after WebDAV failure mode=${mode}`
      );
    }
    forcedMode = null;
  } finally {
    standaloneCloudApi.resetCloudStateForTests();
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('Part 6 Transactional SQLite Migrations: fresh install, pre-upgrade backup, and atomic rollback on failure', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zmanager-db-mig-'));
  try {
    // 1. Fresh in-memory DB upgrades cleanly to CURRENT_SCHEMA_VERSION
    const memDb = new DatabaseSync(':memory:');
    const freshResult = runMigrations(memDb);
    assert.equal(freshResult.previousVersion, 0);
    assert.equal(freshResult.currentVersion, CURRENT_SCHEMA_VERSION);
    assert.deepEqual(freshResult.appliedVersions, [1, 2, 3, 4]);
    const auditRows = memDb
      .prepare('SELECT version, name FROM migration_audit ORDER BY version ASC')
      .all() as Array<{ version: number; name: string }>;
    assert.ok(auditRows.some((r) => r.version === CURRENT_SCHEMA_VERSION));
    memDb.close();

    // 2. File-backed v3 DB creates automatic pre-upgrade backup before migrating to v4
    const fileDbPath = path.join(tmpDir, 'legacy_v3.db');
    const legacyDb = new DatabaseSync(fileDbPath);
    // Bootstrap complete core tables, then rewind schema_version to v3 (dropping v4 audit table)
    runMigrations(legacyDb);
    legacyDb.exec(`
      DROP TABLE IF EXISTS migration_audit;
      DELETE FROM schema_version WHERE version > 3;
      INSERT OR REPLACE INTO user_preferences (key, value) VALUES ('theme', '"dark"');
    `);
    const upgradeResult = runMigrations(legacyDb, { dbFilePath: fileDbPath });
    assert.equal(upgradeResult.previousVersion, 3);
    assert.equal(upgradeResult.currentVersion, CURRENT_SCHEMA_VERSION);
    assert.ok(upgradeResult.backupPath && fs.existsSync(upgradeResult.backupPath), 'Expected pre-upgrade .bak file');
    const preservedPref = legacyDb
      .prepare("SELECT value FROM user_preferences WHERE key = 'theme'")
      .get() as { value: string };
    assert.equal(preservedPref.value, '"dark"');

    // 3. Simulated failing v5 migration rolls back atomically without corrupting schema_version
    const failingStep: MigrationStep = {
      version: CURRENT_SCHEMA_VERSION + 1,
      name: 'simulated_failing_v5',
      apply: (db) => {
        db.exec('CREATE TABLE should_be_rolled_back (id INTEGER PRIMARY KEY);');
        throw new Error('Simulated migration crash');
      },
    };
    assert.throws(
      () => runMigrations(legacyDb, { dbFilePath: fileDbPath, customSteps: [failingStep] }),
      /Simulated migration crash/
    );
    const versionAfterFail = legacyDb
      .prepare('SELECT MAX(version) as v FROM schema_version')
      .get() as { v: number };
    assert.equal(versionAfterFail.v, CURRENT_SCHEMA_VERSION);
    const phantomTable = legacyDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='should_be_rolled_back'")
      .get();
    assert.equal(phantomTable, undefined, 'Rolled-back table must not exist');
    legacyDb.close();
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Part 6 UI Virtualization: handles below-threshold, 10,000-item list, and multi-column grid windowing accurately', () => {
  // 1. Below threshold stays non-virtualized
  const small = computeVirtualWindow({
    totalItems: VIRTUALIZATION_THRESHOLD - 1,
    columns: 1,
    rowHeightPx: 54,
    scrollTopPx: 0,
    viewportHeightPx: 600,
  });
  assert.equal(small.virtualized, false);
  assert.equal(small.startIndex, 0);
  assert.equal(small.endIndex, VIRTUALIZATION_THRESHOLD - 1);

  // 2. 10,000-item list renders a tiny bounded slice with exact spacer heights
  const listMid = computeVirtualWindow({
    totalItems: 10_000,
    columns: 1,
    rowHeightPx: 54,
    scrollTopPx: 270_000, // row 5000
    viewportHeightPx: 540, // 10 visible rows
    overscanRows: 4,
  });
  assert.equal(listMid.virtualized, true);
  assert.equal(listMid.totalRows, 10_000);
  assert.equal(listMid.startIndex, 4996);
  assert.equal(listMid.endIndex, 5014);
  assert.equal(listMid.endIndex - listMid.startIndex, 18);
  assert.equal(
    listMid.topSpacerPx + (listMid.endRow - listMid.startRow) * 54 + listMid.bottomSpacerPx,
    listMid.totalHeightPx
  );

  // 3. Out-of-bounds scroll position clamps cleanly to end of list
  const clamped = computeVirtualWindow({
    totalItems: 10_000,
    columns: 1,
    rowHeightPx: 54,
    scrollTopPx: 99_999_999,
    viewportHeightPx: 540,
    overscanRows: 2,
  });
  assert.equal(clamped.endIndex, 10_000);
  assert.equal(clamped.bottomSpacerPx, 0);

  // 4. 10,000-item 4-column grid aligns cleanly to column boundaries
  const grid = computeVirtualWindow({
    totalItems: 10_000,
    columns: 4,
    rowHeightPx: 148,
    scrollTopPx: 148 * 500,
    viewportHeightPx: 148 * 4,
    overscanRows: 3,
  });
  assert.equal(grid.virtualized, true);
  assert.equal(grid.totalRows, 2500);
  assert.equal(grid.startRow, 497);
  assert.equal(grid.endRow, 507);
  assert.equal(grid.startIndex, 497 * 4);
  assert.equal(grid.endIndex, 507 * 4);
  assert.equal(
    grid.topSpacerPx + (grid.endRow - grid.startRow) * 148 + grid.bottomSpacerPx,
    grid.totalHeightPx
  );
});
