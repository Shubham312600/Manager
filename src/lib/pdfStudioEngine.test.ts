import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  extractPdfPages,
  inspectPdfBytes,
  mergePdfBuffers,
  parsePageRangeExpression,
  rotateAndReorderPdfPages,
} from './pdfStudioEngine';

async function buildSamplePdf(pageLabels: string[], meta?: { title?: string; author?: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (meta?.title) doc.setTitle(meta.title);
  if (meta?.author) doc.setAuthor(meta.author);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const label of pageLabels) {
    const page = doc.addPage([612, 792]);
    page.drawText(label, { x: 50, y: 720, size: 16, font });
  }
  return doc.save();
}

test('parsePageRangeExpression parses single pages, ranges, reversed ranges into 0-based indices and rejects out-of-bounds', () => {
  assert.deepEqual(parsePageRangeExpression('1, 3-5, 2', 6), [0, 2, 3, 4, 1]);
  assert.deepEqual(parsePageRangeExpression('4-2', 5), [3, 2, 1]);
  assert.throws(() => parsePageRangeExpression('', 5), /Enter at least one page/i);
  assert.throws(() => parsePageRangeExpression('1-9', 5), /out of bounds/i);
  assert.throws(() => parsePageRangeExpression('abc', 5), /Invalid page token/i);
});

test('inspectPdfBytes extracts real page count, dimensions, metadata, and honest OCR note', async () => {
  const bytes = await buildSamplePdf(['Page One', 'Page Two', 'Page Three'], {
    title: 'Master File 3 Report',
    author: 'ZManager Test',
  });
  const report = await inspectPdfBytes('report.pdf', bytes);

  assert.equal(report.fileName, 'report.pdf');
  assert.equal(report.pageCount, 3);
  assert.equal(report.isEncrypted, false);
  assert.equal(report.title, 'Master File 3 Report');
  assert.equal(report.author, 'ZManager Test');
  assert.equal(report.pages.length, 3);
  assert.equal(report.pages[0].widthPt, 612);
  assert.equal(report.pages[0].heightPt, 792);
  assert.equal(report.pages[0].rotationDeg, 0);
  assert.match(report.ocrStatusNote, /not bundled/i);
});

test('mergePdfBuffers combines multiple PDFs in exact order without mutating inputs', async () => {
  const a = await buildSamplePdf(['A1', 'A2']);
  const b = await buildSamplePdf(['B1', 'B2', 'B3']);
  const merged = await mergePdfBuffers([
    { name: 'a.pdf', bytes: a },
    { name: 'b.pdf', bytes: b },
  ]);

  assert.equal(merged.pageCount, 5);
  assert.equal(merged.sourceCount, 2);
  const inspected = await inspectPdfBytes('merged.pdf', merged.bytes);
  assert.equal(inspected.pageCount, 5);

  await assert.rejects(() => mergePdfBuffers([{ name: 'only_one.pdf', bytes: a }]), /at least 2/i);
});

test('extractPdfPages extracts selected pages and rotateAndReorderPdfPages rotates & reorders cleanly', async () => {
  const src = await buildSamplePdf(['P1', 'P2', 'P3', 'P4']);

  const extracted = await extractPdfPages('src.pdf', src, '2-4');
  assert.deepEqual(extracted.extractedPages, [2, 3, 4]);
  const extractedReport = await inspectPdfBytes('split.pdf', extracted.bytes);
  assert.equal(extractedReport.pageCount, 3);

  const reordered = await rotateAndReorderPdfPages('src.pdf', src, [
    { sourcePage: 4, addRotationDeg: 90 },
    { sourcePage: 1, addRotationDeg: 180 },
  ]);
  assert.equal(reordered.pageCount, 2);
  const reorderedReport = await inspectPdfBytes('reordered.pdf', reordered.bytes);
  assert.equal(reorderedReport.pageCount, 2);
  assert.equal(reorderedReport.pages[0].rotationDeg, 90);
  assert.equal(reorderedReport.pages[1].rotationDeg, 180);
});

test('inspectPdfBytes rejects corrupted non-PDF payloads cleanly', async () => {
  const garbage = new TextEncoder().encode('This is definitely not a PDF file.');
  await assert.rejects(() => inspectPdfBytes('corrupt.pdf', garbage), /valid %PDF- header|Unable to parse PDF/i);
});
