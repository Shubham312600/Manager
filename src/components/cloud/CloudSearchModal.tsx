import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Info,
  Loader2,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import { api } from '../../lib/api';
import { filterAndSortCloudSearchResults } from '../../lib/cloudDashboardLogic';
import { formatBytes, formatRelativeTime } from '../../lib/format';
import { searchDriveFiles } from '../../lib/googleDriveService';
import type { CloudAccount, CloudSearchResult, StorageProviderId } from '../../types/fileManager';
import { ProviderGlyph } from './ProviderIcons';
import { useModalEscape } from './useModalEscape';

interface CloudSearchModalProps {
  open: boolean;
  onClose: () => void;
  webdavAccounts: CloudAccount[];
  onOpenGoogleDrive: () => void;
  onBrowseAccount?: (providerId: StorageProviderId, accountId: string, label: string) => void;
}

export const CloudSearchModal: React.FC<CloudSearchModalProps> = ({
  open,
  onClose,
  webdavAccounts,
  onOpenGoogleDrive,
  onBrowseAccount,
}) => {
  const { user: firebaseUser, hasDriveToken, getDriveToken } = useFirebase();
  useModalEscape(open, onClose);

  const [query, setQuery] = useState('');
  const [extension, setExtension] = useState('');
  const [providerFilter, setProviderFilter] = useState<StorageProviderId | 'all'>('all');
  const [folderFilter, setFolderFilter] = useState('');
  const [dateWindow, setDateWindow] = useState<'any' | '24h' | '7d' | '30d'>('any');
  const [sortBy, setSortBy] = useState<'modifiedAt' | 'name' | 'size'>('modifiedAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [rawResults, setRawResults] = useState<CloudSearchResult[]>([]);
  const [searchErrors, setSearchErrors] = useState<string[]>([]);

  const connectedWebDav = useMemo(
    () => webdavAccounts.filter((a) => a.status === 'connected'),
    [webdavAccounts]
  );
  const isDriveConnected = Boolean(firebaseUser && hasDriveToken);
  const hasAnyConnectedProvider = isDriveConnected || connectedWebDav.length > 0;

  const disconnectedNames = useMemo(() => {
    const names: string[] = [];
    if (!isDriveConnected) names.push('Google Drive');
    if (connectedWebDav.length === 0) names.push('WebDAV');
    names.push('OneDrive', 'Dropbox');
    return names;
  }, [isDriveConnected, connectedWebDav.length]);

  const modifiedAfterMs = useMemo(() => {
    const now = Date.now();
    if (dateWindow === '24h') return now - 24 * 60 * 60 * 1000;
    if (dateWindow === '7d') return now - 7 * 24 * 60 * 60 * 1000;
    if (dateWindow === '30d') return now - 30 * 24 * 60 * 60 * 1000;
    return null;
  }, [dateWindow]);

  const displayedResults = useMemo(
    () =>
      filterAndSortCloudSearchResults(rawResults, {
        query,
        extension,
        providerId: providerFilter,
        folder: folderFilter,
        modifiedAfterMs,
        sortBy,
        sortDirection: sortDir,
      }),
    [rawResults, query, extension, providerFilter, folderFilter, modifiedAfterMs, sortBy, sortDir]
  );

  if (!open) return null;

  const handleRunSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasAnyConnectedProvider) return;
    setSearching(true);
    setHasSearched(true);
    setSearchErrors([]);
    const collected: CloudSearchResult[] = [];
    const errors: string[] = [];

    try {
      // 1. Search Google Drive if connected
      if (isDriveConnected && (providerFilter === 'all' || providerFilter === 'cloud_gdrive')) {
        try {
          const token = await getDriveToken();
          if (token) {
            const driveFiles = await searchDriveFiles(token, {
              query,
              extension,
              modifiedAfterIso: modifiedAfterMs ? new Date(modifiedAfterMs).toISOString() : undefined,
              pageSize: 60,
            });
            for (const f of driveFiles) {
              const isDir = f.mimeType === 'application/vnd.google-apps.folder';
              const ext = isDir
                ? ''
                : f.name.includes('.')
                ? f.name.split('.').pop()?.toLowerCase() || ''
                : '';
              collected.push({
                id: `gdrive:${f.id}`,
                name: f.name,
                path: f.name,
                parentPath: f.parents[0] || 'root',
                providerId: 'cloud_gdrive',
                providerName: 'Google Drive',
                accountId: null,
                accountLabel: firebaseUser?.email || 'Google Drive',
                isDirectory: isDir,
                size: f.size,
                modifiedAt: Date.parse(f.modifiedTime) || Date.now(),
                extension: ext,
                mimeType: f.mimeType,
                webViewLink: f.webViewLink,
              });
            }
          }
        } catch (err) {
          errors.push(`Google Drive: ${err instanceof Error ? err.message : 'Search failed'}`);
        }
      }

      // 2. Search connected WebDAV servers via backend
      if (connectedWebDav.length > 0 && (providerFilter === 'all' || providerFilter === 'cloud_webdav')) {
        try {
          const wdRes = await api.searchCloudFiles({
            q: query,
            extension,
            folder: folderFilter,
            modifiedAfter: modifiedAfterMs,
          });
          collected.push(...wdRes.results);
          for (const err of wdRes.errors) {
            errors.push(`${err.displayName}: ${err.error}`);
          }
        } catch (err) {
          errors.push(`WebDAV: ${err instanceof Error ? err.message : 'Search failed'}`);
        }
      }

      setRawResults(collected);
      setSearchErrors(errors);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-search-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-2xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Search className="w-5 h-5 text-blue-600 dark:text-sky-400" />
            <div>
              <h2
                id="cloud-search-title"
                className="text-base font-display font-bold text-slate-900 dark:text-white"
              >
                Cloud File Search
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Searches connected cloud providers only — results show live source provider
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cloud search"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleRunSearch} className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by filename…"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={!hasAnyConnectedProvider || searching}
              className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
            >
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              Search
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value as StorageProviderId | 'all')}
              aria-label="Filter by provider"
              className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            >
              <option value="all">All Connected</option>
              <option value="cloud_gdrive" disabled={!isDriveConnected}>
                Google Drive
              </option>
              <option value="cloud_webdav" disabled={connectedWebDav.length === 0}>
                WebDAV
              </option>
            </select>
            <input
              type="text"
              value={extension}
              onChange={(e) => setExtension(e.target.value)}
              placeholder="Ext (pdf, jpg)"
              aria-label="Filter by file extension"
              className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            />
            <input
              type="text"
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value)}
              placeholder="Folder path"
              aria-label="Filter by folder"
              className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            />
            <select
              value={dateWindow}
              onChange={(e) => setDateWindow(e.target.value as 'any' | '24h' | '7d' | '30d')}
              aria-label="Filter by modified date"
              className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            >
              <option value="any">Any date</option>
              <option value="24h">Last 24h</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
            </select>
            <div className="flex gap-1 col-span-2 sm:col-span-1">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'modifiedAt' | 'name' | 'size')}
                aria-label="Sort results by"
                className="flex-1 px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              >
                <option value="modifiedAt">Modified</option>
                <option value="name">Name</option>
                <option value="size">Size</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                title="Toggle sort direction"
                className="px-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-2">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-blue-500" />
            <span>
              {hasAnyConnectedProvider ? (
                <>
                  Searching connected:{' '}
                  <strong>
                    {[
                      isDriveConnected ? 'Google Drive' : null,
                      connectedWebDav.length > 0
                        ? `WebDAV (${connectedWebDav.map((a) => a.displayName).join(', ')})`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </strong>
                  . Not searched (disconnected/unconfigured): {disconnectedNames.join(', ')}.
                </>
              ) : (
                <>
                  No cloud providers are currently connected. Connect Google Drive or a WebDAV server to search remote files.
                </>
              )}
            </span>
          </div>
        </form>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {searchErrors.length > 0 && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/35 p-3 text-xs text-rose-700 dark:text-rose-200 space-y-1">
              {searchErrors.map((e, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{e}</span>
                </div>
              ))}
            </div>
          )}

          {!hasSearched ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Enter a filename, extension, or filter and press Search to query your connected cloud accounts.
            </div>
          ) : searching ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              Querying connected cloud providers…
            </div>
          ) : displayedResults.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No matching files found across connected providers.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {displayedResults.map((item) => (
                <li key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 inline-flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300">
                      {item.isDirectory ? (
                        <Folder className="w-4 h-4 text-blue-500" />
                      ) : (
                        <FileText className="w-4 h-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap mt-0.5">
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200">
                          <ProviderGlyph providerId={item.providerId} className="w-3 h-3" />
                          {item.accountLabel}
                        </span>
                        {!item.isDirectory && <span className="tabular-nums">{formatBytes(item.size)}</span>}
                        <span>{formatRelativeTime(item.modifiedAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.providerId === 'cloud_gdrive' ? (
                      <>
                        {item.webViewLink && (
                          <a
                            href={item.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                            title="Open in Google Drive"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenGoogleDrive();
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Open Drive
                        </button>
                      </>
                    ) : (
                      item.accountId &&
                      onBrowseAccount && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onBrowseAccount('cloud_webdav', item.accountId!, item.accountLabel);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Browse
                        </button>
                      )
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
