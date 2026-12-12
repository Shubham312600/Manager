import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Redo2,
  Save,
  Search,
  Share2,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { isNativeAndroid } from '../lib/capacitorNative';
import {
  openItemWithExternalApp,
  shareItemExternally,
} from '../lib/fileMediaLoader';
import { formatBytes } from '../lib/format';
import type { StorageItem } from '../types/fileManager';
import { FileIcon } from './FileIcon';
import { PdfCanvasViewer } from './PdfCanvasViewer';
import {
  DocumentStudioEditor,
  PresentationStudioEditor,
  SpreadsheetStudioEditor,
} from './OfficeDocumentEditors';
import { ImageStudioEditor, MediaStudioPlayer } from './ImageAndMediaEditors';
import { UniversalFormatStudio } from './UniversalFormatEditors';

export type ViewerKind =
  | 'editor'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'image'
  | 'pdf'
  | 'video'
  | 'universal'
  | 'other';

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

  // Code / Text Editor state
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
  const [splitPreview, setSplitPreview] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const supportsCodePreview = ['html', 'htm', 'md', 'svg'].includes(ext);

  // Load text content for code/text editor
  useEffect(() => {
    if (kind !== 'editor') return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setSplitPreview(false);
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

  const handleFormatJson = () => {
    try {
      const formatted = JSON.stringify(JSON.parse(content), null, 2);
      handleEditorChange(formatted);
      onNotify('Formatted JSON cleanly', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON', 'error');
    }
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

  const handleDownloadOrShare = async () => {
    const res = isNativeAndroid()
      ? await shareItemExternally(item)
      : await openItemWithExternalApp(item);
    onNotify(res.message, res.ok ? 'info' : 'error');
  };

  const handleOpenExternalApp = async () => {
    const res = await openItemWithExternalApp(item);
    onNotify(res.message, res.ok ? 'info' : 'error');
  };

  const renderMarkdownHtml = (md: string) => {
    const escaped = md
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const html = escaped
      .replace(/^### (.*)$/gm, '<h3>$1</h3>')
      .replace(/^## (.*)$/gm, '<h2>$1</h2>')
      .replace(/^# (.*)$/gm, '<h1>$1</h1>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="background:#e2e8f0;padding:2px 4px;border-radius:4px">$1</code>')
      .replace(/^- (.*)$/gm, '<li>$1</li>')
      .replace(/\n/g, '<br/>');
    return `<!doctype html><html><body style="font-family:system-ui,sans-serif;padding:20px;line-height:1.6;color:#0f172a">${html}</body></html>`;
  };

  if (kind === 'image') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${item.name} image studio`}
        className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-0 sm:p-3"
      >
        <div
          className={`flex flex-col bg-[#070614] border border-indigo-400/20 shadow-2xl overflow-hidden transition-all ${
            fullScreen
              ? 'w-full h-full rounded-none'
              : 'w-full h-full sm:max-w-5xl sm:h-[94vh] sm:rounded-3xl'
          }`}
        >
          <ImageStudioEditor
            item={item}
            fullScreen={fullScreen}
            onToggleFullScreen={() => setFullScreen((f) => !f)}
            onClose={onClose}
            onOpenWith={onOpenWith}
            onSaved={onSaved}
            onNotify={onNotify}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${item.name} viewer`}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
    >
      <div
        className={`flex flex-col bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden transition-all ${
          fullScreen ? 'w-full h-full rounded-none' : 'w-full max-w-6xl h-[88vh] rounded-2xl'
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
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  aria-label="Redo"
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFindOpen((o) => !o)}
                  aria-label="Find and Replace"
                  className={`p-2 rounded-lg cursor-pointer ${
                    findOpen
                      ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  <Search className="w-4 h-4" />
                </button>
                {ext === 'json' && (
                  <button
                    type="button"
                    onClick={handleFormatJson}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Format
                  </button>
                )}
                {supportsCodePreview && (
                  <button
                    type="button"
                    onClick={() => setSplitPreview((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                      splitPreview
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" /> Preview
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSaveAsPath(item.path);
                    setSaveAsOpen(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Save As
                </button>
                <button
                  type="button"
                  onClick={() => handleSave(item.path)}
                  disabled={saving || loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => onOpenWith(item)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              Open with
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadOrShare()}
              aria-label={isNativeAndroid() ? 'Share file' : 'Download file'}
              title={isNativeAndroid() ? 'Share file' : 'Download file'}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              {isNativeAndroid() ? (
                <Share2 className="w-4 h-4" />
              ) : (
                <Download className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setFullScreen((f) => !f)}
              aria-label={fullScreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              {fullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close viewer"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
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
              className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 cursor-pointer"
            >
              Replace All
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto relative">
          {kind === 'editor' &&
            (loading ? (
              <div className="p-8 text-sm text-slate-500 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading file contents...
              </div>
            ) : loadError ? (
              <div className="p-8 text-sm text-rose-600 dark:text-rose-400">{loadError}</div>
            ) : (
              <div className={`h-full ${splitPreview ? 'grid grid-cols-1 md:grid-cols-2' : 'flex min-h-full'}`}>
                <div className="flex min-h-full font-mono text-sm flex-1 overflow-auto">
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
                {splitPreview && supportsCodePreview && (
                  <iframe
                    title={`${item.name} live preview`}
                    sandbox="allow-scripts"
                    srcDoc={ext === 'md' ? renderMarkdownHtml(content) : content}
                    className="w-full h-full min-h-[360px] bg-white border-t md:border-t-0 md:border-l border-slate-200 dark:border-slate-800"
                  />
                )}
              </div>
            ))}

          {kind === 'document' && (
            <DocumentStudioEditor item={item} onSaved={onSaved} onNotify={onNotify} />
          )}

          {kind === 'spreadsheet' && (
            <SpreadsheetStudioEditor item={item} onSaved={onSaved} onNotify={onNotify} />
          )}

          {kind === 'presentation' && (
            <PresentationStudioEditor item={item} onSaved={onSaved} onNotify={onNotify} />
          )}

          {kind === 'pdf' && (
            <PdfCanvasViewer item={item} onSaved={onSaved} onNotify={onNotify} />
          )}

          {kind === 'video' && (
            <MediaStudioPlayer item={item} onSaved={onSaved} onNotify={onNotify} />
          )}

          {kind === 'universal' && (
            <UniversalFormatStudio item={item} onSaved={onSaved} onNotify={onNotify} />
          )}

          {kind === 'other' && (
            <div className="w-full h-full flex items-center justify-center bg-slate-50 dark:bg-[#0b101d] p-6">
              <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#141c2f] border border-slate-200 dark:border-slate-800 p-6 text-center space-y-5 shadow-lg">
                <div className="mx-auto w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800/80 inline-flex items-center justify-center">
                  <FileIcon
                    isDirectory={false}
                    extension={item.extension}
                    mimeType={item.mimeType}
                    size="lg"
                  />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-display font-bold text-slate-900 dark:text-white break-all">
                    {item.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {item.extension ? `.${item.extension.toUpperCase()}` : 'Binary file'} ·{' '}
                    {formatBytes(item.size)} · {item.mimeType || 'application/octet-stream'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleOpenExternalApp()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    {isNativeAndroid() ? 'Open with Installed App' : 'Download / Open'}
                  </button>
                  {isNativeAndroid() && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadOrShare()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      <Share2 className="w-4 h-4" />
                      Share
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Info Bar */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#161d2d] text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span className="truncate">Path: /{item.path}</span>
          {kind === 'editor' && (
            <span>
              {encoding} · {lineEnding} · {lineCount} lines · {content.length} chars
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
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSave(saveAsPath)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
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
                className="px-3.5 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-sm font-medium bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={async () => {
                  await handleSave(item.path);
                  onClose();
                }}
                className="px-3.5 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
              >
                Save &amp; Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
