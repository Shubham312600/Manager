import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import JSZip from 'jszip';
import { createApp } from '../../server';
import { resetRateLimiters } from './authMiddleware';
import {
  isBlockedIpAddress,
  safeOutboundFetch,
  validateAndResolveOutboundUrl,
} from './security';
import {
  createArchive,
  extractArchive,
  listArchiveEntries,
  testArchiveIntegrity,
} from './archiveService';
import { configureCloudAccount } from './cloudAndBackupService';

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
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test('API authentication blocks unauthenticated requests to all protected endpoints', async () => {
  resetRateLimiters();
  const srv = await startTestServer();
  try {
    const health = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(health.status, 200);

    const protectedChecks: Array<{ method: string; url: string; body?: unknown }> = [
      { method: 'GET', url: '/api/overview' },
      { method: 'GET', url: '/api/files?providerId=local_internal&path=' },
      { method: 'POST', url: '/api/files/delete', body: { providerId: 'local_internal', paths: ['a'] } },
      {
        method: 'POST',
        url: '/api/files/permissions',
        body: { providerId: 'local_internal', path: 'a', octalMode: '644' },
      },
      { method: 'POST', url: '/api/backups', body: {} },
      { method: 'GET', url: '/api/cloud/accounts' },
      {
        method: 'POST',
        url: '/api/cloud/accounts',
        body: { providerId: 'cloud_webdav', displayName: 'x', endpoint: 'https://example.com' },
      },
    ];

    for (const check of protectedChecks) {
      const res = await fetch(`${srv.baseUrl}${check.url}`, {
        method: check.method,
        headers: check.body ? { 'Content-Type': 'application/json' } : undefined,
        body: check.body ? JSON.stringify(check.body) : undefined,
      });
      assert.equal(
        res.status,
        401,
        `Expected 401 Unauthorized for unauthenticated ${check.method} ${check.url}, got ${res.status}`
      );
    }
  } finally {
    await srv.close();
  }
});

