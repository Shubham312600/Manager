import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import JSZip from 'jszip';
import { createApp } from '../../server';
import {
  INTERNAL_ROOT,
  renameItemOnDisk,
  copyOrMoveItems,
  moveToRecycleBin,
} from './storageService';
import { assertRealPathWithinRoot } from './security';
import { searchFileContents, compareTwoArchives } from './toolsService';
import { parseWebDavMultiStatus, createVersionedBackup, deleteBackup } from './cloudAndBackupService';
import {
  decodeHtmlEntities,
  formatAndValidateXml,
  testRegexPattern,
} from '../../src/lib/textCodeToolsEngine';
import { planBatchRename, DEFAULT_BATCH_RENAME_OPTIONS } from '../../src/lib/batchRenameEngine';
import { parseImageExifAndHeader, trimWavBuffer } from '../../src/lib/exifAndMediaEngine';

let server: Server;
let baseUrl = '';
let adminToken = '';
const TEST_DIR = `_audit_reg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
const TEST_DIR_FULL = path.join(INTERNAL_ROOT, TEST_DIR);

test.before(async () => {
  const app = await createApp({ skipVite: true });
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
    server.once('error', reject);
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const authRes = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ZManager-Client': 'web-app' },
    body: JSON.stringify({ requestedRole: 'admin' }),
  });
  assert.equal(authRes.status, 200);
  const authJson = (await authRes.json()) as { token: string };
  adminToken = authJson.token;

  await fs.mkdir(TEST_DIR_FULL, { recursive: true });
});

test.after(async () => {
  await fs.rm(TEST_DIR_FULL, { recursive: true, force: true }).catch(() => {});
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('Root directory cannot be deleted, renamed, or moved', async () => {
  await assert.rejects(
    () => moveToRecycleBin('local_internal', null, [''], false),
    /root|cannot/i
  );
  await assert.rejects(
    () => renameItemOnDisk('local_internal', null, '', 'hacked_root'),
    /root|cannot/i
  );
  await assert.rejects(
    () =>
      copyOrMoveItems({
        action: 'move',
        sourceProviderId: 'local_internal',
        sourceAccountId: null,
        sourcePaths: [''],
        destProviderId: 'local_internal',
        destAccountId: null,
        destDirRel: TEST_DIR,
        conflictPolicy: 'rename',
      }),
    /root|cannot/i
  );
});

test('assertRealPathWithinRoot blocks symlinks escaping storage root', async () => {
  const outsideTarget = await fs.mkdtemp(path.join(os.tmpdir(), 'zm_outside_'));
  const outsideFile = path.join(outsideTarget, 'secret.txt');
  await fs.writeFile(outsideFile, 'secret', 'utf8');
  const linkPath = path.join(TEST_DIR_FULL, 'escape_link.txt');
  try {
    await fs.symlink(outsideFile, linkPath);
    await assert.rejects(
      () => assertRealPathWithinRoot(INTERNAL_ROOT, linkPath),
      /outside|escape|symlink|symbolic|root|traversal/i
    );
  } finally {
    await fs.rm(linkPath, { force: true }).catch(() => {});
    await fs.rm(outsideTarget, { recursive: true, force: true }).catch(() => {});
  }
});

test('Malformed Cookie header, unknown /api routes, and malformed JSON return clean HTTP errors', async () => {
  const badCookie = await fetch(`${baseUrl}/api/files?providerId=local_internal`, {
    headers: { Cookie: 'zmanager_session=%E0%A4%A' },
  });
  assert.equal(badCookie.status, 401);

  const notFound = await fetch(`${baseUrl}/api/nonexistent-audit-route`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(notFound.status, 404);
  const notFoundCt = notFound.headers.get('content-type') || '';
  assert.match(notFoundCt, /application\/json/i);

  const badJson = await fetch(`${baseUrl}/api/files/folder`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: '{"broken_json": ',
  });
  assert.equal(badJson.status, 400);
});

test('/api/files/raw supports RFC 7233 suffix ranges and sandboxes HTML/SVG responses', async () => {
  const txtRel = `${TEST_DIR}/range_sample.txt`;
  await fs.writeFile(path.join(INTERNAL_ROOT, txtRel), '0123456789', 'utf8');

  const suffixRes = await fetch(
    `${baseUrl}/api/files/raw?providerId=local_internal&path=${encodeURIComponent(txtRel)}`,
    {
      headers: {
        Authorization: `Bearer ${adminToken}`,
        Range: 'bytes=-4',
      },
    }
  );
  assert.equal(suffixRes.status, 206);
  assert.equal(await suffixRes.text(), '6789');
  assert.equal(suffixRes.headers.get('content-range'), 'bytes 6-9/10');

  const svgRel = `${TEST_DIR}/vector.svg`;
  await fs.writeFile(
    path.join(INTERNAL_ROOT, svgRel),
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    'utf8'
  );
  const svgRes = await fetch(
    `${baseUrl}/api/files/raw?providerId=local_internal&path=${encodeURIComponent(svgRel)}`,
    {
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(svgRes.status, 200);
  const csp = svgRes.headers.get('content-security-policy') || '';
  const disp = svgRes.headers.get('content-disposition') || '';
  assert.match(csp, /sandbox/i);
  assert.match(disp, /^attachment;/i);
});

test('ReDoS guard rejects catastrophic nested-quantifier regex patterns in client engine and backend search', async () => {
  const clientRes = testRegexPattern('(a+)+$', 'g', 'aaaaaaaaaaaaaaaaaaaaaaaa!');
  assert.equal(clientRes.ok, false);
  assert.ok(clientRes.error);

  await assert.rejects(
    () => searchFileContents(TEST_DIR, '(a+)+$', { isRegex: true }),
    /nested|unsafe|complex|quantifier|regex/i
  );
});

test('compareTwoArchives keys entries by full path rather than basename', async () => {
  const leftZip = new JSZip();
  leftZip.file('dirA/same.txt', 'alpha');
  leftZip.file('dirB/same.txt', 'beta');
  const rightZip = new JSZip();
  rightZip.file('dirA/same.txt', 'alpha');
  rightZip.file('dirB/same.txt', 'beta-modified');

  const leftRel = `${TEST_DIR}/left.zip`;
  const rightRel = `${TEST_DIR}/right.zip`;
  await fs.writeFile(path.join(INTERNAL_ROOT, leftRel), await leftZip.generateAsync({ type: 'nodebuffer' }));
  await fs.writeFile(path.join(INTERNAL_ROOT, rightRel), await rightZip.generateAsync({ type: 'nodebuffer' }));

  const diff = await compareTwoArchives(leftRel, rightRel);
  const diffEntries = diff.entries.filter((e) => e.status === 'different_size');
  const sameEntries = diff.entries.filter((e) => e.status === 'same');
  assert.equal(diffEntries.length, 1);
  assert.equal(diffEntries[0].name, 'dirB/same.txt');
  assert.ok(sameEntries.some((e) => e.name === 'dirA/same.txt'));
});

test('parseWebDavMultiStatus decodes XML entities and survives malformed percent-encoding', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
    <d:multistatus xmlns:d="DAV:">
      <d:response>
        <d:href>/dav/docs/R&amp;D%20Notes.txt</d:href>
        <d:propstat>
          <d:prop>
            <d:getcontentlength>42</d:getcontentlength>
          </d:prop>
          <d:status>HTTP/1.1 200 OK</d:status>
        </d:propstat>
      </d:response>
      <d:response>
        <d:href>/dav/docs/raw_100%ZZ.txt</d:href>
        <d:propstat>
          <d:prop>
            <d:getcontentlength>12</d:getcontentlength>
          </d:prop>
          <d:status>HTTP/1.1 200 OK</d:status>
        </d:propstat>
      </d:response>
    </d:multistatus>`;
  const entries = parseWebDavMultiStatus(xml, 'https://dav.example.com/dav', 'docs', 'acc_1');
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'R&D Notes.txt');
  assert.equal(entries[1].name, 'raw_100%ZZ.txt');
});

