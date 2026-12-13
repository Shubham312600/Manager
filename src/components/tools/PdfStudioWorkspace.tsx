import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Download,
  FileImage,
  FilePlus2,
  FileText,
  Info,
  Loader2,
  RotateCw,
  Save,
  Scissors,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import {
  extractPdfPages,
  inspectPdfBytes,
  mergePdfBuffers,
  rotateAndReorderPdfPages,
  type PdfInspectionReport,
} from '../../lib/pdfStudioEngine';
import { WorkspaceFilePicker } from './ToolIconResolver';

const PDF_TABS = [
  { id: 'inspect', label: 'Inspect & Text Check' },
  { id: 'merge', label: 'Merge PDFs' },
  { id: 'split', label: 'Split & Extract' },
  { id: 'rotate', label: 'Rotate & Reorder' },
  { id: 'export_images', label: 'Export to Images' },
] as const;

type PdfTab = (typeof PDF_TABS)[number]['id'];

function triggerDownload(bytes: Uint8Array, fileName: string, mime = 'application/pdf') {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function readWorkspacePdfBytes(relPath: string): Promise<{ name: string; bytes: Uint8Array }> {
  const blob = await api.readRawFileBlob('local_internal', null, relPath);
  const ab = await blob.arrayBuffer();
  const name = relPath.split('/').pop() || 'document.pdf';
  return { name, bytes: new Uint8Array(ab) };
}

export function PdfStudioWorkspace({
  initialTab = 'inspect',
  onNotify,
  onStorageChanged,
}: {
  initialTab?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onStorageChanged: () => void;
}) {
  const [tab, setTab] = useState<PdfTab>(
    PDF_TABS.some((t) => t.id === initialTab) ? (initialTab as PdfTab) : 'inspect'
  );

  useEffect(() => {
    if (initialTab && PDF_TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as PdfTab);
    }
  }, [initialTab]);

  const [busy, setBusy] = useState(false);

  // Single-PDF source shared across Inspect, Split, Rotate, Export
  const [singlePath, setSinglePath] = useState('');
  const [loadedPdf, setLoadedPdf] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [report, setReport] = useState<PdfInspectionReport | null>(null);

  // Merge state
  const [mergeList, setMergeList] = useState<Array<{ id: string; name: string; bytes: Uint8Array }>>([]);
  const [mergeOutputName, setMergeOutputName] = useState('merged_document.pdf');

  // Split state
  const [pageRange, setPageRange] = useState('1-2');
  const [splitOutputName, setSplitOutputName] = useState('extracted_pages.pdf');

  // Rotate & Reorder state
  const [pageSpecs, setPageSpecs] = useState<Array<{ sourcePage: number; addRotationDeg: 0 | 90 | 180 | 270 }>>([]);
  const [rotateOutputName, setRotateOutputName] = useState('reordered_document.pdf');

  // Export images state
  const [exportFormat, setExportFormat] = useState<'image/png' | 'image/jpeg'>('image/png');
  const [exportScale, setExportScale] = useState<number>(1.5);
  const [exportedImages, setExportedImages] = useState<
    Array<{ pageNumber: number; dataUrl: string; sizeBytes: number; fileName: string }>
  >([]);

  const loadAndInspectSingle = async (name: string, bytes: Uint8Array) => {
    setBusy(true);
    try {
      const rep = await inspectPdfBytes(name, bytes);
      setLoadedPdf({ name, bytes });
      setReport(rep);
      setPageSpecs(
        Array.from({ length: Math.min(rep.pageCount, 200) }, (_, i) => ({
          sourcePage: i + 1,
          addRotationDeg: 0,
        }))
      );
      setExportedImages([]);
      if (rep.pageCount >= 1) {
        setPageRange(rep.pageCount === 1 ? '1' : `1-${Math.min(2, rep.pageCount)}`);
      }
      onNotify(`Loaded "${name}" (${rep.pageCount} page${rep.pageCount === 1 ? '' : 's'})`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to parse PDF file', 'error');
    } finally {
      setBusy(false);
    }
  };

  const savePdfToStorage = async (bytes: Uint8Array, rawName: string) => {
    const safeName = (rawName.trim() || 'output.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
    const finalName = safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName}.pdf`;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const file = new File([copy.buffer], finalName, { type: 'application/pdf' });
    await api.uploadFiles('local_internal', null, '', [file]);
    onStorageChanged();
    onNotify(`Saved "${finalName}" to Internal Storage (non-destructive)`, 'success');
  };

  const renderSourcePicker = () => (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3 text-xs">
      <div className="font-bold text-sm flex items-center gap-1.5">
        <FileText className="w-4 h-4 text-rose-600" /> Choose PDF Source (Local Only — Originals Preserved)
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <WorkspaceFilePicker
          mode="file"
          value={singlePath}
          extensionsFilter={['.pdf']}
          label="Pick PDF from Storage"
          onSelect={async (paths) => {
            const p = paths[0];
            if (!p) return;
            setSinglePath(p);
            try {
              const { name, bytes } = await readWorkspacePdfBytes(p);
              await loadAndInspectSingle(name, bytes);
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Unable to load workspace PDF', 'error');
            }
          }}
        />
        <label className="flex flex-col justify-center gap-1 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 cursor-pointer">
          <span className="font-semibold text-slate-700 dark:text-slate-200">
            Or Load PDF Directly from Device
          </span>
          <input
            type="file"
            accept=".pdf,application/pdf"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const ab = await f.arrayBuffer();
              await loadAndInspectSingle(f.name, new Uint8Array(ab));
              e.target.value = '';
            }}
            className="text-[11px]"
          />
        </label>
      </div>
      {loadedPdf && report && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-slate-900 dark:text-white">{loadedPdf.name}</span>
          <span>· {report.pageCount} page(s)</span>
          <span>· {formatBytes(report.fileSizeBytes)}</span>
          {report.isEncrypted && (
            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 font-bold">
              Encrypted
            </span>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {PDF_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              tab === t.id
                ? 'bg-rose-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab !== 'merge' && renderSourcePicker()}

      {tab === 'inspect' && (
        <div className="space-y-3 text-xs">
          {!report ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center text-slate-500 bg-white dark:bg-slate-950">
              Select a PDF file above to inspect page count, dimensions, document metadata, encryption status, and text vs. scanned detection.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                  <div className="text-[10px] uppercase text-slate-500">Pages</div>
                  <div className="font-bold text-sm mt-0.5">{report.pageCount}</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                  <div className="text-[10px] uppercase text-slate-500">File Size</div>
                  <div className="font-bold text-sm mt-0.5">{formatBytes(report.fileSizeBytes)}</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                  <div className="text-[10px] uppercase text-slate-500">Encryption</div>
                  <div className="font-bold text-sm mt-0.5">{report.isEncrypted ? 'Encrypted' : 'Unencrypted'}</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                  <div className="text-[10px] uppercase text-slate-500">Text Layer</div>
                  <div className="font-bold text-sm mt-0.5">
                    {report.hasEmbeddedTextHeuristic ? 'Text Detected' : 'Likely Scanned'}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-1.5">
                <div className="font-bold text-sm">Document Metadata</div>
                <div><span className="text-slate-500">Title:</span> {report.title || '—'}</div>
                <div><span className="text-slate-500">Author:</span> {report.author || '—'}</div>
                <div><span className="text-slate-500">Subject:</span> {report.subject || '—'}</div>
                <div><span className="text-slate-500">Creator / Producer:</span> {[report.creator, report.producer].filter(Boolean).join(' · ') || '—'}</div>
                <div><span className="text-slate-500">Created:</span> {report.creationDate || '—'}</div>
              </div>

              <div className="rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 p-3.5 space-y-1 text-amber-900 dark:text-amber-200">
                <div className="font-bold flex items-center gap-1.5">
                  <Info className="w-4 h-4 shrink-0" /> Text Detection &amp; Local OCR Status
                </div>
                <p>{report.textDetectionNote}</p>
                <p className="text-[11px] opacity-90">{report.ocrStatusNote}</p>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 font-bold">
                  Page Dimensions (first {report.pages.length} page{report.pages.length === 1 ? '' : 's'})
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {report.pages.map((p) => (
                    <div key={p.pageNumber} className="px-4 py-2 flex items-center justify-between font-mono text-[11px]">
                      <span>Page {p.pageNumber}</span>
                      <span>
                        {p.widthPt} × {p.heightPt} pt · Rotation {p.rotationDeg}°
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'merge' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3 text-xs">
          <div className="font-bold text-sm flex items-center gap-1.5">
            <FilePlus2 className="w-4 h-4 text-rose-600" /> Merge Multiple PDFs (Local, Non-Destructive)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <WorkspaceFilePicker
              mode="multi_file"
              selectedPaths={[]}
              extensionsFilter={['.pdf']}
              label="Add PDFs from Storage"
              onSelect={async (paths) => {
                if (paths.length === 0) return;
                setBusy(true);
                try {
                  const loaded = await Promise.all(
                    paths.map(async (p) => {
                      const item = await readWorkspacePdfBytes(p);
                      return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, ...item };
                    })
                  );
                  setMergeList((prev) => [...prev, ...loaded]);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to load PDF(s)', 'error');
                } finally {
                  setBusy(false);
                }
              }}
            />
            <label className="flex flex-col justify-center gap-1 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 cursor-pointer">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Or Add PDFs from Device
              </span>
              <input
                type="file"
                multiple
                accept=".pdf,application/pdf"
                onChange={async (e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length === 0) return;
                  const loaded = await Promise.all(
                    files.map(async (f) => ({
                      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
                      name: f.name,
                      bytes: new Uint8Array(await f.arrayBuffer()),
                    }))
                  );
                  setMergeList((prev) => [...prev, ...loaded]);
                  e.target.value = '';
                }}
                className="text-[11px]"
              />
            </label>
          </div>

          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
            {mergeList.length === 0 ? (
              <div className="p-4 text-center text-slate-500">Add 2 or more PDF files to merge them in order.</div>
            ) : (
              mergeList.map((item, idx) => (
                <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-bold mr-2">{idx + 1}.</span>
                    <span className="font-mono truncate">{item.name}</span>
                    <span className="text-slate-500 ml-2">({formatBytes(item.bytes.byteLength)})</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        setMergeList((prev) => {
                          const next = [...prev];
                          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                          return next;
                        })
                      }
                      className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-30"
                      aria-label="Move up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === mergeList.length - 1}
                      onClick={() =>
                        setMergeList((prev) => {
                          const next = [...prev];
                          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                          return next;
                        })
                      }
                      className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-30"
                      aria-label="Move down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMergeList((prev) => prev.filter((x) => x.id !== item.id))}
                      className="p-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      aria-label="Remove PDF"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={mergeOutputName}
              onChange={(e) => setMergeOutputName(e.target.value)}
              placeholder="merged_document.pdf"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 flex-1 min-w-[180px]"
            />
            <button
              type="button"
              disabled={mergeList.length < 2 || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await mergePdfBuffers(mergeList);
                  triggerDownload(res.bytes, mergeOutputName || 'merged_document.pdf');
                  onNotify(`Merged ${res.sourceCount} PDFs (${res.pageCount} pages) and downloaded`, 'success');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'PDF merge failed', 'error');
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" /> Merge &amp; Download
            </button>
            <button
              type="button"
              disabled={mergeList.length < 2 || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await mergePdfBuffers(mergeList);
                  await savePdfToStorage(res.bytes, mergeOutputName);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" /> Merge &amp; Save to Storage
            </button>
          </div>
        </div>
      )}

      {tab === 'split' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3 text-xs">
          <div className="font-bold text-sm flex items-center gap-1.5">
            <Scissors className="w-4 h-4 text-rose-600" /> Split &amp; Extract Page Range
          </div>
          {!loadedPdf || !report ? (
            <div className="text-slate-500">Load a PDF file above first.</div>
          ) : report.isEncrypted ? (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 p-3 text-amber-800 dark:text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              This PDF is encrypted and cannot be split until unlocked.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="font-semibold">Pages to Extract (1–{report.pageCount})</span>
                  <input
                    value={pageRange}
                    onChange={(e) => setPageRange(e.target.value)}
                    placeholder="e.g. 1-3, 5"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold">Output Filename</span>
                  <input
                    value={splitOutputName}
                    onChange={(e) => setSplitOutputName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await extractPdfPages(loadedPdf.name, loadedPdf.bytes, pageRange);
                      triggerDownload(res.bytes, splitOutputName || 'extracted_pages.pdf');
                      onNotify(`Extracted ${res.extractedPages.length} page(s): ${res.extractedPages.join(', ')}`, 'success');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'PDF extraction failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" /> Extract &amp; Download
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await extractPdfPages(loadedPdf.name, loadedPdf.bytes, pageRange);
                      await savePdfToStorage(res.bytes, splitOutputName);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" /> Extract &amp; Save to Storage
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'rotate' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3 text-xs">
          <div className="font-bold text-sm flex items-center gap-1.5">
            <RotateCw className="w-4 h-4 text-rose-600" /> Rotate, Reorder &amp; Remove Pages
          </div>
          {!loadedPdf || !report ? (
            <div className="text-slate-500">Load a PDF file above first.</div>
          ) : report.isEncrypted ? (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 p-3 text-amber-800 dark:text-amber-200">
              Encrypted PDFs cannot be modified without unlocking.
            </div>
          ) : (
            <>
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                {pageSpecs.map((spec, idx) => (
                  <div key={`${spec.sourcePage}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold">Position {idx + 1}</span>
                      <span className="text-slate-500 ml-2">
                        (Source Page #{spec.sourcePage} · +{spec.addRotationDeg}°)
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setPageSpecs((prev) =>
                            prev.map((s, i) =>
                              i === idx
                                ? { ...s, addRotationDeg: (((s.addRotationDeg + 90) % 360) as 0 | 90 | 180 | 270) }
                                : s
                            )
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold"
                      >
                        <RotateCw className="w-3 h-3" /> +90°
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() =>
                          setPageSpecs((prev) => {
                            const next = [...prev];
                            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                            return next;
                          })
                        }
                        className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-30"
                        aria-label="Move page up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pageSpecs.length - 1}
                        onClick={() =>
                          setPageSpecs((prev) => {
                            const next = [...prev];
                            [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                            return next;
                          })
                        }
                        className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-30"
                        aria-label="Move page down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={pageSpecs.length <= 1}
                        onClick={() => setPageSpecs((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 rounded-lg text-rose-600 disabled:opacity-30"
                        aria-label="Remove page"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={rotateOutputName}
                  onChange={(e) => setRotateOutputName(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 flex-1 min-w-[180px]"
                />
                <button
                  type="button"
                  disabled={busy || pageSpecs.length === 0}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await rotateAndReorderPdfPages(loadedPdf.name, loadedPdf.bytes, pageSpecs);
                      triggerDownload(res.bytes, rotateOutputName || 'reordered_document.pdf');
                      onNotify(`Exported ${res.pageCount} reordered/rotated page(s)`, 'success');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'PDF update failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" /> Export &amp; Download
                </button>
                <button
                  type="button"
                  disabled={busy || pageSpecs.length === 0}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await rotateAndReorderPdfPages(loadedPdf.name, loadedPdf.bytes, pageSpecs);
                      await savePdfToStorage(res.bytes, rotateOutputName);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" /> Save to Storage
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'export_images' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3 text-xs">
          <div className="font-bold text-sm flex items-center gap-1.5">
            <FileImage className="w-4 h-4 text-rose-600" /> Render PDF Pages to PNG / JPEG Locally
          </div>
          {!loadedPdf || !report ? (
            <div className="text-slate-500">Load a PDF file above first (up to first 12 pages rendered per batch).</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  Format:
                  <select
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value as 'image/png' | 'image/jpeg')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
                  >
                    <option value="image/png">PNG (Lossless)</option>
                    <option value="image/jpeg">JPEG (Compact)</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5">
                  Scale:
                  <select
                    value={exportScale}
                    onChange={(e) => setExportScale(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
                  >
                    <option value={1}>1.0× (72 DPI)</option>
                    <option value={1.5}>1.5× (108 DPI)</option>
                    <option value={2}>2.0× (144 DPI)</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const pdfjs = await import('pdfjs-dist');
                      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
                      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;

                      const dataCopy = new Uint8Array(loadedPdf.bytes.byteLength);
                      dataCopy.set(loadedPdf.bytes);
                      const loadingTask = pdfjs.getDocument({ data: dataCopy });
                      const pdfDoc = await loadingTask.promise;
                      const limit = Math.min(pdfDoc.numPages, 12);
                      const rendered: Array<{
                        pageNumber: number;
                        dataUrl: string;
                        sizeBytes: number;
                        fileName: string;
                      }> = [];
                      const ext = exportFormat === 'image/png' ? 'png' : 'jpg';
                      const stem = loadedPdf.name.replace(/\.pdf$/i, '');

                      for (let p = 1; p <= limit; p++) {
                        const page = await pdfDoc.getPage(p);
                        const viewport = page.getViewport({ scale: exportScale });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.ceil(viewport.width);
                        canvas.height = Math.ceil(viewport.height);
                        const ctx = canvas.getContext('2d');
                        if (!ctx) continue;
                        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
                        const dataUrl = canvas.toDataURL(exportFormat, 0.9);
                        const approxBytes = Math.round((dataUrl.length * 3) / 4);
                        rendered.push({
                          pageNumber: p,
                          dataUrl,
                          sizeBytes: approxBytes,
                          fileName: `${stem}_page_${p}.${ext}`,
                        });
                      }
                      await pdfDoc.cleanup();
                      setExportedImages(rendered);
                      onNotify(`Rendered ${rendered.length} page image(s)`, 'success');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Unable to render PDF pages', 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-40"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileImage className="w-3.5 h-3.5" />}
                  Render Pages
                </button>
              </div>

              {exportedImages.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                  {exportedImages.map((img) => (
                    <div
                      key={img.pageNumber}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 bg-slate-50 dark:bg-slate-900 space-y-2"
                    >
                      <img
                        src={img.dataUrl}
                        alt={`Page ${img.pageNumber}`}
                        className="w-full h-40 object-contain rounded-lg bg-white border border-slate-200"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          Page {img.pageNumber} · {formatBytes(img.sizeBytes)}
                        </span>
                        <a
                          href={img.dataUrl}
                          download={img.fileName}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold"
                        >
                          <Download className="w-3 h-3" /> Save
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
