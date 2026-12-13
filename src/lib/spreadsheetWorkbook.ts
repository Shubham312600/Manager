import ExcelJS from 'exceljs';

export const SPREADSHEET_LIMITS = {
  maxWorkbookBytes: 25 * 1024 * 1024, // 25 MB guard against excessive memory usage
  maxSheets: 50,
  maxRowsPerSheet: 10_000,
  maxColsPerSheet: 256,
  minDisplayRows: 12,
  minDisplayCols: 6,
};

export interface ParsedWorkbookResult {
  sheetNames: string[];
  sheets: Record<string, string[][]>;
  truncatedWarning?: string;
}

export interface ExportSpreadsheetResult {
  bytes?: Uint8Array;
  textContent?: string;
  outputExtension: string;
  formatLabel: string;
}

function getWorkbookConstructor(): typeof ExcelJS.Workbook {
  const mod = ExcelJS as unknown as {
    Workbook?: typeof ExcelJS.Workbook;
    default?: { Workbook?: typeof ExcelJS.Workbook };
  };
  const ctor = mod?.Workbook ?? mod?.default?.Workbook;
  if (!ctor) {
    throw new Error('ExcelJS Workbook constructor is unavailable in this runtime.');
  }
  return ctor;
}

/**
 * Sanitizes a worksheet name to conform to OOXML / Excel rules:
 * max 31 chars, cannot contain \ / ? * [ ] :, cannot be blank.
 */
export function sanitizeWorksheetName(rawName: string, existing: Set<string>): string {
  const stripped = (rawName || 'Sheet')
    .replace(/[\\/?*[\]:]/g, '_')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31);
  const base = stripped || 'Sheet';
  if (!existing.has(base)) {
    existing.add(base);
    return base;
  }
  let idx = 2;
  while (idx < 1000) {
    const suffix = `_${idx}`;
    const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    if (!existing.has(candidate)) {
      existing.add(candidate);
      return candidate;
    }
    idx++;
  }
  const fallback = `Sheet_${Date.now().toString().slice(-6)}`;
  existing.add(fallback);
  return fallback;
}

/**
 * RFC-4180 compliant CSV / TSV parser (no catastrophic regex backtracking).
 */
export function parseDelimitedText(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  // Strip UTF-8 BOM if present
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * RFC-4180 compliant CSV / TSV serializer.
 */
export function serializeDelimitedGrid(grid: string[][], delimiter: ',' | '\t'): string {
  // Trim trailing completely-empty rows while preserving at least one row
  let lastNonEmptyRow = grid.length - 1;
  while (
    lastNonEmptyRow > 0 &&
    grid[lastNonEmptyRow].every((cell) => cell === '' || cell === undefined)
  ) {
    lastNonEmptyRow--;
  }

  const lines: string[] = [];
  for (let r = 0; r <= lastNonEmptyRow; r++) {
    const row = grid[r] || [];
    let lastNonEmptyCol = row.length - 1;
    while (lastNonEmptyCol > 0 && (row[lastNonEmptyCol] === '' || row[lastNonEmptyCol] === undefined)) {
      lastNonEmptyCol--;
    }
    const cells: string[] = [];
    for (let c = 0; c <= lastNonEmptyCol; c++) {
      const raw = row[c] ?? '';
      const needsQuote =
        raw.includes(delimiter) || raw.includes('"') || raw.includes('\n') || raw.includes('\r');
      cells.push(needsQuote ? `"${raw.replace(/"/g, '""')}"` : raw);
    }
    lines.push(cells.join(delimiter));
  }
  return lines.join('\n');
}

function extractExcelCellString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return value.toISOString();

  if (typeof value === 'object') {
    if ('formula' in value && typeof value.formula === 'string') {
      return value.formula.startsWith('=') ? value.formula : `=${value.formula}`;
    }
    if ('sharedFormula' in value && typeof value.sharedFormula === 'string') {
      const res = 'result' in value ? value.result : '';
      return res !== undefined && res !== null ? String(res) : '';
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text || '').join('');
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
    if ('error' in value && typeof value.error === 'string') {
      return value.error;
    }
  }
  return String(value);
}

function padGrid(
  rawRows: string[][],
  minRows = SPREADSHEET_LIMITS.minDisplayRows,
  minCols = SPREADSHEET_LIMITS.minDisplayCols
): string[][] {
  const maxCols = Math.min(
    SPREADSHEET_LIMITS.maxColsPerSheet,
    Math.max(minCols, ...rawRows.map((r) => r.length))
  );
  const rowCount = Math.min(SPREADSHEET_LIMITS.maxRowsPerSheet, Math.max(minRows, rawRows.length));
  const out: string[][] = [];
  for (let r = 0; r < rowCount; r++) {
    const src = rawRows[r] || [];
    const row: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      row.push(src[c] ?? '');
    }
    out.push(row);
  }
  return out;
}

