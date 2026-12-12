import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Layers,
  Maximize2,
  Minimize2,
  Redo2,
  RotateCw,
  Save,
  Search,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';
import type { StorageItem } from '../types/fileManager';

export type ViewerKind = 'editor' | 'image' | 'pdf' | 'video';

interface BuiltInViewersModalProps {
  item: StorageItem;
  kind: ViewerKind;
  onClose: () => void;
  onOpenWith: (item: StorageItem) => void;
  onSaved?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const BuiltInViewersModal: React.FC<BuiltInViewersModalProps> = ({
  item,
  kind,
  onClose,
  onOpenWith,
  onSaved,
  onNotify,
}) => {
  const [fullScreen, setFullScreen] = useState(false);

  // Editor state
  const [content, setContent] = useState('');
  const [originalContent, setOriginalContent] = useState('');
  const [encoding, setEncoding] = useState('UTF-8');
  const [lineEnding, setLineEnding] = useState('LF');
  const [loading, setLoading] = useState(kind === 'editor');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsPath, setSaveAsPath] = useState(item.path);
  const [unsavedConfirm, setUnsavedConfirm] = useState(false);

  // Image viewer state
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);

  // Video error state
  const [mediaError, setMediaError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rawUrl = api.getRawFileUrl(item.storageProviderId, item.accountId, item.path, false);
  const downloadUrl = api.getRawFileUrl(item.storageProviderId, item.accountId, item.path, true);

  useEffect(() => {
    if (kind !== 'editor') return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api
      .readTextContent(item.storageProviderId, item.accountId, item.path)
      .then((res) => {
        if (cancelled) return;
        setContent(res.content);
        setOriginalContent(res.content);
        setEncoding(res.encoding);
        setLineEnding(res.lineEnding);
        setUndoStack([]);
        setRedoStack([]);
      })
      .catch((err) => {
        if (!cancelled) setLoadError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item, kind]);

  const isDirty = kind === 'editor' && content !== originalContent;

  const lineCount = useMemo(() => (content ? content.split('\n').length : 1), [content]);

  const handleEditorChange = (nextVal: string) => {
    setUndoStack((prev) => [...prev.slice(-40), content]);
    setRedoStack([]);
    setContent(nextVal);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevVal = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, content]);
    setContent(prevVal);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const nextVal = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, content]);
    setContent(nextVal);
  };

  const handleSave = async (targetPath = item.path) => {
    setSaving(true);
    try {
      await api.saveTextContent(item.storageProviderId, item.accountId, targetPath, content);
      if (targetPath === item.path) {
        setOriginalContent(content);
      }
      setSaveAsOpen(false);
      onNotify(`Saved "${targetPath}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReplaceAll = () => {
    if (!findQuery) return;
    const next = content.split(findQuery).join(replaceQuery);
    if (next !== content) {
      handleEditorChange(next);
      onNotify(`Replaced occurrences of "${findQuery}"`, 'info');
    }
  };

  const requestClose = () => {
    if (isDirty) {
      setUnsavedConfirm(true);
    } else {
      onClose();
    }
  };

  const isAudio = ['mp3', 'wav', 'ogg', 'flac'].includes(item.extension.toLowerCase());

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${item.name} viewer`}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
    >
      <div
        className={`flex flex-col bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden transition-all ${
          fullScreen ? 'w-full h-full rounded-none' : 'w-full max-w-5xl h-[86vh] rounded-2xl'
        }`}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-[#161d2d]">
          <div className="min-w-0 flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {item.name}
              {isDirty && <span className="text-amber-500 ml-1.5">● Unsaved</span>}
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums hidden sm:inline">
              {formatBytes(item.size)} · {item.mimeType}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {kind === 'editor' && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  aria-label="Undo"
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  aria-label="Redo"
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFindOpen((o) => !o)}
                  aria-label="Find and Replace"
                  className={`p-2 rounded-lg ${
                    findOpen
                      ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSaveAsPath(item.path);
                    setSaveAsOpen(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Save As
                </button>
                <button
                  type="button"
                  onClick={() => handleSave(item.path)}
                  disabled={saving || loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </>
            )}

            {kind === 'image' && (
              <>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                  aria-label="Zoom out"
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 w-12 text-center">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                  aria-label="Zoom in"
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  aria-label="Rotate 90 degrees"
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => onOpenWith(item)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Layers className="w-3.5 h-3.5" />
              Open with
            </button>
            <a
              href={downloadUrl}
              download={item.name}
              aria-label="Download file"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              <Download className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={() => setFullScreen((f) => !f)}
              aria-label={fullScreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              {fullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close viewer"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-rose-500/10 hover:text-rose-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Editor Find & Replace Bar */}
        {kind === 'editor' && findOpen && (
          <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              placeholder="Find text..."
              aria-label="Find text"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={replaceQuery}
              onChange={(e) => setReplaceQuery(e.target.value)}
              placeholder="Replace with..."
              aria-label="Replace with"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={handleReplaceAll}
              className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700"
            >
              Replace All
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto relative">
          {kind === 'editor' && (
            loading ? (
              <div className="p-8 text-sm text-slate-500">Loading file contents...</div>
            ) : loadError ? (
              <div className="p-8 text-sm text-rose-600 dark:text-rose-400">{loadError}</div>
            ) : (
              <div className="flex min-h-full font-mono text-sm">
                {/* Line Numbers Gutter */}
                <div
                  aria-hidden="true"
                  className="select-none py-4 px-3 text-right text-slate-400 dark:text-slate-500 bg-slate-50 dark:bg-[#0d121d] border-r border-slate-200 dark:border-slate-800 tabular-nums leading-6"
                >
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  ref={textareaRef}
                  aria-label="File content editor"
                  value={content}
                  onChange={(e) => handleEditorChange(e.target.value)}
                  spellCheck={false}
                  className="flex-1 w-full min-h-[500px] p-4 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none resize-none leading-6"
                />
              </div>
            )
          )}

          {kind === 'image' && (
            <div className="w-full h-full min-h-[420px] flex items-center justify-center bg-slate-950/90 overflow-auto p-6">
              <img
                src={rawUrl}
                alt={item.name}
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  const el = e.currentTarget;
                  setImgDims({ w: el.naturalWidth, h: el.naturalHeight });
                }}
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 180ms ease-out',
                }}
                className="max-w-full max-h-full object-contain rounded-lg shadow-lg"
              />
            </div>
          )}

          {kind === 'pdf' && (
            <div className="w-full h-full flex flex-col bg-slate-900">
              <iframe
                title={`PDF Preview: ${item.name}`}
                src={rawUrl}
                className="w-full flex-1 border-0 bg-white"
              />
              <div className="px-4 py-2 bg-slate-950 text-xs text-slate-300 flex items-center justify-between">
                <span>If your browser blocks inline PDF rendering, download or open in a new tab.</span>
                <a
                  href={rawUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-blue-400 hover:underline"
                >
                  Open in Tab <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          )}

          {kind === 'video' && (
            <div className="w-full h-full flex flex-col items-center justify-center bg-slate-950 p-6">
              {mediaError ? (
                <div className="text-center space-y-3 max-w-md">
                  <p className="text-sm text-rose-400">{mediaError}</p>
                  <a
                    href={downloadUrl}
                    download={item.name}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium"
                  >
                    <Download className="w-4 h-4" />
                    Download to play externally
                  </a>
                </div>
              ) : isAudio ? (
                <audio
                  controls
                  src={rawUrl}
                  onError={() =>
                    setMediaError(
                      'This audio format or codec is not supported by the browser media engine.'
                    )
                  }
                  className="w-full max-w-xl"
                />
              ) : (
                <video
                  controls
                  src={rawUrl}
                  onError={() =>
                    setMediaError(
                      'This video codec or container is not supported by the browser player.'
                    )
                  }
                  className="max-w-full max-h-full rounded-xl"
                />
              )}
            </div>
          )}
        </div>

        {/* Footer Info Bar */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#161d2d] text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>Path: /{item.path}</span>
          {kind === 'editor' && (
            <span>
              {encoding} · {lineEnding} · {lineCount} lines · {content.length} chars
            </span>
          )}
          {kind === 'image' && imgDims && (
            <span>
              {imgDims.w} × {imgDims.h}px · Rotation {rotation}°
            </span>
          )}
        </div>
      </div>

      {/* Save As Modal */}
      {saveAsOpen && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">Save As</h3>
            <input
              type="text"
              aria-label="Destination path"
              value={saveAsPath}
              onChange={(e) => setSaveAsPath(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSaveAsOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSave(saveAsPath)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
              >
                Save Copy
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unsaved Changes Warning */}
      {unsavedConfirm && (
        <div className="fixed inset-0 z-60 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Unsaved Changes
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              You have unsaved edits in &ldquo;{item.name}&rdquo;. Save before closing?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnsavedConfirm(false)}
                className="px-3.5 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-sm font-medium bg-rose-600 text-white hover:bg-rose-700"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={async () => {
                  await handleSave(item.path);
                  onClose();
                }}
                className="px-3.5 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
              >
                Save & Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
