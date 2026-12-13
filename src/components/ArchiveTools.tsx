import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FolderOutput,
  Pencil,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatDateTime } from '../lib/format';
import type { ArchiveEntry, StorageItem, StorageProviderId } from '../types/fileManager';
import { FileIcon } from './FileIcon';

interface CompressModalProps {
  providerId: StorageProviderId;
  accountId: string | null;
  destDir: string;
  sourcePaths: string[];
  onClose: () => void;
  onSuccess: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const CompressArchiveModal: React.FC<CompressModalProps> = ({
  providerId,
  accountId,
  destDir,
  sourcePaths,
  onClose,
  onSuccess,
  onNotify,
}) => {
  const defaultStem =
    sourcePaths.length === 1
      ? sourcePaths[0].split('/').pop()?.replace(/\.[^.]+$/, '') || 'Archive'
      : 'Archive';
  const canUseSingleFile = sourcePaths.length === 1;
  type CreateFmt = 'zip' | '7z' | 'tar' | 'tar.gz' | 'tar.bz2' | 'tar.xz' | 'gz' | 'bz2' | 'xz';
  const [format, setFormat] = useState<CreateFmt>('zip');
  const [name, setName] = useState(`${defaultStem}.zip`);
  const [targetDir, setTargetDir] = useState(destDir);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFormatChange = (nextFmt: CreateFmt) => {
    setFormat(nextFmt);
    if ((nextFmt === 'gz' || nextFmt === 'bz2' || nextFmt === 'xz') && sourcePaths.length === 1) {
      const originalFileName = sourcePaths[0].split('/').pop() || defaultStem;
      setName(
        originalFileName.endsWith(`.${nextFmt}`)
          ? originalFileName
          : `${originalFileName}.${nextFmt}`
      );
      return;
    }
    const stripped = name.replace(/\.(zip|7z|tar\.gz|tar\.bz2|tar\.xz|tgz|tbz2|txz|tar|gz|bz2|xz)$/i, '');
    setName(`${stripped}.${nextFmt}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = await api.createArchive({
        providerId,
        accountId,
        sourcePaths,
        destDir: targetDir,
        archiveName: name.trim(),
        format,
        password: format === '7z' && password ? password : undefined,
      });
      onNotify(
        `Created ${res.path} (${res.entryCount} entries · ${formatBytes(res.sizeBytes)})`,
        'success'
      );
      onSuccess();
      onClose();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Compress to Archive"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <Archive className="w-4 h-4 text-orange-500" />
            Compress to Archive
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Compressing {sourcePaths.length} selected item(s) with streaming ZIP Slip-safe packing.
        </p>

        <div>
          <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
            Archive Format
          </span>
          <div className="grid grid-cols-3 gap-2">
            {([
              'zip',
              '7z',
              'tar',
              'tar.gz',
              'tar.bz2',
              'tar.xz',
              ...(canUseSingleFile ? (['gz', 'bz2', 'xz'] as const) : []),
            ] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => handleFormatChange(fmt)}
                className={`py-2 px-3 rounded-xl border text-xs font-semibold uppercase transition-colors cursor-pointer ${
                  format === fmt
                    ? 'border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
            ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZ, BZ2, and XZ run with real codecs and
            Zip-Slip/bomb protection. Proprietary RAR5 creation/extraction is unsupported.
          </p>
        </div>

        {format === '7z' && (
          <div>
            <label
              htmlFor="archive-password-input"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              7Z AES-256 Password (optional)
            </label>
            <input
              id="archive-password-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Leave blank for unencrypted .7z"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
        )}

        <div>
          <label
            htmlFor="archive-name-input"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Archive Name
          </label>
          <input
            id="archive-name-input"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
          />
        </div>

        <div>
          <label
            htmlFor="archive-dest-input"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Destination Folder (relative to storage root)
          </label>
          <input
            id="archive-dest-input"
            type="text"
            value={targetDir}
            onChange={(e) => setTargetDir(e.target.value)}
            placeholder="e.g. Archives"
            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? 'Creating...' : 'Create Archive'}
          </button>
        </div>
      </form>
    </div>
  );
};

interface ArchiveExplorerModalProps {
  item: StorageItem;
  onClose: () => void;
  onExtracted: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ArchiveExplorerModal: React.FC<ArchiveExplorerModalProps> = ({
  item,
  onClose,
  onExtracted,
  onNotify,
}) => {
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [format, setFormat] = useState('');
  const [totalBytes, setTotalBytes] = useState(0);
  const [supportsMod, setSupportsMod] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [destDir, setDestDir] = useState(() => {
    const parent = item.parentId ? `${item.parentId}/` : '';
    const stem = item.name.replace(/\.(zip|7z|tar\.gz|tar\.bz2|tar\.xz|tgz|tbz2|txz|tar|gz|bz2|xz)$/i, '');
    return `${parent}${stem}_extracted`;
  });
  const [archivePassword, setArchivePassword] = useState('');
  const [conflictPolicy, setConflictPolicy] = useState<'rename' | 'skip' | 'overwrite' | 'fail'>(
    'rename'
  );
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [integrityReport, setIntegrityReport] = useState<{
    ok: boolean;
    entryCount: number;
    issues: string[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const loadSeqRef = useRef(0);

  const loadArchive = async (overridePassword?: string) => {
    const reqId = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    const pw = overridePassword !== undefined ? overridePassword : archivePassword;
    try {
      const res = await api.listArchive(
        item.storageProviderId,
        item.accountId,
        item.path,
        pw || undefined
      );
      if (loadSeqRef.current !== reqId) return;
      setEntries(res.entries);
      setFormat(res.format);
      setTotalBytes(res.totalUncompressedBytes);
      setSupportsMod(res.supportsModification);
    } catch (err) {
      if (loadSeqRef.current !== reqId) return;
      setError((err as Error).message);
    } finally {
      if (loadSeqRef.current === reqId) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void loadArchive();
    return () => {
      loadSeqRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.path]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        if (renamingPath) {
          setRenamingPath(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, renamingPath, onClose]);

  const handleExtract = async (onlySelected: boolean) => {
    const cleanDest = destDir.trim().replace(/^\/+|\/+$/g, '');
    if (!cleanDest || cleanDest.split('/').some((seg) => seg === '..' || seg === '.')) {
      onNotify('Enter a valid relative destination folder without ".." segments.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await api.extractArchive({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        archivePath: item.path,
        destDir: cleanDest,
        selectedEntries: onlySelected ? Array.from(selected) : undefined,
        conflictPolicy,
        password: archivePassword || undefined,
      });
      onNotify(
        `Extracted ${res.extractedCount} file(s) (${formatBytes(res.extractedBytes)}) to /${cleanDest}`,
        'success'
      );
      onExtracted();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTestIntegrity = async () => {
    setBusy(true);
    try {
      const rep = await api.testArchive(
        item.storageProviderId,
        item.accountId,
        item.path,
        archivePassword || undefined
      );
      setIntegrityReport({ ok: rep.ok, entryCount: rep.entryCount, issues: rep.issues });
      onNotify(
        rep.ok
          ? `Integrity verified: ${rep.entryCount} entries passed ZIP Slip & stream checks`
          : `Integrity warnings: ${rep.issues.length} issue(s) found`,
        rep.ok ? 'success' : 'error'
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEntry = async (entryPath: string) => {
    try {
      await api.modifyArchiveEntry({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        archivePath: item.path,
        action: 'remove',
        entryPath,
      });
      onNotify(`Removed "${entryPath}" from archive`, 'success');
      await loadArchive();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleRenameEntrySubmit = async (entryPath: string) => {
    const cleaned = renameDraft.trim().replace(/^\/+|\/+$/g, '');
    if (!cleaned || cleaned === entryPath) {
      setRenamingPath(null);
      return;
    }
    try {
      await api.modifyArchiveEntry({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        archivePath: item.path,
        action: 'rename',
        entryPath,
        newName: cleaned,
      });
      setRenamingPath(null);
      onNotify(`Renamed archive entry to "${cleaned}"`, 'success');
      await loadArchive();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Archive Explorer: ${item.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
              {item.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {format || 'Archive'} · {supportsMod ? 'Read & Modify' : 'Extract Only'} ·{' '}
              {entries.length} entries · {formatBytes(totalBytes)} uncompressed
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTestIntegrity}
              disabled={busy || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Test Integrity
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close archive explorer"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Extraction Destination Bar */}
        <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 flex flex-wrap items-center gap-2.5">
          <label htmlFor="extract-dest" className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Extract to:
          </label>
          <input
            id="extract-dest"
            type="text"
            value={destDir}
            onChange={(e) => setDestDir(e.target.value)}
            className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
          />
          <select
            aria-label="Extraction conflict policy"
            value={conflictPolicy}
            onChange={(e) =>
              setConflictPolicy(e.target.value as 'rename' | 'skip' | 'overwrite' | 'fail')
            }
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="rename">Conflicts: Auto-rename</option>
            <option value="skip">Conflicts: Skip</option>
            <option value="overwrite">Conflicts: Overwrite</option>
            <option value="fail">Conflicts: Fail</option>
          </select>
          {selected.size > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleExtract(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 dark:bg-slate-700 text-white text-xs font-medium hover:bg-slate-700 cursor-pointer"
            >
              Extract Selected ({selected.size})
            </button>
          )}
          {item.name.toLowerCase().endsWith('.7z') && (
            <div className="flex items-center gap-1.5">
              <input
                type="password"
                aria-label="Archive password"
                value={archivePassword}
                onChange={(e) => setArchivePassword(e.target.value)}
                placeholder="7Z password (if encrypted)"
                className="w-40 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => void loadArchive(archivePassword)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Unlock
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={busy || loading || !!error}
            onClick={() => handleExtract(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <FolderOutput className="w-3.5 h-3.5" />
            Extract All
          </button>
        </div>

        {integrityReport && (
          <div
            className={`px-5 py-2.5 text-xs flex items-center gap-2 border-b ${
              integrityReport.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-300'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {integrityReport.ok
                ? `Verified ${integrityReport.entryCount} entries. No path-traversal (ZIP Slip) or stream corruption issues detected.`
                : `Issues detected: ${integrityReport.issues.join('; ')}`}
            </span>
          </div>
        )}

        {/* Entry List */}
        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Reading archive contents...</div>
          ) : error ? (
            <div className="p-8 text-center text-sm text-rose-600 dark:text-rose-400">{error}</div>
          ) : entries.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">This archive is empty.</div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {entries.map((entry) => {
                const ext = entry.isDirectory
                  ? ''
                  : entry.name.includes('.')
                  ? entry.name.split('.').pop() || ''
                  : '';
                return (
                  <li
                    key={entry.path}
                    className="px-3 py-2.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-lg"
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(entry.path)}
                      onChange={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(entry.path)) next.delete(entry.path);
                          else next.add(entry.path);
                          return next;
                        })
                      }
                      aria-label={`Select archive entry ${entry.path}`}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-600"
                    />
                    <FileIcon isDirectory={entry.isDirectory} extension={ext} size="sm" />
                    <div className="min-w-0 flex-1">
                      {renamingPath === entry.path ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleRenameEntrySubmit(entry.path);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            className="flex-1 px-2 py-1 rounded border border-blue-500 bg-white dark:bg-slate-900 text-xs font-mono"
                          />
                          <button
                            type="submit"
                            className="px-2 py-1 rounded bg-blue-600 text-white text-xs font-medium cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingPath(null)}
                            className="px-2 py-1 rounded text-xs text-slate-500 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {entry.path}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {entry.isDirectory ? 'Directory' : formatBytes(entry.size)} ·{' '}
                            {formatDateTime(entry.modifiedAt)}
                          </div>
                        </>
                      )}
                    </div>
                    {supportsMod && !entry.isDirectory && renamingPath !== entry.path && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingPath(entry.path);
                            setRenameDraft(entry.path);
                          }}
                          aria-label={`Rename ${entry.name} inside archive`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveEntry(entry.path)}
                          aria-label={`Remove ${entry.name} from archive`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
