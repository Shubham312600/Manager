import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVAILABLE_HANDLERS,
  buildFileTypeKey,
  matchAppAssociation,
  normalizeExtension,
  resolveEffectiveMimeType,
  resolveOpenAction,
} from './appAssociationEngine';
import type { AppAssociationRecord } from '../types/fileManager';

function makeAssoc(
  extension: string,
  mode: AppAssociationRecord['mode'],
  handlerId: string | null,
  handlerLabel: string | null = null
): AppAssociationRecord {
  const mime = resolveEffectiveMimeType(extension);
  return {
    id: `assoc-${extension}`,
    fileTypeKey: buildFileTypeKey(extension, mime),
    extension,
    mimeType: mime,
    handlerId,
    handlerLabel,
    mode,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

test('case-insensitive extension normalization and independent file-type preferences', () => {
  assert.equal(normalizeExtension('Report.PDF'), 'pdf');
  assert.equal(normalizeExtension('.DOCX'), 'docx');

  const associations = [
    makeAssoc('pdf', 'always', 'browser_inline_tab', 'Browser Native Viewer'),
    makeAssoc('txt', 'built_in', 'builtin_text_editor', 'Built-in Code & Text Editor'),
    makeAssoc('docx', 'ask_every_time', null, null),
  ];

  // PDF resolves to browser inline tab
  const pdfRes = resolveOpenAction('PDF', 'application/pdf', associations, AVAILABLE_HANDLERS);
  assert.equal(pdfRes.action, 'open_handler');
  assert.equal(pdfRes.handler?.id, 'browser_inline_tab');

  // TXT resolves independently to built-in editor
  const txtRes = resolveOpenAction('notes.TXT', 'text/plain', associations, AVAILABLE_HANDLERS);
  assert.equal(txtRes.action, 'open_built_in');
  assert.equal(txtRes.handler?.id, 'builtin_text_editor');

  // DOCX resolves to ask_every_time chooser
  const docxRes = resolveOpenAction('contract.docx', 'application/octet-stream', associations, AVAILABLE_HANDLERS);
  assert.equal(docxRes.action, 'show_chooser');

  // XLSX has no saved preference and does not inherit DOCX preference even under generic MIME
  const xlsxMatch = matchAppAssociation('xlsx', 'application/octet-stream', associations);
  assert.equal(xlsxMatch, null);
});

test('stale or uninstalled handler is detected gracefully without crashing or misrouting', () => {
  const associations = [
    makeAssoc('pdf', 'always', 'com.adobe.reader.removed', 'Removed PDF App'),
  ];
  const res = resolveOpenAction('pdf', 'application/pdf', associations, AVAILABLE_HANDLERS);
  assert.equal(res.action, 'stale_handler');
  assert.match(res.reason || '', /unavailable or no longer compatible/i);
  assert.ok(res.compatibleHandlers.length > 0);
});

test('incompatible saved handler is rejected safely', () => {
  // Assigning image viewer to a PDF should be rejected as incompatible
  const associations = [
    makeAssoc('pdf', 'always', 'builtin_image_viewer', 'Built-in Image Viewer'),
  ];
  const res = resolveOpenAction('pdf', 'application/pdf', associations, AVAILABLE_HANDLERS);
  assert.equal(res.action, 'stale_handler');
});

test('no compatible handler returns clean no_handler outcome', () => {
  const res = resolveOpenAction('xyz', 'application/x-unknown', [], []);
  assert.equal(res.action, 'no_handler');
});
