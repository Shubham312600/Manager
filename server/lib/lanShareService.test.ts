import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type os from 'node:os';
import { INTERNAL_ROOT } from './storageService';
import {
  getLanShareStatus,
  isExcludedInterfaceName,
  isPrivateRfc1918Ipv4,
  selectEligibleLanInterfaces,
  startLanShare,
  stopLanShare,
} from './lanShareService';

function rawHttpRequest(options: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method || 'GET',
        path: options.path,
        headers: options.headers || {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('LAN interface selection excludes loopback, cellular, VPN, Docker/bridge and prefers Wi-Fi/Ethernet RFC1918', () => {
  assert.equal(isPrivateRfc1918Ipv4('192.168.1.10'), true);
  assert.equal(isPrivateRfc1918Ipv4('10.1.2.3'), true);
  assert.equal(isPrivateRfc1918Ipv4('172.16.0.1'), true);
  assert.equal(isPrivateRfc1918Ipv4('172.31.255.1'), true);
  assert.equal(isPrivateRfc1918Ipv4('127.0.0.1'), false);
  assert.equal(isPrivateRfc1918Ipv4('169.254.1.1'), false);
  assert.equal(isPrivateRfc1918Ipv4('8.8.8.8'), false);
  assert.equal(isPrivateRfc1918Ipv4('172.32.0.1'), false);

  for (const name of ['lo', 'rmnet0', 'tun0', 'wg0', 'docker0', 'br-1234', 'veth99', 'tailscale0']) {
    assert.equal(isExcludedInterfaceName(name), true, `Expected excluded: ${name}`);
  }
  assert.equal(isExcludedInterfaceName('wlan0'), false);
  assert.equal(isExcludedInterfaceName('eth0'), false);

  const mockIfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = {
    lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
    tun0: [{ address: '10.8.0.2', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '10.8.0.2/24' }],
    rmnet0: [{ address: '10.12.0.5', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '10.12.0.5/24' }],
    docker0: [{ address: '172.17.0.1', netmask: '255.255.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '172.17.0.1/16' }],
    eth0: [
      { address: '203.0.113.5', netmask: '255.255.255.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:01', internal: false, cidr: '203.0.113.5/24' },
      { address: '192.168.50.20', netmask: '255.255.255.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:01', internal: false, cidr: '192.168.50.20/24' },
    ],
    wlan0: [{ address: '192.168.1.44', netmask: '255.255.255.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:02', internal: false, cidr: '192.168.1.44/24' }],
  };

  const selected = selectEligibleLanInterfaces(mockIfaces);
  assert.equal(selected.length, 2);
  assert.equal(selected[0].name, 'wlan0');
  assert.equal(selected[0].address, '192.168.1.44');
  assert.equal(selected[1].name, 'eth0');
  assert.equal(selected[1].address, '192.168.50.20');
});

test('startLanShare refuses sharing the storage root or empty path', async () => {
  for (const invalidPath of ['', '/', '.', '   ']) {
    await assert.rejects(
      () => startLanShare({ folderRelPath: invalidPath, bindHostOverride: '127.0.0.1' }),
      /specific subfolder|storage root is blocked/i
    );
  }
});

test('hardened LAN Share enforces auth, read-only methods, traversal/symlink defense, pagination, header/URL caps, throttling, and token revocation', async () => {
  const folderRel = `__lan_sec_test_${Date.now()}`;
  const folderAbs = path.join(INTERNAL_ROOT, folderRel);
  const outsideFile = path.join(INTERNAL_ROOT, `__outside_secret_${Date.now()}.txt`);
  await fs.mkdir(folderAbs, { recursive: true });
  await fs.writeFile(path.join(folderAbs, 'hello.txt'), 'hello-lan-world', 'utf8');
  await fs.writeFile(outsideFile, 'TOP-SECRET-OUTSIDE', 'utf8');

  // Create a symlink inside the shared folder pointing outside
  const symlinkPath = path.join(folderAbs, 'escape_link.txt');
  await fs.symlink(outsideFile, symlinkPath);

  // Create 115 files to verify bounded pagination (page size 100)
  for (let i = 1; i <= 115; i++) {
    const padded = String(i).padStart(3, '0');
    await fs.writeFile(path.join(folderAbs, `item_${padded}.txt`), `data-${padded}`, 'utf8');
  }

  try {
    const status = await startLanShare({
      folderRelPath: folderRel,
      port: 0,
      ttlMinutes: 10,
      bindHostOverride: '127.0.0.1',
    });

    assert.equal(status.active, true);
    assert.ok(status.port && status.port > 0);
    assert.ok(status.token && status.token.length >= 24);
    assert.equal(status.readOnly, true);

    const port = status.port!;
    const token = status.token!;

    // 1. Unauthenticated request -> 401
    const unauth = await rawHttpRequest({ port, path: '/' });
    assert.equal(unauth.statusCode, 401);

    // 2. Mutating methods (POST, PUT, DELETE) -> 405 Method Not Allowed
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const mRes = await rawHttpRequest({
        port,
        method,
        path: `/?token=${encodeURIComponent(token)}`,
      });
      assert.equal(mRes.statusCode, 405, `Expected 405 for ${method}`);
      assert.equal(mRes.headers.allow, 'GET, HEAD');
    }

    // 3. Oversized URL (>2048 chars) -> 414 URI Too Long
    const bigUrlRes = await rawHttpRequest({
      port,
      path: `/?token=${encodeURIComponent(token)}&pad=${'a'.repeat(2100)}`,
    });
    assert.equal(bigUrlRes.statusCode, 414);

    // 4. Too many headers (>32) -> 431
    const manyHeaders: Record<string, string> = {};
    for (let i = 0; i < 36; i++) {
      manyHeaders[`X-Custom-${i}`] = 'v';
    }
    const headerRes = await rawHttpRequest({
      port,
      path: `/?token=${encodeURIComponent(token)}`,
      headers: manyHeaders,
    });
    assert.equal(headerRes.statusCode, 431);

    // 5. Valid paginated listing hides symlink and splits 116 real files across 2 pages
    const page1 = await rawHttpRequest({
      port,
      path: `/?token=${encodeURIComponent(token)}`,
    });
    assert.equal(page1.statusCode, 200);
    assert.match(page1.body, /Page 1 of 2/);
    assert.doesNotMatch(page1.body, /escape_link\.txt/, 'Symlink must not be listed');

    const page2 = await rawHttpRequest({
      port,
      path: `/?page=2&token=${encodeURIComponent(token)}`,
    });
    assert.equal(page2.statusCode, 200);
    assert.match(page2.body, /Page 2 of 2/);
    assert.match(page2.body, /item_115\.txt/);

    // 6. Valid file download + HEAD support
    const dl = await rawHttpRequest({
      port,
      path: `/download?file=hello.txt&token=${encodeURIComponent(token)}`,
    });
    assert.equal(dl.statusCode, 200);
    assert.equal(dl.body, 'hello-lan-world');
    assert.match(String(dl.headers['content-disposition'] || ''), /attachment/i);

    const headRes = await rawHttpRequest({
      port,
      method: 'HEAD',
      path: `/download?file=hello.txt&token=${encodeURIComponent(token)}`,
    });
    assert.equal(headRes.statusCode, 200);
    assert.equal(headRes.body, '');

    // 7. Symlink escape & path traversal download blocked
    const symlinkDl = await rawHttpRequest({
      port,
      path: `/download?file=escape_link.txt&token=${encodeURIComponent(token)}`,
    });
    assert.ok(symlinkDl.statusCode === 403 || symlinkDl.statusCode === 404);
    assert.doesNotMatch(symlinkDl.body, /TOP-SECRET-OUTSIDE/);

    const traversalDl = await rawHttpRequest({
      port,
      path: `/download?file=${encodeURIComponent(`../${path.basename(outsideFile)}`)}&token=${encodeURIComponent(token)}`,
    });
    assert.ok(traversalDl.statusCode === 400 || traversalDl.statusCode === 403 || traversalDl.statusCode === 404);
    assert.doesNotMatch(traversalDl.body, /TOP-SECRET-OUTSIDE/);

    // 8. Per-IP failed-token throttling -> 429 after 8 failures (1 unauth already sent above, send 7 more + 1 throttled)
    for (let i = 0; i < 7; i++) {
      const bad = await rawHttpRequest({ port, path: '/?token=wrong-token-value' });
      assert.equal(bad.statusCode, 401);
    }
    const throttled = await rawHttpRequest({ port, path: '/?token=wrong-token-value' });
    assert.equal(throttled.statusCode, 429);
    assert.equal(throttled.headers['retry-after'], '60');

    // 9. Restart rotates token and revokes old token
    const restarted = await startLanShare({
      folderRelPath: folderRel,
      port: 0,
      ttlMinutes: 10,
      bindHostOverride: '127.0.0.1',
    });
    assert.notEqual(restarted.token, token, 'Token must rotate on every start');

    const oldTokenAttempt = await rawHttpRequest({
      port: restarted.port!,
      path: `/?token=${encodeURIComponent(token)}`,
    });
    assert.equal(oldTokenAttempt.statusCode, 401);

    // 10. Stop closes server and clears status immediately
    const stopped = await stopLanShare();
    assert.equal(stopped.active, false);
    assert.equal(stopped.token, null);
    assert.equal(getLanShareStatus().active, false);

    await assert.rejects(() =>
      rawHttpRequest({
        port: restarted.port!,
        path: `/?token=${encodeURIComponent(restarted.token!)}`,
      })
    );
  } finally {
    await stopLanShare();
    await fs.rm(folderAbs, { recursive: true, force: true });
    await fs.rm(outsideFile, { force: true });
  }
});

test('LAN Share opt-in Two-Way Receive (allowUpload: true) enforces token auth, safe non-overwriting uploads, traversal blocking, and peer tracking', async () => {
  const folderRel = `__lan_upload_test_${Date.now()}`;
  const folderAbs = path.join(INTERNAL_ROOT, folderRel);
  await fs.mkdir(folderAbs, { recursive: true });
  await fs.writeFile(path.join(folderAbs, 'existing.txt'), 'original-content', 'utf8');

  const postUpload = (port: number, reqPath: string, body: string) =>
    new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const buf = Buffer.from(body, 'utf8');
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: reqPath,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(buf.length),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          res.on('end', () =>
            resolve({
              statusCode: res.statusCode || 0,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      );
      req.on('error', reject);
      req.write(buf);
      req.end();
    });

  try {
    const status = await startLanShare({
      folderRelPath: folderRel,
      port: 0,
      ttlMinutes: 10,
      allowUpload: true,
      bindHostOverride: '127.0.0.1',
    });

    assert.equal(status.active, true);
    assert.equal(status.allowUpload, true);
    assert.equal(status.readOnly, false);

    const port = status.port!;
    const token = status.token!;

    // 1. HTML index exposes upload form when allowUpload is enabled
    const page = await rawHttpRequest({ port, path: `/?token=${encodeURIComponent(token)}` });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /Send File to Device/i);

    // 2. Unauthenticated upload rejected with 401
    const unauthUp = await postUpload(port, '/upload?name=evil.txt', 'nope');
    assert.equal(unauthUp.statusCode, 401);

    // 3. Valid upload creates new file inside shared folder
    const okUp = await postUpload(
      port,
      `/upload?token=${encodeURIComponent(token)}&name=${encodeURIComponent('peer_note.txt')}`,
      'hello-from-peer'
    );
    assert.equal(okUp.statusCode, 201);
    const saved = await fs.readFile(path.join(folderAbs, 'peer_note.txt'), 'utf8');
    assert.equal(saved, 'hello-from-peer');

    // 4. Colliding filename never overwrites existing.txt — saves renamed copy
    const collideUp = await postUpload(
      port,
      `/upload?token=${encodeURIComponent(token)}&name=${encodeURIComponent('existing.txt')}`,
      'new-version-from-peer'
    );
    assert.equal(collideUp.statusCode, 201);
    const parsedCollide = JSON.parse(collideUp.body) as { savedName: string };
    assert.notEqual(parsedCollide.savedName, 'existing.txt');
    assert.equal(await fs.readFile(path.join(folderAbs, 'existing.txt'), 'utf8'), 'original-content');
    assert.equal(await fs.readFile(path.join(folderAbs, parsedCollide.savedName), 'utf8'), 'new-version-from-peer');

    // 5. Path traversal filename is strictly rejected with 400 Bad Request
    const travUp = await postUpload(
      port,
      `/upload?token=${encodeURIComponent(token)}&name=${encodeURIComponent('../../escape.txt')}`,
      'confined'
    );
    assert.equal(travUp.statusCode, 400);
    const escapedExists = await fs
      .stat(path.join(INTERNAL_ROOT, 'escape.txt'))
      .then(() => true)
      .catch(() => false);
    assert.equal(escapedExists, false);

    // 6. Status tracks uploadsCount and connectedPeers
    const liveStatus = getLanShareStatus();
    assert.equal(liveStatus.uploadsCount, 2);
    assert.ok((liveStatus.connectedPeers || []).length >= 1);
  } finally {
    await stopLanShare();
    await fs.rm(folderAbs, { recursive: true, force: true });
  }
});

test('LAN Share enforces explicit send_only, receive_only, and two_way modes with X-Content-SHA256 verification and temp cleanup', async () => {
  const crypto = await import('node:crypto');
  const folderRel = `__lan_3mode_test_${Date.now()}`;
  const folderAbs = path.join(INTERNAL_ROOT, folderRel);
  await fs.mkdir(folderAbs, { recursive: true });
  await fs.writeFile(path.join(folderAbs, 'shared.txt'), 'server-shared-data', 'utf8');

  const postWithHeaders = (
    port: number,
    reqPath: string,
    body: string,
    extraHeaders: Record<string, string> = {}
  ) =>
    new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const buf = Buffer.from(body, 'utf8');
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: reqPath,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(buf.length),
            ...extraHeaders,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          res.on('end', () =>
            resolve({
              statusCode: res.statusCode || 0,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      );
      req.on('error', reject);
      req.write(buf);
      req.end();
    });

  try {
    // 1. send_only: download allowed, POST /upload rejected with 405
    const sendStatus = await startLanShare({
      folderRelPath: folderRel,
      port: 0,
      ttlMinutes: 10,
      mode: 'send_only',
      bindHostOverride: '127.0.0.1',
    });
    assert.equal(sendStatus.mode, 'send_only');
    assert.equal(sendStatus.allowUpload, false);
    assert.equal(sendStatus.readOnly, true);

    const sendDl = await rawHttpRequest({
      port: sendStatus.port!,
      path: `/download?file=shared.txt&token=${encodeURIComponent(sendStatus.token!)}`,
    });
    assert.equal(sendDl.statusCode, 200);
    assert.equal(sendDl.body, 'server-shared-data');

    const sendUp = await postWithHeaders(
      sendStatus.port!,
      '/upload',
      'blocked',
      {
        'X-Share-Token': sendStatus.token!,
        'X-File-Name': 'nope.txt',
      }
    );
    assert.equal(sendUp.statusCode, 405);

    // 2. receive_only: download & browse blocked (403), header-auth upload with SHA-256 succeeds (201), bad SHA-256 fails (422) & cleans temp
    const recvStatus = await startLanShare({
      folderRelPath: folderRel,
      port: 0,
      ttlMinutes: 10,
      mode: 'receive_only',
      bindHostOverride: '127.0.0.1',
    });
    assert.equal(recvStatus.mode, 'receive_only');
    assert.equal(recvStatus.allowUpload, true);
    assert.equal(recvStatus.readOnly, false);

    const recvDl = await rawHttpRequest({
      port: recvStatus.port!,
      path: `/download?file=shared.txt&token=${encodeURIComponent(recvStatus.token!)}`,
    });
    assert.equal(recvDl.statusCode, 403);

    const recvBrowse = await rawHttpRequest({
      port: recvStatus.port!,
      path: `/browse?token=${encodeURIComponent(recvStatus.token!)}`,
    });
    assert.equal(recvBrowse.statusCode, 403);

    const recvRoot = await rawHttpRequest({
      port: recvStatus.port!,
      path: `/?token=${encodeURIComponent(recvStatus.token!)}`,
    });
    assert.equal(recvRoot.statusCode, 200);
    assert.match(recvRoot.body, /Receive-Only/i);
    assert.doesNotMatch(recvRoot.body, /\/download\?file=shared\.txt/);

    const payload = 'verified-receive-only-payload';
    const validSha = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
    const okRecvUp = await postWithHeaders(recvStatus.port!, '/upload', payload, {
      'X-Share-Token': recvStatus.token!,
      'X-File-Name': 'drop_box.txt',
      'X-Content-SHA256': validSha,
    });
    assert.equal(okRecvUp.statusCode, 201);
    assert.equal(await fs.readFile(path.join(folderAbs, 'drop_box.txt'), 'utf8'), payload);

    const badShaUp = await postWithHeaders(recvStatus.port!, '/upload', 'tampered-bytes', {
      'X-Share-Token': recvStatus.token!,
      'X-File-Name': 'corrupted.txt',
      'X-Content-SHA256': '0'.repeat(64),
    });
    assert.equal(badShaUp.statusCode, 422);

    // Ensure no orphaned .tmp files or corrupted.txt remain
    const filesAfterBadSha = await fs.readdir(folderAbs);
    assert.equal(filesAfterBadSha.includes('corrupted.txt'), false);
    assert.equal(filesAfterBadSha.some((f) => f.includes('.zm_upload_')), false);

    // 3. two_way: both download and upload work simultaneously
    const twoWayStatus = await startLanShare({
      folderRelPath: folderRel,
      port: 0,
      ttlMinutes: 10,
      mode: 'two_way',
      bindHostOverride: '127.0.0.1',
    });
    assert.equal(twoWayStatus.mode, 'two_way');
    assert.equal(twoWayStatus.allowUpload, true);
    assert.equal(twoWayStatus.readOnly, false);

    const twoWayDl = await rawHttpRequest({
      port: twoWayStatus.port!,
      path: `/download?file=drop_box.txt&token=${encodeURIComponent(twoWayStatus.token!)}`,
    });
    assert.equal(twoWayDl.statusCode, 200);
    assert.equal(twoWayDl.body, payload);

    const twoWayUp = await postWithHeaders(twoWayStatus.port!, '/upload', 'second-copy', {
      'X-Share-Token': twoWayStatus.token!,
      'X-File-Name': 'drop_box.txt',
    });
    assert.equal(twoWayUp.statusCode, 201);
    const parsedTwoWay = JSON.parse(twoWayUp.body) as { savedName: string };
    assert.notEqual(parsedTwoWay.savedName, 'drop_box.txt');
    assert.equal(await fs.readFile(path.join(folderAbs, 'drop_box.txt'), 'utf8'), payload);
    assert.equal(await fs.readFile(path.join(folderAbs, parsedTwoWay.savedName), 'utf8'), 'second-copy');
  } finally {
    await stopLanShare();
    await fs.rm(folderAbs, { recursive: true, force: true });
  }
});


