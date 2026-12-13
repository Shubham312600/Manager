import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';
import type { CloudAccount } from '../../src/types/fileManager';

const { Server: SshServer, utils: sshUtils } = ssh2;
import { deleteCloudAccount, getDb, saveCloudAccount } from './database';
import {
  createSftpDirectory,
  deleteSftpItem,
  downloadSftpFile,
  listSftpDirectory,
  parseSftpEndpoint,
  probeSftpHostKey,
  renameSftpItem,
  SftpHostKeyError,
  testSftpConnectionDirect,
  uploadSftpFile,
} from './sftpService';

const STATUS_CODE = sshUtils.sftp.STATUS_CODE;
const OPEN_MODE = sshUtils.sftp.OPEN_MODE;

function makeAttrs(st: fs.Stats) {
  return {
    mode: st.mode,
    uid: st.uid || 0,
    gid: st.gid || 0,
    size: st.size,
    atime: Math.floor(st.atimeMs / 1000),
    mtime: Math.floor(st.mtimeMs / 1000),
  };
}

function makeLongname(name: string, st: fs.Stats): string {
  const prefix = st.isDirectory() ? 'd' : '-';
  return `${prefix}rwxr-xr-x 1 user group ${st.size} Jan 01 00:00 ${name}`;
}

async function startLocalSftpServer(rootDir: string, allowedPubKeyPem: string) {
  const hostKey = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });

  const allowedUserPubKey = sshUtils.parseKey(allowedPubKeyPem);
  if (allowedUserPubKey instanceof Error) {
    throw allowedUserPubKey;
  }
  const allowedPubBlob = allowedUserPubKey.getPublicSSH();

  const resolveSafe = (reqPath: string) => {
    const clean = path.posix.normalize(`/${reqPath || '/'}`).replace(/^\/+/, '');
    return path.join(rootDir, clean);
  };

  const server = new SshServer({ hostKeys: [hostKey.privateKey] }, (client) => {
    client.on('error', () => {
      // Expected when client intentionally aborts KEX on untrusted/mismatched host key
    });
    client.on('authentication', (ctx) => {
      if (ctx.username !== 'tester') {
        ctx.reject();
        return;
      }
      if (ctx.method === 'password' && ctx.password === 'sftp-pass-123') {
        ctx.accept();
        return;
      }
      if (
        ctx.method === 'publickey' &&
        ctx.key.algo === allowedUserPubKey.type &&
        ctx.key.data.length === allowedPubBlob.length &&
        crypto.timingSafeEqual(ctx.key.data, allowedPubBlob)
      ) {
        if (ctx.signature) {
          if (allowedUserPubKey.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) === true) {
            ctx.accept();
          } else {
            ctx.reject();
          }
        } else {
          ctx.accept();
        }
        return;
      }
      ctx.reject(['password', 'publickey']);
    });

    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('sftp', (acceptSftp) => {
          const sftp = acceptSftp();
          let handleSeq = 1;
          const openDirs = new Map<string, { fullPath: string; done: boolean }>();
          const openFiles = new Map<string, { fd: number; fullPath: string }>();

          const allocHandle = () => {
            const buf = Buffer.alloc(4);
            buf.writeUInt32BE(handleSeq++, 0);
            return buf;
          };

          sftp.on('OPENDIR', (reqid, reqPath) => {
            const full = resolveSafe(reqPath);
            if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) {
              sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
              return;
            }
            const handle = allocHandle();
            openDirs.set(handle.toString('hex'), { fullPath: full, done: false });
            sftp.handle(reqid, handle);
          });

          sftp.on('READDIR', (reqid, handle) => {
            const rec = openDirs.get(handle.toString('hex'));
            if (!rec) {
              sftp.status(reqid, STATUS_CODE.FAILURE);
              return;
            }
            if (rec.done) {
              sftp.status(reqid, STATUS_CODE.EOF);
              return;
            }
            rec.done = true;
            const names = fs.readdirSync(rec.fullPath);
            const list = names.map((name) => {
              const st = fs.statSync(path.join(rec.fullPath, name));
              return { filename: name, longname: makeLongname(name, st), attrs: makeAttrs(st) };
            });
            sftp.name(reqid, list);
          });

          const handleStat = (reqid: number, reqPath: string) => {
            const full = resolveSafe(reqPath);
            if (!fs.existsSync(full)) {
              sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
              return;
            }
            sftp.attrs(reqid, makeAttrs(fs.statSync(full)));
          };
          sftp.on('STAT', handleStat);
          sftp.on('LSTAT', handleStat);

          sftp.on('FSTAT', (reqid, handle) => {
            const rec = openFiles.get(handle.toString('hex'));
            if (!rec) {
              sftp.status(reqid, STATUS_CODE.FAILURE);
              return;
            }
            sftp.attrs(reqid, makeAttrs(fs.fstatSync(rec.fd)));
          });

          sftp.on('OPEN', (reqid, filename, flags) => {
            const full = resolveSafe(filename);
            try {
              const isWrite = Boolean(flags & OPEN_MODE.WRITE);
              const isCreate = Boolean(flags & OPEN_MODE.CREAT);
              const isTrunc = Boolean(flags & OPEN_MODE.TRUNC);
              let fsFlags = fs.constants.O_RDONLY;
              if (isWrite) {
                fsFlags = fs.constants.O_RDWR;
                if (isCreate) fsFlags |= fs.constants.O_CREAT;
                if (isTrunc) fsFlags |= fs.constants.O_TRUNC;
                fs.mkdirSync(path.dirname(full), { recursive: true });
              }
              const fd = fs.openSync(full, fsFlags, 0o644);
              const handle = allocHandle();
              openFiles.set(handle.toString('hex'), { fd, fullPath: full });
              sftp.handle(reqid, handle);
            } catch {
              sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
            }
          });

          sftp.on('READ', (reqid, handle, offset, length) => {
            const rec = openFiles.get(handle.toString('hex'));
            if (!rec) {
              sftp.status(reqid, STATUS_CODE.FAILURE);
              return;
            }
            const buf = Buffer.alloc(length);
            const bytesRead = fs.readSync(rec.fd, buf, 0, length, offset);
            if (bytesRead === 0) {
              sftp.status(reqid, STATUS_CODE.EOF);
            } else {
              sftp.data(reqid, buf.subarray(0, bytesRead));
            }
          });

          sftp.on('WRITE', (reqid, handle, offset, data) => {
            const rec = openFiles.get(handle.toString('hex'));
            if (!rec) {
              sftp.status(reqid, STATUS_CODE.FAILURE);
              return;
            }
            fs.writeSync(rec.fd, data, 0, data.length, offset);
            sftp.status(reqid, STATUS_CODE.OK);
          });

          sftp.on('CLOSE', (reqid, handle) => {
            const key = handle.toString('hex');
            openDirs.delete(key);
            const f = openFiles.get(key);
            if (f) {
              fs.closeSync(f.fd);
              openFiles.delete(key);
            }
            sftp.status(reqid, STATUS_CODE.OK);
          });

          sftp.on('MKDIR', (reqid, reqPath) => {
            const full = resolveSafe(reqPath);
            fs.mkdirSync(full, { recursive: true });
            sftp.status(reqid, STATUS_CODE.OK);
          });

          sftp.on('RMDIR', (reqid, reqPath) => {
            const full = resolveSafe(reqPath);
            fs.rmdirSync(full);
            sftp.status(reqid, STATUS_CODE.OK);
          });

          sftp.on('REMOVE', (reqid, reqPath) => {
            const full = resolveSafe(reqPath);
            if (!fs.existsSync(full)) {
              sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
              return;
            }
            fs.unlinkSync(full);
            sftp.status(reqid, STATUS_CODE.OK);
          });

          sftp.on('RENAME', (reqid, oldPath, newPath) => {
            const src = resolveSafe(oldPath);
            const dst = resolveSafe(newPath);
            fs.renameSync(src, dst);
            sftp.status(reqid, STATUS_CODE.OK);
          });
        });
      });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind local SFTP test server');
  }
  return {
    port: addr.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

test('parseSftpEndpoint validates host, port, and basePath accurately', () => {
  assert.deepEqual(parseSftpEndpoint('sftp://files.example.com:2222/srv/data/'), {
    host: 'files.example.com',
    port: 2222,
    basePath: '/srv/data',
  });
  assert.deepEqual(parseSftpEndpoint('nas.example.com'), {
    host: 'nas.example.com',
    port: 22,
    basePath: '/',
  });
  assert.throws(() => parseSftpEndpoint(''), /required/i);
});

test('real SFTP end-to-end: SSRF guard, host-key pinning, MITM block, password & key auth, and full CRUD', async () => {
  const rootDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_sftp_srv_'));
  await fsp.writeFile(path.join(rootDir, 'welcome.txt'), 'Initial SFTP server file');

  const userKeys = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const srv = await startLocalSftpServer(rootDir, userKeys.privateKey);
  const endpointUrl = `sftp://127.0.0.1:${srv.port}/`;
  const testAccountId = `test_sftp_${Date.now()}`;

  try {
    // 1. SSRF guard blocks 127.0.0.1 by default unless allowLocalNetwork is explicitly true
    await assert.rejects(
      () => probeSftpHostKey({ endpointUrl, allowLocalNetwork: false }),
      /Private\/loopback SFTP IP.*blocked/i
    );

    // 2. Probe host key retrieves exact SHA-256 fingerprint before authentication
    const probed = await probeSftpHostKey({ endpointUrl, allowLocalNetwork: true });
    assert.equal(probed.host, '127.0.0.1');
    assert.equal(probed.port, srv.port);
    assert.match(probed.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);

    // 3. Connecting without pinned host key fails with HOST_KEY_UNTRUSTED
    await assert.rejects(
      () =>
        testSftpConnectionDirect({
          endpointUrl,
          allowLocalNetwork: true,
          expectedHostKeyFingerprint: null,
          credentials: { username: 'tester', password: 'sftp-pass-123' },
        }),
      (err: unknown) =>
        err instanceof SftpHostKeyError &&
        err.code === 'HOST_KEY_UNTRUSTED' &&
        err.receivedFingerprint === probed.fingerprint
    );

    // 4. Connecting with mismatched pinned host key fails with HOST_KEY_MISMATCH (MITM protection)
    await assert.rejects(
      () =>
        testSftpConnectionDirect({
          endpointUrl,
          allowLocalNetwork: true,
          expectedHostKeyFingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
          credentials: { username: 'tester', password: 'sftp-pass-123' },
        }),
      (err: unknown) => err instanceof SftpHostKeyError && err.code === 'HOST_KEY_MISMATCH'
    );

    // 5. Password auth succeeds with pinned host key
    const pwRes = await testSftpConnectionDirect({
      endpointUrl,
      allowLocalNetwork: true,
      expectedHostKeyFingerprint: probed.fingerprint,
      credentials: { username: 'tester', password: 'sftp-pass-123' },
    });
    assert.equal(pwRes.ok, true);
    assert.equal(pwRes.hostKeyFingerprint, probed.fingerprint);
    assert.ok(pwRes.entryCount >= 1);

    // 6. SSH private key auth succeeds with pinned host key
    const keyRes = await testSftpConnectionDirect({
      endpointUrl,
      allowLocalNetwork: true,
      expectedHostKeyFingerprint: probed.fingerprint,
      credentials: { username: 'tester', privateKey: userKeys.privateKey },
    });
    assert.equal(keyRes.ok, true);

    // 7. Full CRUD using persisted encrypted vault account
    const db = getDb();
    const account: CloudAccount = {
      id: testAccountId,
      providerId: 'cloud_sftp',
      providerName: 'SFTP (SSH)',
      displayName: 'Local Test SFTP',
      accountIdentity: 'tester@127.0.0.1',
      endpointUrl,
      status: 'connected',
      statusDetail: 'Connected in automated test',
      isDefaultUpload: false,
      isEncryptedTransport: true,
      allowLocalNetwork: true,
      hostKeyFingerprint: probed.fingerprint,
      lastSyncedAt: Date.now(),
      createdAt: Date.now(),
    };
    saveCloudAccount(db, account, {
      username: 'tester',
      privateKey: userKeys.privateKey,
    });

    const initialList = await listSftpDirectory(account, '');
    assert.ok(initialList.some((i) => i.name === 'welcome.txt'));

    // Create directory
    const createdDirRel = await createSftpDirectory(account, '', 'Reports');
    assert.equal(createdDirRel, 'Reports');

    // Upload file with safe temp-write + verify + rename
    const uploadPayload = Buffer.from('Verified SFTP uploaded document content!\n', 'utf8');
    await uploadSftpFile(account, 'Reports/q4.txt', uploadPayload);

    // Download and verify exact bytes
    const downloaded = await downloadSftpFile(account, 'Reports/q4.txt');
    assert.equal(downloaded.filename, 'q4.txt');
    assert.deepEqual(downloaded.buffer, uploadPayload);

    // Rename file
    const renamedRel = await renameSftpItem(account, 'Reports/q4.txt', 'q4-final.txt');
    assert.equal(renamedRel, 'Reports/q4-final.txt');
    const dirItems = await listSftpDirectory(account, 'Reports');
    assert.ok(dirItems.some((i) => i.name === 'q4-final.txt'));

    // Delete directory recursively
    await deleteSftpItem(account, 'Reports');
    const afterDelete = await listSftpDirectory(account, '');
    assert.equal(afterDelete.some((i) => i.name === 'Reports'), false);
  } finally {
    try {
      deleteCloudAccount(getDb(), testAccountId);
    } catch {
      // ignore
    }
    await srv.close();
    await fsp.rm(rootDir, { recursive: true, force: true }).catch(() => {});
  }
});
