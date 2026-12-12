import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveListQuery,
  clampInt,
  computeQuotaPercent,
  escapeDriveQueryString,
  getDriveTypeLabel,
  getGoogleWorkspaceExportSpec,
  isDriveTextEditable,
  isDriveTextReadable,
  sanitizeFirestoreId,
  validateDriveItemName,
} from './googleDriveHelpers';

test('escapeDriveQueryString safely escapes single quotes and backslashes', () => {
  assert.equal(escapeDriveQueryString("O'Reilly\\Docs"), "O\\'Reilly\\\\Docs");
});

test('buildDriveListQuery generates valid Drive v3 queries for each section and search', () => {
  assert.equal(
    buildDriveListQuery({ section: 'my_drive', folderId: 'root' }),
    "trashed = false and 'root' in parents"
  );
  assert.equal(
    buildDriveListQuery({ section: 'shared', folderId: 'root' }),
    'trashed = false and sharedWithMe = true'
  );
  assert.equal(
    buildDriveListQuery({ section: 'starred', folderId: 'root' }),
    'trashed = false and starred = true'
  );
  assert.equal(
    buildDriveListQuery({ section: 'trash', folderId: 'root' }),
    'trashed = true'
  );
  assert.equal(
    buildDriveListQuery({ section: 'my_drive', folderId: 'abc', searchQuery: "Q1's Budget" }),
    "trashed = false and name contains 'Q1\\'s Budget'"
  );
});

test('Google Workspace MIME types resolve export formats and labels accurately', () => {
  const docExport = getGoogleWorkspaceExportSpec('application/vnd.google-apps.document');
  assert.equal(docExport?.mimeType, 'application/pdf');
  assert.equal(docExport?.extension, 'pdf');

  const sheetExport = getGoogleWorkspaceExportSpec('application/vnd.google-apps.spreadsheet');
  assert.equal(sheetExport?.extension, 'xlsx');

  assert.equal(getGoogleWorkspaceExportSpec('application/pdf'), null);
  assert.equal(getDriveTypeLabel('application/vnd.google-apps.folder', 'Work'), 'Folder');
  assert.equal(getDriveTypeLabel('application/vnd.google-apps.document', 'Spec'), 'Google Doc');
});

test('isDriveTextEditable and isDriveTextReadable classify files safely', () => {
  assert.equal(isDriveTextEditable('text/markdown', 'notes.md'), true);
  assert.equal(isDriveTextEditable('application/json', 'config.json'), true);
  assert.equal(isDriveTextEditable('application/vnd.google-apps.document', 'Doc'), false);
  assert.equal(isDriveTextReadable('application/vnd.google-apps.document', 'Doc'), true);
  assert.equal(isDriveTextEditable('image/png', 'photo.png'), false);
});

test('validateDriveItemName rejects empty, slash, and oversized names', () => {
  assert.equal(validateDriveItemName('   ').valid, false);
  assert.equal(validateDriveItemName('folder/sub').valid, false);
  assert.equal(validateDriveItemName('a'.repeat(256)).valid, false);
  assert.deepEqual(validateDriveItemName('  Project Plans  '), {
    valid: true,
    clean: 'Project Plans',
  });
});

test('quota and Firestore blueprint sanitization helpers enforce exact bounds', () => {
  assert.equal(computeQuotaPercent(50, 100), 50);
  assert.equal(computeQuotaPercent(50, null), 0);
  assert.equal(clampInt(12, 2, 6), 6);
  assert.equal(clampInt(1, 2, 6), 2);
  assert.equal(sanitizeFirestoreId('file$with spaces/123'), 'file_with_spaces_123');
});
