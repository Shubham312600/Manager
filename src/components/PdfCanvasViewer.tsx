import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  FilePlus2,
  Loader2,
  RotateCw,
  Save,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  loadFileAsUint8Array,
  openItemWithExternalApp,
  saveFileBinaryBytes,
} from '../lib/fileMediaLoader';
import type { StorageItem } from '../types/fileManager';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfCanvasViewerProps {
  item: StorageItem;
  onSaved?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({ item, onSaved, onNotify }) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Edit / Annotate panel state (powered by pdf-lib)
  const [editPanelOpen, setEditPanelOpen] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteX, setNoteX] = useState(50);
  const [noteY, setNoteY] = useState(720);
  const [noteSize, setNoteSize] = useState(14);
  const [metaTitle, setMetaTitle] = useState('');
  const [metaAuthor, setMetaAuthor] = useState('');
  const [formFields, setFormFields] = useState<Array<{ name: string; value: string }>>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let activeDoc: pdfjsLib.PDFDocumentProxy | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);

    loadFileAsUint8Array(item)
      .then(async (bytes) => {
        if (cancelled) return null;
        setPdfBytes(bytes);

        // Extract editable metadata & AcroForm fields with pdf-lib
        try {
          const libDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
          // Proceed with read-only pdf.js view if pdf-lib metadata fails
        }

        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const loadingTask = pdfjsLib.getDocument({ data: copy });
        activeTask = loadingTask;
        return loadingTask.promise;
      })
      .then((doc) => {
        if (!doc) return;
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        activeDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNum((prev) => Math.min(Math.max(1, prev), doc.numPages));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Unable to render this PDF document inline.'
          );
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
  }, [item, reloadNonce]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    setRendering(true);
    pdfDoc
      .getPage(pageNum)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const containerWidth = containerRef.current
          ? Math.max(280, containerRef.current.clientWidth - 32)
          : 640;
        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(2.2, containerWidth / baseViewport.width);
        const effectiveScale = fitScale * scale;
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
  }, [pdfDoc, pageNum, scale]);

  const mutateAndSavePdf = async (
    mutator: (doc: PDFDocument) => Promise<void> | void,
    successMsg: string
  ) => {
    if (!pdfBytes) return;
    setSavingPdf(true);
    try {
      const libDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      await mutator(libDoc);
      const updated = await libDoc.save();
      await saveFileBinaryBytes(item, updated);
      setPdfBytes(updated);
      setReloadNonce((n) => n + 1);
      onNotify(successMsg, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to edit PDF.', 'error');
    } finally {
      setSavingPdf(false);
    }
  };

  const handleOpenExternal = async () => {
    const res = await openItemWithExternalApp(item);
    onNotify(res.message, res.ok ? 'info' : 'error');
  };

  return (
    <div className="w-full h-full flex flex-col bg-slate-900">
      {/* PDF Controls Bar */}
      <div className="px-3 py-2 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={pageNum <= 1 || loading}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            aria-label="Previous PDF page"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 cursor-pointer"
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
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.2).toFixed(2))))}
            aria-label="Zoom out PDF"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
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
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!pdfBytes}
            onClick={() => setEditPanelOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
              editPanelOpen
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            Edit PDF
          </button>
          <button
            type="button"
            onClick={() => void handleOpenExternal()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">External App</span>
          </button>
        </div>
      </div>

      {/* Main Split: Canvas + Optional PDF Editor Sidebar */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div
          ref={containerRef}
          className="flex-1 min-h-0 overflow-auto p-4 flex flex-col items-center justify-start bg-slate-900"
        >
          {loading ? (
            <div className="my-auto flex flex-col items-center gap-2.5 text-slate-300 text-sm">
              <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
              <span>Loading PDF document...</span>
            </div>
          ) : error ? (
            <div className="my-auto max-w-md text-center space-y-3 bg-slate-950/80 border border-slate-800 rounded-2xl p-5">
              <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
              <div className="text-sm font-semibold text-white">Unable to preview PDF inline</div>
              <p className="text-xs text-slate-400">{error}</p>
              <button
                type="button"
                onClick={() => void handleOpenExternal()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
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
                className="rounded-lg shadow-2xl bg-white block"
              />
            </div>
          )}
        </div>

        {editPanelOpen && (
          <aside className="lg:w-76 border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-950 p-4 space-y-4 overflow-auto text-xs text-slate-200">
            <div className="font-semibold text-sm text-white">PDF Editor &amp; Annotator</div>

            {/* Add Text Annotation */}
            <div className="space-y-2 pb-3 border-b border-slate-800">
              <div className="font-semibold text-slate-300">Add Text to Page {pageNum}</div>
              <input
                type="text"
                aria-label="PDF annotation text"
                placeholder="Type annotation text..."
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
              />
              <div className="grid grid-cols-3 gap-2">
                <label>
                  <span className="text-slate-400">X</span>
                  <input
                    type="number"
                    value={noteX}
                    onChange={(e) => setNoteX(Number(e.target.value))}
                    className="w-full mt-0.5 px-2 py-1 rounded bg-slate-900 border border-slate-700 font-mono"
                  />
                </label>
                <label>
                  <span className="text-slate-400">Y</span>
                  <input
                    type="number"
                    value={noteY}
                    onChange={(e) => setNoteY(Number(e.target.value))}
                    className="w-full mt-0.5 px-2 py-1 rounded bg-slate-900 border border-slate-700 font-mono"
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
                    className="w-full mt-0.5 px-2 py-1 rounded bg-slate-900 border border-slate-700 font-mono"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={savingPdf || !noteText.trim()}
                onClick={() =>
                  void mutateAndSavePdf(async (doc) => {
                    const page = doc.getPage(Math.max(0, pageNum - 1));
                    const font = await doc.embedFont(StandardFonts.HelveticaBold);
                    page.drawText(noteText.trim(), {
                      x: noteX,
                      y: Math.min(page.getHeight() - 20, Math.max(10, noteY)),
                      size: noteSize,
                      font,
                      color: rgb(0.1, 0.35, 0.85),
                    });
                    setNoteText('');
                  }, `Added annotation and saved "${item.name}"`)
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> Stamp Text &amp; Save
              </button>
            </div>

            {/* Page Operations */}
            <div className="space-y-2 pb-3 border-b border-slate-800">
              <div className="font-semibold text-slate-300">Page Tools</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={savingPdf}
                  onClick={() =>
                    void mutateAndSavePdf((doc) => {
                      const p = doc.getPage(Math.max(0, pageNum - 1));
                      p.setRotation(degrees((p.getRotation().angle + 90) % 360));
                    }, `Rotated page ${pageNum} and saved PDF`)
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" /> Rotate 90°
                </button>
                <button
                  type="button"
                  disabled={savingPdf}
                  onClick={() =>
                    void mutateAndSavePdf((doc) => {
                      doc.addPage([595, 842]);
                    }, 'Added blank A4 page and saved PDF')
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
                >
                  <FilePlus2 className="w-3.5 h-3.5" /> Add Page
                </button>
                <button
                  type="button"
                  disabled={savingPdf || numPages <= 1}
                  onClick={() =>
                    void mutateAndSavePdf((doc) => {
                      if (doc.getPageCount() > 1) doc.removePage(Math.max(0, pageNum - 1));
                    }, `Removed page ${pageNum} and saved PDF`)
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600/20 text-rose-300 hover:bg-rose-600/30 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Page
                </button>
              </div>
            </div>

            {/* PDF Metadata & Form Fields */}
            <div className="space-y-2">
              <div className="font-semibold text-slate-300">Document Properties</div>
              <input
                type="text"
                placeholder="PDF Title"
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700"
              />
              <input
                type="text"
                placeholder="Author"
                value={metaAuthor}
                onChange={(e) => setMetaAuthor(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700"
              />
              {formFields.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-slate-400">Detected Form Fields</div>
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
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700"
                    />
                  ))}
                </div>
              )}
              <button
                type="button"
                disabled={savingPdf}
                onClick={() =>
                  void mutateAndSavePdf((doc) => {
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
                  }, `Saved PDF metadata & fields in "${item.name}"`)
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> Save Metadata &amp; Form
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
