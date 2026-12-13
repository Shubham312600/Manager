import { PDFDocument, degrees } from 'pdf-lib';

export interface PdfPageInfo {
  pageNumber: number; // 1-based
  widthPt: number;
  heightPt: number;
  rotationDeg: number;
}

export interface PdfInspectionReport {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  isEncrypted: boolean;
  title: string | null;
  author: string | null;
  subject: string | null;
  creator: string | null;
  producer: string | null;
  creationDate: string | null;
  modificationDate: string | null;
  pages: PdfPageInfo[];
  hasEmbeddedTextHeuristic: boolean;
  textDetectionNote: string;
  ocrStatusNote: string;
}

const MAX_PDF_INPUT_BYTES = 100 * 1024 * 1024; // 100 MB safety cap

function assertPdfBytes(bytes: Uint8Array, label = 'PDF'): void {
  if (!bytes || bytes.byteLength < 8) {
    throw new Error(`${label} is empty or too small to be a valid PDF.`);
  }
  if (bytes.byteLength > MAX_PDF_INPUT_BYTES) {
    throw new Error(`${label} exceeds the 100 MB local PDF processing limit.`);
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(1024, bytes.length)));
  if (!head.includes('%PDF-')) {
    throw new Error(`${label} does not contain a valid %PDF- header.`);
  }
}

/**
 * Parses a human-friendly 1-based page range string such as "1-3, 5, 7-8"
 * into deduplicated or ordered 0-based page indices validated against totalPages.
 */
export function parsePageRangeExpression(expr: string, totalPages: number): number[] {
  if (!Number.isInteger(totalPages) || totalPages <= 0) {
    throw new Error('PDF has no pages.');
  }
  const clean = (expr || '').trim();
  if (!clean) {
    throw new Error('Enter at least one page number or range (for example: 1-3, 5).');
  }

  const indices: number[] = [];
  const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw new Error('Page range expression is empty.');
  }

  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        throw new Error(`Page range "${part}" is out of bounds (1–${totalPages}).`);
      }
      if (start <= end) {
        for (let p = start; p <= end; p++) indices.push(p - 1);
      } else {
        for (let p = start; p >= end; p--) indices.push(p - 1);
      }
    } else if (/^\d+$/.test(part)) {
      const pageNum = Number(part);
      if (pageNum < 1 || pageNum > totalPages) {
        throw new Error(`Page ${pageNum} is out of bounds (1–${totalPages}).`);
      }
      indices.push(pageNum - 1);
    } else {
      throw new Error(`Invalid page token "${part}". Use numbers or ranges like "1-3, 5".`);
    }
    if (indices.length > 2000) {
      throw new Error('Page selection exceeds maximum 2,000 pages per operation.');
    }
  }

  return indices;
}

/**
 * Inspects a PDF locally with pdf-lib. Handles encrypted PDFs gracefully without crashing
 * and checks whether text operators/font resources appear present vs likely scanned images.
 */
export async function inspectPdfBytes(
  fileName: string,
  bytes: Uint8Array
): Promise<PdfInspectionReport> {
  assertPdfBytes(bytes, fileName);

  // Fast heuristic scan for /Encrypt dictionary and text/font objects in raw PDF structure
  const probeSlice = new TextDecoder('latin1').decode(
    bytes.subarray(0, Math.min(bytes.length, 512 * 1024))
  );
  const tailSlice =
    bytes.length > 512 * 1024
      ? new TextDecoder('latin1').decode(bytes.subarray(bytes.length - 256 * 1024))
      : '';
  const combinedProbe = probeSlice + tailSlice;
  const hasFontOrTextMarkers = /\/Font\b|\/ToUnicode\b|\bBT\s|Tj\b|TJ\b/.test(combinedProbe);

  let doc: PDFDocument;
  let isEncrypted = false;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypt/i.test(msg)) {
      isEncrypted = true;
      doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    } else {
      throw new Error(`Unable to parse PDF "${fileName}": ${msg}`);
    }
  }

  const pageCount = doc.getPageCount();
  const pages: PdfPageInfo[] = [];
  for (let i = 0; i < Math.min(pageCount, 500); i++) {
    const page = doc.getPage(i);
    const { width, height } = page.getSize();
    pages.push({
      pageNumber: i + 1,
      widthPt: Math.round(width * 10) / 10,
      heightPt: Math.round(height * 10) / 10,
      rotationDeg: page.getRotation().angle,
    });
  }

  const safeDate = (fn: () => Date | undefined): string | null => {
    try {
      const d = fn();
      return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
    } catch {
      return null;
    }
  };

  return {
    fileName,
    fileSizeBytes: bytes.byteLength,
    pageCount,
    isEncrypted: isEncrypted || doc.isEncrypted,
    title: doc.getTitle() || null,
    author: doc.getAuthor() || null,
    subject: doc.getSubject() || null,
    creator: doc.getCreator() || null,
    producer: doc.getProducer() || null,
    creationDate: safeDate(() => doc.getCreationDate()),
    modificationDate: safeDate(() => doc.getModificationDate()),
    pages,
    hasEmbeddedTextHeuristic: hasFontOrTextMarkers,
    textDetectionNote: isEncrypted
      ? 'PDF is encrypted — structure metadata loaded in restricted mode; unlock before modifying.'
      : hasFontOrTextMarkers
      ? 'Font/text streams detected — PDF likely contains selectable text.'
      : 'No font/text streams detected in inspected chunks — PDF may be scanned images.',
    ocrStatusNote:
      'Local offline OCR language packs are not bundled in this build. Export pages to PNG/JPEG for external OCR rather than relying on fake OCR.',
  };
}

