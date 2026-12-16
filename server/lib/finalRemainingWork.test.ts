import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import JSZip from 'jszip';

import { verifyApkSignatures } from './apkSignatureVerifier';
import { analyzeApkBuffer } from './apkAnalyzerService';
import { inspectDexBuffer } from './dexInspectorService';
import { ARCHIVE_FORMAT_CAPABILITIES, detectRarMagicSignature } from './archiveService';
import {
  probeMediaBuffer,
  rejectUnsupportedTranscoding,
  trimPcmWavFileSafe,
} from './mediaProbeService';
import {
  assertFtpSecurityPolicy,
  listFtpDirectory,
  parseFtpEndpoint,
  SMB_PROTOCOL_STATUS,
  testFtpConnection,
} from './ftpService';
import {
  assertValidRedirectUri,
  buildDropboxAuthRequest,
  buildOneDriveAuthRequest,
  DropboxClient,
  exchangeDropboxCode,
  exchangeOneDriveCode,
  getProviderCapabilities,
  OneDriveClient,
  refreshOneDriveToken,
  S3CompatibleClient,
  signAwsSigV4Request,
  UNIFIED_PROVIDER_CAPABILITIES,
  validateOAuthCallbackState,
  validateS3Config,
} from './cloudProvidersService';

const ROOT = process.cwd();
const DEBUG_APK_PATH = path.join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk');

