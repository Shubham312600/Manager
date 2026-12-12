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
