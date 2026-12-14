import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Search,
  Share2,
  Sparkles,
  Type,
  WrapText,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { isNativeAndroid } from '../lib/capacitorNative';
import {
  clearEditorDraft,
  getCapabilityForFile,
  isSensitiveConfigFile,
  loadEditorDraft,
  saveEditorDraft,
} from '../lib/fileCapabilityRegistry';
import { openItemWithExternalApp, shareItemExternally } from '../lib/fileMediaLoader';
import { formatBytes } from '../lib/format';
import type { StorageItem } from '../types/fileManager';
import { FileIcon } from './FileIcon';
import { ImageStudioEditor, MediaStudioPlayer } from './ImageAndMediaEditors';
import {
  DocumentStudioEditor,
  PresentationStudioEditor,
  SpreadsheetStudioEditor,
} from './OfficeDocumentEditors';
import { PdfCanvasViewer } from './PdfCanvasViewer';
import { UniversalEditorShell } from './UniversalEditorShell';
import { UniversalFormatStudio } from './UniversalFormatEditors';
import { UniversalSmartSaveModal } from './UniversalSmartSaveModal';
import { MobileSafeTextarea } from './MobileSafeTextarea';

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
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
  beforeCloseGuardRef?: React.MutableRefObject<(() => boolean) | null>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const BuiltInViewersModal: React.FC<BuiltInViewersModalProps> = ({
  item,
  kind,
  onClose,
  onOpenWith,
  onSaved,
  onGoToFile,
  onOpenTrash,
  beforeCloseGuardRef,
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
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [smartSaveOpen, setSmartSaveOpen] = useState(false);
  const [splitPreview, setSplitPreview] = useState(false);
  const [wordWrap, setWordWrap] = useState(true);
  const [fontSize, setFontSize] = useState<12 | 14 | 16>(14);
  const [readOnly, setReadOnly] = useState(false);
  const [validationMsg, setValidationMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [draftAvailableAt, setDraftAvailableAt] = useState<number | null>(null);
  const [pendingDraftText, setPendingDraftText] = useState<string | null>(null);
  const [unsavedGuardOpen, setUnsavedGuardOpen] = useState(false);
  const [pendingActionAfterGuard, setPendingActionAfterGuard] = useState<'close' | 'open_with'>(
    'close'
  );

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastUndoPushRef = useRef<number>(0);
  const childCloseGuardRef = useRef<(() => boolean) | null>(null);
  const contentRef = useRef(content);
  contentRef.current = content;

  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const supportsCodePreview = ['html', 'htm', 'md', 'markdown', 'svg'].includes(ext);
  const supportsValidation = ['json', 'xml', 'svg', 'plist', 'manifest'].includes(ext);
  const isSensitive = isSensitiveConfigFile(item.name);

  const capability = useMemo(
    () => getCapabilityForFile(item.name, item.mimeType),
    [item.name, item.mimeType]
  );

  // Load text content for code/text editor
  useEffect(() => {
    if (kind !== 'editor') return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setSplitPreview(false);
    setValidationMsg(null);
    setDraftAvailableAt(null);
    setPendingDraftText(null);
    setSmartSaveOpen(false);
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
        const draft = loadEditorDraft(`${item.storageProviderId}:${item.path}`);
        if (draft && draft.content !== res.content) {
          setDraftAvailableAt(draft.updatedAt);
          setPendingDraftText(draft.content);
        }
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

  // Persist local recovery draft while editing
  useEffect(() => {
    if (kind !== 'editor' || !isDirty) return;
    const timer = window.setTimeout(() => {
      saveEditorDraft(`${item.storageProviderId}:${item.path}`, content);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [kind, isDirty, item.storageProviderId, item.path, content]);

  // Register close guard for Android hardware Back and parent modal close
  useEffect(() => {
    if (!beforeCloseGuardRef) return;
    beforeCloseGuardRef.current = () => {
      if (kind === 'editor') {
        if (isDirty) {
          setPendingActionAfterGuard('close');
          setUnsavedGuardOpen(true);
          return false;
        }
        return true;
      }
      if (childCloseGuardRef.current) {
        return childCloseGuardRef.current();
      }
      return true;
    };
    return () => {
      beforeCloseGuardRef.current = null;
    };
  }, [beforeCloseGuardRef, kind, isDirty]);

  const pushImmediateSnapshot = (nextVal: string) => {
    setUndoStack((prev) => [...prev.slice(-60), content]);
    setRedoStack([]);
    setContent(nextVal);
    lastUndoPushRef.current = Date.now();
  };

  const handleEditorChange = (nextVal: string) => {
    if (readOnly) return;
    const prevVal = contentRef.current;
    if (nextVal === prevVal) return;
    const now = Date.now();
    if (now - lastUndoPushRef.current > 350) {
      setUndoStack((prev) => [...prev.slice(-60), prevVal]);
      lastUndoPushRef.current = now;
    }
    setRedoStack([]);
    contentRef.current = nextVal;
    setContent(nextVal);
    setValidationMsg(null);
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
      pushImmediateSnapshot(formatted);
      setValidationMsg({ ok: true, text: 'Valid JSON — formatted cleanly' });
      onNotify('Formatted JSON cleanly', 'info');
    } catch (err) {
      const msg = err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON';
      setValidationMsg({ ok: false, text: msg });
      onNotify(msg, 'error');
    }
  };

  const handleValidateSyntax = () => {
    if (ext === 'json') {
      try {
        JSON.parse(content);
        setValidationMsg({ ok: true, text: 'Valid JSON syntax' });
      } catch (err) {
        setValidationMsg({
          ok: false,
          text: err instanceof Error ? `JSON error: ${err.message}` : 'Invalid JSON',
        });
      }
      return;
    }
    if (['xml', 'svg', 'plist', 'manifest'].includes(ext)) {
      const parser = new DOMParser();
      const doc = parser.parseFromString(content, 'application/xml');
      const parseErr = doc.querySelector('parsererror');
      if (parseErr) {
        setValidationMsg({
          ok: false,
          text: `XML syntax error: ${(parseErr.textContent || 'Malformed XML').slice(0, 140)}`,
        });
      } else {
        setValidationMsg({ ok: true, text: 'Well-formed XML structure' });
      }
    }
  };

  const handleReplaceAll = () => {
    if (!findQuery || readOnly) return;
    const parts = content.split(findQuery);
    const count = parts.length - 1;
    if (count > 0) {
      pushImmediateSnapshot(parts.join(replaceQuery));
      onNotify(`Replaced ${count} occurrence${count === 1 ? '' : 's'} of "${findQuery}"`, 'info');
    } else {
      onNotify(`No matches found for "${findQuery}"`, 'info');
    }
  };

  const handleRequestClose = () => {
    if (kind === 'editor') {
      if (isDirty) {
        setPendingActionAfterGuard('close');
        setUnsavedGuardOpen(true);
        return;
      }
      onClose();
      return;
    }
    if (childCloseGuardRef.current && !childCloseGuardRef.current()) {
      return;
    }
    onClose();
  };

  const handleGuardedOpenWith = () => {
    if (kind === 'editor' && isDirty) {
      setPendingActionAfterGuard('open_with');
      setUnsavedGuardOpen(true);
      return;
    }
    if (childCloseGuardRef.current && !childCloseGuardRef.current()) {
      return;
    }
    onOpenWith(item);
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
            onGoToFile={onGoToFile}
            onOpenTrash={onOpenTrash}
            beforeCloseGuardRef={childCloseGuardRef}
            onNotify={onNotify}
          />
        </div>
      </div>
    );
  }

  if (kind === 'editor') {
    const cycleFontSize = () => {
      setFontSize((prev) => (prev === 12 ? 14 : prev === 14 ? 16 : 12));
    };

    const sensitiveWarning = isSensitive
      ? 'Sensitive configuration or secret file detected. Be careful sharing or saving copies outside private folders.'
      : null;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${item.name} universal code editor`}
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-0 sm:p-3"
      >
        <div
          className={`flex flex-col bg-[#070614] border border-indigo-400/20 shadow-2xl overflow-hidden transition-all ${
            fullScreen
              ? 'w-full h-full rounded-none'
              : 'w-full h-full sm:max-w-6xl sm:h-[92vh] sm:rounded-3xl'
          }`}
        >
          <UniversalEditorShell
            item={item}
            capability={capability}
            isDirty={isDirty}
            canUndo={undoStack.length > 0 && !readOnly}
            canRedo={redoStack.length > 0 && !readOnly}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onSave={() => setSmartSaveOpen(true)}
            saveDisabled={loading || !!loadError}
            onClose={onClose}
            onOpenWith={handleGuardedOpenWith}
            onShare={() => void handleDownloadOrShare()}
            warningBanner={sensitiveWarning}
            draftAvailableAt={draftAvailableAt}
            onRestoreDraft={() => {
              if (pendingDraftText !== null) {
                pushImmediateSnapshot(pendingDraftText);
                setDraftAvailableAt(null);
                setPendingDraftText(null);
                onNotify('Restored unsaved local draft', 'info');
              }
            }}
            onDiscardDraft={() => {
              clearEditorDraft(`${item.storageProviderId}:${item.path}`);
              setDraftAvailableAt(null);
              setPendingDraftText(null);
            }}
            overflowActions={[
              {
                label: fullScreen ? 'Exit Fullscreen' : 'Expand Fullscreen',
                onClick: () => setFullScreen((f) => !f),
              },
              {
                label: readOnly ? 'Disable Read-Only Mode' : 'Enable Read-Only Mode',
                onClick: () => setReadOnly((r) => !r),
              },
              {
                label: `Font Size (${fontSize}px)`,
                onClick: cycleFontSize,
              },
              {
                label: wordWrap ? 'Disable Word Wrap' : 'Enable Word Wrap',
                onClick: () => setWordWrap((w) => !w),
              },
            ]}
            subToolbar={
              <div className="px-3 py-1.5 bg-[#0c0a1f] border-b border-indigo-400/15 flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setFindOpen((o) => !o)}
                  className={`min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border cursor-pointer ${
                    findOpen
                      ? 'bg-[#2a2159] border-[#7c5cff] text-white'
                      : 'bg-[#13102b] border-indigo-400/20 text-slate-300 hover:text-white'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" /> Find
                </button>
                <button
                  type="button"
                  onClick={() => setWordWrap((w) => !w)}
                  className={`min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border cursor-pointer ${
                    wordWrap
                      ? 'bg-[#2a2159] border-[#7c5cff] text-white'
                      : 'bg-[#13102b] border-indigo-400/20 text-slate-300 hover:text-white'
                  }`}
                >
                  <WrapText className="w-3.5 h-3.5" /> Wrap
                </button>
                <button
                  type="button"
                  onClick={cycleFontSize}
                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border bg-[#13102b] border-indigo-400/20 text-slate-300 hover:text-white cursor-pointer"
                >
                  <Type className="w-3.5 h-3.5" /> {fontSize}px
                </button>
                <button
                  type="button"
                  onClick={() => setReadOnly((r) => !r)}
                  className={`min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border cursor-pointer ${
                    readOnly
                      ? 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                      : 'bg-[#13102b] border-indigo-400/20 text-slate-300 hover:text-white'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" /> {readOnly ? 'Read-Only' : 'Editable'}
                </button>
                {ext === 'json' && (
                  <button
                    type="button"
                    onClick={handleFormatJson}
                    disabled={readOnly}
                    className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border bg-[#13102b] border-indigo-400/20 text-indigo-200 hover:text-white disabled:opacity-45 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Format JSON
                  </button>
                )}
                {supportsValidation && (
                  <button
                    type="button"
                    onClick={handleValidateSyntax}
                    className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border bg-[#13102b] border-indigo-400/20 text-emerald-300 hover:text-white cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Validate
                  </button>
                )}
                {supportsCodePreview && (
                  <button
                    type="button"
                    onClick={() => setSplitPreview((v) => !v)}
                    className={`min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border cursor-pointer ${
                      splitPreview
                        ? 'bg-[#6c47ff] border-[#7c5cff] text-white'
                        : 'bg-[#13102b] border-indigo-400/20 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" /> Safe Preview
                  </button>
                )}
                {validationMsg && (
                  <span
                    className={`text-[11px] font-medium ml-auto ${
                      validationMsg.ok ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {validationMsg.text}
                  </span>
                )}
              </div>
            }
          >
            {/* Find & Replace Bar */}
            {findOpen && (
              <div className="px-3 py-2 border-b border-indigo-400/15 bg-[#110e26] flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="text"
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  placeholder="Find text..."
                  aria-label="Find text"
                  className="px-2.5 py-1.5 rounded-xl border border-indigo-400/25 bg-[#080716] text-slate-100 min-w-[140px]"
                />
                <input
                  type="text"
                  value={replaceQuery}
                  onChange={(e) => setReplaceQuery(e.target.value)}
                  placeholder="Replace with..."
                  aria-label="Replace with"
                  className="px-2.5 py-1.5 rounded-xl border border-indigo-400/25 bg-[#080716] text-slate-100 min-w-[140px]"
                />
                <button
                  type="button"
                  disabled={readOnly || !findQuery}
                  onClick={handleReplaceAll}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#6c47ff] hover:bg-[#5b38ee] text-white font-semibold disabled:opacity-45 cursor-pointer"
                >
                  Replace All
                </button>
              </div>
            )}

            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {loading ? (
                <div className="p-8 text-sm text-slate-300 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                  Loading file contents...
                </div>
              ) : loadError ? (
                <div className="p-8 text-sm text-rose-300">{loadError}</div>
              ) : (
                <div
                  className={`flex-1 min-h-0 ${
                    splitPreview ? 'grid grid-cols-1 md:grid-cols-2' : 'flex'
                  }`}
                >
                  <div className="flex flex-1 min-h-0 overflow-auto bg-[#0a0819]">
                    <div
                      aria-hidden="true"
                      style={{ fontSize: `${fontSize}px` }}
                      className="select-none py-4 px-3 text-right font-mono text-slate-500 bg-[#080614] border-r border-indigo-400/15 tabular-nums leading-6 shrink-0"
                    >
                      {Array.from({ length: lineCount }, (_, i) => (
                        <div key={i}>{i + 1}</div>
                      ))}
                    </div>
                    <MobileSafeTextarea
                      key={`${item.storageProviderId}:${item.path}`}
                      ref={textareaRef}
                      aria-label="File content editor"
                      value={content}
                      readOnly={readOnly}
                      onValueChange={handleEditorChange}
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="off"
                      style={{ fontSize: `${fontSize}px` }}
                      className={`flex-1 w-full min-h-[420px] p-4 bg-[#0a0819] text-slate-100 font-mono focus:outline-none resize-none leading-6 ${
                        wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
                      }`}
                    />
                  </div>
                  {splitPreview && supportsCodePreview && (
                    <iframe
                      title={`${item.name} sandboxed preview`}
                      sandbox=""
                      srcDoc={
                        ext === 'md' || ext === 'markdown' ? renderMarkdownHtml(content) : content
                      }
                      className="w-full h-full min-h-[300px] bg-white border-t md:border-t-0 md:border-l border-indigo-400/20"
                    />
                  )}
                </div>
              )}

              {/* Footer Status Strip */}
              <div className="px-3.5 py-2 border-t border-indigo-400/15 bg-[#0c0a1f] text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span className="truncate font-mono">Path: /{item.path}</span>
                <span>
                  {encoding} · {lineEnding} · {lineCount} lines · {content.length} chars
                </span>
              </div>
            </div>
          </UniversalEditorShell>

          <UniversalSmartSaveModal
            open={smartSaveOpen}
            item={item}
            preparePayload={() => ({
              content,
              formatLabel: capability.formatLabel,
            })}
            onClose={() => setSmartSaveOpen(false)}
            onGoToFile={onGoToFile}
            onOpenTrash={onOpenTrash}
            onSaved={(res) => {
              clearEditorDraft(`${item.storageProviderId}:${item.path}`);
              setDraftAvailableAt(null);
              if (res.mode === 'replace_with_trash') {
                setOriginalContent(content);
              }
              onSaved?.();
              onNotify(
                res.mode === 'replace_with_trash'
                  ? `Replaced "${item.name}" — original safely moved to Trash`
                  : `Saved verified copy "${res.savedPath.split('/').pop()}"`,
                'success'
              );
            }}
          />

          {unsavedGuardOpen && (
            <div className="fixed inset-0 z-60 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 shadow-2xl text-slate-100">
                <h3 className="text-base font-bold text-white">Unsaved Changes</h3>
                <p className="text-xs text-slate-300">
                  You have unsaved edits in &ldquo;{item.name}&rdquo;. Save safely via Smart Save
                  before leaving, or discard changes.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setUnsavedGuardOpen(false)}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1f1b42] text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    Keep Editing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearEditorDraft(`${item.storageProviderId}:${item.path}`);
                      setUnsavedGuardOpen(false);
                      if (pendingActionAfterGuard === 'open_with') {
                        onOpenWith(item);
                      } else {
                        onClose();
                      }
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUnsavedGuardOpen(false);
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
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${item.name} viewer`}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-0 sm:p-3"
    >
      <div
        className={`flex flex-col bg-white dark:bg-[#0d0b1e] border border-slate-200 dark:border-indigo-400/20 shadow-2xl overflow-hidden transition-all ${
          fullScreen
            ? 'w-full h-full rounded-none'
            : 'w-full h-full sm:max-w-6xl sm:h-[92vh] sm:rounded-3xl'
        }`}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-indigo-400/20 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-[#13102b]">
          <div className="min-w-0 flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {item.name}
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums hidden sm:inline">
              {capability.formatLabel} · {capability.supportTier} · {formatBytes(item.size)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={handleGuardedOpenWith}
              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-indigo-400/20 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1e1a3d] cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              Open with
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadOrShare()}
              aria-label={isNativeAndroid() ? 'Share file' : 'Download file'}
              title={isNativeAndroid() ? 'Share file' : 'Download file'}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1e1a3d] cursor-pointer"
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
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1e1a3d] cursor-pointer"
            >
              {fullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleRequestClose}
              aria-label="Close viewer"
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-rose-500/15 hover:text-rose-500 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto relative">
          {kind === 'document' && (
            <DocumentStudioEditor
              item={item}
              onSaved={onSaved}
              onGoToFile={onGoToFile}
              onOpenTrash={onOpenTrash}
              onDiscardClose={onClose}
              beforeCloseGuardRef={childCloseGuardRef}
              onNotify={onNotify}
            />
          )}

          {kind === 'spreadsheet' && (
            <SpreadsheetStudioEditor
              item={item}
              onSaved={onSaved}
              onGoToFile={onGoToFile}
              onOpenTrash={onOpenTrash}
              onDiscardClose={onClose}
              beforeCloseGuardRef={childCloseGuardRef}
              onNotify={onNotify}
            />
          )}

          {kind === 'presentation' && (
            <PresentationStudioEditor
              item={item}
              onSaved={onSaved}
              onGoToFile={onGoToFile}
              onOpenTrash={onOpenTrash}
              onDiscardClose={onClose}
              beforeCloseGuardRef={childCloseGuardRef}
              onNotify={onNotify}
            />
          )}

          {kind === 'pdf' && (
            <PdfCanvasViewer
              item={item}
              onSaved={onSaved}
              onGoToFile={onGoToFile}
              onOpenTrash={onOpenTrash}
              onDiscardClose={onClose}
              beforeCloseGuardRef={childCloseGuardRef}
              onNotify={onNotify}
            />
          )}

          {kind === 'video' && (
            <MediaStudioPlayer
              item={item}
              onSaved={onSaved}
              onGoToFile={onGoToFile}
              onOpenTrash={onOpenTrash}
              onNotify={onNotify}
            />
          )}

          {kind === 'universal' && (
            <UniversalFormatStudio
              item={item}
              onSaved={onSaved}
              onGoToFile={onGoToFile}
              onOpenTrash={onOpenTrash}
              onDiscardClose={onClose}
              beforeCloseGuardRef={childCloseGuardRef}
              onNotify={onNotify}
            />
          )}

          {kind === 'other' && (
            <div className="w-full h-full flex items-center justify-center bg-slate-50 dark:bg-[#090716] p-6">
              <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#13102b] border border-slate-200 dark:border-indigo-400/20 p-6 text-center space-y-5 shadow-lg">
                <div className="mx-auto w-16 h-16 rounded-2xl bg-slate-100 dark:bg-[#1e1a3d] inline-flex items-center justify-center">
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
                    {capability.formatLabel} · {capability.supportTier} · {formatBytes(item.size)}
                  </p>
                  {capability.limitationNote && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                      {capability.limitationNote}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleOpenExternalApp()}
                    className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-semibold shadow-sm cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    {isNativeAndroid() ? 'Open with Installed App' : 'Download / Open'}
                  </button>
                  {isNativeAndroid() && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadOrShare()}
                      className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-indigo-400/25 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1e1a3d] text-xs font-semibold cursor-pointer"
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
        <div className="px-4 py-2 border-t border-slate-200 dark:border-indigo-400/15 bg-slate-50 dark:bg-[#13102b] text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span className="truncate font-mono">Path: /{item.path}</span>
          <span>{capability.supportTier}</span>
        </div>
      </div>
    </div>
  );
};