test('decodeHtmlEntities prevents double-decoding and guards out-of-range code points', () => {
  assert.equal(decodeHtmlEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
  assert.equal(decodeHtmlEntities('&#x110000;&#999999999;&#65;'), '&#x110000;&#999999999;A');
});

test('formatAndValidateXml handles quoted > in attributes and flags unclosed tags', () => {
  const validXml = '<root attr="a > b"><child /></root>';
  const res = formatAndValidateXml(validXml);
  assert.equal(res.ok, true);
  assert.match(res.formatted, /attr="a > b"/);

  const invalidXml = '<root><child></root>';
  const bad = formatAndValidateXml(invalidXml);
  assert.equal(bad.ok, false);
});

test('planBatchRename rejects trailing dots and control characters', () => {
  const res = planBatchRename(
    [{ path: 'notes.txt', name: 'notes.txt', isDirectory: false }],
    {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      findText: 'notes.txt',
      replaceText: 'badname.',
      preserveExtension: false,
    }
  );
  assert.ok(res.conflictCount > 0);

  const ctrl = planBatchRename(
    [{ path: 'a.txt', name: 'a.txt', isDirectory: false }],
    {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      prefix: 'ok\x7f',
    }
  );
  assert.ok(ctrl.conflictCount > 0);
});

test('JPEG 0xFF 0xFF fill bytes and WAV zero byteRate are handled safely', () => {
  // Minimal valid JPEG with extra 0xFF fill bytes before SOF0 (0xC0)
  const jpeg = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xff, 0xff, 0xc0, // fill bytes + SOF0
    0x00, 0x0b, // length 11
    0x08, // 8-bit precision
    0x00, 0x10, // height = 16
    0x00, 0x20, // width = 32
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
  const meta = parseImageExifAndHeader(jpeg);
  assert.equal(meta.format, 'JPEG');
  assert.equal(meta.width, 32);
  assert.equal(meta.height, 16);

  // Malformed WAV with byteRate = 0
  const wav = new Uint8Array(44);
  wav.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  wav.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  wav.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt
  const dv = new DataView(wav.buffer);
  dv.setUint32(4, 36, true);
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, 44100, true); // sampleRate
  dv.setUint32(28, 0, true); // byteRate = 0!
  dv.setUint16(32, 2, true); // blockAlign
  dv.setUint16(34, 16, true); // bitsPerSample
  wav.set([0x64, 0x61, 0x74, 0x61], 36); // data
  dv.setUint32(40, 0, true);
  assert.throws(() => trimWavBuffer(wav, 0, 1), /invalid|byte rate|corrupt|header|range/i);
});

test('Preferences ignore unknown keys outside allowlist and consecutive backups produce unique filenames', async () => {
  const prefRes = await fetch(`${baseUrl}/api/preferences`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ unapproved_arbitrary_key: { x: 1 } }),
  });
  assert.equal(prefRes.status, 200);
  const getPrefs = await fetch(`${baseUrl}/api/preferences`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(getPrefs.status, 200);
  const prefsBody = (await getPrefs.json()) as Record<string, unknown>;
  assert.equal(prefsBody.unapproved_arbitrary_key, undefined);

  const backupOpts = {
    includeSettings: true,
    includeBookmarksFavorites: false,
    includeManualOrder: false,
    includeAppAssociations: false,
    includeSyncConfig: false,
  };
  const [b1, b2] = await Promise.all([
    createVersionedBackup({ ...backupOpts, destinationLabel: 'audit-a' }),
    createVersionedBackup({ ...backupOpts, destinationLabel: 'audit-b' }),
  ]);
  try {
    assert.notEqual(b1.id, b2.id);
    assert.ok(b1.filename && b2.filename);
    assert.notEqual(b1.filename, b2.filename);
  } finally {
    await deleteBackup(b1.id).catch(() => {});
    await deleteBackup(b2.id).catch(() => {});
  }
});
