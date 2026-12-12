import React from 'react';
import {
  Archive,
  ArrowLeftRight,
  Bookmark,
  ChevronRight,
  Clock,
  Columns2,
  CopyCheck,
  GitCompare,
  Hammer,
  PieChart,
  Search,
  Settings,
  Sliders,
  Star,
  Trash2,
} from 'lucide-react';
import type { OverviewResponse } from '../lib/api';
import type { NavSection } from '../types/fileManager';
import { formatBytes } from '../lib/format';

interface ToolsHubViewProps {
  overview: OverviewResponse | null;
  onNavigate: (section: NavSection, path?: string, category?: string) => void;
  onOpenGlobalSearch: () => void;
}

export const ToolsHubView: React.FC<ToolsHubViewProps> = ({
  overview,
  onNavigate,
  onOpenGlobalSearch,
}) => {
  const toolCards: Array<{
    id: string;
    title: string;
    description: string;
    metric?: string;
    icon: React.ComponentType<{ className?: string }>;
    tint: string;
    onClick: () => void;
  }> = [
    {
      id: 'app_builder',
      title: 'App Builder Studio',
      description: 'Build & live-preview web apps from source, or create & edit any file format.',
      icon: Hammer,
      tint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
      onClick: () => onNavigate('app_builder'),
    },
    {
      id: 'storage_analyzer',
      title: 'Storage Analyzer',
      description: 'Inspect category usage, largest files, and folder footprints.',
      metric: overview ? formatBytes(overview.analysis.managedUsedBytes) : undefined,
      icon: PieChart,
      tint: 'bg-blue-500/12 text-blue-600 dark:text-blue-400',
      onClick: () => onNavigate('storage_analyzer'),
    },
    {
      id: 'duplicates',
      title: 'Duplicate Finder',
      description: 'Scan files using SHA-256 hashes to find and clean identical copies.',
      icon: CopyCheck,
      tint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
      onClick: () => onNavigate('duplicates'),
    },
    {
      id: 'archives',
      title: 'Archive Manager',
      description: 'Inspect, verify, extract, and create ZIP and TAR archives.',
      icon: Archive,
      tint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
      onClick: () => onNavigate('archives'),
    },
    {
      id: 'dual_pane',
      title: 'Dual-Pane Browser',
      description: 'Compare two folders side-by-side and transfer items quickly.',
      icon: Columns2,
      tint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
      onClick: () => onNavigate('dual_pane'),
    },
    {
      id: 'compare',
      title: 'File Compare',
      description: 'Line-by-line diff and SHA-256 comparison for text and config files.',
      icon: GitCompare,
      tint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
      onClick: () => onNavigate('compare'),
    },
    {
      id: 'recycle_bin',
      title: 'Recycle Bin',
      description: 'Recover deleted files or permanently free up storage space.',
      metric: overview ? `${overview.recycleBinCount} items` : undefined,
      icon: Trash2,
      tint: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
      onClick: () => onNavigate('recycle_bin'),
    },
    {
      id: 'transfers',
      title: 'Transfer History',
      description: 'Review completed copy, move, upload, rename, and delete jobs.',
      metric: overview ? `${overview.operations.length} recent` : undefined,
      icon: ArrowLeftRight,
      tint: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
      onClick: () => onNavigate('transfers'),
    },
    {
      id: 'search',
      title: 'Global File Search',
      description: 'Search across all local folders and filter by media or document type.',
      icon: Search,
      tint: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
      onClick: onOpenGlobalSearch,
    },
  ];

  const libraryLinks: Array<{
    id: NavSection;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string }>;
    color: string;
  }> = [
    {
      id: 'favorites',
      label: 'Favorites',
      count: overview?.favorites.length ?? 0,
      icon: Star,
      color: 'text-amber-500',
    },
    {
      id: 'bookmarks',
      label: 'Bookmarks',
      count: overview?.bookmarks.length ?? 0,
      icon: Bookmark,
      color: 'text-blue-500',
    },
    {
      id: 'recent',
      label: 'Recent Files',
      count: overview?.recentFiles.length ?? 0,
      icon: Clock,
      color: 'text-emerald-500',
    },
    {
      id: 'settings',
      label: 'App Associations & Preferences',
      count: 0,
      icon: Sliders,
      color: 'text-indigo-500',
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 py-5 lg:px-8 lg:py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Tools &amp; Utilities
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Clean duplicates, inspect archives, analyze disk usage, and compare files
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 transition-colors self-start cursor-pointer"
        >
          <Settings className="w-4 h-4" />
          <span>Preferences</span>
        </button>
      </div>

      {/* Primary Utility Grid */}
      <section aria-label="Power Tools">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {toolCards.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={tool.onClick}
                className="text-left rounded-2xl p-4 bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 hover:border-blue-400 dark:hover:border-blue-500/50 shadow-2xs transition-all flex flex-col justify-between gap-4 cursor-pointer group active:scale-[0.99]"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className={`w-11 h-11 rounded-xl inline-flex items-center justify-center shrink-0 ${tool.tint}`}>
                    <Icon className="w-5 h-5" />
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all mt-1" />
                </div>
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {tool.title}
                    </h2>
                    {tool.metric && (
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        {tool.metric}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    {tool.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Library & Shortcuts */}
      <section aria-label="Library Shortcuts" className="space-y-3">
        <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
          Library &amp; Configuration
        </h2>
        <div className="rounded-2xl bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
          {libraryLinks.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-5 h-5 shrink-0 ${item.color}`} />
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {item.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {item.count > 0 && (
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {item.count}
                    </span>
                  )}
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
