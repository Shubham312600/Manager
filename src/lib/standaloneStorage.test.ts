import test from 'node:test';
import assert from 'node:assert/strict';
import { BackendUnavailableError, parseJsonResponse } from './api';
import { standaloneApi } from './standaloneStorage';

test('parseJsonResponse rejects HTML 200 SPA fallback responses with BackendUnavailableError instead of returning empty object', async () => {
  const htmlRes = new Response('<!DOCTYPE html><html><body>SPA</body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });

  await assert.rejects(
    () => parseJsonResponse(htmlRes),
    (err: unknown) => err instanceof BackendUnavailableError
  );
});

test('parseJsonResponse parses valid JSON responses cleanly', async () => {
  const jsonRes = new Response(JSON.stringify({ preferences: { theme: 'dark' } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

  const data = await parseJsonResponse<{ preferences: { theme: string } }>(jsonRes);
  assert.equal(data.preferences.theme, 'dark');
});

test('standaloneApi.getOverview returns complete preferences.theme, locations, and analysis without a backend server', async () => {
  const overview = await standaloneApi.getOverview();
  assert.ok(overview.preferences, 'overview.preferences must be defined');
  assert.ok(['light', 'dark', 'system'].includes(overview.preferences.theme));
  assert.ok(Array.isArray(overview.locations) && overview.locations.length >= 1);
  assert.equal(overview.locations[0].providerId, 'local_internal');
  assert.ok(overview.analysis && Array.isArray(overview.analysis.categories));
});

test('standaloneApi supports full local file lifecycle, manual ordering, preferences, and recycle bin', async () => {
  const updated = await standaloneApi.updatePreferences({ theme: 'light' });
  assert.equal(updated.preferences.theme, 'light');

  await standaloneApi.createFolder('local_internal', null, '', 'AndroidTestDir');
  await standaloneApi.createFile('local_internal', null, 'AndroidTestDir', 'note.txt', 'hello android');

  const read = await standaloneApi.readTextContent('local_internal', null, 'AndroidTestDir/note.txt');
  assert.equal(read.content, 'hello android');

  await standaloneApi.saveTextContent('local_internal', null, 'AndroidTestDir/note.txt', 'updated content');
  const readAfter = await standaloneApi.readTextContent('local_internal', null, 'AndroidTestDir/note.txt');
  assert.equal(readAfter.content, 'updated content');

  await standaloneApi.renameItem('local_internal', null, 'AndroidTestDir/note.txt', 'renamed.txt');
  const listing = await standaloneApi.listDirectory('local_internal', null, 'AndroidTestDir');
  assert.equal(listing.items.length, 1);
  assert.equal(listing.items[0].name, 'renamed.txt');

  await standaloneApi.deleteItems('local_internal', null, ['AndroidTestDir/renamed.txt'], false);
  const bin = await standaloneApi.getRecycleBin();
  assert.ok(bin.entries.some((e) => e.originalPath === 'AndroidTestDir/renamed.txt'));

  // Restore theme default
  await standaloneApi.updatePreferences({ theme: 'dark' });
});

test('standaloneApi.smartSave supports verified Copy, Replace Original to Trash, and Restore to Another Folder', async () => {
  await standaloneApi.createFolder('local_internal', null, '', 'SmartDir');
  await standaloneApi.createFile('local_internal', null, 'SmartDir', 'doc.txt', 'v1 original');

  // Save as New Copy
  const copyRes = await standaloneApi.smartSave({
    providerId: 'local_internal',
    accountId: null,
    originalPath: 'SmartDir/doc.txt',
    targetPath: 'SmartDir/doc_edited.txt',
    mode: 'copy',
    content: 'v2 copy',
    overwriteCopy: false,
  });
  assert.equal(copyRes.ok, true);
  assert.equal(copyRes.savedPath, 'SmartDir/doc_edited.txt');
  assert.equal((await standaloneApi.readTextContent('local_internal', null, 'SmartDir/doc.txt')).content, 'v1 original');

  // Replace Original & move original to Trash
  const replaceRes = await standaloneApi.smartSave({
    providerId: 'local_internal',
    accountId: null,
    originalPath: 'SmartDir/doc.txt',
    mode: 'replace_with_trash',
    content: 'v3 replaced',
  });
  assert.equal(replaceRes.ok, true);
  assert.equal(replaceRes.trashEntry?.originReason, 'replaced_original');
  assert.equal((await standaloneApi.readTextContent('local_internal', null, 'SmartDir/doc.txt')).content, 'v3 replaced');

  // Restore replaced original to another folder
  const restoreRes = await standaloneApi.restoreRecycleBin([replaceRes.trashEntry!.id], 'rename', 'RestoredCopy');
  assert.equal(restoreRes.restored[0], 'RestoredCopy/doc.txt');
  assert.equal((await standaloneApi.readTextContent('local_internal', null, 'RestoredCopy/doc.txt')).content, 'v1 original');
});