/**
 * Checks whether bytes begin with a ZIP local-file header (`PK\x03\x04` or `PK\x05\x06`).
 */
function hasZipMagicHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

/**
 * Parses `.xlsx`, `.xlsm`, `.csv`, or `.tsv` bytes into editable sheet grids using `exceljs`.
 * Safely enforces memory bounds and rejects malformed or unsupported legacy binary formats.
 */
export async function parseSpreadsheetBytes(
  bytes: Uint8Array,
  ext: string,
  options?: { maxWorkbookBytes?: number }
): Promise<ParsedWorkbookResult> {
  const maxBytes = options?.maxWorkbookBytes ?? SPREADSHEET_LIMITS.maxWorkbookBytes;
  if (bytes.byteLength > maxBytes) {
    throw new Error(
      `Workbook size (${Math.round(bytes.byteLength / (1024 * 1024))} MB) exceeds the ${Math.round(
        maxBytes / (1024 * 1024)
      )} MB safe editor limit.`
    );
  }

  const normalizedExt = ext.toLowerCase().replace(/^\./, '');

  if (bytes.byteLength === 0) {
    return {
      sheetNames: ['Sheet1'],
      sheets: { Sheet1: padGrid([]) },
    };
  }

  if (normalizedExt === 'csv' || normalizedExt === 'tsv') {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const parsedRows = parseDelimitedText(text, normalizedExt === 'tsv' ? '\t' : ',');
    const truncated =
      parsedRows.length > SPREADSHEET_LIMITS.maxRowsPerSheet ||
      parsedRows.some((r) => r.length > SPREADSHEET_LIMITS.maxColsPerSheet);
    return {
      sheetNames: ['Sheet1'],
      sheets: { Sheet1: padGrid(parsedRows) },
      ...(truncated
        ? {
            truncatedWarning: `Large sheet truncated to ${SPREADSHEET_LIMITS.maxRowsPerSheet} rows × ${SPREADSHEET_LIMITS.maxColsPerSheet} columns for safe editing.`,
          }
        : {}),
    };
  }

  if (normalizedExt === 'xls' || normalizedExt === 'xlsb' || normalizedExt === 'ods') {
    throw new Error(
      `Legacy/alternative binary format (.${normalizedExt.toUpperCase()}) is not supported by the hardened ExcelJS engine. Convert the file to modern .XLSX, .CSV, or .TSV first.`
    );
  }

  if (!hasZipMagicHeader(bytes)) {
    throw new Error(
      'Malformed or corrupted .XLSX file: missing valid OOXML ZIP signature.'
    );
  }

  const WorkbookCtor = getWorkbookConstructor();
  const workbook = new WorkbookCtor();
  try {
    // Pass an exact sliced ArrayBuffer copy so ExcelJS works identically in browser & Node
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    );
    await workbook.xlsx.load(arrayBuffer as ArrayBuffer);
  } catch (err) {
    throw new Error(
      `Malformed or unreadable .XLSX workbook: ${err instanceof Error ? err.message : 'invalid structure'}`
    );
  }

  if (workbook.worksheets.length === 0) {
    return {
      sheetNames: ['Sheet1'],
      sheets: { Sheet1: padGrid([]) },
    };
  }

  const sheets: Record<string, string[][]> = {};
  const sheetNames: string[] = [];
  let truncated = false;

  const worksheets = workbook.worksheets.slice(0, SPREADSHEET_LIMITS.maxSheets);
  if (workbook.worksheets.length > SPREADSHEET_LIMITS.maxSheets) {
    truncated = true;
  }

  for (const ws of worksheets) {
    const name = ws.name || `Sheet${sheetNames.length + 1}`;
    sheetNames.push(name);

    const rowLimit = Math.min(ws.rowCount || 0, SPREADSHEET_LIMITS.maxRowsPerSheet);
    if ((ws.rowCount || 0) > SPREADSHEET_LIMITS.maxRowsPerSheet) {
      truncated = true;
    }

    const rawRows: string[][] = [];
    for (let r = 1; r <= rowLimit; r++) {
      const rowObj = ws.getRow(r);
      const colLimit = Math.min(
        Math.max(rowObj.cellCount || 0, ws.columnCount || 0),
        SPREADSHEET_LIMITS.maxColsPerSheet
      );
      if ((ws.columnCount || 0) > SPREADSHEET_LIMITS.maxColsPerSheet) {
        truncated = true;
      }
      const rowArr: string[] = [];
      for (let c = 1; c <= colLimit; c++) {
        rowArr.push(extractExcelCellString(rowObj.getCell(c).value));
      }
      rawRows.push(rowArr);
    }

    sheets[name] = padGrid(rawRows);
  }

  return {
    sheetNames,
    sheets,
    ...(truncated
      ? {
          truncatedWarning: `Workbook exceeded display bounds and was safely bounded to ${SPREADSHEET_LIMITS.maxSheets} sheets / ${SPREADSHEET_LIMITS.maxRowsPerSheet} rows × ${SPREADSHEET_LIMITS.maxColsPerSheet} columns.`,
        }
      : {}),
  };
}