/**
 * Merges 2+ local PDF byte buffers in order into a new non-destructive PDF.
 */
export async function mergePdfBuffers(
  inputs: Array<{ name: string; bytes: Uint8Array }>
): Promise<{ bytes: Uint8Array; pageCount: number; sourceCount: number }> {
  if (!inputs || inputs.length < 2) {
    throw new Error('Select at least 2 PDF files to merge.');
  }
  const merged = await PDFDocument.create();
  let totalPages = 0;

  for (const item of inputs) {
    assertPdfBytes(item.bytes, item.name);
    let src: PDFDocument;
    try {
      src = await PDFDocument.load(item.bytes, { updateMetadata: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/encrypt/i.test(msg)) {
        throw new Error(`"${item.name}" is password-protected/encrypted and cannot be merged without unlocking.`);
      }
      throw new Error(`Failed to read "${item.name}": ${msg}`);
    }
    const indices = src.getPageIndices();
    const copied = await merged.copyPages(src, indices);
    for (const page of copied) {
      merged.addPage(page);
      totalPages++;
    }
  }

  const outBytes = await merged.save();
  return {
    bytes: new Uint8Array(outBytes),
    pageCount: totalPages,
    sourceCount: inputs.length,
  };
}

/**
 * Extracts selected 1-based page ranges from a PDF into a brand-new PDF document.
 */
export async function extractPdfPages(
  fileName: string,
  bytes: Uint8Array,
  pageRangeExpr: string
): Promise<{ bytes: Uint8Array; extractedPages: number[]; totalSourcePages: number }> {
  assertPdfBytes(bytes, fileName);
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypt/i.test(msg)) {
      throw new Error(`"${fileName}" is encrypted and cannot be split without unlocking.`);
    }
    throw new Error(`Failed to read "${fileName}": ${msg}`);
  }

  const totalSourcePages = src.getPageCount();
  const zeroBasedIndices = parsePageRangeExpression(pageRangeExpr, totalSourcePages);
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(src, zeroBasedIndices);
  for (const p of copied) {
    outDoc.addPage(p);
  }
  const outBytes = await outDoc.save();
  return {
    bytes: new Uint8Array(outBytes),
    extractedPages: zeroBasedIndices.map((i) => i + 1),
    totalSourcePages,
  };
}

/**
 * Reorders and/or rotates pages of a PDF non-destructively into a new PDF buffer.
 * Each spec entry specifies the 1-based source page number and extra clockwise rotation (0/90/180/270).
 */
export async function rotateAndReorderPdfPages(
  fileName: string,
  bytes: Uint8Array,
  pageSpecs: Array<{ sourcePage: number; addRotationDeg: 0 | 90 | 180 | 270 }>
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  assertPdfBytes(bytes, fileName);
  if (!pageSpecs || pageSpecs.length === 0) {
    throw new Error('At least one page must remain in the output PDF.');
  }

  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypt/i.test(msg)) {
      throw new Error(`"${fileName}" is encrypted and cannot be modified without unlocking.`);
    }
    throw new Error(`Failed to read "${fileName}": ${msg}`);
  }

  const total = src.getPageCount();
  for (const spec of pageSpecs) {
    if (!Number.isInteger(spec.sourcePage) || spec.sourcePage < 1 || spec.sourcePage > total) {
      throw new Error(`Invalid source page ${spec.sourcePage} (PDF has ${total} pages).`);
    }
    if (![0, 90, 180, 270].includes(spec.addRotationDeg)) {
      throw new Error(`Rotation must be 0, 90, 180, or 270 degrees.`);
    }
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(
    src,
    pageSpecs.map((s) => s.sourcePage - 1)
  );
  copied.forEach((page, idx) => {
    const existing = page.getRotation().angle;
    const nextAngle = (existing + pageSpecs[idx].addRotationDeg) % 360;
    page.setRotation(degrees(nextAngle));
    outDoc.addPage(page);
  });

  const outBytes = await outDoc.save();
  return {
    bytes: new Uint8Array(outBytes),
    pageCount: copied.length,
  };
}
