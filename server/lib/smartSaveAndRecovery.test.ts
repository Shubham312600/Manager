import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildContentDisposition, validateOutboundUrl } from './security';

const tempStorageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zmanager-test-storage-'));
process.env.STORAGE_ROOT = tempStorageRoot;

after(async () => {
  await fsp.rm(tempStorageRoot, { recursive: true, force: true }).catch(() => {});
});

test('validateOutboundUrl blocks SSRF targets and allows public HTTPS endpoints', () => {
  assert.throws(() => validateOutboundUrl('http://127.0.0.1:8080/dav'));
  assert.throws(() => validateOutboundUrl('http://localhost/admin'));
  assert.throws(() => validateOutboundUrl('http://169.254.169.254/latest/meta-data/'));
  assert.throws(() => validateOutboundUrl('http://10.0.0.5/internal'));
  assert.throws(() => validateOutboundUrl('http://192.168.1.1/'));
  assert.throws(() => validateOutboundUrl('file:///etc/passwd'));

  const ok = validateOutboundUrl('https://webdav.example.com/remote.php/dav/files/user/');
  assert.equal(ok.hostname, 'webdav.example.com');
});

test('buildContentDisposition strips CRLF/null bytes and encodes UTF-8 names safely', () => {
  const header = buildContentDisposition('attachment', 'bad\r\nX-Injected: true "file".txt');
  assert.equal(header.includes('\r'), false);
  assert.equal(header.includes('\n'), false);
  assert.ok(header.startsWith('attachment; filename="'));
  assert.ok(header.includes("filename*=UTF-8''"));
});

test('safeSaveFileOnDisk Copy mode verifies write, blocks silent overwrite, and auto-renames when allowed', async () => {
  const storage = await import('./storageService');
  await storage.ensureStorageInitialized();
  await storage.createFileOnDisk('local_internal', null, '', 'notes.txt', 'original content');

  // First Save as New Copy succeeds
  const copy1 = await storage.safeSaveFileOnDisk({
    providerId: 'local_internal',
    accountId: null,
    originalPath: 'notes.txt',
    targetPath: 'notes_edited.txt',
    mode: 'copy',
    data: Buffer.from('edited copy v1', 'utf8'),
    allowAutoUniqueCopy: false,
  });
  assert.equal(copy1.ok, true);
  assert.equal(copy1.verified, true);
  assert.equal(copy1.savedPath, 'notes_edited.txt');

  // Original remains completely untouched
  const orig = await fsp.readFile(path.join(storage.INTERNAL_ROOT, 'notes.txt'), 'utf8');
  assert.equal(orig, 'original content');

  // Saving to same copy name with allowAutoUniqueCopy=false refuses silent overwrite
  await assert.rejects(
    () =>
      storage.safeSaveFileOnDisk({
        providerId: 'local_internal',
        accountId: null,
        originalPath: 'notes.txt',
        targetPath: 'notes_edited.txt',
        mode: 'copy',
        data: Buffer.from('should not overwrite', 'utf8'),
        allowAutoUniqueCopy: false,
      }),
    /CONFLICT:/
  );

  // Saving with allowAutoUniqueCopy=true creates notes_edited (1).txt
  const copy2 = await storage.safeSaveFileOnDisk({
    providerId: 'local_internal',
    accountId: null,
    originalPath: 'notes.txt',
    targetPath: 'notes_edited.txt',
    mode: 'copy',
    data: Buffer.from('edited copy v2', 'utf8'),
    allowAutoUniqueCopy: true,
  });
  assert.equal(copy2.ok, true);
  assert.equal(copy2.savedPath, 'notes_edited (1).txt');
});

test('safeSaveFileOnDisk Replace Original moves original to Trash with replaced_original reason and restores to another location', async () => {
  const storage = await import('./storageService');
  const dbMod = await import('./database');
  await storage.ensureStorageInitialized();
  await storage.createFolderOnDisk('local_internal', null, '', 'Docs');
  await storage.createFileOnDisk('local_internal', null, 'Docs', 'config.json', '{"version":1}');

  const rep = await storage.safeSaveFileOnDisk({
    providerId: 'local_internal',
    accountId: null,
    originalPath: 'Docs/config.json',
    mode: 'replace_with_trash',
    data: Buffer.from('{"version":2}', 'utf8'),
  });

  assert.equal(rep.ok, true);
  assert.equal(rep.verified, true);
  assert.equal(rep.savedPath, 'Docs/config.json');
  assert.ok(rep.trashEntry, 'trashEntry must be returned');
  assert.equal(rep.trashEntry?.originReason, 'replaced_original');

  // Replaced path has new content
  const updated = await fsp.readFile(path.join(storage.INTERNAL_ROOT, 'Docs/config.json'), 'utf8');
  assert.equal(updated, '{"version":2}');

  // Trash contains the original with replaced_original reason
  const trashList = dbMod.listRecycleBin(dbMod.getDb());
  const trashEntry = trashList.find((e) => e.id === rep.trashEntry?.id);
  assert.ok(trashEntry);
  assert.equal(trashEntry?.originReason, 'replaced_original');

  // Restore original to ANOTHER location (ArchiveRestore/)
  const restored = await storage.restoreFromRecycleBin([rep.trashEntry!.id], 'rename', 'ArchiveRestore');
  assert.equal(restored.restored.length, 1);
  assert.equal(restored.restored[0], 'ArchiveRestore/config.json');

  const restoredContent = await fsp.readFile(
    path.join(storage.INTERNAL_ROOT, 'ArchiveRestore/config.json'),
    'utf8'
  );
  assert.equal(restoredContent, '{"version":1}');
});

test('safeSaveFileOnDisk automatically rolls back original from Trash and preserves edited copy on Step 6 failure', async () => {
  const storage = await import('./storageService');
  await storage.ensureStorageInitialized();
  await storage.createFolderOnDisk('local_internal', null, '', 'Important');
  await storage.createFileOnDisk('local_internal', null, 'Important', 'contract.txt', 'original intact text');

  const failed = await storage.safeSaveFileOnDisk({
    providerId: 'local_internal',
    accountId: null,
    originalPath: 'Important/contract.txt',
    mode: 'replace_with_trash',
    data: Buffer.from('new unsaved edited text', 'utf8'),
    simulateStep6Failure: true,
  });

  assert.equal(failed.ok, false);
  assert.equal(failed.verified, false);
  assert.ok(failed.recovery, 'recovery metadata must be populated');
  assert.equal(failed.recovery?.autoRestoredOriginal, true);
  assert.ok(
    failed.recovery?.preservedTempPath && failed.recovery.preservedTempPath.startsWith('.zmanager_recovery/'),
    'edited output must be preserved in .zmanager_recovery/'
  );

  // Original file must be automatically restored intact
  const origAfter = await fsp.readFile(path.join(storage.INTERNAL_ROOT, 'Important/contract.txt'), 'utf8');
  assert.equal(origAfter, 'original intact text');

  // Preserved edited output must contain the edited bytes
  const recovered = await fsp.readFile(
    path.join(storage.INTERNAL_ROOT, failed.recovery!.preservedTempPath!),
    'utf8'
  );
  assert.equal(recovered, 'new unsaved edited text');
});
