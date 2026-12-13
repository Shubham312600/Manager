import React, { useEffect, useState } from 'react';
import {
  Copy,
  FolderMinus,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import { WorkspaceFilePicker } from './ToolIconResolver';

type StorageTab = 'large' | 'empty' | 'tree' | 'age';

const TABS: Array<{ id: StorageTab; label: string }> = [
  { id: 'large', label: 'Large Files' },
  { id: 'empty', label: 'Empty Folders' },
  { id: 'tree', label: 'Directory Tree' },
  { id: 'age', label: 'File Age & Temp' },
];

export function StorageToolsWorkspace({
  initialTab = 'large',
  onNotify,
  onStorageChanged,
}: {
  initialTab?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onStorageChanged: () => void;
}) {
  const [tab, setTab] = useState<StorageTab>(
    TABS.some((t) => t.id === initialTab) ? (initialTab as StorageTab) : 'large'
  );

  useEffect(() => {
    if (initialTab && TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as StorageTab);
    }
  }, [initialTab]);
  const [rootPath, setRootPath] = useState('');
  const [loading, setLoading] = useState(false);

  // Large files
  const [minKb, setMinKb] = useState(100);
  const [largeFiles, setLargeFiles] = useState<
    Array<{ path: string; name: string; size: number; modifiedAt: number; extension: string }>
  >([]);

  // Empty folders
  const [emptyFolders, setEmptyFolders] = useState<
    Array<{ path: string; name: string; modifiedAt: number }>
  >([]);
  const [selectedEmpty, setSelectedEmpty] = useState<string[]>([]);

  // Directory tree
  const [maxDepth, setMaxDepth] = useState(4);
  const [treeAscii, setTreeAscii] = useState('');

  // File age & temp
  const [ageBuckets, setAgeBuckets] = useState<Array<{ label: string; count: number; bytes: number }>>([]);
  const [tempFiles, setTempFiles] = useState<
    Array<{ path: string; name: string; size: number; modifiedAt: number; reason: string }>
  >([]);

  const runScan = async () => {
    setLoading(true);
    try {
      if (tab === 'large') {
        const res = await api.toolsFindLargeFiles(rootPath, minKb * 1024, 150);
        setLargeFiles(res.files);
      } else if (tab === 'empty') {
        const res = await api.toolsFindEmptyFolders(rootPath);
        setEmptyFolders(res.emptyFolders);
        setSelectedEmpty(res.emptyFolders.map((f) => f.path));
      } else if (tab === 'tree') {
        const res = await api.toolsDirectoryTree(rootPath, maxDepth);
        setTreeAscii(res.ascii);
      } else {
        const res = await api.toolsFileAgeAndTemp(rootPath);
        setAgeBuckets(res.buckets);
        setTempFiles(res.tempCandidates);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Storage scan failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runScan();
  }, [tab, rootPath]);

  const handleDeleteEmpty = async () => {
    if (selectedEmpty.length === 0) return;
    try {
      const res = await api.toolsDeleteEmptyFolders(selectedEmpty, true);
      onNotify(`Removed ${res.deleted.length} empty folder(s)`, 'success');
      onStorageChanged();
      void runScan();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete empty folders', 'error');
    }
  };

  const handleRecycleFile = async (relPath: string) => {
    try {
      await api.deleteItems('local_internal', null, [relPath], false);
      onNotify(`Moved ${relPath} to Recycle Bin`, 'success');
      onStorageChanged();
      void runScan();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to recycle file', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
                tab === t.id
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <WorkspaceFilePicker
            mode="folder"
            value={rootPath}
            label="Scan Folder"
            onSelect={(p) => setRootPath(p[0] ?? '')}
          />
          <button
            type="button"
            onClick={() => void runScan()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Rescan
          </button>
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Scanning local storage...
        </div>
      )}

      {!loading && tab === 'large' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Minimum size:</span>
            {[
              { label: 'Any (0 KB)', kb: 0 },
              { label: '100 KB+', kb: 100 },
              { label: '1 MB+', kb: 1024 },
              { label: '10 MB+', kb: 10240 },
              { label: '50 MB+', kb: 51200 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setMinKb(preset.kb);
                  void api
                    .toolsFindLargeFiles(rootPath, preset.kb * 1024, 150)
                    .then((r) => setLargeFiles(r.files))
                    .catch((err) =>
                      onNotify(err instanceof Error ? err.message : 'Large file scan failed', 'error')
                    );
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                  minKb === preset.kb
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {largeFiles.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500">
              No files exceed {minKb} KB in {rootPath || 'Internal Storage'}.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {largeFiles.map((f) => (
                <div key={f.path} className="flex items-center justify-between gap-3 px-4 py-2.5 bg-white dark:bg-slate-950">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">{f.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono truncate">{f.path}</div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                      {formatBytes(f.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRecycleFile(f.path)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      title="Move to Recycle Bin"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!loading && tab === 'empty' && (
        <div className="space-y-3">
          {emptyFolders.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500">
              No empty folders found in {rootPath || 'Internal Storage'}.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Found {emptyFolders.length} empty folder(s)
                </span>
                <button
                  type="button"
                  disabled={selectedEmpty.length === 0}
                  onClick={() => void handleDeleteEmpty()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 text-white disabled:opacity-40"
                >
                  <FolderMinus className="w-3.5 h-3.5" /> Delete Selected ({selectedEmpty.length})
                </button>
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800">
                {emptyFolders.map((f) => (
                  <label
                    key={f.path}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 bg-white dark:bg-slate-950 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedEmpty.includes(f.path)}
                        onChange={() =>
                          setSelectedEmpty((prev) =>
                            prev.includes(f.path) ? prev.filter((x) => x !== f.path) : [...prev, f.path]
                          )
                        }
                      />
                      <span className="text-xs font-mono truncate text-slate-800 dark:text-slate-200">
                        {f.path}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">{formatDateTime(f.modifiedAt)}</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {!loading && tab === 'tree' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span>Max depth:</span>
              {[2, 3, 4, 6].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setMaxDepth(d);
                    void api
                      .toolsDirectoryTree(rootPath, d)
                      .then((r) => setTreeAscii(r.ascii))
                      .catch((err) =>
                        onNotify(err instanceof Error ? err.message : 'Directory tree scan failed', 'error')
                      );
                  }}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    maxDepth === d ? 'bg-amber-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  .writeText(treeAscii)
                  .then(() => onNotify('Copied directory tree ASCII', 'success'))
                  .catch(() => onNotify('Unable to copy directory tree to clipboard.', 'error'));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" /> Copy ASCII Tree
            </button>
          </div>
          <pre className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-emerald-300 p-4 text-xs font-mono overflow-auto max-h-96">
            {treeAscii || '(empty)'}
          </pre>
        </div>
      )}

      {!loading && tab === 'age' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            {ageBuckets.map((b) => (
              <div
                key={b.label}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3"
              >
                <div className="text-[11px] font-medium text-slate-500">{b.label}</div>
                <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                  {b.count} files
                </div>
                <div className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                  {formatBytes(b.bytes)}
                </div>
              </div>
            ))}
          </div>
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Temporary / Backup / 0-Byte Candidates ({tempFiles.length})
            </h4>
            {tempFiles.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500">
                No temporary or cache files detected.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800">
                {tempFiles.map((t) => (
                  <div key={t.path} className="flex items-center justify-between gap-2 px-4 py-2.5 bg-white dark:bg-slate-950">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{t.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">{t.path} · {t.reason}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-semibold">{formatBytes(t.size)}</span>
                      <button
                        type="button"
                        onClick={() => void handleRecycleFile(t.path)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300"
                      >
                        Recycle
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
