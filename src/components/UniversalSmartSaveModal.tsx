import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FolderOpen,
  Loader2,
  RefreshCw,
  Share2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildSmartCopyPath } from '../lib/fileCapabilityRegistry';
import { shareItemExternally } from '../lib/fileMediaLoader';
import { formatBytes } from '../lib/format';
import type { SmartSaveMode, SmartSaveResult, StorageItem } from '../types/fileManager';

export interface SmartSavePayload {
  content?: string;
  base64?: string;
  /** Target extension if exporting/converting (e.g. 'png', 'docx', 'xlsx', 'wav') */
  outputExtension?: string;
  formatLabel?: string;
}

interface UniversalSmartSaveModalProps {
  open: boolean;
  item: StorageItem;
  /** Called right before persisting to serialize the current editor document */
  preparePayload: () => Promise<SmartSavePayload> | SmartSavePayload;
  /** Optional honest conversion/loss warning shown before saving */
  conversionWarning?: string;
  /** Optional custom default extension for New Copy (e.g. 'docx' when converting .doc) */
  defaultOutputExtension?: string;
  /** Whether Replace Original is allowed (false when format conversion changes extension or unsupported) */
  allowReplaceOriginal?: boolean;
  replaceDisabledReason?: string;
  onClose: () => void;
  onSaved: (result: SmartSaveResult) => void;
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
}

type ModalStep = 'choose' | 'confirm_replace' | 'saving' | 'result';

function splitParentAndName(relPath: string): { parent: string; name: string } {
  const clean = (relPath || '').replace(/^\/+|\/+$/g, '');
  const idx = clean.lastIndexOf('/');
  if (idx === -1) return { parent: '', name: clean };
  return { parent: clean.slice(0, idx), name: clean.slice(idx + 1) };
}