function buildPcmWavBuffer(sampleRate = 8000, channels = 1, bitsPerSample = 16, durationSec = 2): Buffer {
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const totalFrames = Math.round(sampleRate * durationSec);
  const dataSize = totalFrames * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < totalFrames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 16000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

function buildMinimalSyntheticDex(corruptChecksum = false): Buffer {
  // Minimal valid DEX 035 header (112 bytes) with accurate fileSize, headerSize, endianTag, SHA-1, and Adler-32
  const buf = Buffer.alloc(112, 0);
  Buffer.from('dex\n035\0', 'ascii').copy(buf, 0);
  buf.writeUInt32LE(112, 32); // file_size
  buf.writeUInt32LE(112, 36); // header_size
  buf.writeUInt32LE(0x12345678, 40); // endian_tag
  // Compute SHA-1 over [32..end]
  const sha1 = crypto.createHash('sha1').update(buf.subarray(32)).digest();
  sha1.copy(buf, 12);
  // Compute Adler-32 over [12..end]
  let s1 = 1;
  let s2 = 0;
  for (let i = 12; i < buf.length; i++) {
    s1 = (s1 + buf[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  const adler = ((s2 << 16) | s1) >>> 0;
  buf.writeUInt32LE(corruptChecksum ? (adler ^ 0xff) >>> 0 : adler, 8);
  return buf;
}

async function startHttpServer(
  handler: http.RequestListener
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function closeServer(server: http.Server | net.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/* ==================== 1. Cryptographic APK Signature Verification ==================== */

test('APK Signature Verifier: unsigned ZIP, malformed signing block, and real compiled debug APK pass/tamper detection', async () => {
  // 1a. Unsigned synthetic ZIP -> unsigned, never cryptographicallyVerified
  const unsignedZip = new JSZip();
  unsignedZip.file('AndroidManifest.xml', Buffer.from('placeholder'));
  const unsignedBuf = await unsignedZip.generateAsync({ type: 'nodebuffer' });
  const unsignedRes = await verifyApkSignatures(unsignedBuf, unsignedZip);
  assert.equal(unsignedRes.overallState, 'unsigned');
  assert.equal(unsignedRes.cryptographicallyVerified, false);

  // 1b. Malformed APK Signing Block right before Central Directory -> invalid
  const eocdIdx = unsignedBuf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const cdOffset = unsignedBuf.readUInt32LE(eocdIdx + 16);
  const badBlock = Buffer.alloc(48, 0x00);
  // sizeOfBlock = 40 (8 + 16 + 16)
  badBlock.writeBigUInt64LE(40n, 0);
  // Write malformed pair length exceeding block
  badBlock.writeBigUInt64LE(9999n, 8);
  badBlock.writeBigUInt64LE(40n, 24);
  Buffer.from('APK Sig Block 42', 'ascii').copy(badBlock, 32);
  const malformedApk = Buffer.concat([
    unsignedBuf.subarray(0, cdOffset),
    badBlock,
    unsignedBuf.subarray(cdOffset),
  ]);
  const newEocd = malformedApk.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  malformedApk.writeUInt32LE(cdOffset + badBlock.length, newEocd + 16);
  const malformedRes = await verifyApkSignatures(malformedApk);
  assert.equal(malformedRes.cryptographicallyVerified, false);
  assert.equal(malformedRes.overallState, 'invalid');

  // 1c. Real compiled Android Debug APK (if present in build outputs) -> MUST pass cryptographic v2/v3 verification
  // AND 1-byte tampered copy MUST fail with overallState === 'tampered'
  if (fs.existsSync(DEBUG_APK_PATH)) {
    const realApk = await fsp.readFile(DEBUG_APK_PATH);
    const report = await analyzeApkBuffer('app-debug.apk', realApk);
    const sig = report.signatureSchemesDetected;
    assert.equal(
      sig.cryptographicallyVerified,
      true,
      `Real debug APK should pass cryptographic v2/v3 verification. Notes: ${sig.cryptoVerification?.notes.join(' | ')}`
    );
    assert.equal(sig.overallVerificationState, 'verified');
    assert.ok(sig.verifiedSchemes?.includes('v2') || sig.verifiedSchemes?.includes('v3'));
    assert.ok(report.certificates.length >= 1, 'Expected extracted X.509 signing certificate');
    assert.match(report.certificates[0].fingerprint256, /^[0-9A-Fa-f:]{64,95}$/);

    // Flip 1 byte in ZIP payload -> MUST fail cryptographic verification as invalid
    const tampered = Buffer.from(realApk);
    tampered[64] ^= 0xff;
    const tamperedRes = await verifyApkSignatures(tampered);
    assert.equal(tamperedRes.cryptographicallyVerified, false);
    assert.equal(tamperedRes.overallState, 'invalid');
  }
});

/* ==================== 2. Hardened DEX Structural Inspector ==================== */

test('DEX Inspector verifies Adler-32/SHA-1, handles malformed inputs, and inspects real classes.dex without claiming Java decompilation', async () => {
  // Valid minimal DEX 035
  const validDex = buildMinimalSyntheticDex(false);
  const validReport = inspectDexBuffer('classes.dex', validDex);
  assert.ok(validReport);
  assert.equal(validReport.headerValid, true);
  assert.equal(validReport.checksumValid, true);
  assert.equal(validReport.sha1Valid, true);
  assert.equal(validReport.isDecompiled, false);
  assert.equal(validReport.disassemblyMode, 'dalvik_bytecode_preview');

  // Corrupt Adler-32 checksum -> checksumValid: false, headerValid: false
  const corruptDex = buildMinimalSyntheticDex(true);
  const corruptReport = inspectDexBuffer('corrupt.dex', corruptDex);
  assert.ok(corruptReport);
  assert.equal(corruptReport.checksumValid, false);
  assert.equal(corruptReport.headerValid, false);

  // Truncated / garbage / out-of-bounds buffer -> returns null or safe warning report, never throws
  assert.equal(inspectDexBuffer('tiny.dex', Buffer.from('not-a-dex')), null);
  const oobDex = buildMinimalSyntheticDex(false);
  oobDex.writeUInt32LE(999999, 56); // huge string_ids_size out of bounds
  oobDex.writeUInt32LE(4000, 60); // out-of-bounds offset
  const oobReport = inspectDexBuffer('oob.dex', oobDex);
  assert.ok(oobReport);
  assert.ok(oobReport.validationWarnings.length > 0);

  // Inspect real classes.dex from built Android APK if present
  if (fs.existsSync(DEBUG_APK_PATH)) {
    const apkBuf = await fsp.readFile(DEBUG_APK_PATH);
    const zip = await JSZip.loadAsync(apkBuf);
    const dexEntry = zip.file('classes.dex');
    assert.ok(dexEntry, 'Expected classes.dex inside app-debug.apk');
    const dexBuf = await dexEntry.async('nodebuffer');
    const realDex = inspectDexBuffer('classes.dex', dexBuf);
    assert.ok(realDex);
    assert.equal(realDex.headerValid, true);
    assert.equal(realDex.checksumValid, true);
    assert.equal(realDex.sha1Valid, true);
    assert.ok(realDex.stringIdsCount > 100);
    assert.ok(realDex.classDefsCount > 5);
    assert.ok(realDex.classes.length > 0);
    assert.ok(realDex.mapList.length > 0);
    assert.equal(realDex.isDecompiled, false);
  }
});

/* ==================== 3. RAR4 / RAR5 Detection & Licensing Boundary ==================== */

test('RAR4 and RAR5 magic signatures are accurately detected and licensing limitation is explicit', () => {
  const rar4 = detectRarMagicSignature(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x01]));
  assert.equal(rar4, 'rar4');

  const rar5 = detectRarMagicSignature(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]));
  assert.equal(rar5, 'rar5');

  const zipMagic = detectRarMagicSignature(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]));
  assert.equal(zipMagic, null);

  const rarCap = ARCHIVE_FORMAT_CAPABILITIES.find((c) => c.format.toLowerCase() === 'rar');
  assert.ok(rarCap);
  assert.equal(rarCap.extractSupported, false);
  assert.equal(rarCap.createSupported, false);
  assert.match(rarCap.note, /RARLAB/i);
});

