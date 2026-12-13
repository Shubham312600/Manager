import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Layers, Smartphone, X } from 'lucide-react';
import {
  AVAILABLE_HANDLERS,
  buildFileTypeKey,
  buildNativeAndroidHandlers,
  getCompatibleHandlers,
  normalizeExtension,
  resolveEffectiveMimeType,
} from '../lib/appAssociationEngine';
import { isNativeAndroid, queryNativeCompatibleApps } from '../lib/capacitorNative';
import { formatBytes } from '../lib/format';
import type {
  AppAssociationMode,
  AppAssociationRecord,
  HandlerApp,
  StorageItem,
} from '../types/fileManager';
import { FileIcon } from './FileIcon';

interface OpenWithModalProps {
  item: StorageItem;
  existingAssociation: AppAssociationRecord | null;
  staleReason?: string;
  onClose: () => void;
  onExecuteOpen: (handler: HandlerApp, persistMode?: AppAssociationMode) => void;
  onSaveAskEveryTime: (fileTypeKey: string, extension: string, mimeType: string) => void;
}

export const OpenWithModal: React.FC<OpenWithModalProps> = ({
  item,
  existingAssociation,
  staleReason,
  onClose,
  onExecuteOpen,
  onSaveAskEveryTime,
}) => {
  const normExt = normalizeExtension(item.extension || item.name);
  const effectiveMime = resolveEffectiveMimeType(normExt, item.mimeType);
  const fileTypeKey = buildFileTypeKey(normExt, effectiveMime);
  const [nativeHandlers, setNativeHandlers] = useState<HandlerApp[]>([]);

  useEffect(() => {
    if (!isNativeAndroid()) {
      setNativeHandlers([]);
      return;
    }
    const res = queryNativeCompatibleApps(item.path, effectiveMime);
    if (res.ok && res.apps.length > 0) {
      setNativeHandlers(buildNativeAndroidHandlers(res.apps, normExt, effectiveMime));
    } else {
      setNativeHandlers([]);
    }
  }, [item.path, normExt, effectiveMime]);

  const compatibleHandlers = useMemo(() => {
    const builtIns = getCompatibleHandlers(normExt, effectiveMime, AVAILABLE_HANDLERS);
    return [...builtIns, ...nativeHandlers];
  }, [normExt, effectiveMime, nativeHandlers]);

  const initialSelectedId =
    (existingAssociation?.handlerId &&
      compatibleHandlers.some((h) => h.id === existingAssociation.handlerId) &&
      existingAssociation.handlerId) ||
    compatibleHandlers[0]?.id ||
    '';

  const [selectedId, setSelectedId] = useState<string>(initialSelectedId);

  useEffect(() => {
    if (
      existingAssociation?.handlerId &&
      compatibleHandlers.some((h) => h.id === existingAssociation.handlerId)
    ) {
      setSelectedId(existingAssociation.handlerId);
    } else if (!compatibleHandlers.some((h) => h.id === selectedId) && compatibleHandlers[0]) {
      setSelectedId(compatibleHandlers[0].id);
    }
  }, [compatibleHandlers, existingAssociation?.handlerId, selectedId]);

  const selectedHandler = compatibleHandlers.find((h) => h.id === selectedId) || null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Open with chooser for ${item.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            Open with
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel Open with"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Target File Summary */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900/50 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
          <FileIcon isDirectory={false} extension={normExt} mimeType={effectiveMime} />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {item.name}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {normExt ? `.${normExt.toUpperCase()}` : 'Unknown type'} · {effectiveMime} ·{' '}
              {formatBytes(item.size)}
            </div>
          </div>
        </div>

        {staleReason && (
          <div className="mx-5 mt-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{staleReason}</span>
          </div>
        )}

        {/* Compatible Handlers */}
        <div className="p-5 space-y-2.5 max-h-[45vh] overflow-y-auto">
          {compatibleHandlers.length === 0 ? (
            <p className="text-sm text-slate-500">
              No compatible handler is available for this file type.
            </p>
          ) : (
            compatibleHandlers.map((handler) => {
              const active = selectedId === handler.id;
              return (
                <button
                  key={handler.id}
                  type="button"
                  onClick={() => setSelectedId(handler.id)}
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
                    active
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-500/15'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {handler.category === 'android_app' && (
                      handler.iconBase64 ? (
                        <img
                          src={`data:image/png;base64,${handler.iconBase64}`}
                          alt=""
                          className="w-8 h-8 rounded-lg object-contain shrink-0 mt-0.5"
                        />
                      ) : (
                        <span className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0 mt-0.5">
                          <Smartphone className="w-4 h-4" />
                        </span>
                      )
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2 flex-wrap">
                        <span>{handler.label}</span>
                        <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          {handler.isBuiltIn
                            ? 'Built-in'
                            : handler.category === 'android_app'
                            ? 'Installed Android App'
                            : 'External / Browser'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {handler.description}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full border shrink-0 mt-0.5 flex items-center justify-center ${
                      active
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {active && <Check className="w-3 h-3" />}
                  </span>
                </button>
              );
            })
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2">
            Saved preferences apply inside ZManager only and never modify Android or OS
            system-wide default apps.
          </p>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onSaveAskEveryTime(fileTypeKey, normExt, effectiveMime);
              onClose();
            }}
            className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
          >
            Set to &ldquo;Ask every time&rdquo;
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedHandler}
              onClick={() => selectedHandler && onExecuteOpen(selectedHandler)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              Just Once
            </button>
            <button
              type="button"
              disabled={!selectedHandler}
              onClick={() =>
                selectedHandler &&
                onExecuteOpen(selectedHandler, selectedHandler.isBuiltIn ? 'built_in' : 'always')
              }
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-40"
            >
              Always
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
