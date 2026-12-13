import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStarterXlsxBytes,
  exportSpreadsheetWorkbook,
  parseDelimitedText,
  parseSpreadsheetBytes,
  sanitizeWorksheetName,
  serializeDelimitedGrid,
} from './spreadsheetWorkbook';
import { evaluateSpreadsheetCell } from '../components/OfficeDocumentEditors';

test('exceljs XLSX round-trip preserves multiple worksheets, values, numbers, booleans, and formulas', async () => {
  const sheets: Record<string, string[][]> = {
    Budget: [
      ['Item', 'Qty', 'Price', 'Total'],
      ['Notebook', '3', '12.5', '=B2*C2'],
      ['Pen', '10', '1.5', '=B3*C3'],
      ['Grand Total', '', '', '=SUM(D2:D3)'],
    ],
    'Notes:2026/Q1': [
      ['Approved', 'TRUE'],
      ['Summary', 'Q1 verified'],
    ],
  };

  const exported = await exportSpreadsheetWorkbook({
    sheets,
    sheetNames: ['Budget', 'Notes:2026/Q1'],
    activeSheet: 'Budget',
    targetExt: 'xlsx',
    evaluateCell: evaluateSpreadsheetCell,
  });

  assert.ok(exported.bytes && exported.bytes.byteLength > 100, 'Expected non-empty XLSX bytes');
  assert.equal(exported.outputExtension, 'xlsx');

  const parsed = await parseSpreadsheetBytes(exported.bytes!, 'xlsx');
  assert.deepEqual(parsed.sheetNames, ['Budget', 'Notes_2026_Q1']);
  assert.equal(parsed.sheets.Budget[0][0], 'Item');
  assert.equal(parsed.sheets.Budget[1][0], 'Notebook');
  assert.equal(parsed.sheets.Budget[1][1], '3');
  assert.equal(parsed.sheets.Budget[1][2], '12.5');
  assert.equal(parsed.sheets.Budget[1][3], '=B2*C2');
  assert.equal(parsed.sheets.Budget[3][3], '=SUM(D2:D3)');
  assert.equal(parsed.sheets.Notes_2026_Q1[0][1], 'TRUE');
  assert.equal(parsed.sheets.Notes_2026_Q1[1][1], 'Q1 verified');
});

test('createStarterXlsxBytes generates a valid readable XLSX workbook', async () => {
  const bytes = await createStarterXlsxBytes(
    [
      ['Item', 'Quantity', 'Price'],
      ['Sample Entry', 1, 10],
    ],
    'Sheet1'
  );
  const parsed = await parseSpreadsheetBytes(bytes, 'xlsx');
  assert.deepEqual(parsed.sheetNames, ['Sheet1']);
  assert.equal(parsed.sheets.Sheet1[0][0], 'Item');
  assert.equal(parsed.sheets.Sheet1[1][0], 'Sample Entry');
  assert.equal(parsed.sheets.Sheet1[1][2], '10');
});

test('CSV and TSV parsing & export preserve quoted commas, quotes, and evaluated formula outputs', async () => {
  const csvSample = 'Name,Note,Total\n"Alpha, Inc.","He said ""ok""",42\n';
  const parsedCsv = await parseSpreadsheetBytes(new TextEncoder().encode(csvSample), 'csv');
  assert.equal(parsedCsv.sheets.Sheet1[1][0], 'Alpha, Inc.');
  assert.equal(parsedCsv.sheets.Sheet1[1][1], 'He said "ok"');

  const exportedCsv = await exportSpreadsheetWorkbook({
    sheets: {
      Sheet1: [
        ['A', 'B', 'Sum'],
        ['10', '25', '=A2+B2'],
      ],
    },
    sheetNames: ['Sheet1'],
    activeSheet: 'Sheet1',
    targetExt: 'csv',
    evaluateCell: evaluateSpreadsheetCell,
  });
  assert.equal(exportedCsv.outputExtension, 'csv');
  assert.equal(exportedCsv.textContent, 'A,B,Sum\n10,25,35');

  const tsvGrid = parseDelimitedText('Col1\tCol2\nHello\tWorld', '\t');
  assert.deepEqual(tsvGrid, [
    ['Col1', 'Col2'],
    ['Hello', 'World'],
  ]);
  assert.equal(serializeDelimitedGrid(tsvGrid, '\t'), 'Col1\tCol2\nHello\tWorld');
});

test('parseSpreadsheetBytes safely rejects malformed XLSX, oversized workbooks, and unsupported legacy binary formats', async () => {
  // 1. Corrupt non-ZIP bytes claiming to be .xlsx
  await assert.rejects(
    () => parseSpreadsheetBytes(new TextEncoder().encode('not-a-valid-xlsx-zip'), 'xlsx'),
    /Malformed or corrupted/i
  );

  // 2. Valid ZIP header but corrupt OOXML contents
  const fakeZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02, 0x03, 0xff, 0xff]);
  await assert.rejects(() => parseSpreadsheetBytes(fakeZip, 'xlsx'), /Malformed or unreadable/i);

  // 3. Oversized workbook guard
  await assert.rejects(
    () => parseSpreadsheetBytes(new Uint8Array(2048), 'xlsx', { maxWorkbookBytes: 1024 }),
    /exceeds the .* safe editor limit/i
  );

  // 4. Legacy binary .xls honestly rejected
  await assert.rejects(
    () => parseSpreadsheetBytes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 'xls'),
    /not supported/i
  );

  // 5. Worksheet name sanitizer handles forbidden chars & duplicates
  const seen = new Set<string>();
  assert.equal(sanitizeWorksheetName('Q1/2026:Sales*[Draft]?', seen), 'Q1_2026_Sales__Draft__');
  assert.equal(sanitizeWorksheetName('Q1/2026:Sales*[Draft]?', seen), 'Q1_2026_Sales__Draft___2');
});
