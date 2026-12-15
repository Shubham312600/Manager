import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bookmark,
  CheckCircle2,
  Clock,
  Cloud,
  CopyCheck,
  FolderOpen,
  GitCompare,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { api } from '../lib/api';
import { formatBytes, formatDateTime, formatRelativeTime } from '../lib/format';
import {
  clusterSimilarImagesByDHash,
  computeDHashFromBrowserBlob,
  type PerceptualImageCandidate,
} from '../lib/perceptualHashEngine';
import { emitStorageMutation, subscribeStorageMutation } from '../lib/part5OperationLifecycle';
import type {
  BookmarkEntry,
  DuplicateScanReport,
  FavoriteEntry,
  FileCompareResult,
  OperationRecord,
  RecycleBinEntry,
  SimilarImageGroup,
  SimilarImageItem,
  StorageAnalysisReport,
  StorageItem,
  StorageProviderId,
} from '../types/fileManager';
import { FileIcon } from './FileIcon';

/* ==================== RECYCLE BIN VIEW (Spec §14) ==================== */

export const RecycleBinView: React.FC<{
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onChanged: () => void;
}> = ({ onNotify, onChanged }) => {
  const [entries, setEntries] = useState<RecycleBinEntry[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [conflictPolicy, setConflictPolicy] = useState<'rename' | 'replace' | 'skip'>('rename');
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [confirmPermIds, setConfirmPermIds] = useState<string[] | null>(null);
  const [restoreAltIds, setRestoreAltIds] = useState<string[] | null>(null);
  const [restoreAltFolder, setRestoreAltFolder] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getRecycleBin();
      setEntries(res.entries);
      setTotalBytes(res.totalBytes);
      setSelected(new Set());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Recycle Bin.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRestore = async (ids: string[], destDir?: string) => {
    try {
      const res = await api.restoreRecycleBin(ids, conflictPolicy, destDir);
      onNotify(
        destDir
          ? `Restored ${res.restored.length} item(s) to /${destDir}`
          : `Restored ${res.restored.length} item(s) to original location`,
        'success'
      );
      setRestoreAltIds(null);
      setRestoreAltFolder('');
      await load();
      onChanged();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handlePermDelete = async (ids: string[]) => {
    try {
      const res = await api.deleteRecycleBin(ids);
      onNotify(`Permanently deleted ${res.removed} item(s)`, 'success');
      setConfirmPermIds(null);
      await load();
      onChanged();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleEmpty = async () => {
    try {
      const res = await api.emptyRecycleBin();
      onNotify(`Emptied Recycle Bin (${res.removed} item(s) permanently deleted)`, 'success');
      setConfirmEmpty(false);
      await load();
      onChanged();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="p-5 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Recycle Bin</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {entries.length} recoverable item(s) · {formatBytes(totalBytes)} used · Files deleted
            outside this app cannot be recovered.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Restore conflict policy"
            value={conflictPolicy}
            onChange={(e) => setConflictPolicy(e.target.value as 'rename' | 'replace' | 'skip')}
            className="text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161d2d] px-3 py-2 text-slate-800 dark:text-slate-100"
          >
            <option value="rename">On conflict: Keep both (Rename)</option>
            <option value="replace">On conflict: Replace existing</option>
            <option value="skip">On conflict: Skip</option>
          </select>
          {selected.size > 0 && (
            <>
              <button
                type="button"
                onClick={() => handleRestore(Array.from(selected))}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore ({selected.size})
              </button>
              <button
                type="button"
                onClick={() => {
                  setRestoreAltIds(Array.from(selected));
                  setRestoreAltFolder('');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Restore to Folder
              </button>
              <button
                type="button"
                onClick={() => setConfirmPermIds(Array.from(selected))}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Permanently
              </button>
            </>
          )}
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmEmpty(true)}
              className="px-3.5 py-2 rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400 text-xs font-medium hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
            >
              Empty Bin
            </button>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading recycle bin...</div>
        ) : entries.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Trash2 className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Recycle Bin is empty
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Deleted files and original files replaced via Smart Save appear here so you can
              restore them safely.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {entries.map((entry) => {
              const isReplacedOriginal = entry.originReason === 'replaced_original';
              return (
                <li
                  key={entry.id}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={selected.has(entry.id)}
                      onChange={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(entry.id)) next.delete(entry.id);
                          else next.add(entry.id);
                          return next;
                        })
                      }
                      aria-label={`Select deleted item ${entry.originalName}`}
                      className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                    />
                    <FileIcon
                      isDirectory={entry.isDirectory}
                      extension={entry.originalName.split('.').pop() || ''}
                      mimeType={entry.mimeType}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {entry.originalName}
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            isReplacedOriginal
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          · {isReplacedOriginal ? 'Replaced original' : 'Deleted'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        Original: /{entry.originalPath} · {formatBytes(entry.size)} ·{' '}
                        {isReplacedOriginal ? 'Replaced' : 'Deleted'}{' '}
                        {formatRelativeTime(entry.deletedAt)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleRestore([entry.id])}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRestoreAltIds([entry.id]);
                        setRestoreAltFolder('');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Restore Elsewhere
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmPermIds([entry.id])}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Restore to Another Location Modal */}
      {restoreAltIds && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleRestore(restoreAltIds, restoreAltFolder.trim());
            }}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Restore to Another Location
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Enter a relative destination folder inside Internal Storage (leave blank to restore to
              storage root).
            </p>
            <input
              type="text"
              aria-label="Destination folder path"
              placeholder="e.g. Restored or Documents/Backups"
              value={restoreAltFolder}
              onChange={(e) => setRestoreAltFolder(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestoreAltIds(null)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
              >
                Restore Here
              </button>
            </div>
          </form>
        </div>
      )}

      {(confirmEmpty || confirmPermIds) && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Confirm Permanent Deletion
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {confirmEmpty
                ? `Permanently delete all ${entries.length} item(s) in the Recycle Bin? This cannot be undone.`
                : `Permanently delete ${confirmPermIds?.length} selected item(s)? This cannot be undone.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmEmpty(false);
                  setConfirmPermIds(null);
                }}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  confirmEmpty ? handleEmpty() : confirmPermIds && handlePermDelete(confirmPermIds)
                }
                className="px-4 py-2 rounded-xl text-sm font-medium bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== DUPLICATE FINDER VIEW (Part 5: Exact SHA-256 + dHash Similar Images) ==================== */

const SIMILAR_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif']);

export const DuplicateFinderView: React.FC<{
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onChanged: () => void;
  onCompareFiles?: (leftPath: string, rightPath: string) => void;
}> = ({ onNotify, onChanged, onCompareFiles }) => {
  const [mode, setMode] = useState<'exact' | 'similar'>('exact');
  const [scopePath, setScopePath] = useState('');
  const [excludeExts, setExcludeExts] = useState('');
  const [includeZeroByte, setIncludeZeroByte] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<DuplicateScanReport | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  // Perceptual dHash Similar Images state (manual review only — never auto-deletes)
  const [maxHammingDistance, setMaxHammingDistance] = useState(10);
  const [similarScanning, setSimilarScanning] = useState(false);
  const [similarGroups, setSimilarGroups] = useState<SimilarImageGroup[]>([]);
  const [similarMeta, setSimilarMeta] = useState<{
    scannedImages: number;
    skippedImages: number;
    errors: Array<{ path: string; reason: string }>;
  } | null>(null);
  const [selectedSimilarPaths, setSelectedSimilarPaths] = useState<Set<string>>(new Set());

  const runScan = async (silent = false) => {
    setScanning(true);
    try {
      const exts = excludeExts
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.scanDuplicates({
        scopePath,
        excludeExtensions: exts,
        includeZeroByte,
      });
      setResult(res);
      setSelectedPaths(new Set());
      if (!silent) {
        onNotify(
          `Scanned ${res.scannedFiles} files · Found ${res.groups.length} SHA-256 duplicate group(s)`,
          'info'
        );
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setScanning(false);
    }
  };

  const runSimilarImageScan = async () => {
    setSimilarScanning(true);
    setSelectedSimilarPaths(new Set());
    try {
      const searchRes = await api.search({
        providerId: 'local_internal',
        accountId: null,
        basePath: scopePath.trim(),
        q: '',
        showHidden: false,
      });
      const candidates = (searchRes.results || [])
        .filter((item) => !item.isDirectory && item.size > 0 && item.size <= 25 * 1024 * 1024)
        .filter((item) => SIMILAR_IMAGE_EXTS.has((item.extension || '').toLowerCase()))
        .slice(0, 120);

      const hashedItems: PerceptualImageCandidate[] = [];
      const errors: Array<{ path: string; reason: string }> = [];
      let skipped = 0;

      for (const item of candidates) {
        try {
          const blob = await api.readRawFileBlob('local_internal', null, item.path);
          const { dHashHex, width, height } = await computeDHashFromBrowserBlob(blob);
          const lastSlash = item.path.lastIndexOf('/');
          hashedItems.push({
            path: item.path,
            parentPath: lastSlash >= 0 ? item.path.slice(0, lastSlash) : '',
            name: item.name,
            size: item.size,
            modifiedAt: item.modifiedAt,
            dHashHex,
            width,
            height,
          });
        } catch (err) {
          skipped++;
          errors.push({
            path: item.path,
            reason: err instanceof Error ? err.message : 'Unable to decode image for dHash.',
          });
        }
      }

      const groups = clusterSimilarImagesByDHash(hashedItems, maxHammingDistance);
      setSimilarGroups(groups);
      setSimilarMeta({
        scannedImages: hashedItems.length,
        skippedImages: skipped,
        errors,
      });
      onNotify(
        `Hashed ${hashedItems.length} image(s) via 64-bit dHash · Found ${groups.length} visually similar group(s) for manual review`,
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Similar-image scan failed.', 'error');
    } finally {
      setSimilarScanning(false);
    }
  };

  useEffect(() => {
    runScan(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectExtras = () => {
    if (!result) return;
    const next = new Set<string>();
    for (const g of result.groups) {
      g.files.slice(1).forEach((f) => next.add(f.path));
    }
    setSelectedPaths(next);
  };

  const handleRecycleSelected = async () => {
    if (selectedPaths.size === 0 || !result) return;
    const targets: Array<{ path: string; expectedSha256: string; keepSurvivorPath?: string }> = [];
    for (const g of result.groups) {
      const survivor = g.files.find((f) => !selectedPaths.has(f.path))?.path;
      for (const f of g.files) {
        if (selectedPaths.has(f.path)) {
          targets.push({
            path: f.path,
            expectedSha256: g.sha256,
            keepSurvivorPath: survivor,
          });
        }
      }
    }
    try {
      const cleanup = await api.cleanupDuplicates({ targets, permanent: false });
      const skippedNote =
        cleanup.skippedPaths.length > 0
          ? ` · Skipped ${cleanup.skippedPaths.length} modified file(s) for safety`
          : '';
      onNotify(
        `Revalidated & moved ${cleanup.cleanedPaths.length} duplicate(s) to Recycle Bin (${formatBytes(cleanup.reclaimedBytes)})${skippedNote}`,
        'success'
      );
      emitStorageMutation('duplicates_cleanup');
      onChanged();
      await runScan(true);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleRecycleSimilarSelected = async () => {
    if (selectedSimilarPaths.size === 0) return;
    try {
      await api.deleteItems('local_internal', null, Array.from(selectedSimilarPaths), false);
      onNotify(
        `Moved ${selectedSimilarPaths.size} reviewed similar image(s) to Recycle Bin (recoverable)`,
        'success'
      );
      emitStorageMutation('similar_images_cleanup');
      setSelectedSimilarPaths(new Set());
      onChanged();
      await runSimilarImageScan();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="p-5 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">
            Duplicate & Similar Media Finder
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Exact byte-identical detection via size + partial fingerprint + streaming SHA-256, plus
            64-bit perceptual dHash for visually similar images. Never deletes automatically.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => (mode === 'exact' ? runScan(false) : runSimilarImageScan())}
            disabled={scanning || similarScanning}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            <Search className="w-4 h-4" />
            {mode === 'exact'
              ? scanning
                ? 'Hashing Files...'
                : 'Scan Exact Duplicates'
              : similarScanning
              ? 'Computing dHash...'
              : 'Scan Similar Images'}
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1 gap-1">
        <button
          type="button"
          onClick={() => setMode('exact')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            mode === 'exact'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-sky-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          Exact Duplicates (SHA-256)
        </button>
        <button
          type="button"
          onClick={() => setMode('similar')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            mode === 'similar'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-sky-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          Similar Images (64-bit dHash · Manual Review)
        </button>
      </div>

      {/* Scan Controls */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-4 grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
        <div>
          <label htmlFor="dup-scope" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Folder Scope (blank = entire Internal Storage)
          </label>
          <input
            id="dup-scope"
            type="text"
            value={scopePath}
            onChange={(e) => setScopePath(e.target.value)}
            placeholder="e.g. Documents"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
          />
        </div>
        {mode === 'exact' ? (
          <>
            <div>
              <label htmlFor="dup-exclude" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Exclude Extensions (comma-separated)
              </label>
              <input
                id="dup-exclude"
                type="text"
                value={excludeExts}
                onChange={(e) => setExcludeExts(e.target.value)}
                placeholder="e.g. tmp, log, bak"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer pb-2">
              <input
                type="checkbox"
                checked={includeZeroByte}
                onChange={(e) => setIncludeZeroByte(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              Include 0-byte empty file groups
            </label>
          </>
        ) : (
          <div className="md:col-span-2">
            <label htmlFor="dhash-threshold" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Max dHash Hamming Distance: {maxHammingDistance} / 64 (lower = stricter visual match)
            </label>
            <input
              id="dhash-threshold"
              type="range"
              min={2}
              max={18}
              value={maxHammingDistance}
              onChange={(e) => setMaxHammingDistance(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>
        )}
      </div>

      {mode === 'exact' ? (
        <>
          {/* Results Summary */}
          {result && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] px-5 py-4">
              <div className="text-sm text-slate-700 dark:text-slate-200 tabular-nums">
                <span className="font-semibold">{result.groups.length} duplicate group(s)</span> across{' '}
                {result.scannedFiles} scanned files · Estimated recoverable space:{' '}
                <span className="font-semibold text-blue-600 dark:text-blue-400">
                  {formatBytes(result.totalReclaimableBytes)}
                </span>
                {result.unknownErrors && result.unknownErrors.length > 0 && (
                  <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">
                    · {result.unknownErrors.length} unreadable file(s) marked unknown
                  </span>
                )}
              </div>
              {result.groups.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleSelectExtras}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Select Extra Copies (Keep 1 Each)
                  </button>
                  <button
                    type="button"
                    disabled={selectedPaths.size === 0}
                    onClick={handleRecycleSelected}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-40"
                  >
                    Revalidate & Trash Selected ({selectedPaths.size})
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Read Errors Disclosure */}
          {result && result.unknownErrors && result.unknownErrors.length > 0 && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                {result.unknownErrors.length} file(s) could not be read and were NOT classified as duplicates
              </div>
              <ul className="list-disc pl-5 font-mono space-y-0.5 max-h-24 overflow-y-auto">
                {result.unknownErrors.slice(0, 10).map((e) => (
                  <li key={e.path}>
                    /{e.path}: {e.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Groups List */}
          {result && result.groups.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-12 text-center space-y-2">
              <CopyCheck className="w-10 h-10 text-emerald-500 mx-auto" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No duplicate files detected
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every readable file in the scanned scope has a unique SHA-256 content hash.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {result?.groups.map((group) => (
                <section
                  key={group.sha256}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden"
                >
                  <div className="px-5 py-3 bg-slate-50 dark:bg-slate-900/50 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-slate-600 dark:text-slate-300 truncate max-w-md">
                        SHA-256: {group.sha256}
                      </span>
                      {group.size === 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                          0-byte empty files
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                        {group.files.length} identical files · {formatBytes(group.size)} each ·{' '}
                        {formatBytes(group.wastedBytes)} wasted
                      </span>
                      {onCompareFiles && group.files.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => onCompareFiles(group.files[0].path, group.files[1].path)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-sky-300 font-semibold hover:bg-blue-100"
                        >
                          <GitCompare className="w-3.5 h-3.5" />
                          Compare
                        </button>
                      )}
                    </div>
                  </div>
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {group.files.map((f, idx) => (
                      <li key={f.path} className="px-5 py-3 flex items-center justify-between gap-3">
                        <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedPaths.has(f.path)}
                            onChange={() =>
                              setSelectedPaths((prev) => {
                                const next = new Set(prev);
                                if (next.has(f.path)) next.delete(f.path);
                                else next.add(f.path);
                                return next;
                              })
                            }
                            className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {f.name}
                              {idx === 0 && (
                                <span className="ml-2 text-xs font-normal text-emerald-600 dark:text-emerald-400">
                                  Suggested keep
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                              /{f.path} · {formatDateTime(f.modifiedAt)}
                            </div>
                          </div>
                        </label>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-sky-500/40 bg-sky-50/70 dark:bg-sky-950/30 p-4 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
            <div>
              <strong>Manual Review Required:</strong> Similar images are clustered using a bounded
              64-bit perceptual difference hash (dHash). Visually similar photos may differ in
              resolution, crop, or metadata — nothing is pre-selected or auto-deleted.
            </div>
          </div>

          {similarMeta && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] px-5 py-4 text-sm">
              <div className="text-slate-700 dark:text-slate-200 tabular-nums">
                Hashed <strong>{similarMeta.scannedImages}</strong> image(s) · Found{' '}
                <strong>{similarGroups.length}</strong> similar group(s)
                {similarMeta.skippedImages > 0 ? ` · ${similarMeta.skippedImages} skipped` : ''}
              </div>
              {selectedSimilarPaths.size > 0 && (
                <button
                  type="button"
                  onClick={handleRecycleSimilarSelected}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
                >
                  Move Reviewed Selection to Recycle Bin ({selectedSimilarPaths.size})
                </button>
              )}
            </div>
          )}

          {!similarMeta ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-10 text-center text-xs text-slate-500">
              Click <strong>Scan Similar Images</strong> above to compute 64-bit perceptual dHashes
              for JPG/PNG/WebP images in scope.
            </div>
          ) : similarGroups.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-10 text-center text-xs text-slate-500">
              No visually similar image clusters found within Hamming distance ≤ {maxHammingDistance}.
            </div>
          ) : (
            similarGroups.map((group) => (
              <section
                key={group.groupId}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden"
              >
                <div className="px-5 py-3 bg-slate-50 dark:bg-slate-900/50 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Perceptual Cluster · {group.items.length} similar images · ~{Math.round(((64 - group.maxHammingDistance) / 64) * 100)}% visual match (dHash Δ ≤ {group.maxHammingDistance})
                  </span>
                  {onCompareFiles && group.items.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => onCompareFiles(group.items[0].path, group.items[1].path)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-sky-300 font-semibold"
                    >
                      <GitCompare className="w-3.5 h-3.5" />
                      Compare Metadata
                    </button>
                  )}
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {group.items.map((item) => (
                    <li key={item.path} className="px-5 py-3 flex items-center justify-between gap-3">
                      <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedSimilarPaths.has(item.path)}
                          onChange={() =>
                            setSelectedSimilarPaths((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.path)) next.delete(item.path);
                              else next.add(item.path);
                              return next;
                            })
                          }
                          className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </div>
                          <div className="text-xs text-slate-500 font-mono truncate">
                            /{item.path} · {formatBytes(item.size)}
                            {item.width && item.height ? ` · ${item.width}×${item.height}px` : ''} · dHash {item.dHashHex}
                          </div>
                        </div>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      )}
    </div>
  );
};

/* ==================== FILE COMPARISON VIEW (Spec §16) ==================== */

export const FileCompareView: React.FC<{
  initialLeftPath?: string;
  initialRightPath?: string;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}> = ({
  initialLeftPath = '',
  initialRightPath = '',
  onNotify,
}) => {
  const [leftPath, setLeftPath] = useState(initialLeftPath);
  const [rightPath, setRightPath] = useState(initialRightPath);
  const [availableFiles, setAvailableFiles] = useState<string[]>([]);
  const [result, setResult] = useState<FileCompareResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLeftPath(initialLeftPath);
    setRightPath(initialRightPath);
  }, [initialLeftPath, initialRightPath]);

  useEffect(() => {
    let active = true;
    api
      .search({
        providerId: 'local_internal',
        accountId: null,
        basePath: '',
        q: '',
        showHidden: false,
      })
      .then((res) => {
        if (!active) return;
        const paths = (res.results || []).filter((i) => !i.isDirectory).map((i) => i.path);
        setAvailableFiles(paths);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const runCompare = useCallback(
    async (lPath = leftPath, rPath = rightPath) => {
      if (!lPath.trim() || !rPath.trim()) return;
      setLoading(true);
      try {
        const res = await api.compareFiles({ leftPath: lPath.trim(), rightPath: rPath.trim() });
        setResult(res);
      } catch (err) {
        onNotify((err as Error).message, 'error');
        setResult(null);
      } finally {
        setLoading(false);
      }
    },
    [leftPath, rightPath, onNotify]
  );

  // Only auto-run when explicitly initialized with both file paths (never on every keystroke)
  useEffect(() => {
    if (initialLeftPath.trim() && initialRightPath.trim()) {
      void runCompare(initialLeftPath, initialRightPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLeftPath, initialRightPath]);

  return (
    <div className="p-5 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
          File Comparison
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Compares metadata, cryptographic SHA-256 digests, and line-level text differences between
          any two real files in your storage.
        </p>
      </div>

      <datalist id="compare-real-files">
        {availableFiles.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          runCompare();
        }}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-5">
          <label htmlFor="cmp-left" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Left File Path
          </label>
          <input
            id="cmp-left"
            type="text"
            list="compare-real-files"
            placeholder="Select or enter file path..."
            value={leftPath}
            onChange={(e) => setLeftPath(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
          />
        </div>
        <div className="md:col-span-5">
          <label htmlFor="cmp-right" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Right File Path
          </label>
          <input
            id="cmp-right"
            type="text"
            list="compare-real-files"
            placeholder="Select or enter second file path..."
            value={rightPath}
            onChange={(e) => setRightPath(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={loading || !leftPath.trim() || !rightPath.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-40"
          >
            <GitCompare className="w-4 h-4" />
            Compare
          </button>
        </div>
      </form>

      {result && (
        <>
          {/* Verdict Banner */}
          <div
            className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
              result.verdict === 'unable_to_compare'
                ? 'border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
                : result.identicalContent
                ? 'border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              {result.verdict === 'unable_to_compare' ? (
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              ) : result.identicalContent ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              )}
              <span>
                {result.verdict === 'unable_to_compare'
                  ? 'Unable to Compare (incomplete or unreadable file)'
                  : result.identicalContent
                  ? 'Equal — Files are byte-for-byte identical (matching SHA-256 digest)'
                  : 'Different — Files differ in content'}
              </span>
            </div>
            {!result.left.isBinary && !result.right.isBinary && (
              <div className="text-xs font-mono tabular-nums space-x-3">
                <span className="text-emerald-700 dark:text-emerald-400">+{result.addedCount} added</span>
                <span className="text-rose-700 dark:text-rose-400">-{result.removedCount} removed</span>
                <span className="text-slate-600 dark:text-slate-400">{result.unchangedCount} unchanged</span>
              </div>
            )}
          </div>

          {/* Metadata Table */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              { label: 'Left File', data: result.left },
              { label: 'Right File', data: result.right },
            ].map((side) => (
              <div
                key={side.label}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-4 space-y-2 text-xs"
              >
                <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                  {side.label}: {side.data.name}
                </div>
                <div className="text-slate-500 dark:text-slate-400 font-mono truncate">
                  /{side.data.path}
                </div>
                <div className="text-slate-700 dark:text-slate-300 tabular-nums">
                  Size: {formatBytes(side.data.size)} · Modified: {formatDateTime(side.data.modifiedAt)}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {side.data.encoding && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono">
                      {side.data.encoding}
                    </span>
                  )}
                  {side.data.hasUtf8Bom && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 font-mono">
                      UTF-8 BOM
                    </span>
                  )}
                  {side.data.lineEnding && side.data.lineEnding !== 'None' && (
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-sky-300 font-mono">
                      EOL: {side.data.lineEnding}
                    </span>
                  )}
                  {side.data.imageDimensions && (
                    <span className="px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 font-mono">
                      {side.data.imageDimensions.width}×{side.data.imageDimensions.height} ({side.data.imageDimensions.format})
                    </span>
                  )}
                </div>
                <div className="text-slate-600 dark:text-slate-400 font-mono break-all">
                  SHA-256: {side.data.sha256}
                </div>
              </div>
            ))}
          </div>

          {result.note && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{result.note}</p>
          )}

          {/* Line-Level Diff Viewer */}
          {result.diffLines.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#161d2d] text-xs font-semibold text-slate-700 dark:text-slate-200">
                Line-by-Line Content Diff
              </div>
              <div className="overflow-x-auto font-mono text-xs">
                {result.diffLines.map((line, i) => (
                  <div
                    key={i}
                    className={`flex items-start px-3 py-1 border-b border-slate-100/60 dark:border-slate-800/40 ${
                      line.type === 'added'
                        ? 'bg-emerald-500/15 text-emerald-950 dark:text-emerald-200'
                        : line.type === 'removed'
                        ? 'bg-rose-500/15 text-rose-950 dark:text-rose-200'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="w-10 shrink-0 text-right pr-2 text-slate-400 select-none tabular-nums">
                      {line.leftLine ?? ''}
                    </span>
                    <span className="w-10 shrink-0 text-right pr-2 text-slate-400 select-none tabular-nums">
                      {line.rightLine ?? ''}
                    </span>
                    <span className="w-5 shrink-0 font-bold select-none">
                      {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                    </span>
                    <span className="whitespace-pre-wrap break-all flex-1">{line.content}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

/* ==================== STORAGE ANALYZER VIEW (Spec §17) ==================== */

export const StorageAnalyzerView: React.FC<{
  onNavigateFolder: (folderPath: string) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onChanged?: () => void;
}> = ({ onNavigateFolder, onNotify, onChanged }) => {
  const [report, setReport] = useState<StorageAnalysisReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedEmptyPaths, setSelectedEmptyPaths] = useState<Set<string>>(new Set());
  const [selectedLargePaths, setSelectedLargePaths] = useState<Set<string>>(new Set());
  const [cleanupPreview, setCleanupPreview] = useState<{
    kind: 'empty_folders' | 'large_files';
    paths: string[];
    totalBytes: number;
  } | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [itemSortBy, setItemSortBy] = useState<'size' | 'name' | 'modified'>('size');
  const [staleNotice, setStaleNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setStaleNotice(null);
    try {
      const next = await api.getStorageAnalysis();
      setReport(next);
      setSelectedEmptyPaths(new Set());
      setSelectedLargePaths(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze storage.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return subscribeStorageMutation((evt) => {
      setStaleNotice(`Storage changed (${evt.sourceToolId}) — click Rescan to refresh totals.`);
    });
  }, []);

  const executeConfirmedCleanup = async () => {
    if (!cleanupPreview || cleanupPreview.paths.length === 0) return;
    setCleaning(true);
    try {
      await api.deleteItems('local_internal', null, cleanupPreview.paths, false);
      onNotify?.(
        `Moved ${cleanupPreview.paths.length} item(s) to Recycle Bin (${formatBytes(cleanupPreview.totalBytes)})`,
        'success'
      );
      emitStorageMutation('storage_analyzer_cleanup');
      setCleanupPreview(null);
      await load();
      onChanged?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Cleanup failed.', 'error');
    } finally {
      setCleaning(false);
    }
  };

  if (loading && !report) {
    return <div className="p-8 text-sm text-slate-500">Analyzing storage volume...</div>;
  }
  if (!report) {
    return (
      <div className="p-8 max-w-md mx-auto text-center space-y-3">
        <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
          {error || 'Unable to load storage analysis.'}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  const totalCatBytes = Math.max(1, report.managedUsedBytes);

  return (
    <div className="p-5 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">
            Storage Analyzer
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            Measured at {formatDateTime(report.scannedAt)} ·{' '}
            {report.isVolumeEstimated
              ? 'Volume totals unavailable; showing exact managed workspace bytes.'
              : 'Real host volume and managed workspace measurements.'}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          <RefreshCw className="w-4 h-4" />
          Rescan
        </button>
      </div>

      {staleNotice && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>{staleNotice}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="font-semibold underline cursor-pointer"
          >
            Rescan Now
          </button>
        </div>
      )}

      {/* Scope & Partial Coverage Disclosure (Part 5) */}
      {(report.coverage || (report.inaccessibleEntries && report.inaccessibleEntries.length > 0)) && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/50 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-semibold text-slate-800 dark:text-slate-100">
            Measurement Scope:{' '}
            {report.coverage === 'complete'
              ? 'Complete Accessible Workspace Scan'
              : 'Partial Scan (Some Entries Inaccessible or Capped)'}
          </div>
          {report.inaccessibleEntries && report.inaccessibleEntries.length > 0 && (
            <div className="text-amber-700 dark:text-amber-300">
              {report.inaccessibleEntries.length} inaccessible path(s) skipped (not counted as 0 bytes):{' '}
              {report.inaccessibleEntries.slice(0, 3).map((e) => e.path).join(', ')}
            </div>
          )}
          {report.skippedLocations && report.skippedLocations.length > 0 && (
            <div className="text-slate-500 dark:text-slate-400">
              Skipped: {report.skippedLocations.join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* Top Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">App-Accessible Storage</div>
          <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1">
            {formatBytes(report.managedUsedBytes)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {report.totalFiles} files · {report.totalFolders} folders
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Whole Volume Free Space</div>
          <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1">
            {formatBytes(report.volumeFreeBytes)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            of {formatBytes(report.volumeTotalBytes)} total
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Duplicate Waste (Est.)</div>
          <div className="text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {formatBytes(report.duplicateWastedBytes)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Verified via SHA-256</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Recycle Bin & Cache</div>
          <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1">
            {formatBytes(report.recycleBinBytes + report.offlineCacheBytes)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Bin {formatBytes(report.recycleBinBytes)} · Cache {formatBytes(report.offlineCacheBytes)}
          </div>
        </div>
      </div>

      {/* Category Breakdown */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
          File Type Breakdown
        </h2>
        <div className="w-full h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
          {report.categories.map((cat) => (
            <div
              key={cat.key}
              style={{
                width: `${Math.max(2, (cat.bytes / totalCatBytes) * 100)}%`,
                backgroundColor: cat.color,
              }}
              title={`${cat.label}: ${formatBytes(cat.bytes)}`}
            />
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {report.categories.map((cat) => (
            <div
              key={cat.key}
              className="flex items-center justify-between p-3 rounded-xl border border-slate-100 dark:border-slate-800"
            >
              <div className="flex items-center gap-2.5">
                <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: cat.color }} />
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {cat.label}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">{cat.fileCount} files</div>
                </div>
              </div>
              <span className="text-sm font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {formatBytes(cat.bytes)}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Interactive Visual Storage Treemap (Folders + File Categories) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Visual Storage Treemap
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Proportional footprint by top folders — click any tile to jump directly into that folder.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {formatBytes(report.managedUsedBytes)} mapped
          </span>
        </div>

        {report.largestFolders.length === 0 ? (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
            No subfolders with measurable size yet.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {(() => {
              const topFolders = report.largestFolders.slice(0, 12);
              const folderSum = Math.max(
                1,
                topFolders.reduce((acc, f) => acc + Math.max(f.size, 1), 0)
              );
              const palette = [
                'from-blue-600 to-indigo-600',
                'from-emerald-600 to-teal-600',
                'from-violet-600 to-purple-600',
                'from-amber-500 to-orange-600',
                'from-rose-500 to-pink-600',
                'from-cyan-600 to-sky-600',
              ];
              return topFolders.map((folder, idx) => {
                const share = (Math.max(folder.size, 1) / folderSum) * 100;
                const weight = Math.max(12, Math.round(share));
                return (
                  <button
                    key={folder.path}
                    type="button"
                    onClick={() => onNavigateFolder(folder.path)}
                    title={`Open /${folder.path} (${formatBytes(folder.size)}, ${folder.itemCount} items)`}
                    style={{ flexGrow: weight, flexBasis: `${Math.min(48, Math.max(15, weight))}%` }}
                    className={`min-w-[130px] min-h-[76px] rounded-xl p-3 text-left text-white bg-gradient-to-br ${
                      palette[idx % palette.length]
                    } hover:brightness-110 transition-all shadow-xs flex flex-col justify-between cursor-pointer`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold truncate">{folder.name}</span>
                      <span className="text-[10px] font-mono bg-black/20 px-1.5 py-0.5 rounded shrink-0">
                        {share.toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex items-end justify-between gap-2 mt-2">
                      <span className="text-[10px] text-white/80 truncate font-mono">
                        /{folder.path}
                      </span>
                      <span className="text-xs font-mono font-bold shrink-0 tabular-nums">
                        {formatBytes(folder.size)}
                      </span>
                    </div>
                  </button>
                );
              });
            })()}
          </div>
        )}
      </section>

      {/* Largest Folders & Largest Files */}
      <div className="flex items-center justify-end gap-2 text-xs">
        <span className="text-slate-500">Sort folders & files by:</span>
        <select
          aria-label="Sort largest folders and files"
          value={itemSortBy}
          onChange={(e) => setItemSortBy(e.target.value as 'size' | 'name' | 'modified')}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161d2d] px-2.5 py-1 text-slate-800 dark:text-slate-100"
        >
          <option value="size">Largest First</option>
          <option value="name">Name (A–Z)</option>
          <option value="modified">Newest Modified</option>
        </select>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 font-semibold text-sm text-slate-900 dark:text-slate-100">
            Largest Folders
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {[...report.largestFolders]
              .sort((a, b) =>
                itemSortBy === 'name'
                  ? a.name.localeCompare(b.name)
                  : b.size - a.size
              )
              .map((f) => (
              <li key={f.path} className="px-5 py-3 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onNavigateFolder(f.path)}
                  className="text-left min-w-0 flex-1 hover:text-blue-600 dark:hover:text-blue-400"
                >
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                    <span className="truncate">{f.name}</span>
                    {f.isPartial && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                        Partial
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 font-mono truncate">
                    /{f.path} · {f.itemCount} items
                  </div>
                </button>
                <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatBytes(f.size)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
              Largest Files
            </span>
            {selectedLargePaths.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  const chosen = report.largestFiles.filter((f) => selectedLargePaths.has(f.path));
                  setCleanupPreview({
                    kind: 'large_files',
                    paths: chosen.map((f) => f.path),
                    totalBytes: chosen.reduce((acc, f) => acc + f.size, 0),
                  });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Preview Cleanup ({selectedLargePaths.size})
              </button>
            )}
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {[...report.largestFiles]
              .sort((a, b) =>
                itemSortBy === 'name'
                  ? a.name.localeCompare(b.name)
                  : itemSortBy === 'modified'
                  ? b.modifiedAt - a.modifiedAt
                  : b.size - a.size
              )
              .slice(0, 12)
              .map((f) => (
              <li key={f.path} className="px-5 py-3 flex items-center justify-between gap-3">
                <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedLargePaths.has(f.path)}
                    onChange={() =>
                      setSelectedLargePaths((prev) => {
                        const next = new Set(prev);
                        if (next.has(f.path)) next.delete(f.path);
                        else next.add(f.path);
                        return next;
                      })
                    }
                    aria-label={`Select ${f.name} for cleanup preview`}
                    className="w-4 h-4 rounded accent-blue-600 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {f.name}
                    </div>
                    <div className="text-xs text-slate-500 font-mono truncate">/{f.path}</div>
                  </div>
                </label>
                <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatBytes(f.size)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* File Age Breakdown & Empty Folders (Master File 2 §9) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-3.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-blue-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              File Age Breakdown
            </h2>
          </div>
          {Array.isArray(report.ageBuckets) && report.ageBuckets.length > 0 ? (
            <div className="space-y-2.5">
              {report.ageBuckets.map((bucket) => {
                const pct = Math.round((bucket.bytes / totalCatBytes) * 100);
                return (
                  <div key={bucket.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {bucket.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {bucket.fileCount} files · {formatBytes(bucket.bytes)}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-blue-500"
                        style={{ width: `${Math.max(bucket.fileCount > 0 ? 3 : 0, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No file age breakdown available for this scan.
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-amber-500" />
              <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                Empty Folders ({report.emptyFolders?.length ?? 0})
              </span>
            </div>
            {selectedEmptyPaths.size > 0 && (
              <button
                type="button"
                onClick={() =>
                  setCleanupPreview({
                    kind: 'empty_folders',
                    paths: Array.from(selectedEmptyPaths),
                    totalBytes: 0,
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Preview Cleanup ({selectedEmptyPaths.size})
              </button>
            )}
          </div>
          {!report.emptyFolders || report.emptyFolders.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No empty folders found in Internal Storage.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-64 overflow-y-auto">
              {report.emptyFolders.map((folder) => (
                <li key={folder.path} className="px-5 py-2.5 flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedEmptyPaths.has(folder.path)}
                      onChange={() =>
                        setSelectedEmptyPaths((prev) => {
                          const next = new Set(prev);
                          if (next.has(folder.path)) next.delete(folder.path);
                          else next.add(folder.path);
                          return next;
                        })
                      }
                      aria-label={`Select empty folder ${folder.path}`}
                      className="w-4 h-4 rounded accent-blue-600 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {folder.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        /{folder.path}
                      </div>
                    </div>
                  </label>
                  <button
                    type="button"
                    onClick={() => onNavigateFolder(folder.path)}
                    className="text-xs text-blue-600 dark:text-sky-400 hover:underline shrink-0 cursor-pointer"
                  >
                    Open
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Preview-Before-Delete Confirmation Modal (Never Auto-Deletes) */}
      {cleanupPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cleanup-preview-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h3
                id="cleanup-preview-title"
                className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                Review Items Before Cleanup
              </h3>
              <button
                type="button"
                onClick={() => setCleanupPreview(null)}
                aria-label="Close cleanup preview"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600 dark:text-slate-300">
                The following <strong>{cleanupPreview.paths.length}</strong>{' '}
                {cleanupPreview.kind === 'empty_folders' ? 'empty folder(s)' : 'file(s)'} (
                <strong>{formatBytes(cleanupPreview.totalBytes)}</strong>) will be moved safely to
                the Recycle Bin. Nothing is deleted permanently without your explicit confirmation.
              </p>
              <ul className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 divide-y divide-slate-200/70 dark:divide-slate-800 font-mono text-[11px]">
                {cleanupPreview.paths.map((p) => (
                  <li key={p} className="px-3 py-2 truncate text-slate-800 dark:text-slate-200">
                    /{p}
                  </li>
                ))}
              </ul>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={cleaning}
                  onClick={() => setCleanupPreview(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={cleaning}
                  onClick={() => void executeConfirmedCleanup()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {cleaning ? 'Moving to Recycle Bin…' : 'Move to Recycle Bin'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== BOOKMARKS, FAVORITES, RECENT, TRANSFERS ==================== */

export const BookmarksView: React.FC<{
  onOpenLocation: (providerId: StorageProviderId, accountId: string | null, path: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}> = ({ onOpenLocation, onNotify }) => {
  const { user: firebaseUser, cloudBookmarks, driveFavorites } = useFirebase();
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>([]);
  const load = useCallback(async () => {
    try {
      setBookmarks((await api.getBookmarks()).bookmarks);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load bookmarks.', 'error');
    }
  }, [onNotify]);
  useEffect(() => {
    void load();
  }, [load]);

  const move = async (idx: number, delta: number) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= bookmarks.length) return;
    const prevBookmarks = bookmarks;
    const copy = [...bookmarks];
    const [m] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, m);
    setBookmarks(copy);
    try {
      await api.reorderBookmarks(copy.map((b) => b.id));
    } catch (err) {
      setBookmarks(prevBookmarks);
      onNotify(err instanceof Error ? err.message : 'Failed to reorder bookmarks.', 'error');
    }
  };

  return (
    <div className="p-5 lg:p-8 max-w-4xl mx-auto space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Bookmarks</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Quick-access folder shortcuts with persistent manual ordering and explicit storage scope.
        </p>
      </div>

      {/* Explicit Scope Distinction Legend (Local vs Synced Cloud vs Provider Stars) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
              <HardDrive className="w-3.5 h-3.5 text-blue-500" />
              Local Bookmarks
            </span>
            <span className="text-xs font-mono font-bold text-blue-600 dark:text-sky-400">
              {bookmarks.length}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Stored on this device in local SQLite with persistent manual order.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
              <Cloud className="w-3.5 h-3.5 text-emerald-500" />
              Synced Cloud Bookmarks
            </span>
            <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
              {firebaseUser ? cloudBookmarks.length : 0}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {firebaseUser
              ? 'Synced across devices via your Firebase account.'
              : 'Sign in on Cloud Storage to sync cloud bookmarks across devices.'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
              <Star className="w-3.5 h-3.5 text-amber-500" />
              Provider Stars
            </span>
            <span className="text-xs font-mono font-bold text-amber-600 dark:text-amber-400">
              {driveFavorites.length}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Managed directly inside Google Drive &amp; remote cloud providers.
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
        {bookmarks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No local bookmarks yet. Open any folder&apos;s menu and choose &ldquo;Bookmark Folder&rdquo;.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {bookmarks.map((b, idx) => (
              <li key={b.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenLocation(b.storageProviderId, b.accountId, b.targetPath)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  <Bookmark className="w-5 h-5 text-blue-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {b.label}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {b.storageProviderId.startsWith('cloud_')
                          ? 'Local Pointer to Cloud'
                          : 'Local Device Bookmark'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 font-mono truncate">
                      {b.storageProviderId} · /{b.targetPath}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => move(idx, -1)}
                    aria-label={`Move bookmark ${b.label} up`}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === bookmarks.length - 1}
                    onClick={() => move(idx, 1)}
                    aria-label={`Move bookmark ${b.label} down`}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.deleteBookmark(b.id);
                        onNotify(`Removed bookmark "${b.label}"`, 'info');
                        await load();
                      } catch (err) {
                        onNotify(
                          err instanceof Error ? err.message : 'Failed to remove bookmark.',
                          'error'
                        );
                      }
                    }}
                    aria-label={`Remove bookmark ${b.label}`}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export const FavoritesView: React.FC<{
  onOpenLocation: (providerId: StorageProviderId, accountId: string | null, path: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}> = ({ onOpenLocation, onNotify }) => {
  const [favorites, setFavorites] = useState<FavoriteEntry[]>([]);
  const load = useCallback(async () => {
    try {
      setFavorites((await api.getFavorites()).favorites);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load favorites.', 'error');
    }
  }, [onNotify]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="p-5 lg:p-8 max-w-4xl mx-auto space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Favorites</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Pinned files and folders persisted in SQLite.
        </p>
      </div>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
        {favorites.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No favorites yet. Choose &ldquo;Add to Favorites&rdquo; from any item&apos;s context menu.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {favorites.map((fav) => (
              <li key={fav.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const folder = fav.isDirectory
                      ? fav.itemPath
                      : fav.itemPath.includes('/')
                      ? fav.itemPath.slice(0, fav.itemPath.lastIndexOf('/'))
                      : '';
                    onOpenLocation(fav.storageProviderId, fav.accountId, folder);
                  }}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  <Star className="w-5 h-5 text-amber-500 fill-amber-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {fav.itemName}
                    </div>
                    <div className="text-xs text-slate-500 font-mono truncate">/{fav.itemPath}</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await api.toggleFavorite({
                        storageProviderId: fav.storageProviderId,
                        accountId: fav.accountId,
                        itemPath: fav.itemPath,
                        itemName: fav.itemName,
                        isDirectory: fav.isDirectory,
                        mimeType: fav.mimeType,
                      });
                      onNotify(`Removed "${fav.itemName}" from Favorites`, 'info');
                      await load();
                    } catch (err) {
                      onNotify(
                        err instanceof Error ? err.message : 'Failed to remove favorite.',
                        'error'
                      );
                    }
                  }}
                  className="text-xs text-rose-500 hover:underline"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export const TransfersHistoryView: React.FC = () => {
  const [operations, setOperations] = useState<OperationRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setOperations((await api.getOperations()).operations);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load transfer history.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="p-5 lg:p-8 max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">
            Transfers & Operations
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Unified log of copy, move, archive, delete, restore, upload, sync, and backup tasks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
        {loadError ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-rose-600 dark:text-rose-400">{loadError}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
            >
              Retry
            </button>
          </div>
        ) : operations.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No operations recorded yet.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {operations.map((op) => (
              <li key={op.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {op.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                    {op.sourcePath}
                    {op.destinationPath ? ` → ${op.destinationPath}` : ''}
                  </div>
                </div>
                <div className="text-right text-xs tabular-nums">
                  <div
                    className={`font-semibold ${
                      op.status === 'completed'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : op.status === 'failed'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {op.status} ({op.progress}%)
                  </div>
                  <div className="text-slate-500">
                    {op.totalBytes > 0 ? `${formatBytes(op.totalBytes)} · ` : ''}
                    {formatDateTime(op.createdAt)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export const UnavailableRemovableStorageView: React.FC<{
  title: string;
  reason: string;
  onBrowseInternal: () => void;
  onRequestSafAccess?: () => void;
  safTrees?: Array<{ uri: string; label: string; canRead: boolean; canWrite: boolean }>;
  onReleaseSafTree?: (uri: string) => void;
}> = ({ title, reason, onBrowseInternal, onRequestSafAccess, safTrees = [], onReleaseSafTree }) => (
  <div className="p-6 lg:p-10 max-w-2xl mx-auto">
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-8 text-center space-y-4">
      <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-500">
        <HardDrive className="w-7 h-7" />
      </div>
      <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">{title} Unavailable</h1>
      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{reason}</p>
      <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
        {onRequestSafAccess && (
          <button
            type="button"
            onClick={onRequestSafAccess}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            Grant Folder via Android SAF
          </button>
        )}
        <button
          type="button"
          onClick={onBrowseInternal}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 cursor-pointer"
        >
          <FolderOpen className="w-4 h-4" />
          Open Internal Storage
        </button>
      </div>
      {safTrees.length > 0 && (
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-left space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Granted SAF Folders ({safTrees.length})
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {safTrees.map((tree) => (
              <li key={tree.uri} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {tree.label}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 truncate">{tree.uri}</div>
                </div>
                {onReleaseSafTree && (
                  <button
                    type="button"
                    onClick={() => onReleaseSafTree(tree.uri)}
                    className="text-rose-500 hover:underline shrink-0 cursor-pointer"
                  >
                    Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  </div>
);

export const RecentFilesView: React.FC<{
  files: StorageItem[];
  onOpenFile: (item: StorageItem) => void;
  onOpenWith: (item: StorageItem) => void;
  onClearRecent?: () => Promise<void>;
}> = ({ files, onOpenFile, onOpenWith, onClearRecent }) => {
  const [clearing, setClearing] = useState(false);

  return (
    <div className="p-5 lg:p-8 max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Recent Files</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Most recently modified files across Internal Storage.
          </p>
        </div>
        {onClearRecent && files.length > 0 && (
          <button
            type="button"
            disabled={clearing}
            onClick={async () => {
              setClearing(true);
              try {
                await onClearRecent();
              } finally {
                setClearing(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {clearing ? 'Clearing...' : 'Clear Recent History'}
          </button>
        )}
      </div>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
        {files.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No recent files to display. Newly created or modified files will appear here.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {files.map((item) => (
              <li key={item.id} className="px-5 py-3 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenFile(item)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <FileIcon isDirectory={false} extension={item.extension} mimeType={item.mimeType} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums truncate">
                      /{item.parentId || 'Internal'} · {formatBytes(item.size)} ·{' '}
                      {formatDateTime(item.modifiedAt)}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenWith(item)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Open with
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