/* ==================== 4. Binary Media Probing & Atomic Lossless WAV Trimming ==================== */

test('Media probe inspects WAV, MP4, MP3, FLAC, and corrupt buffers; WAV trimmer writes verified output and preserves source', async () => {
  const wavBuf = buildPcmWavBuffer(8000, 1, 16, 2);
  const wavProbe = probeMediaBuffer(wavBuf);
  assert.equal(wavProbe.container, 'wav');
  assert.equal(wavProbe.mediaKind, 'audio');
  assert.equal(wavProbe.sampleRateHz, 8000);
  assert.equal(wavProbe.channels, 1);
  assert.equal(wavProbe.bitsPerSample, 16);
  assert.equal(wavProbe.durationSec, 2);
  assert.equal(wavProbe.isLosslessPcmWav, true);
  assert.equal(wavProbe.transcodingSupport.losslessWavTrimSupported, true);
  assert.equal(wavProbe.transcodingSupport.generalVideoTranscodingSupported, false);
  assert.equal(wavProbe.transcodingSupport.lossyAudioTranscodingSupported, false);

  // MP4 ftyp + moov/stsd/avc1 probe
  const ftypBox = Buffer.alloc(24, 0);
  ftypBox.writeUInt32BE(24, 0);
  ftypBox.write('ftypisom', 4, 'ascii');
  ftypBox.write('mp41isom', 16, 'ascii');
  const stsdBox = Buffer.alloc(32, 0);
  stsdBox.writeUInt32BE(32, 0);
  stsdBox.write('stsd', 4, 'ascii');
  stsdBox.writeUInt32BE(1, 12); // entry count
  stsdBox.writeUInt32BE(16, 16); // avc1 box size
  stsdBox.write('avc1', 20, 'ascii');
  const moovBox = Buffer.alloc(8 + stsdBox.length, 0);
  moovBox.writeUInt32BE(8 + stsdBox.length, 0);
  moovBox.write('moov', 4, 'ascii');
  stsdBox.copy(moovBox, 8);
  const mp4Buf = Buffer.concat([ftypBox, moovBox]);
  const mp4Probe = probeMediaBuffer(mp4Buf);
  assert.equal(mp4Probe.container, 'mp4');
  assert.equal(mp4Probe.mediaKind, 'video');
  assert.ok(mp4Probe.codecs.some((c) => /avc1|H\.264/i.test(c)));

  // FLAC header probe
  const flacBuf = Buffer.alloc(42, 0);
  flacBuf.write('fLaC', 0, 'ascii');
  flacBuf[4] = 0x80; // last metadata block, type 0 (STREAMINFO)
  flacBuf[7] = 34;
  // sampleRate=44100 (0x0ac44), channels=2 (1), bps=16 (15)
  flacBuf[18] = 0x0a;
  flacBuf[19] = 0xc4;
  flacBuf[20] = 0x42; // 44100 << 4 | (1 << 1)
  flacBuf[21] = 0xf0; // (15 << 4)
  const flacProbe = probeMediaBuffer(flacBuf);
  assert.equal(flacProbe.container, 'flac');
  assert.equal(flacProbe.sampleRateHz, 44100);
  assert.equal(flacProbe.channels, 2);
  assert.equal(flacProbe.bitsPerSample, 16);

  // Corrupt buffer does not crash
  const corruptProbe = probeMediaBuffer(Buffer.from([0xde, 0xad, 0xbe, 0xef]));
  assert.equal(corruptProbe.container, 'unknown');

  // Unsupported transcoding throws honest error
  assert.throws(() => rejectUnsupportedTranscoding('mp4'), /unsupported|FFmpeg/i);

  // Atomic lossless WAV trim on temp files
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm-wav-test-'));
  try {
    const srcPath = path.join(tmpDir, 'source.wav');
    const outPath = path.join(tmpDir, 'trimmed.wav');
    await fsp.writeFile(srcPath, wavBuf);
    const srcHashBefore = crypto.createHash('sha256').update(wavBuf).digest('hex');

    const res = await trimPcmWavFileSafe(srcPath, outPath, 0.5, 1.5);
    assert.equal(res.durationSec, 1);
    assert.equal(res.outputBytes, 44 + 8000 * 2);

    // Same-path overwrite is strictly blocked to preserve source file
    await assert.rejects(() => trimPcmWavFileSafe(srcPath, srcPath, 0, 0.5), /must differ/i);

    // Source file strictly unchanged
    const srcHashAfter = crypto.createHash('sha256').update(await fsp.readFile(srcPath)).digest('hex');
    assert.equal(srcHashAfter, srcHashBefore);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

/* ==================== 5. FTPS/FTP Security Policy, Mock FTP Integration & SMB Boundary ==================== */

test('FTPS/FTP security policy blocks unacknowledged plain FTP, works against local mock FTP server, and keeps SMB honestly unsupported', async () => {
  assert.equal(SMB_PROTOCOL_STATUS.supported, false);
  assert.match(SMB_PROTOCOL_STATUS.reason, /unmaintained|SMB1/i);

  const parsedFtps = parseFtpEndpoint('ftps://files.example.com:990/docs');
  assert.equal(parsedFtps.protocol, 'ftps');
  assert.equal(parsedFtps.implicitTls, true);
  assert.equal(parsedFtps.port, 990);
  assert.equal(parsedFtps.basePath, '/docs');

  const parsedFtp = parseFtpEndpoint('ftp://legacy.example.com/public');
  assert.equal(parsedFtp.protocol, 'ftp');
  assert.equal(parsedFtp.implicitTls, false);
  assert.equal(parsedFtp.port, 21);

  assert.throws(
    () =>
      assertFtpSecurityPolicy({
        protocol: 'ftp',
        host: 'legacy.example.com',
        port: 21,
        basePath: '/',
        username: 'alice',
        password: 'secret',
        acknowledgeInsecurePlainFtp: false,
      }),
    /Explicit user acknowledgement/i
  );

  // Spin up minimal local RFC 959 FTP server on loopback to exercise basic-ftp client end-to-end
  let pasvServer: net.Server | null = null;
  const ftpServer = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.write('220 ZManager Mock FTP Ready\r\n');
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.includes('\r\n')) {
        const idx = buf.indexOf('\r\n');
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 2);
        const [cmd] = line.split(' ');
        const upper = cmd.toUpperCase();
        if (upper === 'USER') socket.write('331 Password required\r\n');
        else if (upper === 'PASS') socket.write('230 Logged in\r\n');
        else if (upper === 'FEAT') socket.write('211-Features:\r\n UTF8\r\n211 End\r\n');
        else if (upper === 'OPTS') socket.write('200 OK\r\n');
        else if (upper === 'TYPE') socket.write('200 Type set\r\n');
        else if (upper === 'PWD') socket.write('257 "/" is current directory\r\n');
        else if (upper === 'CWD') socket.write('250 Directory changed\r\n');
        else if (upper === 'EPSV') {
          const dataServer = net.createServer((dataSock) => {
            dataSock.end(
              '-rw-r--r-- 1 user group 1234 Jan 01 12:00 hello.txt\r\ndrwxr-xr-x 2 user group 4096 Jan 01 12:00 docs\r\n'
            );
          });
          pasvServer = dataServer;
          dataServer.listen(0, '127.0.0.1', () => {
            const p = (dataServer.address() as AddressInfo).port;
            socket.write(`229 Entering Extended Passive Mode (|||${p}|)\r\n`);
          });
        } else if (upper === 'LIST') {
          socket.write('150 Opening data connection\r\n');
          setTimeout(() => {
            socket.write('226 Transfer complete\r\n');
            pasvServer?.close();
          }, 20);
        } else if (upper === 'QUIT') {
          socket.write('221 Bye\r\n');
          socket.end();
        } else {
          socket.write('200 OK\r\n');
        }
      }
    });
  });

  await new Promise<void>((resolve) => ftpServer.listen(0, '127.0.0.1', () => resolve()));
  const ftpPort = (ftpServer.address() as AddressInfo).port;

  try {
    const cfg = {
      protocol: 'ftp' as const,
      host: '127.0.0.1',
      port: ftpPort,
      basePath: '/',
      username: 'tester',
      password: 'pw',
      acknowledgeInsecurePlainFtp: true,
      allowLocalNetwork: true,
      timeoutMs: 5000,
    };
    const connTest = await testFtpConnection(cfg);
    assert.equal(connTest.ok, true);
    assert.equal(connTest.encrypted, false);

    const items = await listFtpDirectory(cfg, 'acc-ftp-1', '');
    assert.equal(items.length, 2);
    assert.ok(items.some((i) => i.name === 'hello.txt' && !i.isDirectory));
    assert.ok(items.some((i) => i.name === 'docs' && i.isDirectory));
  } finally {
    if (pasvServer) {
      (pasvServer as net.Server).close();
    }
    await closeServer(ftpServer);
  }
});

