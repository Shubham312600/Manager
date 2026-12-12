import React from 'react';
import {
  ArrowRight,
  Bookmark,
  Cloud,
  Columns2,
  FileArchive,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  HardDrive,
  MoreVertical,
  RefreshCw,
  MemoryStick,
  Star,
  Trash2,
  Usb,
} from 'lucide-react';
import type { OverviewResponse } from '../lib/api';
import type { NavSection, StorageItem, StorageProviderId } from '../types/fileManager';
import { formatBytes, formatRelativeTime } from '../lib/format';
import { useFirebase } from '../context/FirebaseContext';
import { FileIcon } from './FileIcon';

interface HomeViewProps {
  overview: OverviewResponse | null;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (section: NavSection, path?: string, category?: string) => void;
  onOpenCloudAccount: (providerId: StorageProviderId, accountId: string, path?: string) => void;
  onOpenItem: (item: StorageItem) => void;
  onOpenWithItem: (item: StorageItem) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  overview,
  loading,
  onRefresh,
  onNavigate,
  onOpenCloudAccount,
  onOpenItem,
  onOpenWithItem,
}) => {
  const { user: firebaseUser, hasDriveToken } = useFirebase();

  if (loading && !overview) {
    return (
      <div className="p-6 space-y-6 animate-pulse">
        <div className="h-36 rounded-2xl bg-slate-200 dark:bg-slate-800/70" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 rounded-2xl bg-slate-200 dark:bg-slate-800/70" />
          ))}
        </div>
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="p-8 text-center">
        <p className="text-slate-600 dark:text-slate-400">Could not load storage overview.</p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-4 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  const internalLoc = overview.locations.find((l) => l.providerId === 'local_internal');
  const totalBytes = internalLoc?.totalBytes ?? null;
  const usedBytes = internalLoc?.usedBytes ?? overview.analysis.managedUsedBytes;
  const usedPercent =
    totalBytes && totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;
  const visualPercent =
    totalBytes && usedBytes > 0 ? Math.max(2, usedPercent) : usedPercent;
  const percentLabel = !totalBytes
    ? 'Live'
    : usedBytes > 0 && usedPercent === 0
    ? '<1%'
    : `${usedPercent}%`;

  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (visualPercent / 100) * circumference;

  const categoryCards = [
    {
      key: 'documents',
      label: 'Documents',
      icon: FileText,
      accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
    },
    {
      key: 'images',
      label: 'Images',
      icon: FileImage,
      accent: 'text-blue-600 dark:text-blue-400 bg-blue-500/10',
    },
    {
      key: 'archives',
      label: 'Archives',
      icon: FileArchive,
      accent: 'text-orange-600 dark:text-orange-400 bg-orange-500/10',
    },
    {
      key: 'code',
      label: 'Code & Config',
      icon: FileCode2,
      accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10',
    },
  ].map((c) => {
    const stat = overview.analysis.categories.find((s) => s.key === c.key);
    return { ...c, bytes: stat?.bytes ?? 0, count: stat?.fileCount ?? 0 };
  });

  const connectedClouds = overview.cloudAccounts.filter((a) => a.status === 'connected');

  return (
    <div className="p-5 lg:p-8 max-w-7xl mx-auto space-y-8">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Storage Overview
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Manage local files, archives, manual ordering, and connected remote storage
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('dual_pane')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Columns2 className="w-4 h-4" />
            Dual-Pane Mode
          </button>
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh overview"
            className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Primary Hero Split: Storage Usage Gauge + Storage Locations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Storage Gauge Card */}
        <section
          aria-label="Local Storage Usage"
          className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#161d2d] p-6 flex flex-col justify-between"
        >
          <div className="flex items-center gap-5">
            <div className="relative w-24 h-24 shrink-0">
              <svg className="w-24 h-24 -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
                <circle
                  cx="48"
                  cy="48"
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="8"
                  className="text-slate-200 dark:text-slate-800"
                />
                <circle
                  cx="48"
                  cy="48"
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  className="text-blue-600 dark:text-blue-400 transition-all duration-300"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                  {percentLabel}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Volume</span>
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Internal Storage
              </h2>
              <p className="text-sm font-mono tabular-nums text-slate-600 dark:text-slate-300 mt-1">
                {totalBytes
                  ? `${formatBytes(usedBytes)} / ${formatBytes(totalBytes)}`
                  : `${formatBytes(overview.analysis.managedUsedBytes)} managed`}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {overview.analysis.totalFiles}{' '}
                {overview.analysis.totalFiles === 1 ? 'file' : 'files'} ·{' '}
                {overview.analysis.totalFolders}{' '}
                {overview.analysis.totalFolders === 1 ? 'folder' : 'folders'} ·{' '}
                {formatBytes(overview.analysis.managedUsedBytes)} in workspace
              </p>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onNavigate('internal', '')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Browse Internal Storage
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('storage_analyzer')}
              className="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            >
              View details
            </button>
          </div>
        </section>

        {/* Storage Volumes & Connected Cloud */}
        <section
          aria-label="Storage Locations"
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#161d2d] p-6"
        >
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Storage Locations
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('cloud')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Manage Cloud
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {overview.locations.map((loc) => {
              const Icon =
                loc.providerId === 'local_internal'
                  ? HardDrive
                  : loc.providerId === 'local_sdcard'
                  ? MemoryStick
                  : Usb;
              const targetSection: NavSection =
                loc.providerId === 'local_internal'
                  ? 'internal'
                  : loc.providerId === 'local_sdcard'
                  ? 'sdcard'
                  : 'usb';
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => onNavigate(targetSection, '')}
                  className="text-left p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-blue-500/50 dark:hover:border-blue-400/50 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors flex items-start gap-3"
                >
                  <span
                    className={`w-10 h-10 rounded-xl shrink-0 inline-flex items-center justify-center ${
                      loc.available
                        ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                        : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {loc.label}
                      </span>
                      <span
                        className={`text-xs font-medium shrink-0 ${
                          loc.available
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {loc.available ? 'Active' : 'Unavailable'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {loc.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}

            {/* Live Google Drive Location Card */}
            <button
              type="button"
              onClick={() => onNavigate('google_drive')}
              className="text-left p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-blue-500/50 dark:hover:border-blue-400/50 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors flex items-start gap-3"
            >
              <span
                className={`w-10 h-10 rounded-xl shrink-0 inline-flex items-center justify-center ${
                  firebaseUser && hasDriveToken
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                }`}
              >
                <Cloud className="w-5 h-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Google Drive
                  </span>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      firebaseUser && hasDriveToken
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {firebaseUser && hasDriveToken
                      ? 'Connected'
                      : firebaseUser
                      ? 'Reconnect'
                      : 'Sign in'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {firebaseUser
                    ? firebaseUser.email || firebaseUser.displayName || 'Google Workspace'
                    : 'Browse, upload & sync with Firebase'}
                </p>
              </div>
            </button>

            {connectedClouds.length > 0 &&
              connectedClouds.slice(0, 2).map((acct) => (
                <button
                  key={acct.id}
                  type="button"
                  onClick={() => onOpenCloudAccount(acct.providerId, acct.id, '')}
                  className="text-left p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-blue-500/50 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors flex items-start gap-3"
                >
                  <span className="w-10 h-10 rounded-xl shrink-0 inline-flex items-center justify-center bg-sky-500/15 text-sky-600 dark:text-sky-400">
                    <Cloud className="w-5 h-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {acct.displayName}
                      </span>
                      <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        Connected
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {acct.providerName} · {acct.accountIdentity}
                    </p>
                  </div>
                </button>
              ))}
          </div>
        </section>
      </div>

      {/* Category Breakdown */}
      <section aria-label="Your Files by Category">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Your Files</h2>
          <button
            type="button"
            onClick={() => onNavigate('storage_analyzer')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            Full Storage Analysis
          </button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {categoryCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => onNavigate('internal', '', card.key)}
                className="text-left rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#161d2d] p-4 hover:border-blue-500/50 transition-colors flex items-center gap-3.5"
              >
                <span
                  className={`w-11 h-11 rounded-xl shrink-0 inline-flex items-center justify-center ${card.accent}`}
                >
                  <Icon className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {card.label}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {card.count} {card.count === 1 ? 'file' : 'files'} · {formatBytes(card.bytes)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Bottom Split: Recent Files + Quick Access (Bookmarks, Favorites, Recycle Bin, Transfers) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recent Files */}
        <section
          aria-label="Recent Files"
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#161d2d] overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Recent Files
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('recent')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              See all
            </button>
          </div>
          {overview.recentFiles.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No files found in Internal Storage yet.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {overview.recentFiles.slice(0, 6).map((item) => (
                <li
                  key={item.id}
                  className="px-5 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenItem(item)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <FileIcon
                      isDirectory={item.isDirectory}
                      extension={item.extension}
                      mimeType={item.mimeType}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        /{item.parentId || 'Internal'} · {formatBytes(item.size)} ·{' '}
                        {formatRelativeTime(item.modifiedAt)}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenWithItem(item)}
                    aria-label={`Open with options for ${item.name}`}
                    className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Shortcuts, Recycle Bin & Recent Operations */}
        <div className="lg:col-span-5 space-y-6">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#161d2d] p-5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 mb-3">
              Quick Access
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('favorites')}
                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left flex items-center gap-2.5"
              >
                <Star className="w-4 h-4 text-amber-500 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Favorites
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {overview.favorites.length}{' '}
                    {overview.favorites.length === 1 ? 'item' : 'items'}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('bookmarks')}
                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left flex items-center gap-2.5"
              >
                <Bookmark className="w-4 h-4 text-blue-500 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Bookmarks
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {overview.bookmarks.length} saved
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('recycle_bin')}
                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left flex items-center gap-2.5"
              >
                <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Recycle Bin
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {overview.recycleBinCount}{' '}
                    {overview.recycleBinCount === 1 ? 'item' : 'items'}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('archives')}
                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left flex items-center gap-2.5"
              >
                <FolderOpen className="w-4 h-4 text-orange-500 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Archives
                  </div>
                  <div className="text-xs text-slate-500">ZIP / TAR</div>
                </div>
              </button>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#161d2d] p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Recent Operations
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('transfers')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                History
              </button>
            </div>
            {overview.operations.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                File transfers, archive tasks, and sync operations will appear here.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {overview.operations.slice(0, 4).map((op) => (
                  <li key={op.id} className="text-xs flex items-center justify-between gap-3">
                    <span className="text-slate-800 dark:text-slate-200 truncate font-medium">
                      {op.title}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                      {formatRelativeTime(op.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