/**
 * Exports edited sheet grids to `.xlsx`, `.csv`, or `.tsv` using `exceljs`.
 */
export async function exportSpreadsheetWorkbook(params: {
  sheets: Record<string, string[][]>;
  sheetNames: string[];
  activeSheet: string;
  targetExt: string;
  evaluateCell: (grid: string[][], r: number, c: number) => string;
}): Promise<ExportSpreadsheetResult> {
  const { sheets, sheetNames, activeSheet, evaluateCell } = params;
  const targetExt = params.targetExt.toLowerCase().replace(/^\./, '');

  if (targetExt === 'csv' || targetExt === 'tsv') {
    const activeGrid = sheets[activeSheet] || sheets[sheetNames[0]] || [['']];
    const evaluatedGrid = activeGrid.map((row, rr) =>
      row.map((_cell, cc) => evaluateCell(activeGrid, rr, cc))
    );
    const textContent = serializeDelimitedGrid(evaluatedGrid, targetExt === 'tsv' ? '\t' : ',');
    return {
      textContent,
      outputExtension: targetExt,
      formatLabel: targetExt.toUpperCase(),
    };
  }

  const WorkbookCtor = getWorkbookConstructor();
  const workbook = new WorkbookCtor();
  workbook.creator = 'ZManager';
  workbook.created = new Date();
  workbook.modified = new Date();

  const usedNames = new Set<string>();
  const namesToWrite = sheetNames.length > 0 ? sheetNames : ['Sheet1'];

  for (const name of namesToWrite) {
    const safeName = sanitizeWorksheetName(name, usedNames);
    const ws = workbook.addWorksheet(safeName);
    const sheetGrid = sheets[name] || [['']];

    // Trim trailing completely empty rows for clean output
    let lastNonEmptyRow = -1;
    for (let r = 0; r < sheetGrid.length; r++) {
      if (sheetGrid[r].some((cell) => cell !== '')) {
        lastNonEmptyRow = r;
      }
    }

    for (let r = 0; r <= lastNonEmptyRow; r++) {
      const row = sheetGrid[r];
      const excelRow = ws.getRow(r + 1);
      for (let c = 0; c < row.length; c++) {
        const raw = row[c];
        if (raw === '' || raw === undefined) continue;
        const cell = excelRow.getCell(c + 1);
        if (raw.startsWith('=')) {
          const evaluated = evaluateCell(sheetGrid, r, c);
          const asNum = Number(evaluated);
          cell.value = {
            formula: raw.slice(1),
            result: evaluated !== '' && Number.isFinite(asNum) ? asNum : evaluated,
          };
        } else if (raw === 'TRUE' || raw === 'FALSE') {
          cell.value = raw === 'TRUE';
        } else {
          const trimmed = raw.trim();
          const asNum = Number(trimmed);
          if (trimmed !== '' && Number.isFinite(asNum) && !/^0\d+/.test(trimmed)) {
            cell.value = asNum;
          } else {
            cell.value = raw;
          }
        }
      }
    }
  }

  const outBuffer = await workbook.xlsx.writeBuffer();
  const bytes = outBuffer instanceof Uint8Array ? outBuffer : new Uint8Array(outBuffer as ArrayBuffer);

  return {
    bytes,
    outputExtension: 'xlsx',
    formatLabel: 'XLSX Workbook',
  };
}

/**
 * Generates a valid starter `.xlsx` workbook buffer using `exceljs`.
 */
export async function createStarterXlsxBytes(
  rows: Array<Array<string | number>>,
  sheetName = 'Sheet1'
): Promise<Uint8Array> {
  const WorkbookCtor = getWorkbookConstructor();
  const workbook = new WorkbookCtor();
  workbook.creator = 'ZManager';
  const ws = workbook.addWorksheet(sanitizeWorksheetName(sheetName, new Set()));
  for (const row of rows) {
    ws.addRow(row);
  }
  const out = await workbook.xlsx.writeBuffer();
  return out instanceof Uint8Array ? out : new Uint8Array(out as ArrayBuffer);
}