/* ==================== 6. Unified Provider Capabilities & OneDrive / Dropbox / S3 Mock-Server Integration ==================== */

test('Unified provider capabilities enforce strict background-sync allowlist and S3 multipart ETag honesty', () => {
  assert.equal(getProviderCapabilities('cloud_webdav').backgroundSyncSupported, true);
  assert.equal(getProviderCapabilities('cloud_onedrive').backgroundSyncSupported, false);
  assert.equal(getProviderCapabilities('cloud_dropbox').backgroundSyncSupported, false);
  assert.equal(getProviderCapabilities('cloud_s3').backgroundSyncSupported, false);
  assert.equal(getProviderCapabilities('cloud_s3').multipartEtagIsMd5, false);
  assert.equal(getProviderCapabilities('cloud_smb').list, false);
  assert.equal(getProviderCapabilities('cloud_ftps').list, true);
  assert.ok(Object.keys(UNIFIED_PROVIDER_CAPABILITIES).length >= 12);
});

test('OneDrive OAuth PKCE & Microsoft Graph client integration (pagination, upload session, ETag 412 conflict, 429 retry)', async () => {
  // PKCE auth URL (zero client secret!)
  const auth = buildOneDriveAuthRequest({
    clientId: 'entra-client-123',
    redirectUri: 'com.nexus.filemanager://oauth/callback',
  });
  assert.match(auth.authorizeUrl, /code_challenge_method=S256/);
  assert.doesNotMatch(auth.authorizeUrl, /client_secret/);
  assert.throws(() => validateOAuthCallbackState(auth.state, 'wrong-state'), /state verification failed|mismatch/i);
  assert.throws(() => assertValidRedirectUri('http://evil.example.com/cb'), /HTTPS.*custom scheme/i);

  let listCalls = 0;
  let uploadedRangeSeen = false;
  let lastIfMatch = '';

  const { server, baseUrl } = await startHttpServer((req, res) => {
    const u = new URL(req.url || '/', baseUrl);
    if (u.pathname.endsWith('/oauth2/v2.0/token') && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'od-tok-1', refresh_token: 'od-ref-1', expires_in: 3600 }));
      return;
    }
    if (u.pathname === '/me/drives') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ value: [{ id: 'drv1', name: 'OneDrive', driveType: 'personal' }] }));
      return;
    }
    if (u.pathname === '/me/drive/root/children') {
      listCalls++;
      if (listCalls === 1) {
        // Trigger 429 Retry-After on first attempt to verify backoff handling
        res.writeHead(429, { 'Retry-After': '0' });
        res.end('Too Many Requests');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          value: [{ id: 'item1', name: 'notes.txt', size: 12, eTag: '"e1"', file: { mimeType: 'text/plain' } }],
          '@odata.nextLink': `${baseUrl}/me/drive/root/children?page=2`,
        })
      );
      return;
    }
    if (u.pathname === '/me/drive/items/item1/content') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('hello-od');
      return;
    }
    if (u.pathname.endsWith('/createUploadSession')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ uploadUrl: `${baseUrl}/upload-session/abc` }));
      return;
    }
    if (u.pathname === '/upload-session/abc' && req.method === 'PUT') {
      uploadedRangeSeen = Boolean(req.headers['content-range']);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'big1', eTag: '"etag-big"' }));
      return;
    }
    if (u.pathname === '/me/drive/items/item1' && req.method === 'PATCH') {
      lastIfMatch = String(req.headers['if-match'] || '');
      if (lastIfMatch === '"stale-etag"') {
        res.writeHead(412);
        res.end('Precondition Failed');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'item1' }));
      return;
    }
    if (u.pathname === '/me/drive/items/item1/copy' && req.method === 'POST') {
      res.writeHead(202, { Location: `${baseUrl}/monitor/copy-1` });
      res.end();
      return;
    }
    if (u.pathname === '/me/drive/items/item1' && req.method === 'DELETE') {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const cfg = {
      clientId: 'entra-client-123',
      redirectUri: 'com.nexus.filemanager://oauth/callback',
      authBaseUrl: baseUrl,
      graphBaseUrl: baseUrl,
    };
    const tokens = await exchangeOneDriveCode(cfg, 'auth-code', auth.codeVerifier);
    assert.equal(tokens.accessToken, 'od-tok-1');
    const refreshed = await refreshOneDriveToken(cfg, tokens.refreshToken!);
    assert.equal(refreshed.accessToken, 'od-tok-1');

    const client = new OneDriveClient(tokens.accessToken, 'acc-od', baseUrl);
    const drives = await client.listDrives();
    assert.equal(drives.length, 1);

    const page = await client.listFolder('');
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].name, 'notes.txt');
    assert.equal(page.hasMore, true);
    assert.ok(page.nextCursor?.includes('page=2'));

    const downloaded = await client.downloadFile('item1');
    assert.equal(downloaded.toString('utf8'), 'hello-od');

    // Chunked upload session (>chunkThresholdBytes)
    const bigBuf = Buffer.alloc(1024, 0x41);
    const up = await client.uploadFile('big.bin', bigBuf, { chunkThresholdBytes: 512 });
    assert.equal(up.id, 'big1');
    assert.equal(uploadedRangeSeen, true);

    // ETag conflict 412 surfaces explicitly
    await assert.rejects(
      () => client.renameOrMoveItem('item1', { name: 'renamed.txt', ifMatchEtag: '"stale-etag"' }),
      /ETag conflict.*412/i
    );
    await client.renameOrMoveItem('item1', { name: 'renamed.txt', ifMatchEtag: '"e1"' });
    const cp = await client.copyItem('item1', 'parent1', 'copy.txt');
    assert.ok(cp.monitorUrl?.includes('/monitor/copy-1'));
    await client.deleteItem('item1');
  } finally {
    await closeServer(server);
  }
});

