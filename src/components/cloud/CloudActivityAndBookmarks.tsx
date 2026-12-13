import React, { useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  ChevronRight,
  Clock,
  FolderOpen,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import { api } from '../../lib/api';
import type { UnifiedCloudActivityItem } from '../../lib/cloudDashboardLogic';
import { formatRelativeTime } from '../../lib/format';
import type { BookmarkEntry, CloudAccount, StorageProviderId } from '../../types/fileManager';
import { ProviderGlyph } from './ProviderIcons';
import { useModalEscape } from './useModalEscape';

interface CloudActivityAndBookmarksProps {
  activities: UnifiedCloudActivityItem[];
  localBookmarks: BookmarkEntry[];
  webdavAccounts: CloudAccount[];
  onRefreshBookmarks: () => Promise<void>;
  onOpenGoogleDrive: () => void;
  onBrowseAccount?: (
    providerId: StorageProviderId,
    accountId: string,
    label: string,
    initialPath?: string
  ) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const CloudActivityAndBookmarks: React.FC<CloudActivityAndBookmarksProps> = ({
  activities,
  localBookmarks,
  webdavAccounts,
  onRefreshBookmarks,
  onOpenGoogleDrive,
  onBrowseAccount,
  onNotify,
}) => {
  const {
    user: firebaseUser,
    cloudBookmarks,
    driveFavorites,
    addCloudBookmark,
    removeCloudBookmark,
  } = useFirebase();

  const [viewAllOpen, setViewAllOpen] = useState(false);
  useModalEscape(viewAllOpen, () => setViewAllOpen(false));
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);
  const [showAddBookmark, setShowAddBookmark] = useState(false);
  const [bmLabel, setBmLabel] = useState('');
  const [bmProvider, setBmProvider] = useState<'cloud_gdrive' | 'cloud_webdav'>('cloud_gdrive');
  const [bmAccountId, setBmAccountId] = useState('');
  const [bmPath, setBmPath] = useState('');
  const [savingBm, setSavingBm] = useState(false);

  const cloudLocalBookmarks = localBookmarks.filter(
    (b) => b.storageProviderId === 'cloud_gdrive' || b.storageProviderId === 'cloud_webdav'
  );

  const handleAddBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bmLabel.trim()) return;
    setSavingBm(true);
    try {
      const targetPath = bmPath.trim() || '/';
      if (firebaseUser) {
        await addCloudBookmark({
          label: bmLabel.trim(),
          providerId: bmProvider,
          targetPath,
        });
      }
      await api.addBookmark({
        label: bmLabel.trim(),
        storageProviderId: bmProvider,
        accountId: bmProvider === 'cloud_webdav' ? bmAccountId || webdavAccounts[0]?.id || null : null,
        targetPath: targetPath.replace(/^\/+/, ''),
      });
      setBmLabel('');
      setBmPath('');
      setShowAddBookmark(false);
      await onRefreshBookmarks();
      onNotify(
        firebaseUser
          ? 'Saved cloud bookmark (synced to Firebase & local vault)'
          : 'Saved cloud bookmark to local database',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save bookmark.', 'error');
    } finally {
      setSavingBm(false);
    }
  };

  const renderStatusPill = (status: UnifiedCloudActivityItem['status']) => {
    if (status === 'failed') {
      return (
        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 shrink-0">
          Failed
        </span>
      );
    }
    if (status === 'cancelled') {
      return (
        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
          Cancelled
        </span>
      );
    }
    if (status === 'running') {
      return (
        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-sky-300 shrink-0">
          Running
        </span>
      );
    }
    return (
      <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#dcfce7] dark:bg-emerald-500/20 text-[#15803d] dark:text-emerald-300 shrink-0">
        Success
      </span>
    );
  };

  const renderActivityRow = (item: UnifiedCloudActivityItem, isLast: boolean) => {
    const hasError = Boolean(item.errorDetail);
    const expanded = expandedErrorId === item.id;
    return (
      <div key={item.id} className="relative flex items-start gap-3 pb-4 last:pb-0">
        {/* Vertical dotted timeline rail matching reference */}
        <div className="relative flex flex-col items-center pt-1.5 shrink-0">
          <span
            className={`w-2.5 h-2.5 rounded-full ring-4 ring-white dark:ring-[#11192c] z-10 ${
              item.status === 'failed'
                ? 'bg-rose-500'
                : item.status === 'running'
                ? 'bg-cyan-500'
                : 'bg-[#2563eb]'
            }`}
          />
          {!isLast && (
            <span
              aria-hidden="true"
              className="w-px flex-1 min-h-[28px] border-l-2 border-dashed border-blue-200 dark:border-slate-700 mt-1"
            />
          )}
        </div>

        <span className="w-8 h-8 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 inline-flex items-center justify-center shrink-0">
          <ProviderGlyph providerId={item.providerId} className="w-5 h-5" />
        </span>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">
                {item.title}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                <span>{formatRelativeTime(item.timestampMs)}</span>
                {item.subtitle && <span className="truncate max-w-[240px]">· {item.subtitle}</span>}
              </div>
            </div>
            {renderStatusPill(item.status)}
          </div>

          {hasError && (
            <div className="mt-1.5">
              <button
                type="button"
                onClick={() => setExpandedErrorId(expanded ? null : item.id)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
              >
                <AlertCircle className="w-3 h-3" />
                {expanded ? 'Hide details' : 'View error detail'}
              </button>
              {expanded && (
                <p className="mt-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-200">
                  {item.errorDetail}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Recent Activity Card (Reference Vertical Timeline) */}
      <section
        aria-label="Recent Cloud Activity"
        className="lg:col-span-7 rounded-[22px] bg-white dark:bg-[#11192c] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-[0_8px_26px_-12px_rgba(15,23,42,0.12)] space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-[#1b64f2] dark:text-sky-400 inline-flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </span>
            <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
              Recent Activity
            </h2>
          </div>
          {activities.length > 0 && (
            <button
              type="button"
              onClick={() => setViewAllOpen(true)}
              className="min-h-[34px] inline-flex items-center gap-0.5 text-xs font-bold text-[#1b64f2] dark:text-sky-400 hover:underline cursor-pointer"
            >
              View All
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {activities.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-5 text-center space-y-1.5">
            <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200">
              No recent cloud activity yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Real uploads, downloads, cloud transfers, folder syncs, and verified backups will appear in this timeline automatically.
            </p>
          </div>
        ) : (
          <div className="pt-1">
            {activities
              .slice(0, 4)
              .map((item, idx, arr) => renderActivityRow(item, idx === arr.length - 1))}
          </div>
        )}
      </section>

      {/* Persistent Synced Cloud Bookmarks Card */}
      <section
        aria-label="Synced Cloud Bookmarks"
        className="lg:col-span-5 rounded-[22px] bg-white dark:bg-[#11192c] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-[0_8px_26px_-12px_rgba(15,23,42,0.12)] space-y-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 inline-flex items-center justify-center shrink-0">
              <Bookmark className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-display font-bold text-slate-900 dark:text-white truncate">
                Cloud Bookmarks
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAddBookmark((v) => !v)}
            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#1b64f2] dark:text-sky-300 text-xs font-bold hover:bg-blue-100 dark:hover:bg-blue-500/25 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {showAddBookmark ? 'Close' : 'Add'}
          </button>
        </div>

        {showAddBookmark && (
          <form
            onSubmit={handleAddBookmark}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={bmLabel}
                onChange={(e) => setBmLabel(e.target.value)}
                placeholder="Bookmark label"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <select
                value={bmProvider}
                onChange={(e) => setBmProvider(e.target.value as 'cloud_gdrive' | 'cloud_webdav')}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="cloud_gdrive">Google Drive</option>
                <option value="cloud_webdav" disabled={webdavAccounts.length === 0}>
                  WebDAV {webdavAccounts.length === 0 ? '(None connected)' : ''}
                </option>
              </select>
            </div>
            {bmProvider === 'cloud_webdav' && webdavAccounts.length > 0 && (
              <select
                value={bmAccountId || webdavAccounts[0]?.id || ''}
                onChange={(e) => setBmAccountId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                {webdavAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName}
                  </option>
                ))}
              </select>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={bmPath}
                onChange={(e) => setBmPath(e.target.value)}
                placeholder="Folder path (e.g. /Work/Reports)"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={savingBm}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingBm ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        )}

        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
          <span>
            {firebaseUser
              ? `Synced to Firebase (${cloudBookmarks.length}) · ${driveFavorites.length} pinned Drive files`
              : `Saved in local SQLite vault (${cloudLocalBookmarks.length})`}
          </span>
        </div>

        {cloudBookmarks.length === 0 && cloudLocalBookmarks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 text-center space-y-1">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              No cloud bookmarks yet
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Pin frequently used Google Drive or WebDAV folders for one-tap access across sessions.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {cloudBookmarks.map((bm) => (
              <li key={`fb-${bm.id}`} className="py-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (bm.providerId === 'legacy_unsupported' || bm.isLegacyUnsupported) {
                      onNotify(
                        `Legacy provider "${bm.legacyProviderId || 'unknown'}" is unsupported and disabled. You can remove this bookmark safely.`,
                        'error'
                      );
                      return;
                    }
                    if (bm.providerId === 'cloud_gdrive') {
                      onOpenGoogleDrive();
                    } else if (bm.providerId === 'cloud_webdav' && webdavAccounts[0] && onBrowseAccount) {
                      onBrowseAccount(
                        'cloud_webdav',
                        webdavAccounts[0].id,
                        webdavAccounts[0].displayName,
                        (bm.targetPath || '').replace(/^\/+/, '')
                      );
                    }
                  }}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left group cursor-pointer"
                >
                  <ProviderGlyph
                    providerId={bm.providerId === 'legacy_unsupported' ? 'system' : bm.providerId}
                    className="w-5 h-5 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-sky-400 truncate">
                      {bm.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono">
                      {bm.providerId === 'legacy_unsupported'
                        ? `Legacy unsupported (${bm.legacyProviderId || 'removed'})`
                        : `${bm.targetPath || '/'} · Synced`}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await removeCloudBookmark(bm.id);
                      onNotify(`Removed synced bookmark "${bm.label}"`, 'info');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Unable to remove bookmark.', 'error');
                    }
                  }}
                  aria-label={`Remove ${bm.label}`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}

            {cloudLocalBookmarks
              .filter(
                (lb) =>
                  !cloudBookmarks.some(
                    (fb) => fb.label === lb.label && fb.providerId === lb.storageProviderId
                  )
              )
              .map((bm) => (
                <li key={`loc-${bm.id}`} className="py-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (bm.storageProviderId === 'cloud_gdrive') {
                        onOpenGoogleDrive();
                      } else if (bm.accountId && onBrowseAccount) {
                        const acc = webdavAccounts.find((a) => a.id === bm.accountId);
                        onBrowseAccount(
                          'cloud_webdav',
                          bm.accountId,
                          acc?.displayName || bm.label,
                          (bm.targetPath || '').replace(/^\/+/, '')
                        );
                      }
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left group cursor-pointer"
                  >
                    <ProviderGlyph providerId={bm.storageProviderId} className="w-5 h-5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-sky-400 truncate">
                        {bm.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono">
                        /{bm.targetPath || ''}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (bm.storageProviderId === 'cloud_gdrive') onOpenGoogleDrive();
                        else if (bm.accountId && onBrowseAccount) {
                          const acc = webdavAccounts.find((a) => a.id === bm.accountId);
                          onBrowseAccount(
                            'cloud_webdav',
                            bm.accountId,
                            acc?.displayName || bm.label,
                            (bm.targetPath || '').replace(/^\/+/, '')
                          );
                        }
                      }}
                      aria-label={`Open ${bm.label}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.deleteBookmark(bm.id);
                          await onRefreshBookmarks();
                          onNotify(`Removed bookmark "${bm.label}"`, 'info');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unable to delete bookmark.', 'error');
                        }
                      }}
                      aria-label={`Delete ${bm.label}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              ))}
          </ul>
        )}
      </section>

      {/* View All Activity Modal */}
      {viewAllOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="all-activity-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewAllOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-xl max-h-[85vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <h2
                id="all-activity-title"
                className="text-base font-display font-bold text-slate-900 dark:text-white"
              >
                All Recent Cloud Activity ({activities.length})
              </h2>
              <button
                type="button"
                onClick={() => setViewAllOpen(false)}
                aria-label="Close activity log"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5">
              {activities.map((item, idx, arr) =>
                renderActivityRow(item, idx === arr.length - 1)
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
