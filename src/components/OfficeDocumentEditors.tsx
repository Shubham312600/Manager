import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  BookOpen,
  FileText,
  Loader2,
  Plus,
  Presentation,
  Save,
  Table2,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { loadFileAsUint8Array, saveFileBinaryBytes } from '../lib/fileMediaLoader';
import {
  buildDocxBytes,
  buildOdpBytes,
  buildOdtBytes,
  buildPptxBytes,
  buildRtfFromText,
  parseDocxBytes,
  parseEpubBytes,
  parseOdpBytes,
  parseOdtBytes,
  parsePptxBytes,
  parseRtfToText,
  updateEpubChapterBytes,
  type EditableSlide,
  type EpubChapter,
} from '../lib/universalFormatParsers';
import type { StorageItem } from '../types/fileManager';

interface EditorCommonProps {
  item: StorageItem;
  onSaved?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

/* ==================== 1. Document & E-Book Editor (.docx, .doc, .odt, .rtf, .epub) ==================== */

export const DocumentStudioEditor: React.FC<EditorCommonProps> = ({
  item,
  onSaved,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);

  // Document text paragraphs (joined by blank-line / newline editing)
  const [docText, setDocText] = useState('');
  const [previewMode, setPreviewMode] = useState(false);

  // EPUB state
  const [chapters, setChapters] = useState<EpubChapter[]>([]);
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [epubSourceMode, setEpubSourceMode] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadFileAsUint8Array(item)
      .then(async (bytes) => {
        if (cancelled) return;
        setRawBytes(bytes);

        if (ext === 'docx') {
          if (bytes.byteLength === 0) {
            setDocText('');
          } else {
            const paragraphs = await parseDocxBytes(bytes);
            if (!cancelled) setDocText(paragraphs.join('\n\n'));
          }
        } else if (ext === 'odt') {
          if (bytes.byteLength === 0) {
            setDocText('');
          } else {
            const paragraphs = await parseOdtBytes(bytes);
            if (!cancelled) setDocText(paragraphs.join('\n\n'));
          }
        } else if (ext === 'rtf') {
          const rawStr = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          if (!cancelled) setDocText(parseRtfToText(rawStr));
        } else if (ext === 'epub') {
          const chs = await parseEpubBytes(bytes);
          if (!cancelled) {
            setChapters(chs);
            setActiveChapterIdx(0);
          }
        } else if (ext === 'doc') {
          // Legacy binary Word .doc: extract readable text spans so user can inspect, edit & save as .docx/.rtf/.txt
          const decoded = new TextDecoder('latin1').decode(bytes);
          const readable = decoded
            .replace(/[^\x20-\x7E\r\n\t]/g, ' ')
            .replace(/ {3,}/g, '\n')
            .trim();
          if (!cancelled) setDocText(readable);
        } else {
          const str = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          if (!cancelled) setDocText(str);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to parse document.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item, ext]);

  const wordCount = useMemo(() => {
    const trimmed = docText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [docText]);

  const handleSave = async (overrideExt?: 'docx' | 'odt' | 'rtf' | 'txt') => {
    setSaving(true);
    try {
      if (ext === 'epub' && !overrideExt) {
        if (!rawBytes) throw new Error('Missing EPUB archive buffer.');
        const updated = await updateEpubChapterBytes(rawBytes, chapters);
        await saveFileBinaryBytes(item, updated);
        setRawBytes(updated);
        onNotify(`Saved EPUB "${item.name}"`, 'success');
        onSaved?.();
        return;
      }

      const targetExt = overrideExt || (ext === 'doc' ? 'docx' : ext);
      const targetPath =
        overrideExt || ext === 'doc'
          ? item.path.replace(/\.[^.]+$/, '') + `.${targetExt}`
          : item.path;
      const paragraphs = docText.split(/\n{2,}/);

      if (targetExt === 'docx') {
        const bytes = await buildDocxBytes(paragraphs, ext === 'docx' ? rawBytes : null);
        await saveFileBinaryBytes(item, bytes, targetPath);
        if (targetPath === item.path) setRawBytes(bytes);
      } else if (targetExt === 'odt') {
        const bytes = await buildOdtBytes(paragraphs, ext === 'odt' ? rawBytes : null);
        await saveFileBinaryBytes(item, bytes, targetPath);
        if (targetPath === item.path) setRawBytes(bytes);
      } else if (targetExt === 'rtf') {
        const rtfStr = buildRtfFromText(docText);
        await api.saveTextContent(item.storageProviderId, item.accountId, targetPath, rtfStr);
      } else {
        await api.saveTextContent(item.storageProviderId, item.accountId, targetPath, docText);
      }

      onNotify(`Saved "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save document.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
        Opening {ext.toUpperCase()} document...
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/5 p-5 text-center space-y-2">
          <AlertTriangle className="w-7 h-7 text-rose-500 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            Could not open document
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{error}</p>
        </div>
      </div>
    );
  }

  // EPUB Reader & Chapter Editor
  if (ext === 'epub') {
    const activeChapter = chapters[activeChapterIdx];
    return (
      <div className="h-full flex flex-col bg-white dark:bg-[#0f1626]">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <BookOpen className="w-4 h-4 text-blue-500" />
            <span className="font-semibold">{chapters.length} chapters</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEpubSourceMode((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {epubSourceMode ? 'Reader View' : 'Edit Chapter HTML'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save EPUB'}
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
          <aside className="sm:w-56 border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-slate-800 overflow-auto p-2 space-y-1 max-h-40 sm:max-h-none bg-slate-50/70 dark:bg-[#0d1322]">
            {chapters.map((ch, idx) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setActiveChapterIdx(idx)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium truncate cursor-pointer ${
                  idx === activeChapterIdx
                    ? 'bg-blue-600/15 text-blue-600 dark:text-sky-400'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                }`}
              >
                {idx + 1}. {ch.title}
              </button>
            ))}
          </aside>

          <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6">
            {!activeChapter ? (
              <p className="text-sm text-slate-500">No readable XHTML chapters found in this EPUB.</p>
            ) : epubSourceMode ? (
              <textarea
                aria-label="EPUB chapter XHTML editor"
                value={activeChapter.html}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setChapters((prev) =>
                    prev.map((c, i) => (i === activeChapterIdx ? { ...c, html: nextVal } : c))
                  );
                }}
                spellCheck={false}
                className="w-full h-full min-h-[380px] font-mono text-xs p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101d] text-slate-900 dark:text-slate-100 focus:outline-none"
              />
            ) : (
              <iframe
                title={activeChapter.title}
                sandbox=""
                srcDoc={activeChapter.html}
                className="w-full h-full min-h-[420px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  // DOCX / ODT / RTF / DOC Editor
  return (
    <div className="h-full flex flex-col bg-white dark:bg-[#0f1626]">
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <FileText className="w-4 h-4 text-blue-500" />
          <span className="font-semibold uppercase">{ext}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{wordCount} words</span>
          {ext === 'doc' && (
            <span className="text-amber-600 dark:text-amber-400">
              · Legacy .doc saves cleanly as .docx
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setPreviewMode((v) => !v)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {previewMode ? 'Edit Document' : 'Print Preview'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave('rtf')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Export .RTF
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : ext === 'doc' ? 'Save as .DOCX' : `Save .${ext.toUpperCase()}`}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 bg-slate-100/70 dark:bg-[#090e1a]">
        <div className="max-w-3xl mx-auto min-h-full bg-white dark:bg-[#131b2e] border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm p-5 sm:p-8">
          {previewMode ? (
            <article className="space-y-4 text-sm leading-7 text-slate-900 dark:text-slate-100">
              {docText.split(/\n{2,}/).map((para, idx) => (
                <p
                  key={idx}
                  className={idx === 0 ? 'text-xl font-display font-bold' : 'whitespace-pre-wrap'}
                >
                  {para || '\u00A0'}
                </p>
              ))}
            </article>
          ) : (
            <textarea
              aria-label="Document body editor"
              value={docText}
              onChange={(e) => setDocText(e.target.value)}
              placeholder="Write or edit your document paragraphs (separate paragraphs with a blank line)..."
              className="w-full min-h-[420px] h-full bg-transparent text-sm leading-7 text-slate-900 dark:text-slate-100 focus:outline-none resize-none"
            />
          )}
        </div>
      </div>
    </div>
  );
};

/* ==================== 2. Spreadsheet Editor (.xlsx, .xls, .xlsm, .ods, .csv, .tsv, .xltx, .xlsb) ==================== */

function colIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export const SpreadsheetStudioEditor: React.FC<EditorCommonProps> = ({
  item,
  onSaved,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || 'xlsx').toLowerCase();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sheets, setSheets] = useState<Record<string, string[][]>>({ Sheet1: [['']] });
  const [sheetNames, setSheetNames] = useState<string[]>(['Sheet1']);
  const [activeSheet, setActiveSheet] = useState('Sheet1');
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number }>({ r: 0, c: 0 });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadFileAsUint8Array(item)
      .then((bytes) => {
        if (cancelled) return;
        if (bytes.byteLength === 0) {
          setSheets({ Sheet1: Array.from({ length: 12 }, () => Array(6).fill('')) });
          setSheetNames(['Sheet1']);
          setActiveSheet('Sheet1');
          return;
        }
        const wb =
          ext === 'csv' || ext === 'tsv'
            ? XLSX.read(new TextDecoder('utf-8', { fatal: false }).decode(bytes), {
                type: 'string',
                FS: ext === 'tsv' ? '\t' : ',',
              })
            : XLSX.read(bytes, { type: 'array' });

        const names = wb.SheetNames.length > 0 ? wb.SheetNames : ['Sheet1'];
        const parsed: Record<string, string[][]> = {};
        for (const name of names) {
          const ws = wb.Sheets[name];
          const rows = ws
            ? (XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' }) as unknown[][])
            : [];
          const maxCols = Math.max(6, ...rows.map((r) => r.length));
          const minRows = Math.max(12, rows.length);
          const grid: string[][] = [];
          for (let r = 0; r < minRows; r++) {
            const srcRow = rows[r] || [];
            grid.push(
              Array.from({ length: maxCols }, (_, c) =>
                srcRow[c] !== undefined && srcRow[c] !== null ? String(srcRow[c]) : ''
              )
            );
          }
          parsed[name] = grid;
        }
        setSheets(parsed);
        setSheetNames(names);
        setActiveSheet(names[0]);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item, ext]);

  const grid = sheets[activeSheet] || [['']];
  const colCount = grid[0]?.length || 1;
  const activeValue = grid[selectedCell.r]?.[selectedCell.c] ?? '';

  const updateCell = (r: number, c: number, val: string) => {
    setSheets((prev) => {
      const current = prev[activeSheet] || [];
      const next = current.map((row, rIdx) =>
        rIdx === r ? row.map((cell, cIdx) => (cIdx === c ? val : cell)) : row
      );
      return { ...prev, [activeSheet]: next };
    });
  };

  const addRow = () => {
    setSheets((prev) => ({
      ...prev,
      [activeSheet]: [...(prev[activeSheet] || []), Array(colCount).fill('')],
    }));
  };

  const addColumn = () => {
    setSheets((prev) => ({
      ...prev,
      [activeSheet]: (prev[activeSheet] || []).map((row) => [...row, '']),
    }));
  };

  const addSheet = () => {
    let idx = sheetNames.length + 1;
    let name = `Sheet${idx}`;
    while (sheetNames.includes(name)) {
      idx++;
      name = `Sheet${idx}`;
    }
    setSheetNames((prev) => [...prev, name]);
    setSheets((prev) => ({
      ...prev,
      [name]: Array.from({ length: 12 }, () => Array(6).fill('')),
    }));
    setActiveSheet(name);
    setSelectedCell({ r: 0, c: 0 });
  };

  const handleSave = async (overrideFormat?: 'xlsx' | 'ods' | 'csv') => {
    setSaving(true);
    try {
      const wb = XLSX.utils.book_new();
      for (const name of sheetNames) {
        const ws = XLSX.utils.aoa_to_sheet(sheets[name] || [['']]);
        XLSX.utils.book_append_sheet(wb, ws, name);
      }

      const targetExt = overrideFormat || ext;
      const targetPath = overrideFormat
        ? item.path.replace(/\.[^.]+$/, '') + `.${overrideFormat}`
        : item.path;

      if (targetExt === 'csv' || targetExt === 'tsv') {
        const ws = wb.Sheets[activeSheet] || wb.Sheets[sheetNames[0]];
        const text = XLSX.utils.sheet_to_csv(ws, { FS: targetExt === 'tsv' ? '\t' : ',' });
        await api.saveTextContent(item.storageProviderId, item.accountId, targetPath, text);
      } else {
        const bookType: XLSX.BookType =
          targetExt === 'ods' ? 'ods' : targetExt === 'xlsb' ? 'xlsb' : 'xlsx';
        const finalPath =
          targetExt === 'xls' && !overrideFormat
            ? item.path.replace(/\.xls$/i, '.xlsx')
            : targetPath;
        const out = XLSX.write(wb, { type: 'array', bookType }) as ArrayBuffer;
        await saveFileBinaryBytes(item, new Uint8Array(out), finalPath);
      }

      onNotify(`Saved spreadsheet "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save spreadsheet.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-500" />
        Loading {ext.toUpperCase()} workbook...
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-6 text-sm text-rose-500">{error}</div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-white dark:bg-[#0f1626]">
      {/* Toolbar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Table2 className="w-4 h-4 text-emerald-500 mr-1" />
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Row
          </button>
          <button
            type="button"
            onClick={addColumn}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Column
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {ext !== 'csv' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave('csv')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Export .CSV
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : `Save .${ext.toUpperCase()}`}
          </button>
        </div>
      </div>

      {/* Formula / Cell Bar */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192b] flex items-center gap-2 text-xs">
        <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 w-12 text-center bg-slate-100 dark:bg-slate-800 py-1 rounded">
          {colIndexToLetter(selectedCell.c)}
          {selectedCell.r + 1}
        </span>
        <input
          type="text"
          aria-label="Active spreadsheet cell input"
          value={activeValue}
          onChange={(e) => updateCell(selectedCell.r, selectedCell.c, e.target.value)}
          placeholder="Enter cell value..."
          className="flex-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
        />
      </div>

      {/* Grid */}
      <div className="flex-1 min-h-0 overflow-auto">
        <table className="border-collapse text-xs tabular-nums min-w-full">
          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#172033]">
            <tr>
              <th className="w-10 px-2 py-1.5 border border-slate-200 dark:border-slate-800 text-slate-400 font-mono">
                #
              </th>
              {Array.from({ length: colCount }, (_, c) => (
                <th
                  key={c}
                  className="min-w-[110px] px-2 py-1.5 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-mono font-semibold"
                >
                  {colIndexToLetter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, r) => (
              <tr key={r}>
                <td className="px-2 py-1 border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] text-center font-mono text-slate-400 select-none">
                  {r + 1}
                </td>
                {row.map((val, c) => {
                  const isSelected = selectedCell.r === r && selectedCell.c === c;
                  return (
                    <td
                      key={c}
                      onClick={() => setSelectedCell({ r, c })}
                      className={`p-0 border border-slate-200 dark:border-slate-800 ${
                        isSelected ? 'ring-2 ring-inset ring-emerald-500' : ''
                      }`}
                    >
                      <input
                        type="text"
                        aria-label={`Cell ${colIndexToLetter(c)}${r + 1}`}
                        value={val}
                        onFocus={() => setSelectedCell({ r, c })}
                        onChange={(e) => updateCell(r, c, e.target.value)}
                        className="w-full px-2 py-1.5 bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Sheet Tabs Footer */}
      <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex items-center gap-1.5 overflow-x-auto">
        {sheetNames.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => {
              setActiveSheet(name);
              setSelectedCell({ r: 0, c: 0 });
            }}
            className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
              name === activeSheet
                ? 'bg-emerald-600 text-white'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            {name}
          </button>
        ))}
        <button
          type="button"
          onClick={addSheet}
          aria-label="Add worksheet"
          className="px-2 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" /> Sheet
        </button>
      </div>
    </div>
  );
};

/* ==================== 3. Presentation Editor (.pptx, .ppt, .pptm, .odp, .ppsx, .potx) ==================== */

export const PresentationStudioEditor: React.FC<EditorCommonProps> = ({
  item,
  onSaved,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || 'pptx').toLowerCase();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slides, setSlides] = useState<EditableSlide[]>([
    { index: 1, title: 'Slide 1', bullets: [''] },
  ]);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadFileAsUint8Array(item)
      .then(async (bytes) => {
        if (cancelled) return;
        if (bytes.byteLength === 0) {
          setSlides([{ index: 1, title: 'Title Slide', bullets: ['Subtitle or key point'] }]);
          return;
        }
        if (ext === 'odp') {
          const parsed = await parseOdpBytes(bytes);
          if (!cancelled) setSlides(parsed);
        } else if (ext === 'ppt') {
          const decoded = new TextDecoder('latin1').decode(bytes);
          const lines = decoded
            .replace(/[^\x20-\x7E\n]/g, ' ')
            .split(/\s{4,}/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 4)
            .slice(0, 20);
          if (!cancelled) {
            setSlides([
              {
                index: 1,
                title: lines[0] || item.name,
                bullets: lines.slice(1),
              },
            ]);
          }
        } else {
          const parsed = await parsePptxBytes(bytes);
          if (!cancelled) setSlides(parsed);
        }
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : 'Unable to parse presentation.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item, ext]);

  const activeSlide = slides[activeIdx] || slides[0];

  const updateSlide = (patch: Partial<EditableSlide>) => {
    setSlides((prev) => prev.map((s, i) => (i === activeIdx ? { ...s, ...patch } : s)));
  };

  const addSlide = () => {
    const nextIdx = slides.length;
    setSlides((prev) => [
      ...prev,
      { index: nextIdx + 1, title: `Slide ${nextIdx + 1}`, bullets: ['Add key point'] },
    ]);
    setActiveIdx(nextIdx);
  };

  const deleteActiveSlide = () => {
    if (slides.length <= 1) return;
    setSlides((prev) =>
      prev.filter((_, i) => i !== activeIdx).map((s, idx) => ({ ...s, index: idx + 1 }))
    );
    setActiveIdx((i) => Math.max(0, i - 1));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const targetExt = ext === 'odp' ? 'odp' : 'pptx';
      const targetPath =
        ext === 'ppt' ? item.path.replace(/\.ppt$/i, '.pptx') : item.path;
      const bytes =
        targetExt === 'odp' ? await buildOdpBytes(slides) : await buildPptxBytes(slides);
      await saveFileBinaryBytes(item, bytes, targetPath);
      onNotify(`Saved presentation "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save presentation.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
        Loading slides...
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-6 text-sm text-rose-500">{error}</div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-white dark:bg-[#0f1626]">
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <Presentation className="w-4 h-4 text-amber-500" />
          <span className="font-semibold">
            Slide {activeIdx + 1} of {slides.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={addSlide}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Slide
          </button>
          <button
            type="button"
            disabled={slides.length <= 1}
            onClick={deleteActiveSlide}
            aria-label="Delete current slide"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-500 hover:bg-rose-500/10 disabled:opacity-35 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : `Save .${ext === 'odp' ? 'ODP' : 'PPTX'}`}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
        {/* Slide Filmstrip */}
        <aside className="sm:w-52 border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-slate-800 p-2.5 flex sm:flex-col gap-2 overflow-auto bg-slate-50/70 dark:bg-[#0c1220]">
          {slides.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`shrink-0 w-36 sm:w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                idx === activeIdx
                  ? 'border-amber-500 bg-amber-500/10 text-slate-900 dark:text-white'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131b2e] text-slate-600 dark:text-slate-300'
              }`}
            >
              <div className="text-[10px] font-mono text-slate-400">Slide {idx + 1}</div>
              <div className="text-xs font-semibold truncate mt-0.5">{s.title || 'Untitled'}</div>
            </button>
          ))}
        </aside>

        {/* Live Slide Preview + Editor */}
        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 space-y-5 bg-slate-100/70 dark:bg-[#090e1a]">
          <div className="aspect-[16/9] max-w-2xl mx-auto rounded-2xl bg-gradient-to-br from-slate-900 via-[#152038] to-slate-900 text-white p-6 sm:p-8 shadow-xl border border-slate-700/60 flex flex-col justify-center">
            <h3 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {activeSlide.title || 'Untitled Slide'}
            </h3>
            <ul className="mt-4 space-y-2 text-xs sm:text-sm text-slate-200 list-disc pl-5">
              {activeSlide.bullets.filter(Boolean).map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>

          <div className="max-w-2xl mx-auto rounded-2xl bg-white dark:bg-[#131b2e] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Slide Title
              </label>
              <input
                type="text"
                aria-label="Slide title"
                value={activeSlide.title}
                onChange={(e) => updateSlide({ title: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Slide Points (one bullet per line)
              </label>
              <textarea
                aria-label="Slide bullet points"
                rows={5}
                value={activeSlide.bullets.join('\n')}
                onChange={(e) => updateSlide({ bullets: e.target.value.split('\n') })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
