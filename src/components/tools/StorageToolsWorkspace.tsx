import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  FolderMinus,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import type {
  BackupRecord,
  BackupRecoveryState,
  BackupRestorePreview,
  BackupVerificationReport,
  DeviceDiagnosticsReport,
} from '../../types/fileManager';
import { WorkspaceFilePicker } from './ToolIconResolver';

type StorageTab = 'large' | 'empty' | 'tree' | 'age' | 'device_info' | 'backup_verify';

const TABS: Array<{ id: StorageTab; label: string }> = [
  { id: 'large', label: 'Large Files' },
  { id: 'empty', label: 'Empty Folders' },
  { id: 'tree', label: 'Directory Tree' },
  { id: 'age', label: 'File Age & Temp' },
  { id: 'device_info', label: 'Device & System Info' },
  { id: 'backup_verify', label: 'Backup Verifier' },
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

  // Device & System Info (Part 5)
  const [deviceInfo, setDeviceInfo] = useState<DeviceDiagnosticsReport | null>(null);

  // Backup Verifier & Staged Restore Preview (Part 5)
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [recoveryState, setRecoveryState] = useState<BackupRecoveryState | null>(null);
  const [activeVerification, setActiveVerification] = useState<BackupVerificationReport | null>(null);
  const [activePreview, setActivePreview] = useState<BackupRestorePreview | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [restoring, setRestoring] = useState(false);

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
      } else if (tab === 'age') {
        const res = await api.toolsFileAgeAndTemp(rootPath);
        setAgeBuckets(res.buckets);
        setTempFiles(res.tempCandidates);
      } else if (tab === 'device_info') {
        const res = await api.toolsDeviceInfo();
        setDeviceInfo(res.report);
      } else if (tab === 'backup_verify') {
        const [bRes, rState] = await Promise.all([
          api.getBackups(),
          api.getBackupRecoveryState(),
        ]);
        setBackups(bRes.backups);
        setRecoveryState(rState);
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

      {!loading && tab === 'device_info' && deviceInfo && (
        <div className="space-y-4 text-xs">
          <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{deviceInfo.privacyNotice}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3.5 space-y-1">
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5" /> Runtime &amp; OS
              </div>
              <div className="font-bold text-slate-900 dark:text-white">
                {deviceInfo.os.name} {deviceInfo.os.version}
                {deviceInfo.os.apiLevel ? ` (API ${deviceInfo.os.apiLevel})` : ''}
              </div>
              <div className="text-[11px] text-slate-500">
                {deviceInfo.os.model || deviceInfo.platform} · v{deviceInfo.app.versionName}
                {deviceInfo.app.versionCode ? ` (${deviceInfo.app.versionCode})` : ''}
              </div>
              {deviceInfo.os.supportedAbis && deviceInfo.os.supportedAbis.length > 0 && (
                <div className="font-mono text-[10px] text-slate-500">
                  ABIs: {deviceInfo.os.supportedAbis.join(', ')}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3.5 space-y-1">
              <div className="text-[11px] text-slate-500">
                Memory ({deviceInfo.memory.deviceTotalBytes ? 'Whole Device + App Process' : 'App Process Scope'})
              </div>
              {deviceInfo.memory.deviceTotalBytes ? (
                <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatBytes(deviceInfo.memory.deviceAvailableBytes || 0)} free /{' '}
                  {formatBytes(deviceInfo.memory.deviceTotalBytes)} total
                </div>
              ) : (
                <div className="font-bold text-slate-900 dark:text-white">
                  App-Process Scope Only
                </div>
              )}
              {deviceInfo.memory.appProcessUsedBytes != null && (
                <div className="text-[11px] text-slate-500 tabular-nums">
                  App Process Memory: {formatBytes(deviceInfo.memory.appProcessUsedBytes)}
                  {deviceInfo.memory.appProcessMaxBytes
                    ? ` / ${formatBytes(deviceInfo.memory.appProcessMaxBytes)}`
                    : ''}
                </div>
              )}
              <div className="text-[11px] text-slate-500">{deviceInfo.memory.scopeLabel}</div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3.5 space-y-1">
              <div className="text-[11px] text-slate-500">Network Connectivity</div>
              <div className="font-bold text-slate-900 dark:text-white">
                {deviceInfo.connectivity.type} ({deviceInfo.connectivity.online ? 'Connected' : 'Offline'})
              </div>
              <div className="text-[11px] text-slate-500">
                Metered:{' '}
                {deviceInfo.connectivity.metered == null
                  ? 'Unknown'
                  : deviceInfo.connectivity.metered
                  ? 'Yes'
                  : 'No'}
              </div>
            </div>
          </div>

          {deviceInfo.storageVolumes.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-2">
              <div className="font-bold text-slate-900 dark:text-white">Storage Volumes</div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {deviceInfo.storageVolumes.map((v) => (
                  <div key={v.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {v.label}{' '}
                        <span className="text-[10px] font-mono text-slate-500">({v.scope})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">{v.note}</div>
                    </div>
                    <div className="font-mono tabular-nums text-right shrink-0">
                      {formatBytes(v.freeBytes)} free / {formatBytes(v.totalBytes)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {deviceInfo.permissions.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-2">
              <div className="font-bold text-slate-900 dark:text-white">Permission States</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {deviceInfo.permissions.map((p) => (
                  <div
                    key={p.name}
                    className="rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-[11px] text-slate-500">{p.detail}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md font-bold text-[10px] uppercase shrink-0 ${
                        p.status === 'granted'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!loading && tab === 'backup_verify' && (
        <div className="space-y-4 text-xs">
          {recoveryState && (
            <div
              className={`rounded-2xl border p-3.5 flex items-start gap-2 ${
                recoveryState.hasPendingRecovery
                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-300'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">
                  Restore Recovery Journal:{' '}
                  {recoveryState.hasPendingRecovery ? 'Pending Recovery' : recoveryState.stage || 'Clean'}
                </div>
                <div>{recoveryState.message}</div>
              </div>
            </div>
          )}

          {backups.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center text-slate-500">
              No backup archives found yet. Create a versioned backup in Cloud &amp; Sync or
              Settings first.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              {backups.map((b) => (
                <div key={b.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-white truncate">
                      {b.filename}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatBytes(b.sizeBytes)} · v{b.manifestVersion} · {formatDateTime(b.createdAt)} ·
                      Scopes: {b.includedScopes.join(', ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await api.verifyBackup(b.id);
                          setActiveVerification(res.report);
                          setActivePreview(null);
                          setConfirmOverwrite(false);
                          onNotify(
                            `Backup verification: ${res.report.status.toUpperCase()}`,
                            res.report.status === 'valid' ? 'success' : 'error'
                          );
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Verification failed', 'error');
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Verify Archive
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await api.previewBackupRestore(b.id);
                          setActivePreview(res.preview);
                          setActiveVerification(res.preview.verification);
                          setConfirmOverwrite(false);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Dry-run preview failed', 'error');
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-600 text-white font-semibold hover:bg-amber-700"
                    >
                      Dry-Run Restore Preview
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeVerification && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-sm flex items-center gap-1.5">
                  {activeVerification.status === 'valid' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                  )}
                  Verification Result: {activeVerification.status.toUpperCase()}
                </div>
                <span className="font-mono text-[11px] text-slate-500">
                  {activeVerification.filename}
                </span>
              </div>
              <div className="space-y-1.5">
                {activeVerification.checks.map((c) => (
                  <div
                    key={c.check}
                    className="flex items-start justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-900 px-3 py-2"
                  >
                    <div>
                      <span className="font-mono font-semibold">{c.check}</span>
                      <div className="text-[11px] text-slate-500">{c.detail}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] shrink-0 ${
                        c.status === 'passed'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                          : c.status === 'failed'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activePreview && (
            <div className="rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-3">
              <div className="font-bold text-sm text-slate-900 dark:text-white">
                Read-Only Staged Restore Preview ({activePreview.filename})
              </div>
              <div className="text-amber-900 dark:text-amber-200">
                {activePreview.destructiveWarning}
              </div>
              <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300">
                  Creates: {activePreview.summary.creates}
                </span>
                <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-sky-300">
                  Replacements: {activePreview.summary.replacements}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300">
                  Conflicts: {activePreview.summary.conflicts}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800">
                  Skips: {activePreview.summary.skips}
                </span>
              </div>
              <div className="space-y-1.5">
                {activePreview.items.map((item) => (
                  <div
                    key={item.scope}
                    className="rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold">{item.scope}</div>
                      <div className="text-[11px] text-slate-500">{item.detail}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded font-bold uppercase text-[10px] bg-slate-100 dark:bg-slate-800">
                      {item.action}
                    </span>
                  </div>
                ))}
              </div>
              {activePreview.canRestore && (
                <div className="space-y-2 pt-2 border-t border-amber-300/60 dark:border-amber-800">
                  <label className="flex items-start gap-2 cursor-pointer text-slate-800 dark:text-slate-100">
                    <input
                      type="checkbox"
                      checked={confirmOverwrite}
                      onChange={(e) => setConfirmOverwrite(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded accent-rose-600"
                    />
                    <span>
                      I have reviewed the restore preview and confirm overwriting matching settings
                      (a pre-restore safety snapshot will be saved automatically first).
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={!confirmOverwrite || restoring}
                    onClick={async () => {
                      setRestoring(true);
                      try {
                        const res = await api.restoreBackup(activePreview.backupId, true);
                        onNotify(
                          `Restored scopes: ${res.restoredScopes.join(', ')} (pre-restore snapshot saved)`,
                          'success'
                        );
                        setConfirmOverwrite(false);
                        if (res.recoveryState) setRecoveryState(res.recoveryState);
                        onStorageChanged();
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Restore failed', 'error');
                      } finally {
                        setRestoring(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-40"
                  >
                    {restoring ? 'Restoring...' : 'Apply Verified Staged Restore'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
