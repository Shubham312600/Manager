import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Copy,
  Download,
  GitCompare,
  GripVertical,
  Pencil,
  Scissors,
  Share2,
  Star,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { StorageItem } from '../types/fileManager';

const TIP_DISMISSED_KEY = 'nexus_mt_longpress_tip_dismissed';

interface MtContextMenuModalProps {
  item: StorageItem;
  sideLabel: 'left' | 'right';
  sameFolderInOpposite: boolean;
  onClose: () => void;
  onCopyToOpposite: () => void;
  onCopySingleWindow: () => void;
  onMoveToOpposite: () => void;
  onMoveSingleWindow: () => void;
  onDelete: () => void;
  onRename: () => void;
  onCompress: () => void;
  onProperties: () => void;
  onShare: () => void;
  onOpenWith: () => void;
  onAddBookmark: () => void;
  onToggleFavorite: () => void;
  onCopyPath: () => void;
  onStartReorder?: () => void;
  onCompareWithOpposite?: () => void;
}

export const MtContextMenuModal: React.FC<MtContextMenuModalProps> = ({
  item,
  sameFolderInOpposite,
  onClose,
  onCopyToOpposite,
  onCopySingleWindow,
  onMoveToOpposite,
  onMoveSingleWindow,
  onDelete,
  onRename,
  onCompress,
  onProperties,
  onShare,
  onOpenWith,
  onAddBookmark,
  onToggleFavorite,
  onCopyPath,
  onStartReorder,
  onCompareWithOpposite,
}) => {
  const [tipDismissed, setTipDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TIP_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [toolsExpanded, setToolsExpanded] = useState(false);

  const pressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const openedAtRef = useRef<number>(Date.now());
  const freshPointerStartedRef = useRef(false);

  useEffect(() => {
    openedAtRef.current = Date.now();
    freshPointerStartedRef.current = false;
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection clear failures
    }
    return () => {
      if (pressTimerRef.current) {
        clearTimeout(pressTimerRef.current);
      }
    };
  }, []);

  const isCarryoverGesture = () =>
    !freshPointerStartedRef.current && Date.now() - openedAtRef.current < 450;

  const dismissTip = () => {
    setTipDismissed(true);
    try {
      localStorage.setItem(TIP_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage failures
    }
  };

  const makeLongPressHandlers = (
    onShortTap: () => void,
    onLongPress: () => void,
    disabled = false
  ) => {
    if (disabled) {
      return {
        onClick: (e: React.MouseEvent) => e.preventDefault(),
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      };
    }

    const startPress = () => {
      freshPointerStartedRef.current = true;
      longPressFiredRef.current = false;
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
      pressTimerRef.current = window.setTimeout(() => {
        longPressFiredRef.current = true;
        onClose();
        onLongPress();
      }, 480);
    };

    const cancelPress = () => {
      if (pressTimerRef.current) {
        clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
    };

    return {
      onPointerDown: startPress,
      onPointerUp: cancelPress,
      onPointerLeave: cancelPress,
      onPointerCancel: cancelPress,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        cancelPress();
        // Ignore the native contextmenu event carrying over from the long-press that opened this modal
        if (isCarryoverGesture()) return;
        longPressFiredRef.current = true;
        onClose();
        onLongPress();
      },
      onClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isCarryoverGesture()) return;
        if (longPressFiredRef.current) {
          longPressFiredRef.current = false;
          return;
        }
        cancelPress();
        onClose();
        onShortTap();
      },
    };
  };

  const isFolder = item.isDirectory;
  const moveOppositeDisabled = sameFolderInOpposite;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Actions for ${item.name}`}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={() => {
        freshPointerStartedRef.current = true;
      }}
      onClick={(e) => {
        if (isCarryoverGesture()) return;
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 select-none touch-no-callout"
    >
      <div
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#2a2b2f] border border-slate-200 dark:border-white/10 shadow-2xl overflow-hidden select-none touch-no-callout"
      >
        {/* Item title header for clarity */}
        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between gap-2 bg-slate-50/80 dark:bg-white/[0.03] select-none touch-no-callout">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate select-none touch-no-callout">
            {item.name}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close item actions"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dismissible MT Manager Long-Press Tip Bar */}
        {!tipDismissed && (
          <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-white/10 bg-slate-50 dark:bg-[#32343a] flex items-center justify-between gap-3">
            <p className="text-[12px] leading-snug text-slate-600 dark:text-slate-300">
              Menus marked with{' '}
              <span
                aria-hidden="true"
                className="inline-block w-2 h-2 rounded-full bg-blue-500 align-middle mx-0.5"
              />{' '}
              support long press for a single-window operation
            </p>
            <button
              type="button"
              onClick={dismissTip}
              aria-label="Dismiss single-window tip"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 2-Column MT Manager Context Menu Grid */}
        <div className="grid grid-cols-2 p-2 gap-0.5 text-[14px]">
          {/* Row 1: Copy -> ● | Move -> ● */}
          <button
            type="button"
            title="Tap: copy to opposite window. Long-press or right-click: copy in current window."
            {...makeLongPressHandlers(onCopyToOpposite, onCopySingleWindow)}
            className="px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 active:bg-slate-200 dark:active:bg-white/15 transition-colors cursor-pointer select-none"
          >
            <Copy className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300 shrink-0" />
            <span className="inline-flex items-center gap-1.5 truncate">
              Copy -&gt;
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
            </span>
          </button>

          <button
            type="button"
            title={
              moveOppositeDisabled
                ? 'Both windows are in the same folder. Long-press to move within single window.'
                : 'Tap: move to opposite window. Long-press or right-click: move within single window.'
            }
            {...makeLongPressHandlers(
              moveOppositeDisabled ? onMoveSingleWindow : onMoveToOpposite,
              onMoveSingleWindow
            )}
            className={`px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium transition-colors cursor-pointer select-none ${
              moveOppositeDisabled
                ? 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'
                : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 active:bg-slate-200 dark:active:bg-white/15'
            }`}
          >
            <Scissors className="w-[18px] h-[18px] shrink-0" />
            <span className="inline-flex items-center gap-1.5 truncate">
              Move -&gt;
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
            </span>
          </button>

          {/* Row 2: Delete | Rename */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onDelete();
            }}
            className="px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-300 transition-colors cursor-pointer"
          >
            <Trash2 className="w-[18px] h-[18px] shrink-0" />
            <span className="truncate">Delete</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onRename();
            }}
            className="px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Pencil className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300 shrink-0" />
            <span className="truncate">Rename</span>
          </button>

          {/* Row 3: Tools | Compress */}
          <button
            type="button"
            onClick={() => setToolsExpanded((v) => !v)}
            aria-expanded={toolsExpanded}
            className={`px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium transition-colors cursor-pointer ${
              toolsExpanded
                ? 'bg-blue-600/15 text-blue-600 dark:text-sky-400'
                : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10'
            }`}
          >
            <Wrench className="w-[18px] h-[18px] shrink-0" />
            <span className="truncate">Tools</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onCompress();
            }}
            className="px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Download className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300 shrink-0" />
            <span className="truncate">Compress</span>
          </button>

          {/* Row 4: Properties | Share */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onProperties();
            }}
            className="px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <AlertCircle className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300 shrink-0" />
            <span className="truncate">Properties</span>
          </button>

          <button
            type="button"
            disabled={isFolder}
            onClick={() => {
              if (isFolder) return;
              onClose();
              onShare();
            }}
            className={`px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium transition-colors ${
              isFolder
                ? 'text-slate-300 dark:text-slate-500 cursor-not-allowed'
                : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer'
            }`}
          >
            <Share2 className="w-[18px] h-[18px] shrink-0" />
            <span className="truncate">Share</span>
          </button>

          {/* Row 5: Open with... | Add bookmark */}
          <button
            type="button"
            disabled={isFolder}
            onClick={() => {
              if (isFolder) return;
              onClose();
              onOpenWith();
            }}
            className={`px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium transition-colors ${
              isFolder
                ? 'text-slate-300 dark:text-slate-500 cursor-not-allowed'
                : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer'
            }`}
          >
            <Check className="w-[18px] h-[18px] shrink-0" />
            <span className="truncate">Open with...</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onAddBookmark();
            }}
            className="px-3.5 py-3 rounded-xl flex items-center gap-3 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <BookmarkPlus className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300 shrink-0" />
            <span className="truncate">Add bookmark</span>
          </button>
        </div>

        {/* Expandable Tools Sub-Panel */}
        {toolsExpanded && (
          <div className="px-3 pb-3 pt-1.5 border-t border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-black/20 grid grid-cols-2 gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                onClose();
                onToggleFavorite();
              }}
              className="px-3 py-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center gap-2 font-medium cursor-pointer"
            >
              <Star className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Add to Favorites</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onCopyPath();
              }}
              className="px-3 py-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center gap-2 font-medium cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              <span className="truncate">Copy Full Path</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onCopySingleWindow();
              }}
              className="px-3 py-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center gap-2 font-medium cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span className="truncate">Duplicate Here</span>
            </button>
            {onStartReorder && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartReorder();
                }}
                className="px-3 py-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center gap-2 font-medium cursor-pointer"
              >
                <GripVertical className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span className="truncate">Reorder Items</span>
              </button>
            )}
            {onCompareWithOpposite && !isFolder && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCompareWithOpposite();
                }}
                className="px-3 py-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center gap-2 font-medium cursor-pointer"
              >
                <GitCompare className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                <span className="truncate">Compare File</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
