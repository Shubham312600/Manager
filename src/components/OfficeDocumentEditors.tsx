import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  exportSpreadsheetWorkbook,
  parseSpreadsheetBytes,
} from '../lib/spreadsheetWorkbook';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpZA,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  FileText,
  Heading2,
  Info,
  List,
  Loader2,
  Play,
  Plus,
  Presentation,
  Quote,
  Redo2,
  Save,
  Search,
  Table2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  clearEditorDraft,
  loadEditorDraft,
  saveEditorDraft,
} from '../lib/fileCapabilityRegistry';
import { loadFileAsUint8Array, uint8ArrayToBase64 } from '../lib/fileMediaLoader';
import { MobileSafeTextarea } from './MobileSafeTextarea';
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
import { UniversalSmartSaveModal } from './UniversalSmartSaveModal';

interface EditorCommonProps {
  item: StorageItem;
  onSaved?: () => void;
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
  onDiscardClose?: () => void;
  beforeCloseGuardRef?: React.MutableRefObject<(() => boolean) | null>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

/* ==================== Spreadsheet Formula Evaluator ==================== */

function colLetterToIndex(letters: string): number {
  let idx = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function colIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

function parseCellRef(ref: string): { r: number; c: number } | null {
  const m = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const c = colLetterToIndex(m[1]);
  const r = Number(m[2]) - 1;
  if (r < 0 || c < 0) return null;
  return { r, c };
}

function evalSimpleArithmetic(expr: string): number {
  const tokens = expr.match(/\d+(?:\.\d+)?|[+\-*/()]/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '')) {
    throw new Error('Invalid expression');
  }
  let pos = 0;
  let depth = 0;
  const MAX_DEPTH = 64;

  const parseExpr = (): number => {
    if (++depth > MAX_DEPTH) throw new Error('Expression too deep');
    try {
      let val = parseTerm();
      while (pos < tokens.length && (tokens[pos] === '+' || tokens[pos] === '-')) {
        const op = tokens[pos++];
        const rhs = parseTerm();
        val = op === '+' ? val + rhs : val - rhs;
      }
      return val;
    } finally {
      depth--;
    }
  };

  const parseTerm = (): number => {
    let val = parseFactor();
    while (pos < tokens.length && (tokens[pos] === '*' || tokens[pos] === '/')) {
      const op = tokens[pos++];
      const rhs = parseFactor();
      if (op === '/') {
        if (rhs === 0) throw new Error('#DIV/0!');
        val /= rhs;
      } else {
        val *= rhs;
      }
    }
    return val;
  };

  const parseFactor = (): number => {
    if (++depth > MAX_DEPTH) throw new Error('Expression too deep');
    try {
      if (tokens[pos] === '+') {
        pos++;
        return parseFactor();
      }
      if (tokens[pos] === '-') {
        pos++;
        return -parseFactor();
      }
      if (tokens[pos] === '(') {
        pos++;
        const val = parseExpr();
        if (tokens[pos] !== ')') throw new Error('Unclosed parenthesis');
        pos++;
        return val;
      }
      const tok = tokens[pos++];
      if (!tok) throw new Error('Unexpected end');
      const num = Number(tok);
      if (!Number.isFinite(num)) throw new Error('Invalid number');
      return num;
    } finally {
      depth--;
    }
  };

  const result = parseExpr();
  if (pos !== tokens.length) throw new Error('Trailing tokens');
  return result;
}

export function evaluateSpreadsheetCell(
  grid: string[][],
  r: number,
  c: number,
  visited: Set<string> = new Set()
): string {
  const raw = grid[r]?.[c] ?? '';
  if (!raw.startsWith('=')) return raw;
  const key = `${r}:${c}`;
  if (visited.has(key)) return '#CYCLE!';
  const nextVisited = new Set(visited);
  nextVisited.add(key);

  const getNumericCell = (rr: number, cc: number): number => {
    const valStr = evaluateSpreadsheetCell(grid, rr, cc, nextVisited);
    if (valStr === '#CYCLE!' || valStr === '#DIV/0!' || valStr === '#ERR') {
      throw new Error(valStr);
    }
    const num = Number(valStr);
    return Number.isFinite(num) ? num : 0;
  };

  const collectRangeValues = (argsStr: string): number[] => {
    const vals: number[] = [];
    for (const part of argsStr.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      if (trimmed.includes(':')) {
        const [startStr, endStr] = trimmed.split(':');
        const start = parseCellRef(startStr);
        const end = parseCellRef(endStr);
        if (!start || !end) continue;
        const rMin = Math.min(start.r, end.r);
        const rMax = Math.max(start.r, end.r);
        const cMin = Math.min(start.c, end.c);
        const cMax = Math.max(start.c, end.c);
        const MAX_RANGE_CELLS = 5000;
        if ((rMax - rMin + 1) * (cMax - cMin + 1) > MAX_RANGE_CELLS) {
          throw new Error('#ERR');
        }
        for (let rr = rMin; rr <= rMax; rr++) {
          for (let cc = cMin; cc <= cMax; cc++) {
            const rawCell = evaluateSpreadsheetCell(grid, rr, cc, nextVisited).trim();
            if (rawCell === '#CYCLE!' || rawCell === '#DIV/0!') {
              throw new Error(rawCell);
            }
            if (rawCell !== '') {
              const num = Number(rawCell);
              if (Number.isFinite(num)) vals.push(num);
            }
          }
        }
      } else {
        const ref = parseCellRef(trimmed);
        if (ref) {
          const rawCell = evaluateSpreadsheetCell(grid, ref.r, ref.c, nextVisited).trim();
          if (rawCell === '#CYCLE!' || rawCell === '#DIV/0!') {
            throw new Error(rawCell);
          }
          if (rawCell !== '') {
            const num = Number(rawCell);
            if (Number.isFinite(num)) vals.push(num);
          }
        } else {
          const num = Number(trimmed);
          if (Number.isFinite(num)) vals.push(num);
        }
      }
    }
    return vals;
  };

  try {
    let expr = raw.slice(1).trim();
    // Resolve aggregate functions SUM, AVERAGE, MIN, MAX, COUNT
    expr = expr.replace(
      /\b(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\s*\(([^)]*)\)/gi,
      (_match, fn: string, args: string) => {
        const values = collectRangeValues(args);
        const upperFn = fn.toUpperCase();
        if (upperFn === 'SUM') return String(values.reduce((a, b) => a + b, 0));
        if (upperFn === 'AVERAGE' || upperFn === 'AVG') {
          return values.length > 0
            ? String(values.reduce((a, b) => a + b, 0) / values.length)
            : '0';
        }
        if (upperFn === 'MIN') return values.length > 0 ? String(Math.min(...values)) : '0';
        if (upperFn === 'MAX') return values.length > 0 ? String(Math.max(...values)) : '0';
        if (upperFn === 'COUNT') return String(values.length);
        return '0';
      }
    );

    // Resolve single cell references (e.g. A1, B12)
    expr = expr.replace(/\b([A-Za-z]+)(\d+)\b/g, (_match, col: string, row: string) => {
      const ref = parseCellRef(`${col}${row}`);
      if (!ref) return '0';
      return String(getNumericCell(ref.r, ref.c));
    });

    const computed = evalSimpleArithmetic(expr);
    if (!Number.isFinite(computed)) return '#ERR';
    return Number.isInteger(computed) ? String(computed) : String(Number(computed.toFixed(4)));
  } catch (err) {
    if (err instanceof Error && (err.message === '#DIV/0!' || err.message === '#CYCLE!')) {
      return err.message;
    }
    return '#ERR';
  }
}

/* ==================== 1. Document & E-Book Editor (.docx, .doc, .odt, .rtf, .epub) ==================== */

export const DocumentStudioEditor: React.FC<EditorCommonProps> = ({
  item,
  onSaved,
  onGoToFile,
  onOpenTrash,
  onDiscardClose,
  beforeCloseGuardRef,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);

  const [docText, setDocText] = useState('');
  const [originalDocText, setOriginalDocText] = useState('');
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [previewMode, setPreviewMode] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [draftNotice, setDraftNotice] = useState<{ content: string; savedAt: number } | null>(null);

  // EPUB state
  const [chapters, setChapters] = useState<EpubChapter[]>([]);
  const [originalChaptersJson, setOriginalChaptersJson] = useState('');
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [epubSourceMode, setEpubSourceMode] = useState(false);

  // Smart Save state
  const [smartSaveTarget, setSmartSaveTarget] = useState<'primary' | 'rtf' | null>(null);
  const [unsavedPromptOpen, setUnsavedPromptOpen] = useState(false);
  const lastUndoRef = useRef(0);
  const docTextRef = useRef(docText);
  docTextRef.current = docText;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDraftNotice(null);
    setUndoStack([]);
    setRedoStack([]);
    loadFileAsUint8Array(item)
      .then(async (bytes) => {
        if (cancelled) return;
        setRawBytes(bytes);

        let loadedText = '';
        if (ext === 'docx') {
          if (bytes.byteLength > 0) {
            const paragraphs = await parseDocxBytes(bytes);
            loadedText = paragraphs.join('\n\n');
          }
        } else if (ext === 'odt') {
          if (bytes.byteLength > 0) {
            const paragraphs = await parseOdtBytes(bytes);
            loadedText = paragraphs.join('\n\n');
          }
        } else if (ext === 'rtf') {
          const rawStr = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          loadedText = parseRtfToText(rawStr);
        } else if (ext === 'epub') {
          const chs = await parseEpubBytes(bytes);
          if (!cancelled) {
            setChapters(chs);
            setOriginalChaptersJson(JSON.stringify(chs));
            setActiveChapterIdx(0);
          }
          return;
        } else if (ext === 'doc') {
          const decoded = new TextDecoder('latin1').decode(bytes);
          loadedText = decoded
            .replace(/[^\x20-\x7E\r\n\t]/g, ' ')
            .replace(/ {3,}/g, '\n')
            .trim();
        } else {
          loadedText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        }

        if (!cancelled) {
          setDocText(loadedText);
          setOriginalDocText(loadedText);
          const draft = loadEditorDraft(`${item.storageProviderId}:${item.path}`);
          if (draft && draft.content !== loadedText) {
            setDraftNotice({ content: draft.content, savedAt: draft.updatedAt });
          }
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

  const isDirty =
    ext === 'epub' ? JSON.stringify(chapters) !== originalChaptersJson : docText !== originalDocText;

  useEffect(() => {
    if (ext === 'epub' || !isDirty) return;
    const t = window.setTimeout(() => {
      saveEditorDraft(`${item.storageProviderId}:${item.path}`, docText);
    }, 650);
    return () => window.clearTimeout(t);
  }, [ext, isDirty, item.storageProviderId, item.path, docText]);

  useEffect(() => {
    if (!beforeCloseGuardRef) return;
    beforeCloseGuardRef.current = () => {
      if (isDirty) {
        setUnsavedPromptOpen(true);
        return false;
      }
      return true;
    };
    return () => {
      beforeCloseGuardRef.current = null;
    };
  }, [beforeCloseGuardRef, isDirty]);

  const updateDocText = (next: string, immediateSnapshot = false) => {
    const prevText = docTextRef.current;
    if (next === prevText && !immediateSnapshot) return;
    const now = Date.now();
    if (immediateSnapshot || now - lastUndoRef.current > 350) {
      setUndoStack((prev) => [...prev.slice(-40), prevText]);
      lastUndoRef.current = now;
    }
    setRedoStack([]);
    docTextRef.current = next;
    setDocText(next);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, docText]);
    setDocText(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, docText]);
    setDocText(next);
  };

  const insertSnippet = (prefix: string) => {
    const next = docText ? `${docText}\n\n${prefix}` : prefix;
    updateDocText(next, true);
  };

  const handleReplaceAll = () => {
    if (!findQuery) return;
    const parts = docText.split(findQuery);
    const count = parts.length - 1;
    if (count > 0) {
      updateDocText(parts.join(replaceQuery), true);
      onNotify(`Replaced ${count} match(es)`, 'info');
    } else {
      onNotify(`No matches found for "${findQuery}"`, 'info');
    }
  };

  const wordCount = useMemo(() => {
    const trimmed = docText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [docText]);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-400 bg-[#080614]">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
        Opening {ext.toUpperCase()} document...
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-[#080614]">
        <div className="max-w-md rounded-2xl border border-rose-500/30 bg-rose-950/25 p-5 text-center space-y-2">
          <AlertTriangle className="w-7 h-7 text-rose-400 mx-auto" />
          <div className="text-sm font-semibold text-white">Could not open document</div>
          <p className="text-xs text-slate-300">{error}</p>
        </div>
      </div>
    );
  }

  // EPUB Reader & Chapter Editor
  if (ext === 'epub') {
    const activeChapter = chapters[activeChapterIdx];
    return (
      <div className="h-full flex flex-col bg-[#080614] text-slate-100">
        <div className="px-4 py-2.5 border-b border-indigo-400/20 bg-[#110e26] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <BookOpen className="w-4 h-4 text-indigo-400" />
            <span className="font-semibold">{chapters.length} chapters</span>
            {isDirty && <span className="text-amber-300 font-semibold">● Unsaved</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEpubSourceMode((v) => !v)}
              className="min-h-[36px] px-3 py-1.5 rounded-xl border border-indigo-400/25 bg-[#1a1638] text-xs font-medium text-slate-200 hover:bg-[#25204d] cursor-pointer"
            >
              {epubSourceMode ? 'Reader View' : 'Edit Chapter XHTML'}
            </button>
            <button
              type="button"
              onClick={() => setSmartSaveTarget('primary')}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Smart Save EPUB
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
          <aside className="sm:w-56 border-b sm:border-b-0 sm:border-r border-indigo-400/15 overflow-auto p-2 space-y-1 max-h-40 sm:max-h-none bg-[#0d0a1f]">
            {chapters.map((ch, idx) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setActiveChapterIdx(idx)}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium truncate cursor-pointer ${
                  idx === activeChapterIdx
                    ? 'bg-[#2a2159] text-white border border-[#7c5cff]/50'
                    : 'text-slate-300 hover:bg-[#1a1638]'
                }`}
              >
                {idx + 1}. {ch.title}
              </button>
            ))}
          </aside>

          <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6">
            {!activeChapter ? (
              <p className="text-sm text-slate-400">
                No readable XHTML chapters found in this EPUB.
              </p>
            ) : epubSourceMode ? (
              <MobileSafeTextarea
                key={activeChapter.id}
                aria-label="EPUB chapter XHTML editor"
                value={activeChapter.html}
                onValueChange={(nextVal) => {
                  setChapters((prev) =>
                    prev.map((c, i) => (i === activeChapterIdx ? { ...c, html: nextVal } : c))
                  );
                }}
                spellCheck={false}
                className="w-full h-full min-h-[380px] font-mono text-xs p-3 rounded-xl border border-indigo-400/25 bg-[#0c0a1f] text-slate-100 focus:outline-none"
              />
            ) : (
              <iframe
                title={activeChapter.title}
                sandbox=""
                srcDoc={activeChapter.html}
                className="w-full h-full min-h-[420px] rounded-xl border border-indigo-400/20 bg-white"
              />
            )}
          </div>
        </div>

        <UniversalSmartSaveModal
          open={smartSaveTarget !== null}
          item={item}
          preparePayload={async () => {
            if (!rawBytes) throw new Error('Missing EPUB archive buffer.');
            const updated = await updateEpubChapterBytes(rawBytes, chapters);
            return { base64: uint8ArrayToBase64(updated), formatLabel: 'EPUB E-Book' };
          }}
          onClose={() => setSmartSaveTarget(null)}
          onGoToFile={onGoToFile}
          onOpenTrash={onOpenTrash}
          onSaved={(res) => {
            if (res.mode === 'replace_with_trash') {
              setOriginalChaptersJson(JSON.stringify(chapters));
            }
            onSaved?.();
            onNotify(
              res.mode === 'replace_with_trash'
                ? `Replaced EPUB "${item.name}" — original in Trash`
                : `Saved EPUB copy "${res.savedPath.split('/').pop()}"`,
              'success'
            );
          }}
        />

        {unsavedPromptOpen && (
          <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100">
              <h3 className="text-base font-bold text-white">Unsaved EPUB Edits</h3>
              <p className="text-xs text-slate-300">
                Save your chapter edits via Smart Save before leaving &ldquo;{item.name}&rdquo;.
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setUnsavedPromptOpen(false)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1f1b42] text-xs font-semibold cursor-pointer"
                >
                  Keep Editing
                </button>
                {onDiscardClose && (
                  <button
                    type="button"
                    onClick={() => {
                      setUnsavedPromptOpen(false);
                      onDiscardClose();
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    Discard &amp; Close
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUnsavedPromptOpen(false);
                    setSmartSaveTarget('primary');
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-xs font-bold text-white cursor-pointer"
                >
                  Smart Save
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // DOCX / ODT / RTF / DOC Editor
  const isLegacyDoc = ext === 'doc';
  const effectiveExt = smartSaveTarget === 'rtf' ? 'rtf' : isLegacyDoc ? 'docx' : ext || 'docx';
  const allowReplace = smartSaveTarget !== 'rtf' && !isLegacyDoc;

  return (
    <div className="h-full flex flex-col bg-[#080614] text-slate-100">
      <div className="px-3 py-2 border-b border-indigo-400/20 bg-[#110e26] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-slate-300 flex-wrap">
          <FileText className="w-4 h-4 text-indigo-400" />
          <span className="font-semibold uppercase">{ext || 'DOC'}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{wordCount} words</span>
          {isDirty && <span className="text-amber-300 font-semibold">· ● Unsaved</span>}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            aria-label="Undo document edit"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            aria-label="Redo document edit"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setFindOpen((f) => !f)}
            className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-xl text-xs cursor-pointer ${
              findOpen ? 'bg-[#6c47ff] text-white' : 'bg-[#1a1638] hover:bg-[#25204d] text-slate-200'
            }`}
          >
            <Search className="w-3.5 h-3.5" /> Find
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('# Heading')}
            title="Insert Heading"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-slate-200 cursor-pointer"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('• List item')}
            title="Insert Bullet Item"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-slate-200 cursor-pointer"
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('> Quoted note')}
            title="Insert Quote"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-slate-200 cursor-pointer"
          >
            <Quote className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPreviewMode((v) => !v)}
            className="min-h-[34px] px-2.5 rounded-xl border border-indigo-400/25 bg-[#1a1638] text-xs font-medium text-slate-200 hover:bg-[#25204d] cursor-pointer"
          >
            {previewMode ? 'Edit' : 'Preview'}
          </button>
          <button
            type="button"
            onClick={() => setSmartSaveTarget('rtf')}
            className="min-h-[34px] px-2.5 rounded-xl border border-indigo-400/25 bg-[#1a1638] text-xs font-medium text-slate-200 hover:bg-[#25204d] cursor-pointer"
          >
            Export .RTF
          </button>
          <button
            type="button"
            onClick={() => setSmartSaveTarget('primary')}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {isLegacyDoc ? 'Convert & Save .DOCX' : 'Smart Save'}
          </button>
        </div>
      </div>

      {isLegacyDoc && (
        <div className="px-3.5 py-2 bg-amber-950/40 border-b border-amber-500/25 text-xs text-amber-200 flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            Legacy binary .DOC text extracted for editing. Saving creates a clean .DOCX copy so your
            original .DOC remains untouched.
          </span>
        </div>
      )}

      {draftNotice && (
        <div className="px-3.5 py-2 bg-indigo-950/60 border-b border-indigo-400/25 text-xs text-indigo-100 flex items-center justify-between gap-2">
          <span>
            Unsaved draft from {new Date(draftNotice.savedAt).toLocaleTimeString()} is available.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                updateDocText(draftNotice.content, true);
                setDraftNotice(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-[#6c47ff] text-white font-semibold cursor-pointer"
            >
              Restore
            </button>
            <button
              type="button"
              onClick={() => {
                clearEditorDraft(`${item.storageProviderId}:${item.path}`);
                setDraftNotice(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-[#1a1638] text-slate-300 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {findOpen && (
        <div className="px-3 py-2 border-b border-indigo-400/15 bg-[#0d0a1f] flex flex-wrap items-center gap-2 text-xs">
          <input
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            placeholder="Find text..."
            className="px-2.5 py-1.5 rounded-xl bg-[#15122e] border border-indigo-400/25 text-white"
          />
          <input
            type="text"
            value={replaceQuery}
            onChange={(e) => setReplaceQuery(e.target.value)}
            placeholder="Replace with..."
            className="px-2.5 py-1.5 rounded-xl bg-[#15122e] border border-indigo-400/25 text-white"
          />
          <button
            type="button"
            onClick={handleReplaceAll}
            className="min-h-[34px] px-3 py-1 rounded-xl bg-[#6c47ff] text-white font-semibold cursor-pointer"
          >
            Replace All
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 bg-[#080614]">
        <div className="max-w-3xl mx-auto min-h-full flex flex-col bg-[#120f26] border border-indigo-400/20 rounded-2xl shadow-lg p-5 sm:p-8">
          {previewMode ? (
            <article className="space-y-4 text-sm leading-7 text-slate-100">
              {docText.split(/\n{2,}/).map((para, idx) => (
                <p
                  key={idx}
                  className={idx === 0 ? 'text-xl font-display font-bold text-white' : 'whitespace-pre-wrap'}
                >
                  {para || '\u00A0'}
                </p>
              ))}
            </article>
          ) : (
            <MobileSafeTextarea
              key={`${item.storageProviderId}:${item.path}`}
              aria-label="Document body editor"
              value={docText}
              onValueChange={(nextVal) => updateDocText(nextVal)}
              placeholder="Write or edit your document paragraphs (separate paragraphs with a blank line)..."
              className="flex-1 w-full min-h-[420px] bg-transparent text-sm leading-7 text-slate-100 focus:outline-none resize-none"
            />
          )}
        </div>
      </div>

      <UniversalSmartSaveModal
        open={smartSaveTarget !== null}
        item={item}
        defaultOutputExtension={effectiveExt}
        allowReplaceOriginal={allowReplace}
        replaceDisabledReason={
          isLegacyDoc
            ? 'Legacy .DOC files are converted to .DOCX copies so your original binary document stays intact.'
            : 'Exporting to .RTF creates a new copy so your original document stays intact.'
        }
        conversionWarning={
          ext === 'docx' || ext === 'odt'
            ? 'Paragraph text edits are saved cleanly; complex tracked changes or embedded macros are not modified.'
            : undefined
        }
        preparePayload={async () => {
          const paragraphs = docText.split(/\n{2,}/);
          if (effectiveExt === 'docx') {
            const bytes = await buildDocxBytes(paragraphs, ext === 'docx' ? rawBytes : null);
            return {
              base64: uint8ArrayToBase64(bytes),
              outputExtension: 'docx',
              formatLabel: 'Word Document (.docx)',
            };
          }
          if (effectiveExt === 'odt') {
            const bytes = await buildOdtBytes(paragraphs, ext === 'odt' ? rawBytes : null);
            return {
              base64: uint8ArrayToBase64(bytes),
              outputExtension: 'odt',
              formatLabel: 'OpenDocument Text (.odt)',
            };
          }
          if (effectiveExt === 'rtf') {
            return {
              content: buildRtfFromText(docText),
              outputExtension: 'rtf',
              formatLabel: 'Rich Text (.rtf)',
            };
          }
          return { content: docText, outputExtension: effectiveExt, formatLabel: 'Text Document' };
        }}
        onClose={() => setSmartSaveTarget(null)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          clearEditorDraft(`${item.storageProviderId}:${item.path}`);
          if (res.mode === 'replace_with_trash') {
            setOriginalDocText(docText);
          }
          onSaved?.();
          onNotify(
            res.mode === 'replace_with_trash'
              ? `Replaced "${item.name}" — original moved to Trash`
              : `Saved "${res.savedPath.split('/').pop()}"`,
            'success'
          );
        }}
      />

      {unsavedPromptOpen && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100">
            <h3 className="text-base font-bold text-white">Unsaved Document Edits</h3>
            <p className="text-xs text-slate-300">
              Save your changes via Smart Save before leaving &ldquo;{item.name}&rdquo;.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnsavedPromptOpen(false)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1f1b42] text-xs font-semibold cursor-pointer"
              >
                Keep Editing
              </button>
              {onDiscardClose && (
                <button
                  type="button"
                  onClick={() => {
                    clearEditorDraft(`${item.storageProviderId}:${item.path}`);
                    setUnsavedPromptOpen(false);
                    onDiscardClose();
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-xs font-semibold text-white cursor-pointer"
                >
                  Discard &amp; Close
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setUnsavedPromptOpen(false);
                  setSmartSaveTarget('primary');
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-xs font-bold text-white cursor-pointer"
              >
                Smart Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== 2. Spreadsheet Editor (.xlsx, .xls, .xlsm, .ods, .csv, .tsv, .xltx, .xlsb) ==================== */

export const SpreadsheetStudioEditor: React.FC<EditorCommonProps> = ({
  item,
  onSaved,
  onGoToFile,
  onOpenTrash,
  onDiscardClose,
  beforeCloseGuardRef,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || 'xlsx').toLowerCase();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sheets, setSheets] = useState<Record<string, string[][]>>({ Sheet1: [['']] });
  const [originalSheetsJson, setOriginalSheetsJson] = useState('');
  const [sheetNames, setSheetNames] = useState<string[]>(['Sheet1']);
  const [activeSheet, setActiveSheet] = useState('Sheet1');
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [undoStack, setUndoStack] = useState<Record<string, string[][]>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<string, string[][]>[]>([]);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [smartSaveFormat, setSmartSaveFormat] = useState<'primary' | 'csv' | null>(null);
  const [unsavedPromptOpen, setUnsavedPromptOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUndoStack([]);
    setRedoStack([]);
    loadFileAsUint8Array(item)
      .then(async (bytes) => {
        if (cancelled) return;
        const parsedWorkbook = await parseSpreadsheetBytes(bytes, ext);
        if (cancelled) return;
        setSheets(parsedWorkbook.sheets);
        setOriginalSheetsJson(JSON.stringify(parsedWorkbook.sheets));
        setSheetNames(parsedWorkbook.sheetNames);
        setActiveSheet(parsedWorkbook.sheetNames[0]);
        if (parsedWorkbook.truncatedWarning) {
          onNotify(parsedWorkbook.truncatedWarning, 'info');
        }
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

  const isDirty = useMemo(
    () => originalSheetsJson !== '' && JSON.stringify(sheets) !== originalSheetsJson,
    [sheets, originalSheetsJson]
  );

  useEffect(() => {
    if (!beforeCloseGuardRef) return;
    beforeCloseGuardRef.current = () => {
      if (isDirty) {
        setUnsavedPromptOpen(true);
        return false;
      }
      return true;
    };
    return () => {
      beforeCloseGuardRef.current = null;
    };
  }, [beforeCloseGuardRef, isDirty]);

  const grid = sheets[activeSheet] || [['']];
  const colCount = grid[0]?.length || 1;
  const activeValue = grid[selectedCell.r]?.[selectedCell.c] ?? '';
  const activeEvaluated = activeValue.startsWith('=')
    ? evaluateSpreadsheetCell(grid, selectedCell.r, selectedCell.c)
    : null;

  const commitSheets = (updater: (prev: Record<string, string[][]>) => Record<string, string[][]>) => {
    setUndoStack((prev) => [...prev.slice(-25), sheets]);
    setRedoStack([]);
    setSheets(updater);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    const prevNames = Object.keys(prev);
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, sheets]);
    setSheets(prev);
    setSheetNames(prevNames);
    if (!prev[activeSheet] && prevNames[0]) {
      setActiveSheet(prevNames[0]);
      setSelectedCell({ r: 0, c: 0 });
    }
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    const nextNames = Object.keys(next);
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, sheets]);
    setSheets(next);
    setSheetNames(nextNames);
    if (!next[activeSheet] && nextNames[0]) {
      setActiveSheet(nextNames[0]);
      setSelectedCell({ r: 0, c: 0 });
    }
  };

  const updateCell = (r: number, c: number, val: string) => {
    commitSheets((prev) => {
      const current = prev[activeSheet] || [];
      const next = current.map((row, rIdx) =>
        rIdx === r ? row.map((cell, cIdx) => (cIdx === c ? val : cell)) : row
      );
      return { ...prev, [activeSheet]: next };
    });
  };

  const addRow = () => {
    commitSheets((prev) => ({
      ...prev,
      [activeSheet]: [...(prev[activeSheet] || []), Array(colCount).fill('')],
    }));
  };

  const deleteSelectedRow = () => {
    if (grid.length <= 1) return;
    commitSheets((prev) => ({
      ...prev,
      [activeSheet]: (prev[activeSheet] || []).filter((_, idx) => idx !== selectedCell.r),
    }));
    setSelectedCell((s) => ({ ...s, r: Math.max(0, s.r - 1) }));
  };

  const addColumn = () => {
    commitSheets((prev) => ({
      ...prev,
      [activeSheet]: (prev[activeSheet] || []).map((row) => [...row, '']),
    }));
  };

  const deleteSelectedColumn = () => {
    if (colCount <= 1) return;
    commitSheets((prev) => ({
      ...prev,
      [activeSheet]: (prev[activeSheet] || []).map((row) =>
        row.filter((_, idx) => idx !== selectedCell.c)
      ),
    }));
    setSelectedCell((s) => ({ ...s, c: Math.max(0, s.c - 1) }));
  };

  const sortSelectedColumn = (asc: boolean) => {
    const col = selectedCell.c;
    commitSheets((prev) => {
      const current = prev[activeSheet] || [];
      if (current.length <= 2) return prev;
      const [header, ...body] = current;
      const nonEmpty = body.filter((r) => r.some((cell) => cell.trim() !== ''));
      const empty = body.filter((r) => !r.some((cell) => cell.trim() !== ''));
      nonEmpty.sort((a, b) => {
        const av = (a[col] ?? '').trim();
        const bv = (b[col] ?? '').trim();
        const an = Number(av);
        const bn = Number(bv);
        if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
          return asc ? an - bn : bn - an;
        }
        return asc ? av.localeCompare(bv) : bv.localeCompare(av);
      });
      return { ...prev, [activeSheet]: [header, ...nonEmpty, ...empty] };
    });
    onNotify(
      `Sorted column ${colIndexToLetter(col)} (${asc ? 'A→Z' : 'Z→A'}) keeping row 1 as header`,
      'info'
    );
  };

  const handleFindReplaceAll = () => {
    if (!findQuery) return;
    const current = sheets[activeSheet] || [];
    let count = 0;
    const nextGrid = current.map((row) =>
      row.map((cell) => {
        if (cell.includes(findQuery)) {
          const parts = cell.split(findQuery);
          count += parts.length - 1;
          return parts.join(replaceQuery);
        }
        return cell;
      })
    );
    if (count > 0) {
      commitSheets((prev) => ({ ...prev, [activeSheet]: nextGrid }));
    }
    onNotify(
      count > 0 ? `Replaced ${count} occurrence(s) in ${activeSheet}` : `No matches for "${findQuery}"`,
      'info'
    );
  };

  const addSheet = () => {
    let idx = sheetNames.length + 1;
    let name = `Sheet${idx}`;
    while (sheetNames.includes(name)) {
      idx++;
      name = `Sheet${idx}`;
    }
    setSheetNames((prev) => [...prev, name]);
    commitSheets((prev) => ({
      ...prev,
      [name]: Array.from({ length: 12 }, () => Array(6).fill('')),
    }));
    setActiveSheet(name);
    setSelectedCell({ r: 0, c: 0 });
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-400 bg-[#080614]">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
        Loading {ext.toUpperCase()} workbook...
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-6 text-sm text-rose-400 bg-[#080614]">
        {error}
      </div>
    );
  }

  const isLegacyXls = ext === 'xls' || ext === 'xlsb' || ext === 'ods';
  const targetExt = smartSaveFormat === 'csv' ? 'csv' : isLegacyXls ? 'xlsx' : ext;
  const allowReplace = smartSaveFormat !== 'csv' && !isLegacyXls;

  return (
    <div className="h-full flex flex-col bg-[#080614] text-slate-100">
      {/* Toolbar */}
      <div className="px-3 py-2 border-b border-indigo-400/20 bg-[#110e26] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Table2 className="w-4 h-4 text-emerald-400 mr-0.5" />
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            aria-label="Undo spreadsheet edit"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            aria-label="Redo spreadsheet edit"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={addRow}
            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Row
          </button>
          <button
            type="button"
            onClick={deleteSelectedRow}
            disabled={grid.length <= 1}
            className="min-h-[34px] inline-flex items-center gap-1 px-2 rounded-xl bg-[#1a1638] hover:bg-rose-950/60 text-rose-300 text-xs disabled:opacity-35 cursor-pointer"
            title="Delete selected row"
          >
            <Trash2 className="w-3 h-3" /> Row
          </button>
          <button
            type="button"
            onClick={addColumn}
            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Col
          </button>
          <button
            type="button"
            onClick={deleteSelectedColumn}
            disabled={colCount <= 1}
            className="min-h-[34px] inline-flex items-center gap-1 px-2 rounded-xl bg-[#1a1638] hover:bg-rose-950/60 text-rose-300 text-xs disabled:opacity-35 cursor-pointer"
            title="Delete selected column"
          >
            <Trash2 className="w-3 h-3" /> Col
          </button>
          <button
            type="button"
            onClick={() => sortSelectedColumn(true)}
            title="Sort selected column ascending"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-slate-200 cursor-pointer"
          >
            <ArrowDownAZ className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => sortSelectedColumn(false)}
            title="Sort selected column descending"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-slate-200 cursor-pointer"
          >
            <ArrowUpZA className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setFindOpen((f) => !f)}
            className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-xl text-xs cursor-pointer ${
              findOpen ? 'bg-[#6c47ff] text-white' : 'bg-[#1a1638] hover:bg-[#25204d]'
            }`}
          >
            <Search className="w-3.5 h-3.5" /> Find
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {isDirty && <span className="text-[11px] font-semibold text-amber-300 mr-1">● Unsaved</span>}
          {ext !== 'csv' && (
            <button
              type="button"
              onClick={() => setSmartSaveFormat('csv')}
              className="min-h-[34px] px-2.5 rounded-xl border border-indigo-400/25 bg-[#1a1638] text-xs font-medium text-slate-200 hover:bg-[#25204d] cursor-pointer"
            >
              Export .CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => setSmartSaveFormat('primary')}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {isLegacyXls ? 'Convert & Save .XLSX' : 'Smart Save'}
          </button>
        </div>
      </div>

      {/* Find & Replace Bar */}
      {findOpen && (
        <div className="px-3 py-2 border-b border-indigo-400/15 bg-[#0d0a1f] flex flex-wrap items-center gap-2 text-xs">
          <input
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            placeholder="Find in active sheet..."
            className="px-2.5 py-1.5 rounded-xl bg-[#15122e] border border-indigo-400/25 text-white"
          />
          <input
            type="text"
            value={replaceQuery}
            onChange={(e) => setReplaceQuery(e.target.value)}
            placeholder="Replace with..."
            className="px-2.5 py-1.5 rounded-xl bg-[#15122e] border border-indigo-400/25 text-white"
          />
          <button
            type="button"
            onClick={handleFindReplaceAll}
            className="min-h-[34px] px-3 py-1 rounded-xl bg-[#6c47ff] text-white font-semibold cursor-pointer"
          >
            Replace All
          </button>
        </div>
      )}

      {/* Formula / Cell Bar */}
      <div className="px-3 py-1.5 border-b border-indigo-400/15 bg-[#0e0b20] flex items-center gap-2 text-xs">
        <span className="font-mono font-bold text-emerald-400 w-12 text-center bg-[#1a1638] py-1 rounded-lg">
          {colIndexToLetter(selectedCell.c)}
          {selectedCell.r + 1}
        </span>
        <input
          type="text"
          aria-label="Active spreadsheet cell input"
          value={activeValue}
          onChange={(e) => updateCell(selectedCell.r, selectedCell.c, e.target.value)}
          placeholder="Value or formula (e.g. =SUM(A1:A5), =AVERAGE(B1:B4), =A1*2)..."
          className="flex-1 px-2.5 py-1.5 rounded-xl border border-indigo-400/25 bg-[#080614] text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 font-mono"
        />
        {activeEvaluated !== null && (
          <span className="px-2 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/30 font-mono text-emerald-300 shrink-0">
            = {activeEvaluated}
          </span>
        )}
      </div>

      {/* Grid */}
      <div className="flex-1 min-h-0 overflow-auto bg-[#0a0818]">
        <table className="border-collapse text-xs tabular-nums min-w-full">
          <thead className="sticky top-0 z-10 bg-[#14102d]">
            <tr>
              <th className="w-10 px-2 py-1.5 border border-indigo-400/15 text-slate-400 font-mono">
                #
              </th>
              {Array.from({ length: colCount }, (_, c) => (
                <th
                  key={c}
                  className="min-w-[110px] px-2 py-1.5 border border-indigo-400/15 text-slate-300 font-mono font-semibold"
                >
                  {colIndexToLetter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, r) => (
              <tr key={r}>
                <td className="px-2 py-1 border border-indigo-400/15 bg-[#110e26] text-center font-mono text-slate-400 select-none">
                  {r + 1}
                </td>
                {row.map((val, c) => {
                  const isSelected = selectedCell.r === r && selectedCell.c === c;
                  const displayVal =
                    !isSelected && val.startsWith('=')
                      ? evaluateSpreadsheetCell(grid, r, c)
                      : val;
                  return (
                    <td
                      key={c}
                      onClick={() => setSelectedCell({ r, c })}
                      className={`p-0 border border-indigo-400/15 ${
                        isSelected ? 'ring-2 ring-inset ring-[#7c5cff] bg-[#1b163a]' : ''
                      }`}
                    >
                      <input
                        type="text"
                        aria-label={`Cell ${colIndexToLetter(c)}${r + 1}`}
                        value={displayVal}
                        onFocus={() => setSelectedCell({ r, c })}
                        onChange={(e) => updateCell(r, c, e.target.value)}
                        className={`w-full px-2 py-1.5 bg-transparent focus:outline-none ${
                          !isSelected && val.startsWith('=')
                            ? 'text-emerald-300 font-mono'
                            : 'text-slate-100'
                        }`}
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
      <div className="px-3 py-1.5 border-t border-indigo-400/20 bg-[#110e26] flex items-center gap-1.5 overflow-x-auto">
        {sheetNames.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => {
              setActiveSheet(name);
              setSelectedCell({ r: 0, c: 0 });
            }}
            className={`px-3 py-1 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer ${
              name === activeSheet
                ? 'bg-[#6c47ff] text-white'
                : 'bg-[#1a1638] text-slate-300 border border-indigo-400/20'
            }`}
          >
            {name}
          </button>
        ))}
        <button
          type="button"
          onClick={addSheet}
          aria-label="Add worksheet"
          className="px-2.5 py-1 rounded-xl text-xs font-medium text-slate-300 hover:bg-[#1a1638] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" /> Sheet
        </button>
      </div>

      <UniversalSmartSaveModal
        open={smartSaveFormat !== null}
        item={item}
        defaultOutputExtension={targetExt}
        allowReplaceOriginal={allowReplace}
        replaceDisabledReason={
          isLegacyXls
            ? 'Legacy .XLS files save as clean .XLSX copies so your original workbook stays intact.'
            : 'Exporting to .CSV saves a new copy of the active sheet.'
        }
        conversionWarning={
          targetExt === 'csv' || targetExt === 'tsv'
            ? sheetNames.length > 1
              ? `CSV/TSV exports only the active sheet ("${activeSheet}") with evaluated values — additional tabs and formulas are not stored in CSV.`
              : 'CSV/TSV stores plain cell values; formulas are saved as their computed text.'
            : undefined
        }
        preparePayload={async () => {
          const result = await exportSpreadsheetWorkbook({
            sheets,
            sheetNames,
            activeSheet,
            targetExt,
            evaluateCell: evaluateSpreadsheetCell,
          });
          if (result.textContent !== undefined) {
            return {
              content: result.textContent,
              outputExtension: result.outputExtension,
              formatLabel: result.formatLabel,
            };
          }
          return {
            base64: uint8ArrayToBase64(result.bytes ?? new Uint8Array()),
            outputExtension: result.outputExtension,
            formatLabel: result.formatLabel,
          };
        }}
        onClose={() => setSmartSaveFormat(null)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          if (res.mode === 'replace_with_trash') {
            setOriginalSheetsJson(JSON.stringify(sheets));
          }
          onSaved?.();
          onNotify(
            res.mode === 'replace_with_trash'
              ? `Replaced "${item.name}" — original safely moved to Trash`
              : `Saved spreadsheet "${res.savedPath.split('/').pop()}"`,
            'success'
          );
        }}
      />

      {unsavedPromptOpen && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100">
            <h3 className="text-base font-bold text-white">Unsaved Spreadsheet Changes</h3>
            <p className="text-xs text-slate-300">
              Save your edits via Smart Save before closing &ldquo;{item.name}&rdquo;.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnsavedPromptOpen(false)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1f1b42] text-xs font-semibold cursor-pointer"
              >
                Keep Editing
              </button>
              {onDiscardClose && (
                <button
                  type="button"
                  onClick={() => {
                    setUnsavedPromptOpen(false);
                    onDiscardClose();
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-xs font-semibold text-white cursor-pointer"
                >
                  Discard &amp; Close
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setUnsavedPromptOpen(false);
                  setSmartSaveFormat('primary');
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-xs font-bold text-white cursor-pointer"
              >
                Smart Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== 3. Presentation Editor (.pptx, .ppt, .pptm, .odp, .ppsx, .potx) ==================== */

interface SlideWithNotes extends EditableSlide {
  notes?: string;
}

export const PresentationStudioEditor: React.FC<EditorCommonProps> = ({
  item,
  onSaved,
  onGoToFile,
  onOpenTrash,
  onDiscardClose,
  beforeCloseGuardRef,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || 'pptx').toLowerCase();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [slides, setSlides] = useState<SlideWithNotes[]>([
    { index: 1, title: 'Slide 1', bullets: [''], notes: '' },
  ]);
  const [originalSlidesJson, setOriginalSlidesJson] = useState('');
  const [undoStack, setUndoStack] = useState<SlideWithNotes[][]>([]);
  const [redoStack, setRedoStack] = useState<SlideWithNotes[][]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [smartSaveOpen, setSmartSaveOpen] = useState(false);
  const [unsavedPromptOpen, setUnsavedPromptOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUndoStack([]);
    setRedoStack([]);
    loadFileAsUint8Array(item)
      .then(async (bytes) => {
        if (cancelled) return;
        let parsed: SlideWithNotes[] = [];
        if (bytes.byteLength === 0) {
          parsed = [{ index: 1, title: 'Title Slide', bullets: ['Subtitle or key point'], notes: '' }];
        } else if (ext === 'odp') {
          parsed = (await parseOdpBytes(bytes)).map((s) => ({ ...s, notes: '' }));
        } else if (ext === 'ppt') {
          const decoded = new TextDecoder('latin1').decode(bytes);
          const lines = decoded
            .replace(/[^\x20-\x7E\n]/g, ' ')
            .split(/\s{4,}/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 4)
            .slice(0, 20);
          parsed = [
            {
              index: 1,
              title: lines[0] || item.name,
              bullets: lines.slice(1),
              notes: '',
            },
          ];
        } else {
          parsed = (await parsePptxBytes(bytes)).map((s) => ({ ...s, notes: '' }));
        }
        const safeSlides =
          parsed.length > 0
            ? parsed
            : [{ index: 1, title: 'Slide 1', bullets: [''], notes: '' }];
        if (!cancelled) {
          setSlides(safeSlides);
          setOriginalSlidesJson(JSON.stringify(safeSlides));
          setActiveIdx(0);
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

  const isDirty = useMemo(
    () => originalSlidesJson !== '' && JSON.stringify(slides) !== originalSlidesJson,
    [slides, originalSlidesJson]
  );

  useEffect(() => {
    if (!beforeCloseGuardRef) return;
    beforeCloseGuardRef.current = () => {
      if (isDirty) {
        setUnsavedPromptOpen(true);
        return false;
      }
      return true;
    };
    return () => {
      beforeCloseGuardRef.current = null;
    };
  }, [beforeCloseGuardRef, isDirty]);

  useEffect(() => {
    if (!slideshowOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSlideshowOpen(false);
      else if (e.key === 'ArrowRight' || e.key === ' ') {
        setActiveIdx((i) => Math.min(slides.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setActiveIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slideshowOpen, slides.length]);

  const safeActiveIdx = Math.min(Math.max(0, activeIdx), Math.max(0, slides.length - 1));
  const activeSlide = slides[safeActiveIdx] || { index: 1, title: 'Slide 1', bullets: [''], notes: '' };

  const commitSlides = (next: SlideWithNotes[]) => {
    setUndoStack((prev) => [...prev.slice(-25), slides]);
    setRedoStack([]);
    setSlides(next.map((s, idx) => ({ ...s, index: idx + 1 })));
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, slides]);
    setSlides(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, slides]);
    setSlides(next);
  };

  const updateSlide = (patch: Partial<SlideWithNotes>) => {
    commitSlides(slides.map((s, i) => (i === safeActiveIdx ? { ...s, ...patch } : s)));
  };

  const addSlide = () => {
    const next = [
      ...slides,
      { index: slides.length + 1, title: `Slide ${slides.length + 1}`, bullets: ['Add key point'], notes: '' },
    ];
    commitSlides(next);
    setActiveIdx(next.length - 1);
  };

  const duplicateSlide = () => {
    const copy: SlideWithNotes = {
      ...activeSlide,
      title: `${activeSlide.title} (Copy)`,
      bullets: [...activeSlide.bullets],
    };
    const next = [...slides.slice(0, safeActiveIdx + 1), copy, ...slides.slice(safeActiveIdx + 1)];
    commitSlides(next);
    setActiveIdx(safeActiveIdx + 1);
  };

  const moveSlide = (dir: -1 | 1) => {
    const target = safeActiveIdx + dir;
    if (target < 0 || target >= slides.length) return;
    const next = [...slides];
    [next[safeActiveIdx], next[target]] = [next[target], next[safeActiveIdx]];
    commitSlides(next);
    setActiveIdx(target);
  };

  const deleteActiveSlide = () => {
    if (slides.length <= 1) return;
    const next = slides.filter((_, i) => i !== safeActiveIdx);
    commitSlides(next);
    setActiveIdx(Math.max(0, safeActiveIdx - 1));
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-400 bg-[#080614]">
        <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
        Loading slides...
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center p-6 text-sm text-rose-400 bg-[#080614]">
        {error}
      </div>
    );
  }

  const isLegacyPpt = ext === 'ppt';
  const targetExt = ext === 'odp' ? 'odp' : 'pptx';

  return (
    <div className="h-full flex flex-col bg-[#080614] text-slate-100">
      <div className="px-3 py-2 border-b border-indigo-400/20 bg-[#110e26] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Presentation className="w-4 h-4 text-amber-400" />
          <span className="font-semibold">
            Slide {safeActiveIdx + 1} of {slides.length}
          </span>
          {isDirty && <span className="text-amber-300 font-semibold">· ● Unsaved</span>}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            aria-label="Undo slide edit"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            aria-label="Redo slide edit"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={addSlide}
            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Slide
          </button>
          <button
            type="button"
            onClick={duplicateSlide}
            title="Duplicate slide"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] cursor-pointer"
          >
            <CopyPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={safeActiveIdx <= 0}
            onClick={() => moveSlide(-1)}
            title="Move slide up"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={safeActiveIdx >= slides.length - 1}
            onClick={() => moveSlide(1)}
            title="Move slide down"
            className="min-h-[34px] px-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={slides.length <= 1}
            onClick={deleteActiveSlide}
            aria-label="Delete current slide"
            className="min-h-[34px] px-2 rounded-xl bg-rose-950/50 text-rose-300 hover:bg-rose-900/60 disabled:opacity-35 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSlideshowOpen(true)}
            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-xl bg-emerald-600/80 hover:bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" /> Present
          </button>
          <button
            type="button"
            onClick={() => setSmartSaveOpen(true)}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Smart Save
          </button>
        </div>
      </div>

      <div className="px-3.5 py-1.5 bg-[#0e0b20] border-b border-indigo-400/15 text-[11px] text-slate-400 flex items-center gap-1.5">
        <Info className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
        <span>
          Edits slide titles, bullets, and ordering. Complex transitions, animations, or embedded
          macros are not rebuilt when saving.
        </span>
      </div>

      <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
        <aside className="sm:w-52 border-b sm:border-b-0 sm:border-r border-indigo-400/15 p-2.5 flex sm:flex-col gap-2 overflow-auto bg-[#0c091c]">
          {slides.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`shrink-0 w-36 sm:w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                idx === safeActiveIdx
                  ? 'border-[#7c5cff] bg-[#2a2159] text-white'
                  : 'border-indigo-400/15 bg-[#13102b] text-slate-300'
              }`}
            >
              <div className="text-[10px] font-mono text-slate-400">Slide {idx + 1}</div>
              <div className="text-xs font-semibold truncate mt-0.5">{s.title || 'Untitled'}</div>
            </button>
          ))}
        </aside>

        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 space-y-5 bg-[#080614]">
          <div className="aspect-[16/9] max-w-2xl mx-auto rounded-2xl bg-gradient-to-br from-[#13102b] via-[#1c1642] to-[#0d0a1f] text-white p-6 sm:p-8 shadow-xl border border-indigo-400/25 flex flex-col justify-center">
            <h3 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {activeSlide.title || 'Untitled Slide'}
            </h3>
            <ul className="mt-4 space-y-2 text-xs sm:text-sm text-slate-200 list-disc pl-5">
              {activeSlide.bullets.filter(Boolean).map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>

          <div className="max-w-2xl mx-auto rounded-2xl bg-[#13102b] border border-indigo-400/20 p-4 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Slide Title</label>
              <input
                type="text"
                aria-label="Slide title"
                value={activeSlide.title}
                onChange={(e) => updateSlide({ title: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-indigo-400/25 bg-[#090716] text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Slide Points (one bullet per line)
              </label>
              <MobileSafeTextarea
                key={`${item.path}-slide-${safeActiveIdx}-bullets`}
                aria-label="Slide bullet points"
                rows={4}
                value={activeSlide.bullets.join('\n')}
                onValueChange={(nextVal) => updateSlide({ bullets: nextVal.split('\n') })}
                className="w-full px-3 py-2 rounded-xl border border-indigo-400/25 bg-[#090716] text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Speaker Notes
              </label>
              <MobileSafeTextarea
                key={`${item.path}-slide-${safeActiveIdx}-notes`}
                aria-label="Speaker notes"
                rows={2}
                value={activeSlide.notes || ''}
                onValueChange={(nextVal) => updateSlide({ notes: nextVal })}
                placeholder="Optional presenter cues for slideshow mode..."
                className="w-full px-3 py-2 rounded-xl border border-indigo-400/25 bg-[#090716] text-xs text-slate-200"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Fullscreen Slideshow Preview */}
      {slideshowOpen && (
        <div className="fixed inset-0 z-70 bg-[#05040d] flex flex-col justify-between p-6 text-white">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-mono">
              {item.name} · Slide {safeActiveIdx + 1} / {slides.length}
            </span>
            <button
              type="button"
              onClick={() => setSlideshowOpen(false)}
              className="p-2 rounded-xl bg-[#1a1638] hover:bg-[#25204d] text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="max-w-4xl w-full mx-auto rounded-3xl bg-gradient-to-br from-[#161233] to-[#0c091e] border border-indigo-400/25 p-8 sm:p-12 shadow-2xl space-y-6">
            <h2 className="font-display text-2xl sm:text-4xl font-bold">{activeSlide.title}</h2>
            <ul className="space-y-3 text-base sm:text-xl text-slate-200 list-disc pl-6">
              {activeSlide.bullets.filter(Boolean).map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
            {activeSlide.notes && (
              <div className="pt-4 border-t border-indigo-400/15 text-xs text-slate-400">
                Notes: {activeSlide.notes}
              </div>
            )}
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              disabled={safeActiveIdx <= 0}
              onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
              className="min-h-[42px] px-4 rounded-xl bg-[#1a1638] disabled:opacity-35 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" /> Previous
            </button>
            <button
              type="button"
              disabled={safeActiveIdx >= slides.length - 1}
              onClick={() => setActiveIdx((i) => Math.min(slides.length - 1, i + 1))}
              className="min-h-[42px] px-4 rounded-xl bg-[#6c47ff] disabled:opacity-35 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
            >
              Next <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <UniversalSmartSaveModal
        open={smartSaveOpen}
        item={item}
        defaultOutputExtension={targetExt}
        allowReplaceOriginal={!isLegacyPpt}
        replaceDisabledReason="Legacy .PPT files save as clean .PPTX copies so your original deck remains intact."
        conversionWarning="Saving rebuilds clean slides from your titles and bullets; embedded animations, charts, or macros are not preserved."
        preparePayload={async () => {
          const bytes =
            targetExt === 'odp' ? await buildOdpBytes(slides) : await buildPptxBytes(slides);
          return {
            base64: uint8ArrayToBase64(bytes),
            outputExtension: targetExt,
            formatLabel: `${targetExt.toUpperCase()} Presentation`,
          };
        }}
        onClose={() => setSmartSaveOpen(false)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          if (res.mode === 'replace_with_trash') {
            setOriginalSlidesJson(JSON.stringify(slides));
          }
          onSaved?.();
          onNotify(
            res.mode === 'replace_with_trash'
              ? `Replaced "${item.name}" — original moved to Trash`
              : `Saved presentation "${res.savedPath.split('/').pop()}"`,
            'success'
          );
        }}
      />

      {unsavedPromptOpen && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100">
            <h3 className="text-base font-bold text-white">Unsaved Presentation Edits</h3>
            <p className="text-xs text-slate-300">
              Save your slide edits via Smart Save before leaving &ldquo;{item.name}&rdquo;.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnsavedPromptOpen(false)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1f1b42] text-xs font-semibold cursor-pointer"
              >
                Keep Editing
              </button>
              {onDiscardClose && (
                <button
                  type="button"
                  onClick={() => {
                    setUnsavedPromptOpen(false);
                    onDiscardClose();
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-xs font-semibold text-white cursor-pointer"
                >
                  Discard &amp; Close
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setUnsavedPromptOpen(false);
                  setSmartSaveOpen(true);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-xs font-bold text-white cursor-pointer"
              >
                Smart Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