test('Dropbox OAuth PKCE & API v2 client integration (list/continue, upload session, move/copy/delete, revoke)', async () => {
  const auth = buildDropboxAuthRequest({
    appKey: 'dbx-app-key',
    redirectUri: 'com.nexus.filemanager://oauth/dropbox',
  });
  assert.match(auth.authorizeUrl, /code_challenge_method=S256/);
  assert.doesNotMatch(auth.authorizeUrl, /client_secret/);

  let revoked = false;
  let sessionFinished = false;

  const { server, baseUrl } = await startHttpServer((req, res) => {
    const u = new URL(req.url || '/', baseUrl);
    if (u.pathname === '/oauth2/token') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'dbx-tok-1', refresh_token: 'dbx-ref-1', expires_in: 14400 }));
      return;
    }
    if (u.pathname === '/2/files/list_folder') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          entries: [{ '.tag': 'file', id: 'id:1', name: 'doc.pdf', path_display: '/doc.pdf', size: 100, rev: 'rev1' }],
          cursor: 'cur-1',
          has_more: true,
        })
      );
      return;
    }
    if (u.pathname === '/2/files/list_folder/continue') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          entries: [{ '.tag': 'folder', id: 'id:2', name: 'Photos', path_display: '/Photos' }],
          cursor: 'cur-2',
          has_more: false,
        })
      );
      return;
    }
    if (u.pathname === '/2/files/download') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end('dbx-bytes');
      return;
    }
    if (u.pathname === '/2/files/upload_session/start') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ session_id: 'sess-99' }));
      return;
    }
    if (u.pathname === '/2/files/upload_session/append_v2') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('null');
      return;
    }
    if (u.pathname === '/2/files/upload_session/finish') {
      sessionFinished = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'id:big', rev: 'rev-big' }));
      return;
    }
    if (u.pathname === '/2/files/move_v2' || u.pathname === '/2/files/copy_v2' || u.pathname === '/2/files/delete_v2') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ metadata: { name: 'ok' } }));
      return;
    }
    if (u.pathname === '/2/auth/token/revoke') {
      revoked = true;
      res.writeHead(200);
      res.end('null');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const tokens = await exchangeDropboxCode(
      { appKey: 'dbx-app-key', redirectUri: 'com.nexus.filemanager://oauth/dropbox', apiBaseUrl: baseUrl },
      'code-1',
      auth.codeVerifier
    );
    assert.equal(tokens.accessToken, 'dbx-tok-1');

    const client = new DropboxClient(tokens.accessToken, 'acc-dbx', baseUrl, baseUrl);
    const page1 = await client.listFolder('');
    assert.equal(page1.items.length, 1);
    assert.equal(page1.hasMore, true);
    const page2 = await client.listFolder('', page1.nextCursor!);
    assert.equal(page2.items.length, 1);
    assert.equal(page2.items[0].isDirectory, true);
    assert.equal(page2.hasMore, false);

    const dl = await client.downloadFile('doc.pdf');
    assert.equal(dl.toString('utf8'), 'dbx-bytes');

    const up = await client.uploadFile('big.bin', Buffer.alloc(1024, 0x42), { chunkThresholdBytes: 256 });
    assert.equal(up.id, 'id:big');
    assert.equal(sessionFinished, true);

    await client.moveItem('a.txt', 'b.txt');
    await client.copyItem('b.txt', 'c.txt');
    await client.deleteItem('c.txt', 'rev1');
    await client.revokeToken();
    assert.equal(revoked, true);
  } finally {
    await closeServer(server);
  }
});

