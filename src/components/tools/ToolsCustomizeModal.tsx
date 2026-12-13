import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  RotateCcw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { ToolCategoryId, ToolboxPreferences } from '../../types/fileManager';
import {
  DEFAULT_CATEGORY_ORDER,
  TOOL_CATEGORIES,
  TOOL_REGISTRY,
} from '../../lib/toolsRegistry';
import { ToolIcon } from './ToolIconResolver';

interface ToolsCustomizeModalProps {
  open: boolean;
  prefs: ToolboxPreferences;
  onClose: () => void;
  onSave: (next: ToolboxPreferences) => void;
}

export function ToolsCustomizeModal({
  open,
  prefs,
  onClose,
  onSave,
}: ToolsCustomizeModalProps) {
  if (!open) return null;

  const moveCategory = (catId: ToolCategoryId, dir: -1 | 1) => {
    const order = [...prefs.categoryOrder];
    const idx = order.indexOf(catId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    onSave({ ...prefs, categoryOrder: order });
  };

  const toggleDisabled = (toolId: string) => {
    const set = new Set(prefs.disabledToolIds);
    if (set.has(toolId)) set.delete(toolId);
    else set.add(toolId);
    onSave({ ...prefs, disabledToolIds: [...set] });
  };

  const toggleFavorite = (toolId: string) => {
    const exists = prefs.favorites.includes(toolId);
    const nextFavs = exists
      ? prefs.favorites.filter((id) => id !== toolId)
      : [toolId, ...prefs.favorites];
    onSave({ ...prefs, favorites: nextFavs });
  };

  const handleReset = () => {
    onSave({
      favorites: ['batch_renamer', 'apk_analyzer', 'checksum_generator', 'file_encryption'],
      recentUsage: [],
      disabledToolIds: [],
      categoryOrder: [...DEFAULT_CATEGORY_ORDER],
      recentSearches: [],
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Customize Tools & Utilities
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Reorder categories, pin favorites, or hide tools you don&apos;t need. Saved automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customize modal"
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Category Reordering */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Category Order
            </h3>
            <div className="space-y-1.5">
              {prefs.categoryOrder.map((catId, index) => {
                const cat = TOOL_CATEGORIES[catId];
                if (!cat) return null;
                return (
                  <div
                    key={catId}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-xl inline-flex items-center justify-center ${cat.accentBg} ${cat.accentText}`}
                      >
                        <ToolIcon name={cat.iconName} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {cat.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {cat.subtitle}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveCategory(catId, -1)}
                        aria-label={`Move ${cat.name} up`}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-white dark:hover:bg-slate-800"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index === prefs.categoryOrder.length - 1}
                        onClick={() => moveCategory(catId, 1)}
                        aria-label={`Move ${cat.name} down`}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-white dark:hover:bg-slate-800"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* History Management */}
          <section className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Usage & Search History
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {prefs.recentUsage.length} recent tool(s) · {prefs.recentSearches.length} saved search(es)
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSave({ ...prefs, recentUsage: [], recentSearches: [] })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear History
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restore Defaults
              </button>
            </div>
          </section>

          {/* Enable / Disable & Pin Tools */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Show / Hide & Pin Tools ({TOOL_REGISTRY.length} Registered)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {TOOL_REGISTRY.map((tool) => {
                const disabled = prefs.disabledToolIds.includes(tool.id);
                const fav = prefs.favorites.includes(tool.id);
                return (
                  <div
                    key={tool.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ${
                      disabled
                        ? 'opacity-55 bg-slate-100/80 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800'
                        : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ToolIcon name={tool.iconName} className={`w-4 h-4 shrink-0 ${tool.iconTint}`} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {tool.name}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {TOOL_CATEGORIES[tool.category].shortName}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleFavorite(tool.id)}
                        title={fav ? 'Remove favorite' : 'Pin to favorites'}
                        className={`p-1 rounded-lg ${
                          fav ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'
                        }`}
                      >
                        <Star className="w-3.5 h-3.5" fill={fav ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleDisabled(tool.id)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold ${
                          disabled
                            ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                            : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {disabled ? 'Hidden' : 'Visible'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
