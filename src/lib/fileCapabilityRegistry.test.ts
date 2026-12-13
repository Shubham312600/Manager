import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmartCopyPath,
  detectFileWithSignature,
  detectMagicSignature,
  getCapabilityForFile,
  isSensitiveConfigFile,
} from './fileCapabilityRegistry';
import { evaluateSpreadsheetCell } from '../components/OfficeDocumentEditors';
import { parseMidiSummary } from '../components/ImageAndMediaEditors';

test('detectMagicSignature identifies binary headers accurately', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(detectMagicSignature(png).detectedExt, 'png');
  assert.equal(detectMagicSignature(png).confidence, 'magic');

  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  assert.equal(detectMagicSignature(jpg).detectedExt, 'jpg');

  const pdf = new TextEncoder().encode('%PDF-1.7\n%');
  assert.equal(detectMagicSignature(pdf).detectedExt, 'pdf');

  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  assert.equal(detectMagicSignature(zip).detectedExt, 'zip');

  const gz = new Uint8Array([0x1f, 0x8b, 0x08, 0x00]);
  assert.equal(detectMagicSignature(gz).detectedExt, 'gz');

  const sqlite = new TextEncoder().encode('SQLite format 3\0');
  assert.equal(detectMagicSignature(sqlite).detectedExt, 'sqlite');

  const midi = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06]);
  assert.equal(detectMagicSignature(midi).detectedExt, 'mid');

  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.equal(detectMagicSignature(svg).detectedExt, 'svg');
  assert.equal(detectMagicSignature(svg).confidence, 'heuristic');

  const json = new TextEncoder().encode('{"hello": "world"}');
  assert.equal(detectMagicSignature(json).detectedExt, 'json');
});

test('detectFileWithSignature flags extension vs magic mismatch without crashing', () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const mismatch = detectFileWithSignature('disguised.pdf', 'application/pdf', pngBytes);
  assert.equal(mismatch.signatureMismatch, true);
  assert.ok(mismatch.mismatchWarning && mismatch.mismatchWarning.includes('PNG'));

  // DOCX is a valid ZIP container, so no mismatch warning should be raised
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const validDocx = detectFileWithSignature('report.docx', '', zipBytes);
  assert.equal(validDocx.signatureMismatch, false);
  assert.equal(validDocx.mismatchWarning, null);
});

test('getCapabilityForFile enforces honest support tiers and sensitivity flags', () => {
  const pdf = getCapabilityForFile('contract.pdf');
  assert.equal(pdf.family, 'pdf');
  assert.equal(pdf.supportTier, 'Annotate');
  assert.equal(pdf.flags.annotate, true);
  assert.equal(pdf.flags.edit, false);

  const mid = getCapabilityForFile('track.mid');
  assert.equal(mid.family, 'midi');
  assert.equal(mid.supportTier, 'View Only');

  const doc = getCapabilityForFile('legacy.doc');
  assert.equal(doc.supportTier, 'Convert');
  assert.equal(doc.defaultExportExt, 'docx');
  assert.ok(doc.conversionWarning);

  const xls = getCapabilityForFile('budget.xls');
  assert.equal(xls.supportTier, 'Convert');
  assert.equal(xls.defaultExportExt, 'xlsx');

  const gif = getCapabilityForFile('anim.gif');
  assert.equal(gif.supportTier, 'Partial Edit');
  assert.ok(gif.conversionWarning);

  const env = getCapabilityForFile('.env.production');
  assert.equal(env.sensitiveByDefault, true);
  assert.equal(isSensitiveConfigFile('.env.local'), true);
  assert.equal(isSensitiveConfigFile('notes.txt'), false);
});

test('buildSmartCopyPath preserves parent folder, double extensions, and handles override extensions', () => {
  assert.equal(buildSmartCopyPath('Docs/report.json'), 'Docs/report_edited.json');
  assert.equal(buildSmartCopyPath('photo.png'), 'photo_edited.png');
  assert.equal(buildSmartCopyPath('Docs/legacy.doc', 'docx'), 'Docs/legacy_edited.docx');
  assert.equal(buildSmartCopyPath('backup.tar.gz'), 'backup_edited.tar.gz');
  assert.equal(buildSmartCopyPath('Makefile'), 'Makefile_edited');
});

test('evaluateSpreadsheetCell evaluates SUM, AVERAGE, MIN, MAX, COUNT, arithmetic, division-by-zero, and cycles', () => {
  const grid = [
    ['10', '20', '=SUM(A1:B1)', '=AVERAGE(A1:B1)'],
    ['30', '40', '=MIN(A1:B2)', '=MAX(A1:B2)'],
    ['=COUNT(A1:B2)', '=(A1+B1)*2 - 5', '=A1/0', '=A4'],
    ['=D3', '', '', ''],
  ];

  assert.equal(evaluateSpreadsheetCell(grid, 0, 2), '30');
  assert.equal(evaluateSpreadsheetCell(grid, 0, 3), '15');
  assert.equal(evaluateSpreadsheetCell(grid, 1, 2), '10');
  assert.equal(evaluateSpreadsheetCell(grid, 1, 3), '40');
  assert.equal(evaluateSpreadsheetCell(grid, 2, 0), '4');
  assert.equal(evaluateSpreadsheetCell(grid, 2, 1), '55');
  assert.equal(evaluateSpreadsheetCell(grid, 2, 2), '#DIV/0!');
  assert.equal(evaluateSpreadsheetCell(grid, 2, 3), '#CYCLE!');
});

test('parseMidiSummary parses valid MIDI MThd/MTrk chunks and rejects invalid buffers', () => {
  // Minimal valid SMF format 1, 1 track, 480 PPQN, Tempo 120 BPM (500,000 us = 0x07A120), 1 Note-On event
  const midiBytes = new Uint8Array([
    // MThd
    0x4d, 0x54, 0x68, 0x64,
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x01, // format 1
    0x00, 0x01, // 1 track
    0x01, 0xe0, // 480 ppqn
    // MTrk
    0x4d, 0x54, 0x72, 0x6b,
    0x00, 0x00, 0x00, 0x0f, // 15 bytes track payload
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // Set Tempo: 120 BPM
    0x00, 0x90, 0x3c, 0x64, // Note On ch0, C4, vel 100
    0x00, 0xff, 0x2f, 0x00, // End of Track
  ]);

  const parsed = parseMidiSummary(midiBytes);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.format, 1);
  assert.equal(parsed.trackCount, 1);
  assert.equal(parsed.divisionPpqn, 480);
  assert.equal(parsed.tempoBpm, 120);
  assert.equal(parsed.noteOnCount, 1);

  const invalid = parseMidiSummary(new Uint8Array([1, 2, 3, 4]));
  assert.equal(invalid.valid, false);
});
