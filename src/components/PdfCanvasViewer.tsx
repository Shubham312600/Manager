import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  FileOutput,
  FilePlus2,
  Info,
  KeyRound,
  Loader2,
  Maximize2,
  Redo2,
  RotateCw,
  Save,
  Search,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  loadFileAsUint8Array,
  openItemWithExternalApp,
  uint8ArrayToBase64,
} from '../lib/fileMediaLoader';
import type { StorageItem } from '../types/fileManager';
import { UniversalSmartSaveModal } from './UniversalSmartSaveModal';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfCanvasViewerProps {
  item: StorageItem;
  onSaved?: () => void;
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
  beforeCloseGuardRef?: React.MutableRefObject<(() => boolean) | null>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  item,
  onSaved,
  onGoToFile,
  onOpenTrash,
  beforeCloseGuardRef,
  onNotify,
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [undoStack, setUndoStack] = useState<Uint8Array[]>([]);
  const [redoStack, setRedoStack] = useState<Uint8Array[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.0);
  const [fitMode, setFitMode] = useState<'width' | 'page'>('width');
  const [containerTick, setContainerTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');
  const [passwordSubmitNonce, setPasswordSubmitNonce] = useState(0);

  // In-PDF Search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<Array<{ page: number; count: number }>>([]);

  // Edit / Annotate panel state (powered by pdf-lib, buffered in memory until Smart Save!)
  const [editPanelOpen, setEditPanelOpen] = useState(false);
  const [applyingEdit, setApplyingEdit] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteX, setNoteX] = useState(50);
  const [noteY, setNoteY] = useState(720);
  const [noteSize, setNoteSize] = useState(14);
  const [metaTitle, setMetaTitle] = useState('');
  const [metaAuthor, setMetaAuthor] = useState('');
  const [formFields, setFormFields] = useState<Array<{ name: string; value: string }>>([]);

  // Smart Save modals
  const [smartSaveOpen, setSmartSaveOpen] = useState(false);
  const [extractPageSaveOpen, setExtractPageSaveOpen] = useState(false);
  const [unsavedConfirmOpen, setUnsavedConfirmOpen] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Initial load from storage
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNeedsPassword(false);
    setPdfDoc(null);
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(false);
    setSearchHits([]);

    loadFileAsUint8Array(item)
      .then((bytes) => {
        if (cancelled) return;
        setPdfBytes(bytes);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load PDF bytes.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [item]);

  // Parse working pdfBytes into pdf.js & pdf-lib metadata
  useEffect(() => {
    if (!pdfBytes) return;
    let cancelled = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let activeDoc: pdfjsLib.PDFDocumentProxy | null = null;

    setLoading(true);
    setError(null);

    const loadDoc = async () => {
      try {
        const libDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        if (!cancelled) {
          setMetaTitle(libDoc.getTitle() || '');
          setMetaAuthor(libDoc.getAuthor() || '');
          try {
            const form = libDoc.getForm();
            const fields = form.getFields().map((f) => {
              const name = f.getName();
              let val = '';
              try {
                val = form.getTextField(name).getText() || '';
              } catch {
                // Non-text form field
              }
              return { name, value: val };
            });
            setFormFields(fields);
          } catch {
            setFormFields([]);
          }
        }
      } catch {
        // Proceed with pdf.js viewer even if pdf-lib metadata extraction fails
      }

      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      const loadingTask = pdfjsLib.getDocument({
        data: copy,
        password: pdfPassword || undefined,
      });
      activeTask = loadingTask;
      const doc = await loadingTask.promise;
      if (cancelled) {
        void doc.cleanup();
        return;
      }
      activeDoc = doc;
      setNeedsPassword(false);
      setPdfDoc(doc);
      setNumPages(doc.numPages);
      setPageNum((prev) => Math.min(Math.max(1, prev), doc.numPages));
    };

    loadDoc()
      .catch((err) => {
        if (cancelled) return;
        const errName = (err as { name?: string })?.name || '';
        const errMsg = err instanceof Error ? err.message : 'Unable to render this PDF document.';
        if (errName === 'PasswordException' || /password/i.test(errMsg)) {
          setNeedsPassword(true);
          setError(null);
        } else {
          setError(errMsg);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (activeDoc) void activeDoc.cleanup();
      if (activeTask) void activeTask.destroy();
    };
  }, [pdfBytes, passwordSubmitNonce]);

  // Re-render when container resizes
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timeoutId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (timeoutId) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => setContainerTick((t) => t + 1), 120);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (timeoutId) window.clearTimeout(timeoutId);
    };
  }, []);

  // Register unsaved close guard
  useEffect(() => {
    if (!beforeCloseGuardRef) return;
    beforeCloseGuardRef.current = () => {
      if (isDirty) {
        setUnsavedConfirmOpen(true);
        return false;
      }
      return true;
    };
    return () => {
      beforeCloseGuardRef.current = null;
    };
  }, [beforeCloseGuardRef, isDirty]);

  // Render active page to canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const safePage = Math.min(Math.max(1, pageNum), pdfDoc.numPages);
    setRendering(true);
    pdfDoc
      .getPage(safePage)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const containerWidth = containerRef.current
          ? Math.max(260, containerRef.current.clientWidth - 32)
          : 640;
        const containerHeight = containerRef.current
          ? Math.max(320, containerRef.current.clientHeight - 32)
          : 760;
        const baseViewport = page.getViewport({ scale: 1 });
        const widthScale = containerWidth / baseViewport.width;
        const heightScale = containerHeight / baseViewport.height;
        const fitScale =
          fitMode === 'page'
            ? Math.min(2.2, Math.min(widthScale, heightScale))
            : Math.min(2.2, widthScale);
        const effectiveScale = Math.max(0.25, fitScale * scale);
        const viewport = page.getViewport({ scale: effectiveScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        });
        return renderTask.promise;
      })
      .catch((err) => {
        if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
          setError(err instanceof Error ? err.message : 'Failed to render PDF page.');
        }
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore cancel errors
        }
      }
    };
  }, [pdfDoc, pageNum, scale, fitMode, containerTick]);

  // Apply mutation to in-memory buffer (NEVER overwrites disk until Smart Save!)
  const stagePdfMutation = async (
    mutator: (doc: PDFDocument) => Promise<void> | void,
    statusMsg: string
  ) => {
    if (!pdfBytes) return;
    setApplyingEdit(true);
    try {
      const libDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      await mutator(libDoc);
      const updated = await libDoc.save();
      setUndoStack((prev) => [...prev.slice(-15), pdfBytes]);
      setRedoStack([]);
      setPdfBytes(updated);
      setIsDirty(true);
      onNotify(`${statusMsg} — click Smart Save to persist`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to edit PDF.', 'error');
    } finally {
      setApplyingEdit(false);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0 || !pdfBytes) return;
    const prevBytes = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, pdfBytes]);
    setPdfBytes(prevBytes);
    setIsDirty(undoStack.length > 1);
  };

  const handleRedo = () => {
    if (redoStack.length === 0 || !pdfBytes) return;
    const nextBytes = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, pdfBytes]);
    setPdfBytes(nextBytes);
    setIsDirty(true);
  };

  const handleSearchPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfDoc || !searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    setSearching(true);
    try {
      const q = searchQuery.trim().toLowerCase();
      const hits: Array<{ page: number; count: number }> = [];
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const textContent = await page.getTextContent();
        const combined = textContent.items
          .map((it) => ('str' in it ? it.str : ''))
          .join(' ')
          .toLowerCase();
        const count = combined.split(q).length - 1;
        if (count > 0) hits.push({ page: i, count });
      }
      setSearchHits(hits);
      if (hits.length > 0) {
        setPageNum(hits[0].page);
        onNotify(
          `Found ${hits.reduce((a, b) => a + b.count, 0)} match(es) across ${hits.length} page(s)`,
          'info'
        );
      } else {
        onNotify(`No matches found for "${searchQuery.trim()}"`, 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PDF search failed.', 'error');
    } finally {
      setSearching(false);
    }
  };

  const moveCurrentPage = async (direction: -1 | 1) => {
    if (!pdfBytes || numPages < 2) return;
    const currentIdx = Math.min(Math.max(0, pageNum - 1), numPages - 1);
    const targetIdx = currentIdx + direction;
    if (targetIdx < 0 || targetIdx >= numPages) return;

    await stagePdfMutation(async (doc) => {
      const order = Array.from({ length: doc.getPageCount() }, (_, i) => i);
      const tmp = order[currentIdx];
      order[currentIdx] = order[targetIdx];
      order[targetIdx] = tmp;

      const rebuilt = await PDFDocument.create();
      const copied = await rebuilt.copyPages(doc, order);
      copied.forEach((p) => rebuilt.addPage(p));
      if (metaTitle) rebuilt.setTitle(metaTitle);
      if (metaAuthor) rebuilt.setAuthor(metaAuthor);

      const out = await rebuilt.save();
      // Replace doc pages cleanly by pushing rebuilt bytes directly via outer hook
      setUndoStack((prev) => [...prev.slice(-15), pdfBytes]);
      setRedoStack([]);
      setPdfBytes(out);
      setIsDirty(true);
      setPageNum(targetIdx + 1);
      throw new Error('__REBUILT_OK__');
    }, `Moved page ${pageNum} to position ${targetIdx + 1}`).catch(() => {});
  };

  const handleMovePageSafe = async (direction: -1 | 1) => {
    if (!pdfBytes || numPages < 2) return;
    const currentIdx = Math.min(Math.max(0, pageNum - 1), numPages - 1);
    const targetIdx = currentIdx + direction;
    if (targetIdx < 0 || targetIdx >= numPages) return;
    setApplyingEdit(true);
    try {
      const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const count = src.getPageCount();
      if (targetIdx < 0 || targetIdx >= count) return;
      const order = Array.from({ length: count }, (_, i) => i);
      [order[currentIdx], order[targetIdx]] = [order[targetIdx], order[currentIdx]];
      const rebuilt = await PDFDocument.create();
      const copied = await rebuilt.copyPages(src, order);
      copied.forEach((p) => rebuilt.addPage(p));
      if (metaTitle) rebuilt.setTitle(metaTitle);
      if (metaAuthor) rebuilt.setAuthor(metaAuthor);
      const updated = await rebuilt.save();
      setUndoStack((prev) => [...prev.slice(-15), pdfBytes]);
      setRedoStack([]);
      setPdfBytes(updated);
      setIsDirty(true);
      setPageNum(targetIdx + 1);
      onNotify(`Moved page to #${targetIdx + 1} — click Smart Save to persist`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reorder PDF page.', 'error');
    } finally {
      setApplyingEdit(false);
    }
  };
  void moveCurrentPage;

  const handleOpenExternal = async () => {
    const res = await openItemWithExternalApp(item);
    onNotify(res.message, res.ok ? 'info' : 'error');
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#080614] text-slate-100">
      {/* PDF Controls Bar */}
      <div className="px-3 py-2 bg-[#110e26] border-b border-indigo-400/20 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={pageNum <= 1 || loading}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            aria-label="Previous PDF page"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-2 font-mono tabular-nums">
            Page {numPages > 0 ? pageNum : 0} / {numPages}
          </span>
          <button
            type="button"
            disabled={pageNum >= numPages || loading}
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            aria-label="Next PDF page"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {isDirty && (
            <span className="ml-1 text-[11px] font-semibold text-amber-300">● Unsaved edits</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0 || applyingEdit}
            aria-label="Undo PDF edit"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0 || applyingEdit}
            aria-label="Redo PDF edit"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen((s) => !s)}
            aria-label="Search text in PDF"
            className={`min-h-[36px] inline-flex items-center gap-1 px-2.5 rounded-xl cursor-pointer ${
              searchOpen ? 'bg-[#6c47ff] text-white' : 'bg-[#1a1638] hover:bg-[#25204d]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Search</span>
          </button>
          <button
            type="button"
            onClick={() => setFitMode((m) => (m === 'width' ? 'page' : 'width'))}
            className="min-h-[36px] inline-flex items-center gap-1 px-2.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>{fitMode === 'width' ? 'Fit Width' : 'Fit Page'}</span>
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.2).toFixed(2))))}
            aria-label="Zoom out PDF"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="w-11 text-center font-mono tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(3, Number((s + 0.2).toFixed(2))))}
            aria-label="Zoom in PDF"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-[#1a1638] hover:bg-[#25204d] cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!pdfBytes}
            onClick={() => setEditPanelOpen((v) => !v)}
            className={`min-h-[36px] inline-flex items-center gap-1 px-3 rounded-xl font-semibold cursor-pointer ${
              editPanelOpen
                ? 'bg-emerald-600 text-white'
                : 'bg-[#1a1638] hover:bg-[#25204d] text-slate-200'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            Annotate &amp; Pages
          </button>
          <button
            type="button"
            disabled={!pdfBytes}
            onClick={() => setSmartSaveOpen(true)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white font-bold cursor-pointer disabled:opacity-45"
          >
            <Save className="w-3.5 h-3.5" />
            Smart Save
          </button>
        </div>
      </div>

      {/* In-PDF Search Bar */}
      {searchOpen && (
        <form
          onSubmit={(e) => void handleSearchPdf(e)}
          className="px-3 py-2 bg-[#0d0a1e] border-b border-indigo-400/15 flex flex-wrap items-center gap-2 text-xs"
        >
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search text across PDF pages..."
            className="px-3 py-1.5 rounded-xl bg-[#15122e] border border-indigo-400/25 text-white min-w-[200px]"
          />
          <button
            type="submit"
            disabled={searching || !pdfDoc}
            className="min-h-[34px] px-3 py-1 rounded-xl bg-[#6c47ff] text-white font-semibold cursor-pointer"
          >
            {searching ? 'Searching...' : 'Find'}
          </button>
          {searchHits.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-slate-400">Matches on pages:</span>
              {searchHits.map((hit) => (
                <button
                  key={hit.page}
                  type="button"
                  onClick={() => setPageNum(hit.page)}
                  className={`px-2 py-0.5 rounded-lg font-mono cursor-pointer ${
                    pageNum === hit.page
                      ? 'bg-[#6c47ff] text-white'
                      : 'bg-[#1a1638] text-indigo-200 hover:bg-[#2a2455]'
                  }`}
                >
                  p.{hit.page} ({hit.count})
                </button>
              ))}
            </div>
          )}
        </form>
      )}

      {/* Main Split: Canvas + Optional PDF Editor Sidebar */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div
          ref={containerRef}
          className="flex-1 min-h-0 overflow-auto p-4 flex flex-col items-center justify-start bg-[#080614]"
        >
          {loading ? (
            <div className="my-auto flex flex-col items-center gap-2.5 text-slate-300 text-sm">
              <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
              <span>Loading PDF document...</span>
            </div>
          ) : needsPassword ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPasswordSubmitNonce((n) => n + 1);
              }}
              className="my-auto max-w-sm w-full space-y-3 bg-[#13102b] border border-indigo-400/25 rounded-3xl p-5 text-center"
            >
              <KeyRound className="w-8 h-8 text-amber-400 mx-auto" />
              <div className="text-sm font-bold text-white">Password-Protected PDF</div>
              <p className="text-xs text-slate-400">
                Enter the document password to unlock and view &ldquo;{item.name}&rdquo;.
              </p>
              <input
                type="password"
                value={pdfPassword}
                onChange={(e) => setPdfPassword(e.target.value)}
                placeholder="PDF password"
                className="w-full px-3 py-2 rounded-xl bg-[#090716] border border-indigo-400/25 text-sm text-white"
              />
              <button
                type="submit"
                className="w-full min-h-[42px] rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold cursor-pointer"
              >
                Unlock PDF
              </button>
            </form>
          ) : error ? (
            <div className="my-auto max-w-md text-center space-y-3 bg-[#13102b] border border-indigo-400/25 rounded-3xl p-5">
              <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
              <div className="text-sm font-semibold text-white">Unable to preview PDF inline</div>
              <p className="text-xs text-slate-400">{error}</p>
              <button
                type="button"
                onClick={() => void handleOpenExternal()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6c47ff] text-white text-xs font-semibold cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                Open with Installed PDF App
              </button>
            </div>
          ) : (
            <div className="relative">
              {rendering && (
                <div className="absolute top-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-[11px] text-white inline-flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Rendering...
                </div>
              )}
              <canvas
                ref={canvasRef}
                aria-label={`PDF page ${pageNum} of ${numPages}`}
                className="rounded-xl shadow-2xl bg-white block"
              />
            </div>
          )}
        </div>

        {editPanelOpen && (
          <aside className="lg:w-80 border-t lg:border-t-0 lg:border-l border-indigo-400/20 bg-[#100d24] p-4 space-y-4 overflow-auto text-xs text-slate-200">
            <div className="space-y-1">
              <div className="font-bold text-sm text-white">PDF Annotator &amp; Page Tools</div>
              <div className="flex items-start gap-1.5 rounded-xl bg-[#1a1638] border border-indigo-400/20 p-2 text-[11px] text-slate-300">
                <Info className="w-3.5 h-3.5 text-indigo-300 shrink-0 mt-0.5" />
                <span>
                  Edits are staged safely in memory with Undo/Redo. Original file is untouched until
                  you click <strong>Smart Save</strong>. Supports annotations, forms &amp; page
                  operations (not native paragraph reflow).
                </span>
              </div>
            </div>

            {/* Add Text Annotation */}
            <div className="space-y-2 pb-3 border-b border-indigo-400/15">
              <div className="font-semibold text-slate-200">Stamp Text on Page {pageNum}</div>
              <input
                type="text"
                aria-label="PDF annotation text"
                placeholder="Type annotation or stamp..."
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl bg-[#090716] border border-indigo-400/25 text-white"
              />
              <div className="grid grid-cols-3 gap-2">
                <label>
                  <span className="text-slate-400">X</span>
                  <input
                    type="number"
                    value={noteX}
                    onChange={(e) => setNoteX(Number(e.target.value))}
                    className="w-full mt-0.5 px-2 py-1 rounded-lg bg-[#090716] border border-indigo-400/25 font-mono"
                  />
                </label>
                <label>
                  <span className="text-slate-400">Y</span>
                  <input
                    type="number"
                    value={noteY}
                    onChange={(e) => setNoteY(Number(e.target.value))}
                    className="w-full mt-0.5 px-2 py-1 rounded-lg bg-[#090716] border border-indigo-400/25 font-mono"
                  />
                </label>
                <label>
                  <span className="text-slate-400">Size</span>
                  <input
                    type="number"
                    min={8}
                    max={72}
                    value={noteSize}
                    onChange={(e) => setNoteSize(Number(e.target.value))}
                    className="w-full mt-0.5 px-2 py-1 rounded-lg bg-[#090716] border border-indigo-400/25 font-mono"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={applyingEdit || !noteText.trim()}
                onClick={() =>
                  void stagePdfMutation(async (doc) => {
                    const idx = Math.min(Math.max(0, pageNum - 1), doc.getPageCount() - 1);
                    const page = doc.getPage(idx);
                    const font = await doc.embedFont(StandardFonts.HelveticaBold);
                    page.drawText(noteText.trim(), {
                      x: noteX,
                      y: Math.min(page.getHeight() - 20, Math.max(10, noteY)),
                      size: noteSize,
                      font,
                      color: rgb(0.15, 0.35, 0.85),
                    });
                    setNoteText('');
                  }, `Stamped text onto page ${pageNum}`)
                }
                className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-45 cursor-pointer"
              >
                Apply Text Stamp
              </button>
            </div>

            {/* Page Operations */}
            <div className="space-y-2 pb-3 border-b border-indigo-400/15">
              <div className="font-semibold text-slate-200">Page Operations</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={applyingEdit}
                  onClick={() =>
                    void stagePdfMutation((doc) => {
                      const idx = Math.min(Math.max(0, pageNum - 1), doc.getPageCount() - 1);
                      const p = doc.getPage(idx);
                      p.setRotation(degrees((p.getRotation().angle + 90) % 360));
                    }, `Rotated page ${pageNum} by 90°`)
                  }
                  className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" /> Rotate 90°
                </button>
                <button
                  type="button"
                  disabled={applyingEdit}
                  onClick={() =>
                    void stagePdfMutation((doc) => {
                      doc.addPage([595, 842]);
                    }, 'Added blank A4 page')
                  }
                  className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] cursor-pointer"
                >
                  <FilePlus2 className="w-3.5 h-3.5" /> Add Page
                </button>
                <button
                  type="button"
                  disabled={applyingEdit || pageNum <= 1}
                  onClick={() => void handleMovePageSafe(-1)}
                  className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-40 cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" /> Move Up
                </button>
                <button
                  type="button"
                  disabled={applyingEdit || pageNum >= numPages}
                  onClick={() => void handleMovePageSafe(1)}
                  className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#1a1638] hover:bg-[#25204d] disabled:opacity-40 cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5" /> Move Down
                </button>
                <button
                  type="button"
                  disabled={applyingEdit || !pdfBytes}
                  onClick={() => setExtractPageSaveOpen(true)}
                  className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30 cursor-pointer"
                >
                  <FileOutput className="w-3.5 h-3.5" /> Extract Page
                </button>
                <button
                  type="button"
                  disabled={applyingEdit || numPages <= 1}
                  onClick={() =>
                    void stagePdfMutation((doc) => {
                      if (doc.getPageCount() > 1) {
                        const idx = Math.min(Math.max(0, pageNum - 1), doc.getPageCount() - 1);
                        doc.removePage(idx);
                      }
                    }, `Removed page ${pageNum}`)
                  }
                  className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Page
                </button>
              </div>
            </div>

            {/* PDF Metadata & Form Fields */}
            <div className="space-y-2">
              <div className="font-semibold text-slate-200">Document Properties &amp; Forms</div>
              <input
                type="text"
                placeholder="PDF Title"
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl bg-[#090716] border border-indigo-400/25"
              />
              <input
                type="text"
                placeholder="Author"
                value={metaAuthor}
                onChange={(e) => setMetaAuthor(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl bg-[#090716] border border-indigo-400/25"
              />
              {formFields.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-slate-400">AcroForm Text Fields</div>
                  {formFields.map((field, idx) => (
                    <input
                      key={field.name}
                      type="text"
                      placeholder={field.name}
                      value={field.value}
                      onChange={(e) =>
                        setFormFields((prev) =>
                          prev.map((f, i) => (i === idx ? { ...f, value: e.target.value } : f))
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl bg-[#090716] border border-indigo-400/25"
                    />
                  ))}
                </div>
              )}
              <button
                type="button"
                disabled={applyingEdit}
                onClick={() =>
                  void stagePdfMutation((doc) => {
                    if (metaTitle) doc.setTitle(metaTitle);
                    if (metaAuthor) doc.setAuthor(metaAuthor);
                    if (formFields.length > 0) {
                      const form = doc.getForm();
                      for (const f of formFields) {
                        try {
                          form.getTextField(f.name).setText(f.value);
                        } catch {
                          // Skip non-text field
                        }
                      }
                    }
                  }, 'Applied PDF metadata & form updates')
                }
                className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#25204d] hover:bg-[#312a66] text-white font-semibold cursor-pointer"
              >
                Apply Properties &amp; Forms
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Verified Smart Save Modal for Full Edited PDF */}
      <UniversalSmartSaveModal
        open={smartSaveOpen}
        item={item}
        preparePayload={() => {
          if (!pdfBytes) throw new Error('PDF bytes not loaded yet.');
          return {
            base64: uint8ArrayToBase64(pdfBytes),
            formatLabel: 'PDF Document',
          };
        }}
        onClose={() => setSmartSaveOpen(false)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          if (res.mode === 'replace_with_trash') {
            setIsDirty(false);
          }
          onSaved?.();
          onNotify(
            res.mode === 'replace_with_trash'
              ? `Replaced "${item.name}" — original safely moved to Trash`
              : `Saved PDF copy "${res.savedPath.split('/').pop()}"`,
            'success'
          );
        }}
      />

      {/* Verified Smart Save Copy Modal for Extracted Single Page */}
      <UniversalSmartSaveModal
        open={extractPageSaveOpen}
        item={item}
        allowReplaceOriginal={false}
        replaceDisabledReason="Extracting a single page always creates a new PDF copy so your multi-page original stays intact."
        preparePayload={async () => {
          if (!pdfBytes) throw new Error('PDF not loaded.');
          const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
          const idx = Math.min(Math.max(0, pageNum - 1), src.getPageCount() - 1);
          const single = await PDFDocument.create();
          const [copied] = await single.copyPages(src, [idx]);
          single.addPage(copied);
          const out = await single.save();
          return {
            base64: uint8ArrayToBase64(out),
            outputExtension: 'pdf',
            formatLabel: `Extracted Page ${pageNum}`,
          };
        }}
        onClose={() => setExtractPageSaveOpen(false)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          onSaved?.();
          onNotify(`Extracted page ${pageNum} to "${res.savedPath.split('/').pop()}"`, 'success');
        }}
      />

      {/* Unsaved Edits Guard */}
      {unsavedConfirmOpen && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100 shadow-2xl">
            <h3 className="text-base font-bold text-white">Unsaved PDF Edits</h3>
            <p className="text-xs text-slate-300">
              Your PDF annotations/page edits are staged in memory and have not been saved yet.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnsavedConfirmOpen(false)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1f1b42] text-xs font-semibold text-slate-200 cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setUnsavedConfirmOpen(false);
                  setSmartSaveOpen(true);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-xs font-bold text-white cursor-pointer"
              >
                Smart Save PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
