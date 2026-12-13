import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Copy,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  MemoryStick,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Usb,
} from 'lucide-react';
import {
  copyNativeSafToInternal,
  createNativeSafFolder,
  deleteNativeSafItem,
  getNativeSafTrees,
  getNativeStorageVolumeDetails,
  isNativeAndroid,
  listNativeSafDirectoryPaged,
  releaseNativeSafTree,
  requestNativeSafTree,
  type NativeSafItem,
  type NativeSafTree,
  type NativeStorageVolumeDetail,
} from '../lib/capacitorNative';
import { formatBytes, formatDateTime } from '../lib/format';
import { FileIcon } from './FileIcon';

interface RemovableStorageViewProps {
  kind: 'sdcard' | 'usb';
  title: string;
  reason: string;
  safTrees: NativeSafTree[];
  onRefreshSafTrees: () => void;
  onBrowseInternal: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const RemovableStorageView: React.FC<RemovableStorageViewProps> = ({
  kind,
  title,
  reason,
  safTrees,
  onRefreshSafTrees,
  onBrowseInternal,
  onNotify,
}) => {
  const native = isNativeAndroid();
  const [volumes, setVolumes] = useState<NativeStorageVolumeDetail[]>([]);
  const [activeTreeUri, setActiveTreeUri] = useState<string | null>(null);
  const [docStack, setDocStack] = useState<Array<{ id: string; label: string }>>([]);
  const [entries, setEntries] = useState<NativeSafItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);

  const currentDocId = docStack.length > 0 ? docStack[docStack.length - 1].id : '';
  const breadcrumbText = docStack.map((d) => d.label).join(' / ');

  const loadVolumes = useCallback(() => {
    if (!native) {
      setVolumes([]);
      return;
    }
    const res = getNativeStorageVolumeDetails();
    setVolumes(res.ok ? res.volumes : []);
  }, [native]);

  useEffect(() => {
    loadVolumes();
  }, [loadVolumes, safTrees.length]);

  const matchingVolumes = volumes.filter((v) => {
    if (!v.isRemovable) return false;
    const isUsb = /usb|otg/i.test(v.description || '');
    return kind === 'usb' ? isUsb : !isUsb;
  });

  const loadTreePage = useCallback(
    (treeUri: string, parentDocId: string, offset = 0, append = false) => {
      setLoadingEntries(true);
      setEntryError(null);
      try {
        const res = listNativeSafDirectoryPaged(treeUri, parentDocId, 200, offset);
        if (!res.ok) {
          setEntryError(
            res.error || 'SAF folder could not be read. Re-grant permission or check media mount.'
          );
          if (!append) setEntries([]);
          setHasMore(false);
        } else {
          setEntries((prev) => (append ? [...prev, ...res.items] : res.items));
          setHasMore(res.hasMore);
        }
      } catch (err) {
        setEntryError(err instanceof Error ? err.message : 'Unable to read SAF folder.');
      } finally {
        setLoadingEntries(false);
      }
    },
    []
  );

  const handleOpenTree = (tree: NativeSafTree) => {
    setActiveTreeUri(tree.uri);
    setDocStack([]);
    loadTreePage(tree.uri, '', 0, false);
  };

  const handleRequestAccess = () => {
    if (!native) {
      onNotify(
        'Android Storage Access Framework (SAF) is only available inside the installed Android app.',
        'info'
      );
      return;
    }
    if (!requestNativeSafTree()) {
      onNotify('Unable to launch Android SAF folder picker.', 'error');
    }
  };