export const UniversalSmartSaveModal: React.FC<UniversalSmartSaveModalProps> = ({
  open,
  item,
  preparePayload,
  conversionWarning,
  defaultOutputExtension,
  allowReplaceOriginal = true,
  replaceDisabledReason,
  onClose,
  onSaved,
  onGoToFile,
  onOpenTrash,
}) => {
  const [step, setStep] = useState<ModalStep>('choose');
  const [mode, setMode] = useState<SmartSaveMode>('copy');
  const [copyFileName, setCopyFileName] = useState('');
  const [copyFolder, setCopyFolder] = useState('');
  const [conflictName, setConflictName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<SmartSaveResult | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const defaultCopyPath = buildSmartCopyPath(item.path, defaultOutputExtension);
    const { parent, name } = splitParentAndName(defaultCopyPath);
    setCopyFolder(parent);
    setCopyFileName(name);
    setMode('copy');
    setStep('choose');
    setConflictName(null);
    setErrorMsg(null);
    setResult(null);
    setShareNote(null);
  }, [open, item.path, defaultOutputExtension]);

  if (!open) return null;

  const { parent: origFolder } = splitParentAndName(item.path);
  const displayLocation = origFolder ? `/${origFolder}/` : '/Internal Storage/';
  const targetCopyPath = copyFolder
    ? `${copyFolder.replace(/^\/+|\/+$/g, '')}/${copyFileName.trim()}`
    : copyFileName.trim();

  const executeSave = async (
    chosenMode: SmartSaveMode,
    overwriteCopy = false,
    overrideTargetPath?: string
  ) => {
    setErrorMsg(null);
    setConflictName(null);
    setStep('saving');

    try {
      const payload = await preparePayload();
      const effectiveTargetPath =
        chosenMode === 'copy'
          ? overrideTargetPath || targetCopyPath
          : item.path;

      const res = await api.smartSave({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        originalPath: item.path,
        mode: chosenMode,
        targetPath: effectiveTargetPath,
        content: payload.content,
        base64: payload.base64,
        overwriteCopy,
        formatLabel: payload.formatLabel,
      });

      setResult(res);
      setStep('result');
      if (res.ok) {
        onSaved(res);
      }
    } catch (err) {
      const typedErr = err as Error & {
        status?: number;
        payload?: { conflict?: boolean; itemName?: string };
      };
      if (typedErr.status === 409 || typedErr.payload?.conflict) {
        setConflictName(typedErr.payload?.itemName || copyFileName);
        setStep('choose');
        return;
      }
      setErrorMsg(typedErr.message || 'Save failed. Your original file was not modified.');
      setStep('choose');
    }
  };

  const handlePrimaryContinue = () => {
    setErrorMsg(null);
    if (mode === 'copy') {
      const trimmed = copyFileName.trim();
      if (!trimmed || trimmed.includes('/') || trimmed.includes('\\')) {
        setErrorMsg('Enter a valid file name without path separators.');
        return;
      }
      if (targetCopyPath.replace(/^\/+/, '') === item.path.replace(/^\/+/, '')) {
        setErrorMsg('New copy name must differ from the original file. Choose Replace Original instead.');
        return;
      }
      void executeSave('copy', false);
    } else {
      setStep('confirm_replace');
    }
  };

  const handleShareSaved = async () => {
    if (!result?.savedPath) return;
    const { name } = splitParentAndName(result.savedPath);
    const savedItem: StorageItem = {
      ...item,
      id: result.savedPath,
      path: result.savedPath,
      name,
      size: result.size,
      modifiedAt: result.modifiedAt,
    };
    const res = await shareItemExternally(savedItem);
    setShareNote(res.message);
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Save File Options"
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-[#100e24] border border-indigo-400/20 text-slate-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-white">
              {step === 'choose' && 'Save Edited File'}
              {step === 'confirm_replace' && 'Confirm Replace Original'}
              {step === 'saving' && 'Saving & Verifying...'}
              {step === 'result' && (result?.ok ? 'File Saved Safely' : 'Save Did Not Complete')}
            </h2>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              {item.name} · {displayLocation}
            </p>
          </div>
          {step !== 'saving' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close save dialog"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {conversionWarning && step !== 'result' && (
            <div className="flex items-start gap-3 rounded-xl bg-amber-500/10 border border-amber-400/25 p-3.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <p className="leading-relaxed">{conversionWarning}</p>
            </div>
          )}

          {step === 'choose' && (
            <>
              {/* Option 1: Save as New Copy */}
              <button
                type="button"
                onClick={() => {
                  setMode('copy');
                  setConflictName(null);
                  setErrorMsg(null);
                }}
                className={`w-full text-left rounded-2xl p-4 border transition-all ${
                  mode === 'copy'
                    ? 'bg-indigo-500/15 border-indigo-400/60 ring-1 ring-indigo-400/30'
                    : 'bg-white/[0.03] border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center shrink-0">
                    <Copy className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">Save as New Copy</span>
                      <span className="text-[11px] font-medium text-indigo-300">Recommended</span>
                    </div>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                      Keeps the original file completely untouched and creates a new edited file.
                    </p>
                  </div>
                </div>
              </button>

              {mode === 'copy' && (
                <div className="rounded-xl bg-[#0a0918] border border-white/10 p-3.5 space-y-2.5">
                  <label className="block text-xs font-medium text-slate-300" htmlFor="smart-save-copy-name">
                    New File Name
                  </label>
                  <input
                    id="smart-save-copy-name"
                    type="text"
                    value={copyFileName}
                    onChange={(e) => {
                      setCopyFileName(e.target.value);
                      setConflictName(null);
                    }}
                    className="w-full h-11 px-3.5 rounded-xl bg-white/5 border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400"
                    placeholder="filename_edited.ext"
                  />
                  <p className="text-[11px] text-slate-400">
                    Destination: <span className="text-slate-200 font-mono">{displayLocation}{copyFileName.trim() || '...'}</span>
                  </p>
                </div>
              )}

              {/* Option 2: Replace Original & Move Original to Trash */}
              <button
                type="button"
                disabled={!allowReplaceOriginal}
                onClick={() => {
                  setMode('replace_with_trash');
                  setConflictName(null);
                  setErrorMsg(null);
                }}
                className={`w-full text-left rounded-2xl p-4 border transition-all ${
                  !allowReplaceOriginal
                    ? 'opacity-45 cursor-not-allowed bg-white/[0.02] border-white/10'
                    : mode === 'replace_with_trash'
                    ? 'bg-violet-500/15 border-violet-400/60 ring-1 ring-violet-400/30'
                    : 'bg-white/[0.03] border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-violet-500/20 text-violet-300 flex items-center justify-center shrink-0">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-sm font-semibold text-white">
                      Replace Original & Move Original to Trash
                    </span>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                      {!allowReplaceOriginal && replaceDisabledReason
                        ? replaceDisabledReason
                        : 'Writes and verifies the edited file first, moves the original safely to Trash, then replaces it.'}
                    </p>
                  </div>
                </div>
              </button>

              {conflictName && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3.5 space-y-2.5">
                  <p className="text-xs text-amber-200 leading-relaxed">
                    A file named <span className="font-semibold text-white">{conflictName}</span> already exists. ZManager never overwrites silently.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const dot = copyFileName.lastIndexOf('.');
                        const stamped =
                          dot > 0
                            ? `${copyFileName.slice(0, dot)}_${Date.now().toString().slice(-4)}${copyFileName.slice(dot)}`
                            : `${copyFileName}_${Date.now().toString().slice(-4)}`;
                        setCopyFileName(stamped);
                        setConflictName(null);
                      }}
                      className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white"
                    >
                      Auto-Rename Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => void executeSave('copy', true)}
                      className="h-9 px-3 rounded-lg bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/40 text-xs font-medium text-amber-100"
                    >
                      Overwrite Existing Copy
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-400/30 p-3 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}
            </>
          )}

          {step === 'confirm_replace' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-violet-500/10 border border-violet-400/30 p-4 space-y-3">
                <div className="flex items-center gap-2.5 text-violet-200 font-semibold text-sm">
                  <ShieldAlert className="w-5 h-5 text-violet-400 shrink-0" />
                  <span>Review Verified Replacement</span>
                </div>
                <dl className="grid grid-cols-[96px_1fr] gap-y-2 text-xs">
                  <dt className="text-slate-400">Original File</dt>
                  <dd className="text-white font-medium break-all">{item.name}</dd>
                  <dt className="text-slate-400">Location</dt>
                  <dd className="text-slate-200 font-mono break-all">{displayLocation}</dd>
                  <dt className="text-slate-400">Output Format</dt>
                  <dd className="text-slate-200 uppercase">
                    {defaultOutputExtension || item.extension || 'Original'}
                  </dd>
                </dl>
                <div className="pt-2 border-t border-white/10 space-y-1.5 text-xs text-slate-200">
                  <p>1. Your edited file is written to temporary storage and verified first.</p>
                  <p>2. The original file will be moved to Trash (Recycle Bin) and can be restored anytime.</p>
                  <p>3. The verified edited file will take its place. If any step fails, the original is automatically restored.</p>
                </div>
              </div>
            </div>
          )}

          {step === 'saving' && (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-9 h-9 text-indigo-400 animate-spin" />
              <p className="text-sm font-medium text-white">
                {mode === 'replace_with_trash'
                  ? 'Writing temporary output, moving original to Trash, and verifying...'
                  : 'Writing and verifying new copy...'}
              </p>
              <p className="text-xs text-slate-400">Please wait until verification completes.</p>
            </div>
          )}

          {step === 'result' && result && (
            <div className="space-y-4">
              {result.ok ? (
                <div className="rounded-2xl bg-emerald-500/10 border border-emerald-400/30 p-4 space-y-2.5">
                  <div className="flex items-center gap-2.5 text-emerald-300 font-semibold text-sm">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>
                      {result.mode === 'replace_with_trash'
                        ? 'Replaced Original & Moved Original to Trash'
                        : 'Saved Verified New Copy'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 font-mono break-all">
                    /{result.savedPath}
                  </p>
                  <p className="text-xs text-slate-400">
                    Verified size: {formatBytes(result.size)}
                    {result.trashEntry ? ' · Original safely stored in Trash (restorable)' : ' · Original left untouched'}
                  </p>
                  {shareNote && (
                    <p className="text-xs text-indigo-300 pt-1">{shareNote}</p>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl bg-rose-500/10 border border-rose-400/30 p-4 space-y-3">
                  <div className="flex items-center gap-2.5 text-rose-300 font-semibold text-sm">
                    <AlertTriangle className="w-5 h-5 shrink-0" />
                    <span>Replacement Failed — Data Protected</span>
                  </div>
                  <p className="text-xs text-rose-100 leading-relaxed">
                    {result.recovery?.details || result.message || 'Could not complete replacement.'}
                  </p>
                  {result.recovery?.preservedTempPath && (
                    <p className="text-[11px] text-slate-300 font-mono break-all">
                      Preserved edited file: /{result.recovery.preservedTempPath}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('copy');
                      setStep('choose');
                    }}
                    className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white flex items-center gap-2"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Save as New Copy Instead
                  </button>
                </div>
              )}

              {result.ok && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {onGoToFile && (
                    <button
                      type="button"
                      onClick={() => {
                        onGoToFile(result.savedPath);
                        onClose();
                      }}
                      className="h-11 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-1.5"
                    >
                      <FolderOpen className="w-4 h-4" />
                      Go to File
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleShareSaved()}
                    className="h-11 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-1.5"
                  >
                    <Share2 className="w-4 h-4" />
                    Share
                  </button>
                  {result.trashEntry && onOpenTrash && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenTrash();
                        onClose();
                      }}
                      className="h-11 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-4 h-4" />
                      View Trash
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {step === 'choose' && (
          <div className="flex items-center justify-end gap-2.5 px-5 py-4 border-t border-white/10 bg-[#0b091a]">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-xl bg-white/5 hover:bg-white/10 text-sm font-medium text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handlePrimaryContinue}
              className="h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25"
            >
              {mode === 'copy' ? 'Save New Copy' : 'Continue to Confirm'}
            </button>
          </div>
        )}

        {step === 'confirm_replace' && (
          <div className="flex items-center justify-between gap-2.5 px-5 py-4 border-t border-white/10 bg-[#0b091a]">
            <button
              type="button"
              onClick={() => setStep('choose')}
              className="h-11 px-4 rounded-xl bg-white/5 hover:bg-white/10 text-sm font-medium text-slate-300"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => void executeSave('replace_with_trash')}
              className="h-11 px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-sm font-semibold text-white shadow-lg shadow-violet-600/25"
            >
              Confirm & Replace Original
            </button>
          </div>
        )}

        {step === 'result' && (
          <div className="flex items-center justify-end gap-2.5 px-5 py-4 border-t border-white/10 bg-[#0b091a]">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
