import React from 'react';
import {
  Archive,
  ArrowRight,
  Bookmark,
  ChevronRight,
  Clock,
  Cloud,
  Columns2,
  Download,
  FileImage,
  FileText,
  Film,
  Grid2x2,
  HardDrive,
  LayoutGrid,
  MemoryStick,
  MoreVertical,
  Music,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Star,
  Trash2,
  Usb,
} from 'lucide-react';
import type { OverviewResponse } from '../lib/api';
import type { NavSection, StorageItem, StorageProviderId } from '../types/fileManager';
import { formatBytes, formatRelativeTime } from '../lib/format';
import {
  hasNativeAllFilesAccess,
  isNativeAndroid,
  requestNativeAllFilesAccess,
} from '../lib/capacitorNative';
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
  onOpenGlobalSearch: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  overview,
  loading,
  onRefresh,
  onNavigate,
  onOpenItem,
  onOpenWithItem,
  onOpenGlobalSearch,
}) => {
  const { user: firebaseUser, hasDriveToken } = useFirebase();

  if (loading && !overview) {
    return (
      <div className="p-4 lg:p-8 max-w-6xl mx-auto space-y-6 animate-pulse">
        <div className="h-36 rounded-3xl bg-slate-200 dark:bg-[#11192c]" />
        <div className="grid grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 rounded-2xl bg-slate-200 dark:bg-[#11192c]" />
          ))}
        </div>
        <div className="grid grid-cols-4 gap-3">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <div key={n} className="h-20 rounded-2xl bg-slate-200 dark:bg-[#11192c]" />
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
          className="mt-4 px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  const internalLoc = overview.locations.find((l) => l.providerId === 'local_internal');
  const sdcardLoc = overview.locations.find((l) => l.providerId === 'local_sdcard');
  const usbLoc = overview.locations.find((l) => l.providerId === 'local_usb');

  const totalBytes = internalLoc?.totalBytes ?? null;
  const usedBytes = internalLoc?.usedBytes ?? overview.analysis.managedUsedBytes;
  const usedPercent =
    totalBytes && totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;
  const visualPercent = totalBytes && totalBytes > 0 ? usedPercent : 0;
  const percentLabel =
    totalBytes && totalBytes > 0
      ? usedBytes > 0 && usedPercent === 0
        ? '<1%'
        : `${usedPercent}%`
      : `${overview.analysis.totalFiles}`;

  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (visualPercent / 100) * circumference;

  const findCat = (key: string) => overview.analysis.categories.find((s) => s.key === key);
  const connectedCloudCount =
    overview.cloudAccounts.filter((a) => a.status === 'connected').length +
    (firebaseUser && hasDriveToken ? 1 : 0);
  const needsAndroidAllFilesAccess = isNativeAndroid() && !hasNativeAllFilesAccess();

  const storageTiles = [
    {
      id: 'internal',
      label: 'Internal Storage',
      sub: totalBytes ? formatBytes(totalBytes) : `${overview.analysis.totalFiles} files`,
      icon: Smartphone,
      bg: 'bg-blue-50/90 hover:bg-blue-100/80 dark:bg-[#101c34] dark:hover:bg-[#152546] border-blue-200/70 dark:border-blue-500/20',
      iconColor: 'text-blue-600 dark:text-blue-400',
      onClick: () => onNavigate('internal', ''),
    },
    {
      id: 'sdcard',
      label: 'SD Card',
      sub:
        sdcardLoc?.available && sdcardLoc.totalBytes
          ? formatBytes(sdcardLoc.totalBytes)
          : sdcardLoc?.available
          ? 'Mounted'
          : 'No card',
      icon: MemoryStick,
      bg: 'bg-emerald-50/90 hover:bg-emerald-100/80 dark:bg-[#0d2224] dark:hover:bg-[#122e30] border-emerald-200/70 dark:border-emerald-500/20',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
      onClick: () => onNavigate('sdcard'),
    },
    {
      id: 'usb',
      label: 'USB OTG',
      sub:
        usbLoc?.available && usbLoc.totalBytes
          ? formatBytes(usbLoc.totalBytes)
          : usbLoc?.available
          ? 'Connected'
          : 'No drive',
      icon: Usb,
      bg: 'bg-purple-50/90 hover:bg-purple-100/80 dark:bg-[#1b1434] dark:hover:bg-[#241a46] border-purple-200/70 dark:border-purple-500/20',
      iconColor: 'text-purple-600 dark:text-purple-400',
      onClick: () => onNavigate('usb'),
    },
    {
      id: 'cloud',
      label: 'Cloud Storage',
      sub: connectedCloudCount > 0 ? `${connectedCloudCount} active` : 'Connect',
      icon: Cloud,
      bg: 'bg-sky-50/90 hover:bg-sky-100/80 dark:bg-[#102036] dark:hover:bg-[#162b48] border-sky-200/70 dark:border-sky-500/20',
      iconColor: 'text-sky-600 dark:text-sky-400',
      onClick: () => onNavigate('cloud'),
    },
  ];

  const quickAccessTiles = [
    {
      id: 'favorites',
      label: 'Favorites',
      count: overview.favorites.length,
      icon: Star,
      iconColor: 'text-amber-500 dark:text-amber-400',
      onClick: () => onNavigate('favorites'),
    },
    {
      id: 'bookmarks',
      label: 'Bookmarks',
      count: overview.bookmarks.length,
      icon: Bookmark,
      iconColor: 'text-yellow-600 dark:text-amber-400',
      onClick: () => onNavigate('bookmarks'),
    },
    {
      id: 'recent',
      label: 'Recent Files',
      count: overview.recentFiles.length,
      icon: Clock,
      iconColor: 'text-sky-600 dark:text-sky-400',
      onClick: () => onNavigate('recent'),
    },
    {
      id: 'recycle_bin',
      label: 'Recycle Bin',
      count: overview.recycleBinCount,
      icon: Trash2,
      iconColor: 'text-blue-600 dark:text-indigo-400',
      onClick: () => onNavigate('recycle_bin'),
    },
  ];

  const categoryCards = [
    {
      key: 'images',
      label: 'Images',
      icon: FileImage,
      color: 'text-pink-600 dark:text-pink-400',
      bytes: findCat('images')?.bytes ?? 0,
      onClick: () => onNavigate('internal', '', 'images'),
    },
    {
      key: 'videos',
      label: 'Videos',
      icon: Film,
      color: 'text-violet-600 dark:text-violet-400',
      bytes: findCat('videos')?.bytes ?? 0,
      onClick: () => onNavigate('internal', '', 'videos'),
    },
    {
      key: 'documents',
      label: 'Documents',
      icon: FileText,
      color: 'text-blue-600 dark:text-blue-400',
      bytes: findCat('documents')?.bytes ?? 0,
      onClick: () => onNavigate('internal', '', 'documents'),
    },
    {
      key: 'audio',
      label: 'Music',
      icon: Music,
      color: 'text-emerald-600 dark:text-emerald-400',
      bytes: findCat('audio')?.bytes ?? 0,
      onClick: () => onNavigate('internal', '', 'audio'),
    },
    {
      key: 'archives',
      label: 'Archives',
      icon: Archive,
      color: 'text-amber-600 dark:text-amber-400',
      bytes: findCat('archives')?.bytes ?? 0,
      onClick: () => onNavigate('archives'),
    },
    {
      key: 'apps',
      label: 'Apps',
      icon: LayoutGrid,
      color: 'text-cyan-600 dark:text-cyan-400',
      bytes: findCat('apps')?.bytes ?? 0,
      onClick: () => onNavigate('internal', '', 'apps'),
    },
    {
      key: 'downloads',
      label: 'Downloads',
      icon: Download,
      color: 'text-indigo-600 dark:text-indigo-400',
      bytes: findCat('downloads')?.bytes ?? 0,
      onClick: () => onNavigate('internal', '', 'downloads'),
    },
    {
      key: 'other',
      label: 'Others',
      icon: Grid2x2,
      color: 'text-slate-600 dark:text-slate-400',
      bytes: (findCat('other')?.bytes ?? 0) + (findCat('code')?.bytes ?? 0),
      onClick: () => onNavigate('storage_analyzer'),
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 py-4 lg:px-8 lg:py-6 space-y-6">
      {/* Real Android 11+ All Files Access Permission Prompt */}
      {needsAndroidAllFilesAccess && (
        <section className="rounded-2xl border border-amber-300/80 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 inline-flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-amber-950 dark:text-amber-100">
                Allow All Files Access to view device files
              </h2>
              <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                Android hides photos, videos, downloads, and APKs until you enable &ldquo;Allow
                access to manage all files&rdquo; for ZManager.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              requestNativeAllFilesAccess();
            }}
            className="px-4 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 transition-colors shrink-0 self-start sm:self-center"
          >
            Grant Storage Access
          </button>
        </section>
      )}

      {/* Desktop Hero Header Bar */}
      <div className="hidden lg:flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <img
            src="/zmanager-icon-192.png"
            alt=""
            className="w-11 h-11 rounded-2xl object-cover shadow-md shadow-purple-600/30 ring-1 ring-purple-500/40 shrink-0"
          />
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              ZManager
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Manage · Organize · Access
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenGlobalSearch}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] text-sm text-slate-600 dark:text-slate-300 hover:border-blue-500/50 transition-colors cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>Search files...</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('dual_pane')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer"
          >
            <Columns2 className="w-4 h-4" />
            <span>Dual-Pane</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh storage overview"
            className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Hero Internal Storage Card (Matching Reference Mockup 1) */}
      <button
        type="button"
        onClick={() => onNavigate('internal', '')}
        className="w-full text-left rounded-3xl p-4 sm:p-5 bg-white dark:bg-gradient-to-br dark:from-[#121c33] dark:via-[#0f172a] dark:to-[#0c1324] border border-slate-200/90 dark:border-blue-500/20 shadow-xs hover:border-blue-400 dark:hover:border-blue-400/40 transition-all flex items-center gap-4 sm:gap-6 cursor-pointer group"
      >
        <div className="relative w-20 h-20 sm:w-22 sm:h-22 shrink-0 flex items-center justify-center">
          <svg className="w-full h-full -rotate-90" viewBox="0 0 84 84" aria-hidden="true">
            <defs>
              <linearGradient id="nexusRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#22d3ee" />
                <stop offset="55%" stopColor="#3b82f6" />
                <stop offset="100%" stopColor="#2563eb" />
              </linearGradient>
            </defs>
            <circle
              cx="42"
              cy="42"
              r={radius}
              stroke="currentColor"
              strokeWidth="7"
              fill="none"
              className="text-slate-200 dark:text-slate-800"
            />
            <circle
              cx="42"
              cy="42"
              r={radius}
              stroke="url(#nexusRingGrad)"
              strokeWidth="7"
              strokeLinecap="round"
              fill="none"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-display font-bold text-base sm:text-lg tabular-nums text-slate-900 dark:text-white leading-none">
              {percentLabel}
            </span>
            {!totalBytes && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">files</span>
            )}
          </div>
        </div>

        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
              Internal Storage
            </h2>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all shrink-0" />
          </div>
          <div className="text-sm font-medium tabular-nums text-slate-700 dark:text-slate-200">
            <span>{formatBytes(usedBytes)}</span>
            {totalBytes ? (
              <span className="text-slate-400 dark:text-slate-400"> / {formatBytes(totalBytes)}</span>
            ) : (
              <span className="text-slate-500 dark:text-slate-400 font-normal">
                {' '}· {overview.analysis.totalFiles} files · {overview.analysis.totalFolders} folders
              </span>
            )}
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800/90 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-blue-600 transition-all duration-500"
              style={{ width: `${visualPercent > 0 ? Math.max(2, visualPercent) : 0}%` }}
            />
          </div>
        </div>
      </button>

      {/* 4-Tile Storage Locations Strip */}
      <section aria-label="Storage Locations">
        <div className="grid grid-cols-4 gap-2.5 sm:gap-3.5">
          {storageTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={tile.onClick}
                className={`rounded-2xl p-3 sm:p-4 border transition-all flex flex-col items-center justify-center text-center gap-1.5 min-h-[92px] sm:min-h-[104px] cursor-pointer active:scale-[0.98] ${tile.bg}`}
              >
                <Icon className={`w-6 h-6 sm:w-7 sm:h-7 ${tile.iconColor}`} />
                <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                  {tile.label}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate max-w-full">
                  {tile.sub}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Quick Access */}
      <section aria-label="Quick Access" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            Quick Access
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('tools')}
            className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <span>See All</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2.5 sm:gap-3.5">
          {quickAccessTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={tile.onClick}
                className="rounded-2xl p-3 sm:p-4 bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 hover:border-blue-400/60 dark:hover:border-blue-500/40 shadow-2xs transition-all flex flex-col items-center justify-center text-center gap-1.5 min-h-[88px] cursor-pointer active:scale-[0.98]"
              >
                <Icon className={`w-5 h-5 sm:w-6 sm:h-6 ${tile.iconColor}`} />
                <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 leading-tight">
                  {tile.label}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ({tile.count})
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* File Categories (8-tile 4x2 grid) */}
      <section aria-label="File Categories" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            File Categories
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('storage_analyzer')}
            className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <span>Analyzer</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2.5 sm:gap-3.5">
          {categoryCards.map((cat) => {
            const Icon = cat.icon;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={cat.onClick}
                className="rounded-2xl p-3 sm:p-4 bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 hover:border-blue-400/60 dark:hover:border-blue-500/40 shadow-2xs transition-all flex flex-col items-center justify-center text-center gap-1.5 min-h-[86px] cursor-pointer active:scale-[0.98]"
              >
                <Icon className={`w-5 h-5 sm:w-6 sm:h-6 ${cat.color}`} />
                <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 leading-tight">
                  {cat.label}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ({formatBytes(cat.bytes)})
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Files */}
      <section aria-label="Recent Files" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            Recent Files
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('recent')}
            className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <span>See All</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
          {overview.recentFiles.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
              No recent files found yet. Open{' '}
              <button
                type="button"
                onClick={() => onNavigate('internal', '')}
                className="text-blue-600 dark:text-blue-400 font-semibold hover:underline"
              >
                Internal Storage
              </button>{' '}
              to create or browse files.
            </div>
          ) : (
            overview.recentFiles.slice(0, 5).map((file) => (
              <div
                key={file.id}
                className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onOpenItem(file)}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                >
                  <FileIcon
                    isDirectory={file.isDirectory}
                    extension={file.extension}
                    mimeType={file.mimeType}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {file.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                      {formatBytes(file.size)} · {formatRelativeTime(file.modifiedAt)}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenWithItem(file)}
                  aria-label={`More actions for ${file.name}`}
                  className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Connect Google Drive Banner */}
      <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-r from-blue-600 via-blue-600 to-sky-500 text-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-white/15 backdrop-blur-xs flex items-center justify-center shrink-0">
            <Cloud className="w-6 h-6 text-white" />
          </div>
          <div className="min-w-0">
            <div className="font-display font-bold text-base leading-tight">
              {firebaseUser && hasDriveToken
                ? `Google Drive Connected (${firebaseUser.email || firebaseUser.displayName})`
                : 'Connect Google Drive'}
            </div>
            <p className="text-xs sm:text-sm text-blue-100 mt-0.5 truncate">
              {firebaseUser && hasDriveToken
                ? 'Browse, upload, and sync your Google Drive files seamlessly.'
                : 'Sign in with Google in one tap to access Google Drive & cloud sync.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate(firebaseUser ? 'google_drive' : 'cloud')}
          className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full bg-white text-blue-700 font-semibold text-sm hover:bg-blue-50 active:scale-[0.98] transition-all shrink-0 cursor-pointer whitespace-nowrap"
        >
          <span>{firebaseUser ? 'Open Drive' : 'Sign in with Google'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