  const handleCreateSafFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTreeUri || !newFolderName.trim()) return;
    const res = createNativeSafFolder(activeTreeUri, currentDocId, newFolderName.trim());
    if (res.ok) {
      onNotify(`Created folder "${newFolderName.trim()}" on removable storage`, 'success');
      setNewFolderName('');
      setShowNewFolder(false);
      loadTreePage(activeTreeUri, currentDocId, 0, false);
    } else {
      onNotify(res.error || 'Failed to create folder on SAF volume.', 'error');
    }
  };

  const handleCopyToInternal = (entry: NativeSafItem) => {
    if (!activeTreeUri) return;
    const transferId = `saf_cp_${Date.now()}`;
    const destRel = `Downloads/${entry.name}`;
    const res = copyNativeSafToInternal(transferId, activeTreeUri, entry.documentId, destRel, true);
    if (res.ok) {
      onNotify(
        `Copied "${entry.name}" (${formatBytes(res.bytesCopied ?? entry.size)}) to /${destRel}`,
        'success'
      );
    } else {
      onNotify(res.error || 'Failed to copy file to Internal Storage.', 'error');
    }
  };

  const handleDeleteSafEntry = (entry: NativeSafItem) => {
    if (!activeTreeUri) return;
    const res = deleteNativeSafItem(activeTreeUri, entry.documentId);
    if (res.ok) {
      onNotify(`Removed "${entry.name}" from removable volume`, 'info');
      loadTreePage(activeTreeUri, currentDocId, 0, false);
    } else {
      onNotify(res.error || 'Failed to delete item on SAF volume.', 'error');
    }
  };

  const Icon = kind === 'usb' ? Usb : MemoryStick;
  const activeTree = safTrees.find((t) => t.uri === activeTreeUri) || null;

  return (
    <div className="p-5 lg:p-8 max-w-4xl mx-auto space-y-5">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Icon className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                {title} Storage
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                {native
                  ? 'Android Storage Access Framework (SAF) manages removable SD cards and USB OTG drives with persistable permissions and volume-disconnect protection.'
                  : reason}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {native && (
              <button
                type="button"
                onClick={handleRequestAccess}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
                Grant {title} via SAF
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                loadVolumes();
                onRefreshSafTrees();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Rescan Volumes
            </button>
            <button
              type="button"
              onClick={onBrowseInternal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              <HardDrive className="w-3.5 h-3.5" />
              Internal Storage
            </button>
          </div>
        </div>

        {/* Detected Removable Volumes (Android) or Honest Runtime Capability Note (Web) */}
        {matchingVolumes.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            {matchingVolumes.map((vol, idx) => {
              const isMounted = vol.state === 'mounted' || vol.mountState === 'mounted';
              const isReadOnly = vol.state === 'mounted_ro' || vol.mountState === 'mounted_ro';
              const totalBytes = vol.totalBytes ?? 0;
              const freeBytes = vol.freeBytes ?? 0;
              return (
                <div
                  key={vol.uuid || `${vol.description}_${idx}`}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {vol.description}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        isMounted
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {vol.state}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {vol.uuid ? `UUID: ${vol.uuid}` : 'SAF Volume'}
                    {totalBytes > 0
                      ? ` · ${formatBytes(freeBytes)} free of ${formatBytes(totalBytes)}`
                      : ''}
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    <span className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {isReadOnly ? 'Read-Only' : 'Read / Write'}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-sky-300">
                      SAF Permission Required
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-4 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {native
                  ? `No ${title} volume currently mounted`
                  : `${title} requires Android SAF hardware access`}
              </div>
              <p className="leading-relaxed">
                {native
                  ? `Insert a ${title} drive and tap "Grant ${title} via SAF" to authorize persistable folder access. Unmounting or disconnecting media automatically invalidates open handles safely.`
                  : 'Web preview runs inside a sandboxed Linux workspace without direct Android SD Card or USB OTG hardware mounts. Install the Android APK to authorize removable volumes via Storage Access Framework (SAF).'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Persisted SAF Grants */}
      {safTrees.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Authorized SAF Folders ({safTrees.length})
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Persisted across restarts
            </span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {safTrees.map((tree) => (
              <li
                key={tree.uri}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {tree.label}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      {tree.canWrite ? 'Read / Write' : 'Read-Only'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                    {tree.uri}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenTree(tree)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Browse
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      releaseNativeSafTree(tree.uri);
                      if (activeTreeUri === tree.uri) {
                        setActiveTreeUri(null);
                        setDocStack([]);
                        setEntries([]);
                      }
                      onRefreshSafTrees();
                      onNotify(`Revoked SAF permission for "${tree.label}"`, 'info');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                  >
                    Revoke
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Interactive SAF Tree Explorer */}
      {activeTree && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {activeTree.label}
                {breadcrumbText ? ` / ${breadcrumbText}` : ''}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Direct Android DocumentFile SAF explorer · {entries.length} loaded item(s)
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {docStack.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextStack = docStack.slice(0, -1);
                    const parentId = nextStack.length > 0 ? nextStack[nextStack.length - 1].id : '';
                    setDocStack(nextStack);
                    loadTreePage(activeTree.uri, parentId, 0, false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  Up
                </button>
              )}
              {activeTree.canWrite && (
                <button
                  type="button"
                  onClick={() => setShowNewFolder((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  New Folder
                </button>
              )}
              <button
                type="button"
                onClick={() => loadTreePage(activeTree.uri, currentDocId, 0, false)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                aria-label="Refresh SAF folder"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingEntries ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {showNewFolder && (
            <form
              onSubmit={handleCreateSafFolder}
              className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 flex items-center gap-2"
            >
              <input
                type="text"
                required
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="New folder name"
                className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Create
              </button>
            </form>
          )}

          {entryError ? (
            <div className="p-6 text-center space-y-2.5">
              <AlertTriangle className="w-6 h-6 text-amber-500 mx-auto" />
              <p className="text-xs text-rose-600 dark:text-rose-400">{entryError}</p>
              <button
                type="button"
                onClick={handleRequestAccess}
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Reconnect / Re-authorize via SAF
              </button>
            </div>
          ) : loadingEntries && entries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">Reading SAF directory…</div>
          ) : entries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">This SAF folder is empty.</div>
          ) : (
            <>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {entries.map((entry) => (
                  <li
                    key={entry.documentId || entry.uri || entry.name}
                    className="px-5 py-3 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      disabled={!entry.isDirectory}
                      onClick={() => {
                        if (!entry.isDirectory) return;
                        setDocStack((prev) => [...prev, { id: entry.documentId, label: entry.name }]);
                        loadTreePage(activeTree.uri, entry.documentId, 0, false);
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left disabled:cursor-default cursor-pointer"
                    >
                      {entry.isDirectory ? (
                        <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                      ) : (
                        <FileIcon
                          isDirectory={false}
                          extension={entry.name.split('.').pop() || ''}
                          mimeType={entry.mimeType}
                          size="sm"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {entry.name}
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {entry.isDirectory ? 'Folder' : formatBytes(entry.size)}
                          {entry.modifiedAt > 0 ? ` · ${formatDateTime(entry.modifiedAt)}` : ''}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!entry.isDirectory && (
                        <button
                          type="button"
                          onClick={() => handleCopyToInternal(entry)}
                          title="Copy to Internal Storage /Downloads"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Copy to Internal
                        </button>
                      )}
                      {activeTree.canWrite && entry.canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSafEntry(entry)}
                          aria-label={`Delete ${entry.name}`}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {hasMore && (
                <div className="p-3 text-center border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={loadingEntries}
                    onClick={() =>
                      loadTreePage(activeTree.uri, currentDocId, entries.length, true)
                    }
                    className="px-4 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {loadingEntries ? 'Loading…' : 'Load More Items'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
};

export function refreshSafTreeList(): NativeSafTree[] {
  return getNativeSafTrees();
}