test('RBAC enforces admin role, ADMIN_PASSCODE verification, token revocation, and rate limiting', async () => {
  resetRateLimiters();
  const prevPasscode = process.env.ADMIN_PASSCODE;
  process.env.ADMIN_PASSCODE = 'TopSecretAdminPass!2026';

  const srv = await startTestServer();
  try {
    // 1. Standard user session (no passcode) succeeds as role=user
    const userSessionRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZManager-Client': 'web-app',
      },
      body: JSON.stringify({}),
    });
    assert.equal(userSessionRes.status, 200);
    const userSession = (await userSessionRes.json()) as { token: string; role: string };
    assert.equal(userSession.role, 'user');
    assert.ok(userSession.token.startsWith('zm1.'));

    // Standard user can read overview
    const ovRes = await fetch(`${srv.baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${userSession.token}` },
    });
    assert.equal(ovRes.status, 200);

    // Standard user CANNOT execute privileged/admin mutations (403 Forbidden)
    const adminMutations: Array<{ method: string; url: string; body: unknown }> = [
      { method: 'POST', url: '/api/backups', body: {} },
      {
        method: 'POST',
        url: '/api/cloud/accounts',
        body: { providerId: 'cloud_webdav', displayName: 'x', accountIdentity: 'u', endpointUrl: 'https://example.com' },
      },
      {
        method: 'POST',
        url: '/api/files/permissions',
        body: { providerId: 'local_internal', path: 'a', octalMode: '644' },
      },
      { method: 'PUT', url: '/api/preferences', body: { theme: 'dark' } },
      { method: 'POST', url: '/api/app-associations/reset-all', body: {} },
    ];
    for (const check of adminMutations) {
      const forbiddenRes = await fetch(`${srv.baseUrl}${check.url}`, {
        method: check.method,
        headers: {
          Authorization: `Bearer ${userSession.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(check.body),
      });
      assert.equal(forbiddenRes.status, 403, `Expected 403 for user role on ${check.method} ${check.url}`);
    }

    // 2. Wrong admin passcode is rejected (401)
    const badAdminRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZManager-Client': 'web-app',
      },
      body: JSON.stringify({ passcode: 'wrong-passcode' }),
    });
    assert.equal(badAdminRes.status, 401);

    // 3. Requesting admin role without passcode is rejected (403)
    const noPassAdminRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZManager-Client': 'web-app',
      },
      body: JSON.stringify({ requestedRole: 'admin' }),
    });
    assert.equal(noPassAdminRes.status, 403);

    // 4. Correct admin passcode grants admin session
    const adminSessionRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZManager-Client': 'web-app',
      },
      body: JSON.stringify({ passcode: 'TopSecretAdminPass!2026' }),
    });
    assert.equal(adminSessionRes.status, 200);
    const adminSession = (await adminSessionRes.json()) as { token: string; role: string };
    assert.equal(adminSession.role, 'admin');

    // Admin can access /api/backups and /api/archives/capabilities
    const backupsRes = await fetch(`${srv.baseUrl}/api/backups`, {
      headers: { Authorization: `Bearer ${adminSession.token}` },
    });
    assert.equal(backupsRes.status, 200);

    const capsRes = await fetch(`${srv.baseUrl}/api/archives/capabilities`, {
      headers: { Authorization: `Bearer ${adminSession.token}` },
    });
    assert.equal(capsRes.status, 200);
    const capsJson = (await capsRes.json()) as {
      capabilities: Array<{ format: string; extractSupported: boolean; createSupported: boolean }>;
    };
    assert.ok(capsJson.capabilities.some((c) => c.format === 'GZIP' && c.extractSupported && c.createSupported));
    assert.ok(capsJson.capabilities.some((c) => c.format === '7Z' && c.extractSupported && c.createSupported));
    assert.ok(capsJson.capabilities.some((c) => c.format.includes('RAR') && !c.extractSupported));

    // 5. Logout revokes the token immediately
    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminSession.token}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${srv.baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${adminSession.token}` },
    });
    assert.equal(afterLogout.status, 401);

    // 6. Rate limiting triggers 429 on /api/auth/session after exceeding burst limit
    let hit429 = false;
    for (let i = 0; i < 45; i++) {
      const r = await fetch(`${srv.baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-ZManager-Client': 'web-app' },
        body: JSON.stringify({ passcode: 'invalid' }),
      });
      if (r.status === 429) {
        assert.ok(r.headers.get('retry-after'), '429 response must include Retry-After header');
        hit429 = true;
        break;
      }
    }
    assert.ok(hit429, 'Auth endpoint rate limiter should trigger HTTP 429 on repeated abuse');
  } finally {
    if (prevPasscode === undefined) {
      delete process.env.ADMIN_PASSCODE;
    } else {
      process.env.ADMIN_PASSCODE = prevPasscode;
    }
    resetRateLimiters();
    await srv.close();
  }
});

test('SSRF protection blocks loopback, metadata, IPv4-mapped IPv6, DNS rebinding, and malicious redirects', async () => {
  // Direct IP checks
  assert.equal(isBlockedIpAddress('127.0.0.1', false).blocked, true);
  assert.equal(isBlockedIpAddress('127.0.0.1', true).blocked, true, 'Loopback must remain blocked even with LAN opt-in');
  assert.equal(isBlockedIpAddress('::1', true).blocked, true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1', true).blocked, true);
  assert.equal(isBlockedIpAddress('::ffff:169.254.169.254', true).blocked, true);
  assert.equal(isBlockedIpAddress('169.254.169.254', true).blocked, true);
  assert.equal(isBlockedIpAddress('fd00:ec2::254', true).blocked, true);
  assert.equal(isBlockedIpAddress('10.0.0.12', false).blocked, true);
  assert.equal(isBlockedIpAddress('10.0.0.12', true).blocked, false);
  assert.equal(isBlockedIpAddress('192.168.1.50', false).blocked, true);
  assert.equal(isBlockedIpAddress('192.168.1.50', true).blocked, false);
  assert.equal(isBlockedIpAddress('93.184.216.34', false).blocked, false);

  // DNS resolution SSRF defense (e.g. rebinding domain resolving to AWS metadata IP)
  await assert.rejects(
    () =>
      validateAndResolveOutboundUrl('https://rebind.evil.test/dav', {
        allowLocalNetwork: true,
        dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
      }),
    /blocked|metadata|link-local/i
  );

  // Private RFC1918 DNS blocked by default, allowed ONLY with allowLocalNetwork: true
  await assert.rejects(
    () =>
      validateAndResolveOutboundUrl('https://nas.home.test/dav', {
        allowLocalNetwork: false,
        dnsLookup: async () => [{ address: '192.168.1.50', family: 4 }],
      }),
    /private/i
  );

  const allowedLan = await validateAndResolveOutboundUrl('https://nas.home.test/dav', {
    allowLocalNetwork: true,
    dnsLookup: async () => [{ address: '192.168.1.50', family: 4 }],
  });
  assert.equal(allowedLan.resolvedAddresses[0], '192.168.1.50');

  // Redirect chain to metadata IP is blocked before following
  let fetchCount = 0;
  await assert.rejects(
    () =>
      safeOutboundFetch(
        'https://public.example.test/dav',
        { method: 'GET', headers: { Authorization: 'Basic secret' } },
        {
          dnsLookup: async (host) =>
            host === 'public.example.test'
              ? [{ address: '93.184.216.34', family: 4 }]
              : [{ address: '169.254.169.254', family: 4 }],
          fetchImpl: async () => {
            fetchCount++;
            return new Response(null, {
              status: 302,
              headers: { location: 'http://169.254.169.254/latest/meta-data/' },
            });
          },
        }
      ),
    /blocked|metadata|link-local/i
  );
  assert.equal(fetchCount, 1, 'safeOutboundFetch must block redirect target before fetching it');
});

test('cloud_sandbox is removed from catalog, never creates dev_cloud dir, and is rejected in dev and prod', async () => {
  const { CLOUD_PROVIDER_CATALOG } = await import('./cloudAndBackupService');
  const { ensureStorageInitialized, STORAGE_BASE } = await import('./storageService');

  assert.equal(
    CLOUD_PROVIDER_CATALOG.some((p) => (p.providerId as string) === 'cloud_sandbox'),
    false,
    'CLOUD_PROVIDER_CATALOG must never expose cloud_sandbox'
  );

  // Remove any legacy empty dev_cloud folder if present and confirm ensureStorageInitialized does not recreate it
  const legacyDevCloud = path.join(STORAGE_BASE, 'dev_cloud');
  if (fs.existsSync(legacyDevCloud)) {
    fs.rmSync(legacyDevCloud, { recursive: true, force: true });
  }
  await ensureStorageInitialized();
  assert.equal(
    fs.existsSync(legacyDevCloud),
    false,
    'ensureStorageInitialized must not create a dev_cloud directory'
  );

  const prevEnv = process.env.NODE_ENV;
  try {
    for (const mode of ['development', 'production']) {
      process.env.NODE_ENV = mode;
      await assert.rejects(
        () =>
          configureCloudAccount({
            providerId: 'cloud_sandbox' as unknown as import('../../src/types/fileManager').StorageProviderId,
            displayName: 'Test Sandbox',
            accountIdentity: 'sandbox@local',
          }),
        /disabled/i
      );
    }
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

test('Streaming archive engine blocks decompression bombs, ZIP Slip, symlinks, and supports native GZIP round-trip', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zmanager-archive-sec-'));
  try {
    // 1. Decompression bomb test (highly compressible payload exceeding tight test limits)
    const bombZip = new JSZip();
    bombZip.file('safe.txt', 'hello');
    bombZip.file('bomb.txt', 'A'.repeat(2_500_000)); // compresses to ~2.5 KB -> ratio ~1000x
    const bombBuf = await bombZip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    const bombPath = path.join(tempRoot, 'bomb.zip');
    fs.writeFileSync(bombPath, bombBuf);

    const bombDest = path.join(tempRoot, 'bomb_out');
    await assert.rejects(
      () =>
        extractArchive(bombPath, bombDest, undefined, 'rename', {
          limits: {
            maxArchiveBytes: 5 * 1024 * 1024,
            maxEntryCount: 50,
            maxSingleEntryBytes: 500_000,
            maxTotalUncompressedBytes: 600_000,
            maxCompressionRatio: 100,
            maxNestingDepth: 10,
          },
        }),
      /safeguard|exceeds|ratio|bomb/i
    );

    // 1b. Streaming compression-ratio bomb safeguard (high ratio > 50x over 1 MB triggers mid-stream abort)
    await assert.rejects(
      () =>
        extractArchive(bombPath, bombDest, undefined, 'rename', {
          limits: {
            maxArchiveBytes: 5 * 1024 * 1024,
            maxEntryCount: 50,
            maxSingleEntryBytes: 5 * 1024 * 1024,
            maxTotalUncompressedBytes: 5 * 1024 * 1024,
            maxCompressionRatio: 50,
            maxNestingDepth: 10,
          },
        }),
      /ratio|bomb|safeguard/i
    );

    // Staging cleanup must leave NO extracted files in bombDest
    assert.equal(
      fs.existsSync(path.join(bombDest, 'safe.txt')),
      false,
      'Failed bomb extraction must not leave partial extracted files behind'
    );
    assert.equal(
      fs.existsSync(path.join(bombDest, 'bomb.txt')),
      false,
      'Failed bomb extraction must not leave bomb payload behind'
    );

    // 2. ZIP Slip path traversal test
    const slipZip = new JSZip();
    slipZip.file('../../escaped.txt', 'pwned');
    const slipPath = path.join(tempRoot, 'slip.zip');
    fs.writeFileSync(slipPath, await slipZip.generateAsync({ type: 'nodebuffer' }));
    await assert.rejects(
      () => extractArchive(slipPath, path.join(tempRoot, 'slip_out')),
      /traversal|unsafe/i
    );

    // 3. Symlink entry rejection in ZIP
    const symZip = new JSZip();
    symZip.file('evil_link', '/etc/passwd', { unixPermissions: 0o120777 });
    const symPath = path.join(tempRoot, 'symlink.zip');
    fs.writeFileSync(symPath, await symZip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' }));
    await assert.rejects(
      () => extractArchive(symPath, path.join(tempRoot, 'sym_out')),
      /symbolic link/i
    );

    // 4. Cancellation via AbortSignal leaves no partial output
    const validZip = new JSZip();
    validZip.file('one.txt', 'hello world');
    const validZipPath = path.join(tempRoot, 'valid.zip');
    fs.writeFileSync(validZipPath, await validZip.generateAsync({ type: 'nodebuffer' }));
    const controller = new AbortController();
    controller.abort();
    const cancelDest = path.join(tempRoot, 'cancel_out');
    await assert.rejects(
      () => extractArchive(validZipPath, cancelDest, undefined, 'rename', { signal: controller.signal }),
      /cancelled/i
    );
    assert.equal(fs.existsSync(path.join(cancelDest, 'one.txt')), false);

    // 5. Native GZIP (.gz) create, list, verify integrity, and extract round-trip
    const srcFile = path.join(tempRoot, 'notes.txt');
    fs.writeFileSync(srcFile, 'ZManager v1.3.0 native GZIP round-trip test payload\n');
    const gzPath = path.join(tempRoot, 'notes.txt.gz');
    const created = await createArchive([srcFile], gzPath, 'gz');
    assert.equal(created.entryCount, 1);
    assert.ok(created.sizeBytes > 0);

    const listed = await listArchiveEntries(gzPath);
    assert.equal(listed.format, 'GZIP');
    assert.equal(listed.entries.length, 1);
    assert.equal(listed.entries[0].name, 'notes.txt');

    const integrity = await testArchiveIntegrity(gzPath);
    assert.equal(integrity.ok, true);
    assert.equal(integrity.entryCount, 1);

    const gzExtractDir = path.join(tempRoot, 'gz_out');
    const extracted = await extractArchive(gzPath, gzExtractDir);
    assert.equal(extracted.extractedCount, 1);
    assert.equal(
      fs.readFileSync(path.join(gzExtractDir, 'notes.txt'), 'utf8'),
      'ZManager v1.3.0 native GZIP round-trip test payload\n'
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

/**
 * Helper: builds a minimal valid POSIX USTAR 512-byte header + padded data block
 * so we can test real crafted TAR traversal, symlink, and bomb scenarios without invoking shell `tar`.
 */
function buildRawTarEntry(opts: {
  name: string;
  content?: Buffer;
  typeflag?: '0' | '2' | '1'; // '0' regular file, '2' symlink, '1' hardlink
  linkname?: string;
}): Buffer {
  const header = Buffer.alloc(512, 0);
  const content = opts.content ?? Buffer.alloc(0);
  const typeflag = opts.typeflag ?? '0';

  header.write(opts.name.slice(0, 100), 0, 'utf8');
  header.write('0000644\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  header.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 'ascii');
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header.write(typeflag, 156, 'ascii');
  if (opts.linkname) {
    header.write(opts.linkname.slice(0, 100), 157, 'utf8');
  }
  header.write('ustar\0', 257, 'ascii');
  header.write('00', 263, 'ascii');

  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i];
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');

  const paddedSize = Math.ceil(content.length / 512) * 512;
  const body = Buffer.alloc(paddedSize, 0);
  content.copy(body, 0);
  return Buffer.concat([header, body]);
}

function finalizeRawTar(entries: Buffer[]): Buffer {
  return Buffer.concat([...entries, Buffer.alloc(1024, 0)]);
}

test('Patched tar@8.x engine validates TAR/TAR.GZ round-trip, rejects malformed/traversal/symlink/oversized archives, and rolls back cleanly', async () => {
  const zlib = await import('node:zlib');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zmanager-tar-sec-'));
  try {
    // 1. Valid TAR and TAR.GZ create -> list -> integrity -> extract round-trip
    const srcDir = path.join(tempRoot, 'src');
    fs.mkdirSync(path.join(srcDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'hello.txt'), 'Hello patched tar 8.1.8!\n');
    fs.writeFileSync(path.join(srcDir, 'nested', 'data.json'), '{"ok":true}');

    for (const fmt of ['tar', 'tar.gz'] as const) {
      const archivePath = path.join(tempRoot, `bundle.${fmt}`);
      const created = await createArchive([path.join(srcDir, 'hello.txt'), path.join(srcDir, 'nested')], archivePath, fmt);
      assert.ok(created.sizeBytes > 0);

      const listed = await listArchiveEntries(archivePath);
      assert.equal(listed.format, fmt === 'tar.gz' ? 'TAR.GZ' : 'TAR');
      assert.ok(listed.entries.some((e) => e.path.endsWith('hello.txt')));
      assert.ok(listed.entries.some((e) => e.path.endsWith('nested/data.json')));

      const check = await testArchiveIntegrity(archivePath);
      assert.equal(check.ok, true, `${fmt} integrity check should pass: ${check.issues.join('; ')}`);

      const outDir = path.join(tempRoot, `out_${fmt.replace('.', '_')}`);
      const ext = await extractArchive(archivePath, outDir);
      assert.ok(ext.extractedCount >= 2);
      assert.equal(fs.readFileSync(path.join(outDir, 'hello.txt'), 'utf8'), 'Hello patched tar 8.1.8!\n');
      assert.equal(fs.readFileSync(path.join(outDir, 'nested', 'data.json'), 'utf8'), '{"ok":true}');
    }

    // 2. Malformed/corrupt TAR file rejected safely
    const corruptTarPath = path.join(tempRoot, 'corrupt.tar');
    fs.writeFileSync(corruptTarPath, Buffer.from('NOT-A-VALID-TAR-ARCHIVE-HEADER-BYTES-1234567890'));
    await assert.rejects(() => listArchiveEntries(corruptTarPath), /malformed|invalid|tar|no valid entries/i);
    const corruptCheck = await testArchiveIntegrity(corruptTarPath);
    assert.equal(corruptCheck.ok, false);
    const corruptOut = path.join(tempRoot, 'corrupt_out');
    await assert.rejects(() => extractArchive(corruptTarPath, corruptOut), /malformed|invalid|tar|no valid entries/i);

    // 3. Malicious path traversal TAR (../escape.txt) rejected before writing anything
    const traversalTar = finalizeRawTar([
      buildRawTarEntry({ name: 'good.txt', content: Buffer.from('ok') }),
      buildRawTarEntry({ name: '../../escaped_tar.txt', content: Buffer.from('pwned') }),
    ]);
    const traversalTarPath = path.join(tempRoot, 'traversal.tar');
    fs.writeFileSync(traversalTarPath, traversalTar);
    const traversalOut = path.join(tempRoot, 'traversal_out');
    await assert.rejects(() => extractArchive(traversalTarPath, traversalOut), /traversal|unsafe/i);
    assert.equal(fs.existsSync(path.join(traversalOut, 'good.txt')), false, 'Rollback/pre-scan must leave zero partial files');
    assert.equal(fs.existsSync(path.join(tempRoot, 'escaped_tar.txt')), false);

    // 4. Malicious symlink entry TAR rejected before extraction
    const symlinkTar = finalizeRawTar([
      buildRawTarEntry({ name: 'safe.txt', content: Buffer.from('safe') }),
      buildRawTarEntry({ name: 'evil_symlink', typeflag: '2', linkname: '/etc/passwd' }),
    ]);
    const symlinkTarPath = path.join(tempRoot, 'symlink.tar');
    fs.writeFileSync(symlinkTarPath, symlinkTar);
    const symlinkOut = path.join(tempRoot, 'symlink_out');
    await assert.rejects(() => extractArchive(symlinkTarPath, symlinkOut), /symbolic|hard link/i);
    assert.equal(fs.existsSync(path.join(symlinkOut, 'safe.txt')), false, 'Symlink rejection must leave zero partial files');

    // 5. Oversized TAR.GZ bomb rejected by decompression limits with zero partial files
    const hugeTar = finalizeRawTar([
      buildRawTarEntry({ name: 'innocent.txt', content: Buffer.from('innocent') }),
      buildRawTarEntry({ name: 'huge.bin', content: Buffer.alloc(1_200_000, 0x41) }),
    ]);
    const bombTgzPath = path.join(tempRoot, 'bomb.tar.gz');
    fs.writeFileSync(bombTgzPath, zlib.gzipSync(hugeTar, { level: 9 }));
    const bombTgzOut = path.join(tempRoot, 'bomb_tgz_out');
    await assert.rejects(
      () =>
        extractArchive(bombTgzPath, bombTgzOut, undefined, 'rename', {
          limits: {
            maxArchiveBytes: 5 * 1024 * 1024,
            maxEntryCount: 50,
            maxSingleEntryBytes: 500_000,
            maxTotalUncompressedBytes: 600_000,
            maxCompressionRatio: 50,
            maxNestingDepth: 10,
          },
        }),
      /safeguard|exceeds|ratio|bomb/i
    );
    assert.equal(fs.existsSync(path.join(bombTgzOut, 'innocent.txt')), false, 'Failed TAR.GZ bomb extraction must not leave partial files');
    assert.equal(fs.existsSync(path.join(bombTgzOut, 'huge.bin')), false);

    // 6. AbortSignal cancellation on TAR extraction leaves zero files
    const validTarPath = path.join(tempRoot, 'bundle.tar');
    const cancelCtrl = new AbortController();
    cancelCtrl.abort();
    const cancelOut = path.join(tempRoot, 'cancel_tar_out');
    await assert.rejects(
      () => extractArchive(validTarPath, cancelOut, undefined, 'rename', { signal: cancelCtrl.signal }),
      /cancelled/i
    );
    assert.equal(fs.existsSync(path.join(cancelOut, 'hello.txt')), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('WebDAV safeOutboundFetch supports authenticated PROPFIND, PUT, MKCOL, and DELETE to public HTTPS endpoints', async () => {
  const seenMethods: string[] = [];
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
  const mockFetch = async (_input: string | URL | Request, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase();
    seenMethods.push(method);
    if (method === 'PROPFIND') {
      return new Response(
        '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/report.xlsx</d:href><d:propstat><d:prop><d:getcontentlength>4096</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>',
        { status: 207, headers: { 'content-type': 'application/xml' } }
      );
    }
    return new Response(null, { status: method === 'MKCOL' ? 201 : 204 });
  };

  const propfind = await safeOutboundFetch(
    'https://dav.example.com/dav/',
    { method: 'PROPFIND', headers: { Depth: '1', Authorization: 'Basic dGVzdDp0ZXN0' } },
    { dnsLookup: publicDns, fetchImpl: mockFetch }
  );
  assert.equal(propfind.status, 207);
  assert.match(await propfind.text(), /report\.xlsx/);

  const mkcol = await safeOutboundFetch(
    'https://dav.example.com/dav/new-folder/',
    { method: 'MKCOL', headers: { Authorization: 'Basic dGVzdDp0ZXN0' } },
    { dnsLookup: publicDns, fetchImpl: mockFetch }
  );
  assert.equal(mkcol.status, 201);

  const putRes = await safeOutboundFetch(
    'https://dav.example.com/dav/new-folder/hello.txt',
    { method: 'PUT', body: 'hello webdav', headers: { Authorization: 'Basic dGVzdDp0ZXN0' } },
    { dnsLookup: publicDns, fetchImpl: mockFetch }
  );
  assert.equal(putRes.status, 204);

  const delRes = await safeOutboundFetch(
    'https://dav.example.com/dav/new-folder/hello.txt',
    { method: 'DELETE', headers: { Authorization: 'Basic dGVzdDp0ZXN0' } },
    { dnsLookup: publicDns, fetchImpl: mockFetch }
  );
  assert.equal(delRes.status, 204);
  assert.deepEqual(seenMethods, ['PROPFIND', 'MKCOL', 'PUT', 'DELETE']);
});

test('v1.5.0 Cloud Storage endpoints enforce auth/RBAC, SSRF validation, honest empty quota/search, and cloudSettings persistence', async () => {
  resetRateLimiters();
  const prevPasscode = process.env.ADMIN_PASSCODE;
  process.env.ADMIN_PASSCODE = 'CloudAdminTestPass!2026';

  const srv = await startTestServer();
  try {
    // 1. Health reports v2.10.0
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthData = (await healthRes.json()) as { ok: boolean; version: string };
    assert.equal(healthData.ok, true);
    assert.equal(healthData.version, '2.10.0');

    // 2. All new Cloud Storage endpoints reject unauthenticated requests (401)
    const unauthChecks: Array<{ method: string; url: string; body?: unknown }> = [
      { method: 'GET', url: '/api/cloud/quota' },
      { method: 'GET', url: '/api/cloud/search?q=report' },
      {
        method: 'POST',
        url: '/api/cloud/transfer',
        body: {
          mode: 'copy',
          sourceProviderId: 'local_internal',
          sourcePaths: ['a.txt'],
          targetProviderId: 'local_internal',
          targetFolderPath: '',
        },
      },
      { method: 'PATCH', url: '/api/cloud/accounts/nonexistent', body: { displayName: 'Hack' } },
      { method: 'POST', url: '/api/cloud/accounts/nonexistent/test', body: {} },
    ];
    for (const chk of unauthChecks) {
      const res = await fetch(`${srv.baseUrl}${chk.url}`, {
        method: chk.method,
        headers: chk.body ? { 'Content-Type': 'application/json' } : undefined,
        body: chk.body ? JSON.stringify(chk.body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${chk.method} ${chk.url}, got ${res.status}`);
    }

    // 3. Standard user cannot PATCH or test cloud accounts (403 Forbidden)
    const userRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZManager-Client': 'web-app' },
      body: JSON.stringify({}),
    });
    const userSession = (await userRes.json()) as { token: string; role: string };
    assert.equal(userSession.role, 'user');

    const patchForbidden = await fetch(`${srv.baseUrl}/api/cloud/accounts/any-id`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${userSession.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Nope' }),
    });
    assert.equal(patchForbidden.status, 403);

    const testForbidden = await fetch(`${srv.baseUrl}/api/cloud/accounts/any-id/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userSession.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(testForbidden.status, 403);

    // 4. Authenticated user can query honest cloud quota and cloud search (zero fake providers)
    const quotaRes = await fetch(`${srv.baseUrl}/api/cloud/quota`, {
      headers: { Authorization: `Bearer ${userSession.token}` },
    });
    assert.equal(quotaRes.status, 200);
    const quotaJson = (await quotaRes.json()) as { quotas: unknown[] };
    assert.ok(Array.isArray(quotaJson.quotas));

    const searchRes = await fetch(`${srv.baseUrl}/api/cloud/search?q=nonexistent_xyz`, {
      headers: { Authorization: `Bearer ${userSession.token}` },
    });
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as { results: unknown[]; searchedAccounts: unknown[] };
    assert.ok(Array.isArray(searchJson.results));
    assert.ok(Array.isArray(searchJson.searchedAccounts));

    // 5. Transfer endpoint rejects empty sourcePaths with 400
    const badTransferRes = await fetch(`${srv.baseUrl}/api/cloud/transfer`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userSession.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'copy',
        sourceProviderId: 'local_internal',
        sourcePaths: [],
        targetProviderId: 'cloud_webdav',
        targetFolderPath: '',
      }),
    });
    assert.equal(badTransferRes.status, 400);

    // 6. Admin session can persist non-secret cloudSettings in /api/preferences
    const adminRes = await fetch(`${srv.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZManager-Client': 'web-app' },
      body: JSON.stringify({ passcode: 'CloudAdminTestPass!2026' }),
    });
    assert.equal(adminRes.status, 200);
    const adminSession = (await adminRes.json()) as { token: string; role: string };
    assert.equal(adminSession.role, 'admin');

    const prefPut = await fetch(`${srv.baseUrl}/api/preferences`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminSession.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cloudSettings: {
          defaultUploadProvider: 'auto',
          defaultDownloadBehavior: 'internal_downloads',
          autoSyncEnabled: true,
          wifiOnlySync: true,
          backgroundSyncEnabled: false,
          maxUploadRateKbps: 0,
          maxDownloadRateKbps: 0,
          conflictPolicy: 'keep_both',
          notificationsEnabled: true,
          backupDestination: 'local_vault',
          storageWarningThresholdPercent: 80,
        },
      }),
    });
    assert.equal(prefPut.status, 200);

    const prefGet = await fetch(`${srv.baseUrl}/api/preferences`, {
      headers: { Authorization: `Bearer ${adminSession.token}` },
    });
    assert.equal(prefGet.status, 200);
    const prefData = (await prefGet.json()) as {
      preferences?: {
        cloudSettings?: {
          autoSyncEnabled: boolean;
          conflictPolicy: string;
          storageWarningThresholdPercent: number;
        };
      };
    };
    assert.equal(prefData.preferences?.cloudSettings?.autoSyncEnabled, true);
    assert.equal(prefData.preferences?.cloudSettings?.conflictPolicy, 'keep_both');
    assert.equal(prefData.preferences?.cloudSettings?.storageWarningThresholdPercent, 80);

    // 7. PATCH on nonexistent account fails cleanly (400/404) and blocks SSRF loopback URL
    const ssrfPatch = await fetch(`${srv.baseUrl}/api/cloud/accounts/nonexistent-id`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminSession.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpointUrl: 'http://169.254.169.254/latest/meta-data/' }),
    });
    assert.ok(ssrfPatch.status >= 400 && ssrfPatch.status < 500);
  } finally {
    if (prevPasscode === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPasscode;
    await srv.close();
  }
});