test('S3-Compatible AWS SigV4 client integration (HTTPS guard, ListObjectsV2 pagination, multipart upload, abort on error, ETag honesty)', async () => {
  // Plain HTTP rejected unless explicitly allowed for local test harness
  assert.throws(
    () =>
      validateS3Config({
        endpointUrl: 'http://s3.example.com',
        region: 'us-east-1',
        bucket: 'my-bucket',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'SECRETEXAMPLE',
      }),
    /MUST use HTTPS/i
  );

  // SigV4 deterministic signing check
  const fixedDate = new Date('2026-12-15T12:00:00.000Z');
  const sigHeaders = signAwsSigV4Request({
    method: 'GET',
    url: new URL('https://s3.example.com/my-bucket/test.txt'),
    region: 'us-east-1',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLE',
    body: '',
    date: fixedDate,
  });
  assert.match(
    sigHeaders.authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261215\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/
  );

  let abortedMultipart = false;
  let failPart2 = false;

  const { server, baseUrl } = await startHttpServer((req, res) => {
    const u = new URL(req.url || '/', baseUrl);
    // Verify SigV4 authorization header is attached to every request
    if (!String(req.headers.authorization || '').startsWith('AWS4-HMAC-SHA256 ')) {
      res.writeHead(403);
      res.end('Missing SigV4');
      return;
    }
    if (req.method === 'GET' && u.searchParams.get('list-type') === '2') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(
        `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok-2</NextContinuationToken>` +
          `<CommonPrefixes><Prefix>photos/</Prefix></CommonPrefixes>` +
          `<Contents><Key>readme.txt</Key><Size>11</Size><ETag>"abcdef0123456789abcdef0123456789"</ETag><LastModified>2026-12-15T00:00:00.000Z</LastModified></Contents>` +
          `</ListBucketResult>`
      );
      return;
    }
    if (req.method === 'GET' && u.pathname.endsWith('/multi.bin')) {
      res.writeHead(200, { ETag: '"abcdef0123456789abcdef0123456789-2"' });
      res.end('multipart-body');
      return;
    }
    if (req.method === 'POST' && u.searchParams.has('uploads')) {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<InitiateMultipartUploadResult><UploadId>up-123</UploadId></InitiateMultipartUploadResult>`);
      return;
    }
    if (req.method === 'PUT' && u.searchParams.has('partNumber')) {
      const partNo = Number(u.searchParams.get('partNumber'));
      if (failPart2 && partNo === 2) {
        res.writeHead(500);
        res.end('Part upload failed');
        return;
      }
      res.writeHead(200, { ETag: `"part-etag-${partNo}"` });
      res.end();
      return;
    }
    if (req.method === 'POST' && u.searchParams.get('uploadId') === 'up-123') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<CompleteMultipartUploadResult><ETag>"combined-etag-2"</ETag></CompleteMultipartUploadResult>`);
      return;
    }
    if (req.method === 'DELETE' && u.searchParams.get('uploadId') === 'up-123') {
      abortedMultipart = true;
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'PUT') {
      res.writeHead(200, { ETag: '"single-etag"' });
      res.end();
      return;
    }
    if (req.method === 'DELETE') {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const client = new S3CompatibleClient(
      {
        endpointUrl: baseUrl,
        region: 'us-east-1',
        bucket: 'zmanager-bucket',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'SECRETEXAMPLE',
        allowInsecureLocalHttp: true,
      },
      'acc-s3'
    );

    const list = await client.listObjects('');
    assert.equal(list.items.length, 2);
    assert.equal(list.hasMore, true);
    assert.equal(list.nextCursor, 'tok-2');

    // Multipart ETag with '-2' suffix MUST report etagIsContentMd5: false
    const dl = await client.downloadObject('multi.bin');
    assert.equal(dl.data.toString('utf8'), 'multipart-body');
    assert.equal(dl.etagIsContentMd5, false);

    // Multipart upload succeeds and reports etagIsContentMd5: false
    const multiUp = await client.uploadObject('large.bin', Buffer.alloc(6 * 1024 * 1024, 0x55), {
      multipartThresholdBytes: 5 * 1024 * 1024,
    });
    assert.equal(multiUp.multipart, true);
    assert.equal(multiUp.etagIsContentMd5, false);

    // Failure during part 2 MUST call AbortMultipartUpload so orphaned parts do not leak
    failPart2 = true;
    await assert.rejects(() =>
      client.uploadObject('broken.bin', Buffer.alloc(6 * 1024 * 1024, 0x55), {
        multipartThresholdBytes: 5 * 1024 * 1024,
      })
    );
    assert.equal(abortedMultipart, true);

    await client.copyObject('readme.txt', 'readme-copy.txt');
    await client.deleteObject('readme-copy.txt');
  } finally {
    await closeServer(server);
  }
});
