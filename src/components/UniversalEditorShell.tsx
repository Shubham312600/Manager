import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  Info,
  MoreVertical,
  Redo2,
  RotateCcw,
  Save,
  Share2,
  Undo2,
} from 'lucide-react';
import { formatBytes } from '../lib/format';
import type { FileFormatCapability } from '../lib/fileCapabilityRegistry';
import type { StorageItem } from '../types/fileManager';

export interface EditorOverflowAction {
  label: string;
  onClick: () => void;
  danger?: boolean;
}

interface UniversalEditorShellProps {
  item: StorageItem;
  capability: FileFormatCapability;
  isDirty: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onSave?: () => void;
  saveLabel?: string;
  saveDisabled?: boolean;
  onClose: () => void;
  onOpenWith?: () => void;
  onShare?: () => void;
  overflowActions?: EditorOverflowAction[];
  /** Optional secondary notice (e.g. magic-byte mismatch or sensitive .env warning) */
  warningBanner?: string | null;
  /** Optional draft recovery prompt */
  draftAvailableAt?: number | null;
  onRestoreDraft?: () => void;
  onDiscardDraft?: () => void;
  /** Optional extra controls rendered right beneath the top bar */
  subToolbar?: React.ReactNode;
  children: React.ReactNode;
}

export const UniversalEditorShell: React.FC<UniversalEditorShellProps> = ({
  item,
  capability,
  isDirty,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onSave,
  saveLabel,
  saveDisabled = false,
  onClose,
  onOpenWith,
  onShare,
  overflowActions = [],
  warningBanner,
  draftAvailableAt,
  onRestoreDraft,
  onDiscardDraft,
  subToolbar,
  children,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [showLimitationInfo, setShowLimitationInfo] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const handleBack = () => {
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  };

  const primarySaveLabel =
    saveLabel ||
    (capability.supportTier === 'Convert'
      ? 'Export'
      : capability.supportTier === 'Annotate'
      ? 'Save PDF'
      : 'Save');

  return (
    <div className="flex flex-col h-full w-full bg-[#070614] text-slate-100 select-none overflow-hidden">
      {/* Top Bar — ZManager Dark Navy & Indigo-Violet */}
      <header className="flex items-center justify-between gap-2 px-2.5 sm:px-4 h-14 shrink-0 bg-[#0d0b21] border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={handleBack}
            aria-label="Back to files"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 shrink-0 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <h1 className="text-sm font-semibold text-white truncate">{item.name}</h1>
              {isDirty && (
                <span
                  title="Unsaved changes"
                  aria-label="Unsaved changes"
                  className="w-2 h-2 rounded-full bg-indigo-400 shrink-0"
                />
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {capability.formatLabel} · {capability.supportTier} · {formatBytes(item.size)}
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {onUndo && (
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo"
              title="Undo"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
            >
              <Undo2 className="w-4 h-4" />
            </button>
          )}
          {onRedo && (
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo"
              title="Redo"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          )}

          {onSave && (capability.flags.edit || capability.flags.annotate || capability.flags.export) && (
            <button
              type="button"
              onClick={onSave}
              disabled={saveDisabled}
              className="h-10 px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 shadow-md shadow-indigo-600/25 transition-colors ml-1"
            >
              <Save className="w-4 h-4" />
              <span>{primarySaveLabel}</span>
            </button>
          )}

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="More options"
              aria-expanded={menuOpen}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-1.5 w-52 rounded-2xl bg-[#151230] border border-white/15 shadow-2xl py-1.5 z-50">
                {capability.limitationNote && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowLimitationInfo((v) => !v);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-slate-200 hover:bg-white/10 flex items-center gap-2.5"
                  >
                    <Info className="w-4 h-4 text-indigo-300" />
                    Format Capabilities
                  </button>
                )}
                {onShare && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onShare();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-slate-200 hover:bg-white/10 flex items-center gap-2.5"
                  >
                    <Share2 className="w-4 h-4 text-slate-300" />
                    Share File
                  </button>
                )}
                {onOpenWith && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenWith();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-slate-200 hover:bg-white/10 flex items-center gap-2.5"
                  >
                    <ExternalLink className="w-4 h-4 text-slate-300" />
                    Open With...
                  </button>
                )}
                {overflowActions.map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      act.onClick();
                    }}
                    className={`w-full px-3.5 py-2.5 text-left text-xs hover:bg-white/10 flex items-center gap-2.5 ${
                      act.danger ? 'text-rose-300' : 'text-slate-200'
                    }`}
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Draft recovery banner */}
      {draftAvailableAt && onRestoreDraft && onDiscardDraft && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-indigo-500/15 border-b border-indigo-400/25 text-xs text-indigo-100 shrink-0">
          <div className="flex items-center gap-2">
            <RotateCcw className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
            <span>
              Unsaved draft found from {new Date(draftAvailableAt).toLocaleTimeString()}.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRestoreDraft}
              className="h-7 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
            >
              Restore Draft
            </button>
            <button
              type="button"
              onClick={onDiscardDraft}
              className="h-7 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Honest Warning / Limitation Banner */}
      {(warningBanner || showLimitationInfo) && (
        <div className="flex items-start justify-between gap-3 px-4 py-2 bg-amber-500/10 border-b border-amber-400/20 text-xs text-amber-200 shrink-0">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{warningBanner || capability.limitationNote}</span>
          </div>
          {showLimitationInfo && !warningBanner && (
            <button
              type="button"
              onClick={() => setShowLimitationInfo(false)}
              className="text-amber-300 hover:text-white text-[11px] font-medium shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Contextual Sub-toolbar */}
      {subToolbar && (
        <div className="shrink-0 bg-[#0b091c] border-b border-white/10">{subToolbar}</div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-text">{children}</div>

      {/* Unsaved Changes Confirmation Dialog */}
      {confirmDiscardOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Unsaved changes"
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#121028] border border-white/15 p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-white">Unsaved Changes</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              You have unsaved edits in <span className="font-semibold text-white">{item.name}</span>. Save before leaving or discard your changes?
            </p>
            <div className="flex flex-col gap-2">
              {onSave && (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDiscardOpen(false);
                    onSave();
                  }}
                  className="h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white"
                >
                  Save Options
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  onDiscardDraft?.();
                  onClose();
                }}
                className="h-11 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-sm font-medium text-rose-200"
              >
                Discard Changes & Close
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscardOpen(false)}
                className="h-11 rounded-xl bg-white/5 hover:bg-white/10 text-sm font-medium text-slate-300"
              >
                Keep Editing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
