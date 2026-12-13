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

