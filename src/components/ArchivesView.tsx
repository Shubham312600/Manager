import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FolderOpen,
  PackageOpen,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatRelativeTime, isArchiveExtension } from '../lib/format';
import type { StorageItem } from '../types/fileManager';

interface ArchivesViewProps {
  onInspectArchive: (item: StorageItem) => void;
  onBrowseInternal: (path: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ArchivesView: React.FC<ArchivesViewProps> = ({
  onInspectArchive,
  onBrowseInternal,
  onNotify,
}) => {
  const [archives, setArchives] = useState<StorageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifiedMap, setVerifiedMap] = useState<Record<string, { ok: boolean; count: number }>>({});

  const loadArchives = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.search({
        providerId: 'local_internal',
        accountId: null,
        basePath: '',
        q: '',
        category: 'archives',
        showHidden: false,
      });
      const filtered = (res.results || []).filter(
        (item) => !item.isDirectory && (isArchiveExtension(item.name) || item.extension === 'apk')
      );
      setArchives(filtered);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadArchives();
  }, [loadArchives]);

  const handleVerify = async (item: StorageItem) => {
    setVerifyingId(item.id);
    try {
      const res = await api.testArchive(item.storageProviderId, item.accountId, item.path);
      setVerifiedMap((prev) => ({
        ...prev,
        [item.id]: { ok: res.ok, count: res.entryCount },
      }));
      onNotify(
        res.ok
          ? `${item.name}: Verified (${res.entryCount} entries)`
          : `${item.name}: Integrity issues detected`,
        res.ok ? 'success' : 'error'
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-5 lg:px-8 lg:py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Archive Manager
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Inspect, verify integrity, and extract ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZ, BZ2, and XZ archives safely
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onBrowseInternal('')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-500/50 cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            <span>Create from Files</span>
          </button>
          <button
            type="button"
            onClick={loadArchives}
            aria-label="Refresh archive list"
            className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3 animate-pulse">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-20 rounded-2xl bg-slate-200 dark:bg-[#11192c]" />
          ))}
        </div>
      ) : archives.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white dark:bg-[#11192c] p-10 text-center space-y-3">
          <Archive className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            No archives found in Internal Storage
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Select any files or folders in the Files browser and choose Compress to create a ZIP or
            TAR archive.
          </p>
          <button
            type="button"
            onClick={() => onBrowseInternal('')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            <span>Open Internal Storage</span>
          </button>
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
          {archives.map((item) => {
            const verified = verifiedMap[item.id];
            return (
              <div
                key={item.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Archive className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                      {item.parentId || 'Internal Storage'} · {formatBytes(item.size)} ·{' '}
                      {formatRelativeTime(item.modifiedAt)}
                    </div>
                    {verified && (
                      <div
                        className={`inline-flex items-center gap-1 text-xs mt-1 ${
                          verified.ok
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {verified.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {verified.ok
                            ? `Verified (${verified.count} entries)`
                            : `Integrity issues detected (${verified.count} entries)`}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={verifyingId === item.id}
                    onClick={() => handleVerify(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{verifyingId === item.id ? 'Checking...' : 'Verify'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onInspectArchive(item)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <PackageOpen className="w-3.5 h-3.5" />
                    <span>Inspect &amp; Extract</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
