import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  History,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  DEFAULT_BATCH_RENAME_OPTIONS,
  planBatchRename,
  type BatchRenameOptions,
} from '../../lib/batchRenameEngine';
import {
  compareExpectedHash,
  validateExpectedHash,
} from '../../lib/checksumManifestEngine';
import { emitStorageMutation } from '../../lib/part5OperationLifecycle';
import type { IntegrityManifestVerificationReport } from '../../types/fileManager';
import { formatBytes, formatDateTime } from '../../lib/format';
import { WorkspaceFilePicker } from './ToolIconResolver';

export function FileToolsWorkspace({
  workspaceId,
  onNotify,
  onStorageChanged,
}: {
  workspaceId: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onStorageChanged: () => void;
}) {
  // Batch Renamer state
  const [renameDir, setRenameDir] = useState('');
  const [renameItems, setRenameItems] = useState<
    Array<{ path: string; name: string; isDirectory: boolean; modifiedAt?: number }>
  >([]);
  const [selectedRenamePaths, setSelectedRenamePaths] = useState<string[]>([]);
  const [rule, setRule] = useState<BatchRenameOptions>({ ...DEFAULT_BATCH_RENAME_OPTIONS });
  const [lastUndo, setLastUndo] = useState<Array<{ sourcePath: string; newName: string }>>([]);
  const [persistedJournal, setPersistedJournal] = useState<{
    id: string;
    createdAt: number;
    status: 'applied' | 'undone' | 'failed';
    entries: Array<{ fromPath: string; toPath: string; sizeAfter?: number; mtimeAfter?: number }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Checksum & Integrity Manifest state
  const [checksumPaths, setChecksumPaths] = useState<string[]>([]);
  const [checksumResults, setChecksumResults] = useState<
    Array<{
      path: string;
      name: string;
      size: number;
      hashes: Partial<Record<'md5' | 'sha1' | 'sha256' | 'sha512', string>>;
      error?: string;
    }>
  >([]);
  const [expectedHash, setExpectedHash] = useState('');
  const [manifestFormat, setManifestFormat] = useState<'sha256sums' | 'zmanager_json'>('sha256sums');
  const [manifestAlgorithm, setManifestAlgorithm] = useState<'sha256' | 'sha512' | 'sha1' | 'md5'>('sha256');
  const [manifestText, setManifestText] = useState('');
  const [manifestBaseDir, setManifestBaseDir] = useState('');
  const [manifestReport, setManifestReport] = useState<IntegrityManifestVerificationReport | null>(null);

  // Splitter & Joiner state
  const [splitSource, setSplitSource] = useState('');
  const [splitPartKb, setSplitPartKb] = useState(256);
  const [splitResult, setSplitResult] = useState<{
    sha256: string;
    manifestPath: string;
    parts: Array<{ path: string; name: string; size: number }>;
  } | null>(null);
  const [joinParts, setJoinParts] = useState<string[]>([]);
  const [joinTarget, setJoinTarget] = useState('rejoined_output.bin');
  const [joinExpectedSha, setJoinExpectedSha] = useState('');
  const [joinOverwrite, setJoinOverwrite] = useState(false);

  // Magic & Hex Inspector
  const [inspectPath, setInspectPath] = useState('');
  const [hexOffset, setHexOffset] = useState(0);
  const [magicReport, setMagicReport] = useState<Awaited<ReturnType<typeof api.toolsInspectMagicAndHex>> | null>(null);
  const [hexSearchQuery, setHexSearchQuery] = useState('');
  const [hexSearchMode, setHexSearchMode] = useState<'hex' | 'ascii'>('hex');
  const [hexSearchRes, setHexSearchRes] = useState<Awaited<ReturnType<typeof api.toolsHexSearch>> | null>(null);

  // Metadata / Permissions
  const [metaPath, setMetaPath] = useState('');
  const [metaProps, setMetaProps] = useState<Awaited<ReturnType<typeof api.getProperties>> | null>(null);
  const [chmodMode, setChmodMode] = useState('0644');

  // Folder Size
  const [folderSizePath, setFolderSizePath] = useState('');
  const [folderSizeData, setFolderSizeData] = useState<Awaited<ReturnType<typeof api.toolsFolderSize>> | null>(null);

  // Content Search
  const [contentRoot, setContentRoot] = useState('');
  const [contentQuery, setContentQuery] = useState('');
  const [contentRegex, setContentRegex] = useState(false);
  const [contentMatches, setContentMatches] = useState<Awaited<ReturnType<typeof api.toolsContentSearch>> | null>(null);

  // Folder Sync & Compare
  const [syncLeft, setSyncLeft] = useState('');
  const [syncRight, setSyncRight] = useState('');
  const [compareHash, setCompareHash] = useState(false);
  const [folderDiff, setFolderDiff] = useState<Awaited<ReturnType<typeof api.toolsFolderCompare>> | null>(null);
  const [syncOverwrite, setSyncOverwrite] = useState(false);

  // Batch Organizer
  const [orgFolder, setOrgFolder] = useState('');
  const [orgMode, setOrgMode] = useState<'by_category' | 'by_extension' | 'by_year_month'>('by_category');
  const [orgPlan, setOrgPlan] = useState<Awaited<ReturnType<typeof api.toolsOrganizeFolder>> | null>(null);

  // File Version History (local app-managed files)
  const [verTargetPath, setVerTargetPath] = useState('');
  const [verNote, setVerNote] = useState('');
  const [verData, setVerData] = useState<Awaited<ReturnType<typeof api.versionsList>> | null>(null);

  useEffect(() => {
    if (workspaceId !== 'file_version_history') return;
    let cancelled = false;
    void api
      .versionsList(verTargetPath || undefined)
      .then((res) => {
        if (!cancelled) setVerData(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceId, verTargetPath]);

  useEffect(() => {
    let cancelled = false;
    if (workspaceId === 'batch_renamer') {
      void api
        .listDirectory('local_internal', null, renameDir, false)
        .then((r) => {
          if (cancelled) return;
          const list = r.items.map((i) => ({
            path: i.path,
            name: i.name,
            isDirectory: i.isDirectory,
            modifiedAt: i.modifiedAt,
          }));
          setRenameItems(list);
          setSelectedRenamePaths(list.filter((i) => !i.isDirectory).map((i) => i.path));
        })
        .catch((err) => {
          if (!cancelled) {
            onNotify(err instanceof Error ? err.message : 'Unable to load folder contents.', 'error');
          }
        });
      void api
        .toolsBatchRenameJournal()
        .then((res) => {
          if (!cancelled) setPersistedJournal(res.journal);
        })
        .catch(() => {});
    } else if (workspaceId === 'folder_size') {
      void api
        .toolsFolderSize(folderSizePath)
        .then((data) => {
          if (!cancelled) setFolderSizeData(data);
        })
        .catch((err) => {
          if (!cancelled) {
            onNotify(err instanceof Error ? err.message : 'Unable to calculate folder size.', 'error');
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [workspaceId, renameDir, folderSizePath, onNotify]);

  const renamePreview = useMemo(() => {
    const active = renameItems.filter((i) => selectedRenamePaths.includes(i.path));
    return planBatchRename(active, rule);
  }, [renameItems, selectedRenamePaths, rule]);

  const handleApplyBatchRename = async () => {
    const ops = renamePreview.items
      .filter((i) => i.changed && !i.conflict)
      .map((i) => ({ sourcePath: i.originalPath, newName: i.newName }));
    if (ops.length === 0) {
      onNotify('No valid filename changes to apply.', 'info');
      return;
    }
    setBusy(true);
    try {
      const res = await api.toolsBatchRename(ops);
      setLastUndo(res.undoOperations);
      onNotify(`Renamed ${res.renamed.length} item(s). Verified undo journal saved.`, 'success');
      emitStorageMutation('batch_rename');
      onStorageChanged();
      const [reloaded, journalRes] = await Promise.all([
        api.listDirectory('local_internal', null, renameDir, false),
        api.toolsBatchRenameJournal().catch(() => ({ journal: null })),
      ]);
      const list = reloaded.items.map((i) => ({
        path: i.path,
        name: i.name,
        isDirectory: i.isDirectory,
        modifiedAt: i.modifiedAt,
      }));
      setRenameItems(list);
      setSelectedRenamePaths(list.filter((i) => !i.isDirectory).map((i) => i.path));
      setPersistedJournal(journalRes.journal);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch rename failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUndoRename = async () => {
    const hasPersisted = persistedJournal && persistedJournal.status === 'applied' && persistedJournal.entries.length > 0;
    if (!hasPersisted && lastUndo.length === 0) return;
    setBusy(true);
    try {
      if (hasPersisted) {
        const res = await api.toolsBatchRenameUndo(persistedJournal.id);
        setLastUndo([]);
        onNotify(
          `Reverted ${res.reverted.length} item(s)${
            res.skipped.length > 0 ? `, skipped ${res.skipped.length} modified/conflicting item(s)` : ''
          }.`,
          res.skipped.length > 0 ? 'info' : 'success'
        );
      } else {
        const res = await api.toolsBatchRename(lastUndo);
        setLastUndo([]);
        onNotify(`Reverted ${res.renamed.length} filename(s).`, 'success');
      }
      emitStorageMutation('batch_rename_undo');
      onStorageChanged();
      const [reloaded, journalRes] = await Promise.all([
        api.listDirectory('local_internal', null, renameDir, false),
        api.toolsBatchRenameJournal().catch(() => ({ journal: null })),
      ]);
      const list = reloaded.items.map((i) => ({
        path: i.path,
        name: i.name,
        isDirectory: i.isDirectory,
        modifiedAt: i.modifiedAt,
      }));
      setRenameItems(list);
      setSelectedRenamePaths(list.filter((i) => !i.isDirectory).map((i) => i.path));
      setPersistedJournal(journalRes.journal);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Undo failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (workspaceId === 'batch_renamer') {
    const undoCount =
      persistedJournal && persistedJournal.status === 'applied'
        ? persistedJournal.entries.length
        : lastUndo.length;
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <WorkspaceFilePicker
            mode="folder"
            value={renameDir}
            label="Target Folder"
            onSelect={(p) => setRenameDir(p[0] ?? '')}
          />
          {undoCount > 0 && (
            <button
              type="button"
              onClick={() => void handleUndoRename()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Undo Last Batch ({undoCount})
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
          <input
            value={rule.prefix}
            onChange={(e) => setRule({ ...rule, prefix: e.target.value })}
            placeholder="Prefix (e.g. 2026_)"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <input
            value={rule.suffix}
            onChange={(e) => setRule({ ...rule, suffix: e.target.value })}
            placeholder="Suffix (e.g. _final)"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <input
            value={rule.findText}
            onChange={(e) => setRule({ ...rule, findText: e.target.value })}
            placeholder="Find text / regex"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <input
            value={rule.replaceText}
            onChange={(e) => setRule({ ...rule, replaceText: e.target.value })}
            placeholder="Replace with"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <select
            value={rule.caseTransform}
            onChange={(e) => setRule({ ...rule, caseTransform: e.target.value as BatchRenameOptions['caseTransform'] })}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          >
            <option value="none">Case: Keep Original</option>
            <option value="lower">lowercase</option>
            <option value="upper">UPPERCASE</option>
            <option value="title">Title Case</option>
            <option value="kebab">kebab-case</option>
            <option value="snake">snake_case</option>
          </select>
          <label className="flex items-center gap-2 text-xs px-2">
            <input
              type="checkbox"
              checked={rule.numberingEnabled}
              onChange={(e) => setRule({ ...rule, numberingEnabled: e.target.checked })}
            />
            Sequential numbering
          </label>
          <label className="flex items-center gap-2 text-xs px-2">
            <input
              type="checkbox"
              checked={rule.useRegex}
              onChange={(e) => setRule({ ...rule, useRegex: e.target.checked })}
            />
            Regex find/replace
          </label>
          <label className="flex items-center gap-2 text-xs px-2">
            <input
              type="checkbox"
              checked={rule.preserveExtension}
              onChange={(e) => setRule({ ...rule, preserveExtension: e.target.checked })}
            />
            Preserve extension
          </label>
          <select
            value={rule.timestampMode || 'none'}
            onChange={(e) =>
              setRule({ ...rule, timestampMode: e.target.value as BatchRenameOptions['timestampMode'] })
            }
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          >
            <option value="none">Timestamp: None</option>
            <option value="prefix_date">Prefix Date (YYYY-MM-DD_)</option>
            <option value="suffix_date">Suffix Date (_YYYY-MM-DD)</option>
          </select>
          <input
            value={rule.customPattern || ''}
            onChange={(e) => setRule({ ...rule, customPattern: e.target.value })}
            placeholder="Custom pattern: {YYYY}-{MM}-{DD}_{name}_{n}{ext}"
            className="sm:col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
          />
          <div className="flex items-center gap-3 px-2 text-xs">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(rule.trimWhitespace)}
                onChange={(e) => setRule({ ...rule, trimWhitespace: e.target.checked })}
              />
              Trim spaces
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(rule.collapseSpaces)}
                onChange={(e) => setRule({ ...rule, collapseSpaces: e.target.checked })}
              />
              Collapse spaces
            </label>
          </div>
        </div>

        {renamePreview.regexError && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            Regex Error: {renamePreview.regexError}
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs">
            <span className="font-semibold">
              Preview ({renamePreview.changedCount} changed · {renamePreview.conflictCount} conflicts)
            </span>
            <button
              type="button"
              disabled={busy || renamePreview.changedCount === 0 || renamePreview.conflictCount > 0}
              onClick={() => void handleApplyBatchRename()}
              className="px-4 py-1.5 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-40"
            >
              {busy ? 'Renaming...' : `Apply Rename (${renamePreview.changedCount})`}
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800 bg-white dark:bg-slate-950">
            {renameItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No files in this folder. Pick a folder containing files to preview batch renames.
              </div>
            ) : (
              renameItems.map((it) => {
                const checked = selectedRenamePaths.includes(it.path);
                const plan = renamePreview.items.find((p) => p.originalPath === it.path);
                return (
                  <div key={it.path} className="flex items-center gap-3 px-4 py-2 text-xs">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedRenamePaths((prev) =>
                          prev.includes(it.path) ? prev.filter((x) => x !== it.path) : [...prev, it.path]
                        )
                      }
                    />
                    <span className="font-mono text-slate-600 dark:text-slate-400 truncate max-w-[38%]">
                      {it.name}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span
                      className={`font-mono truncate flex-1 ${
                        plan?.conflict
                          ? 'text-rose-600 font-semibold'
                          : plan?.changed
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-slate-500'
                      }`}
                    >
                      {plan ? plan.newName : it.name}
                    </span>
                    {plan?.conflict && <span className="text-[10px] text-rose-600 font-bold">{plan.conflict}</span>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    );
  }

  if (workspaceId === 'checksum_generator') {
    const runHashes = async (paths: string[]) => {
      if (paths.length === 0) return;
      setBusy(true);
      try {
        const res = await api.toolsComputeChecksums(paths, ['md5', 'sha1', 'sha256', 'sha512']);
        setChecksumResults(res.results);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Checksum calculation failed', 'error');
      } finally {
        setBusy(false);
      }
    };

    const handleGenerateManifest = async () => {
      if (checksumPaths.length === 0) {
        onNotify('Select one or more files first to generate an integrity manifest.', 'info');
        return;
      }
      setBusy(true);
      try {
        const res = await api.toolsGenerateIntegrityManifest(
          checksumPaths,
          manifestFormat,
          manifestAlgorithm
        );
        setManifestText(res.manifestText);
        setManifestReport(null);
        onNotify(
          `Generated ${res.format.toUpperCase()} manifest with ${res.entryCount} ${res.algorithm.toUpperCase()} entry(ies).`,
          'success'
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Manifest generation failed', 'error');
      } finally {
        setBusy(false);
      }
    };

    const handleVerifyManifest = async () => {
      if (!manifestText.trim()) {
        onNotify('Paste or generate a SHA256SUMS or ZManager JSON manifest to verify.', 'info');
        return;
      }
      setBusy(true);
      try {
        const res = await api.toolsVerifyIntegrityManifest(
          manifestText,
          manifestBaseDir,
          manifestAlgorithm
        );
        setManifestReport(res.report);
        onNotify(
          `Manifest checked: ${res.report.verifiedCount} verified, ${res.report.changedCount} changed, ${res.report.missingCount} missing, ${res.report.malformedCount} malformed.`,
          res.report.changedCount > 0 || res.report.missingCount > 0 || res.report.malformedCount > 0 ? 'info' : 'success'
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Manifest verification failed', 'error');
      } finally {
        setBusy(false);
      }
    };

    const expectedValidation = expectedHash.trim() ? validateExpectedHash(expectedHash) : null;

    return (
      <div className="space-y-4">
        <WorkspaceFilePicker
          mode="multi_file"
          selectedPaths={checksumPaths}
          label="Select Files to Hash"
          onSelect={(paths) => {
            setChecksumPaths(paths);
            void runHashes(paths);
          }}
        />
        <div className="space-y-1.5">
          <input
            value={expectedHash}
            onChange={(e) => setExpectedHash(e.target.value)}
            placeholder="Optional: paste expected MD5 (32 hex) / SHA-1 (40) / SHA-256 (64) / SHA-512 (128)"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
          />
          {expectedValidation && !expectedValidation.valid && (
            <div className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {expectedValidation.error}
            </div>
          )}
        </div>
        {busy && (
          <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
            <Loader2 className="w-4 h-4 animate-spin" /> Streaming cryptographic hashes...
          </div>
        )}
        {checksumResults.map((r) => {
          const cmp = (() => {
            if (!expectedHash.trim()) return null;
            if (!expectedValidation?.valid || !expectedValidation.inferredAlgorithm) {
              return { status: 'invalid_format' as const, matchedAlgorithm: null };
            }
            const alg = expectedValidation.inferredAlgorithm;
            const res = compareExpectedHash(r.hashes[alg] || '', expectedHash, alg);
            return { status: res.status, matchedAlgorithm: res.status === 'match' ? alg : null };
          })();
          return (
            <div
              key={r.path}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{r.name}</div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    {r.path} · {formatBytes(r.size)}
                  </div>
                </div>
                {cmp && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                      cmp.status === 'match'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : cmp.status === 'invalid_format'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                        : 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300'
                    }`}
                  >
                    {cmp.status === 'match' ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Matches {cmp.matchedAlgorithm?.toUpperCase()}
                      </>
                    ) : cmp.status === 'invalid_format' ? (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5" /> Invalid Format
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5" /> Mismatch
                      </>
                    )}
                  </span>
                )}
              </div>
              {r.error ? (
                <div className="text-xs text-rose-600 dark:text-rose-400">{r.error}</div>
              ) : (
                <div className="space-y-1.5">
                  {(['md5', 'sha1', 'sha256', 'sha512'] as const).map((alg) => (
                    <div key={alg} className="flex items-center gap-2 text-[11px] font-mono">
                      <span className="w-16 uppercase font-bold text-slate-500 shrink-0">{alg}</span>
                      {(alg === 'md5' || alg === 'sha1') && (
                        <span
                          title="Cryptographically broken for collision resistance; use SHA-256 or SHA-512 for security verification."
                          className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 font-sans text-[9px] font-bold shrink-0"
                        >
                          Legacy
                        </span>
                      )}
                      <span className="truncate flex-1 text-slate-800 dark:text-slate-200 select-all">
                        {r.hashes[alg]}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard
                            .writeText(r.hashes[alg] || '')
                            .then(() => onNotify(`Copied ${alg.toUpperCase()}`, 'success'))
                            .catch(() => onNotify('Unable to copy hash to clipboard.', 'error'));
                        }}
                        className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  <p className="text-[10px] text-slate-500 font-sans pt-1">
                    Note: MD5 and SHA-1 are provided for legacy compatibility only and are unsuitable for modern cryptographic security verification. Prefer SHA-256 or SHA-512.
                  </p>
                </div>
              )}
            </div>
          );
        })}

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-slate-900 dark:text-white">
                Integrity Manifest Generator & Verifier
              </div>
              <div className="text-[11px] text-slate-500">
                Create or verify <code className="font-mono">SHA256SUMS</code> or structured JSON manifests with path-traversal protection.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={manifestFormat}
                onChange={(e) => setManifestFormat(e.target.value as 'sha256sums' | 'zmanager_json')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs"
              >
                <option value="sha256sums">SHA256SUMS Text</option>
                <option value="zmanager_json">ZManager JSON</option>
              </select>
              <select
                value={manifestAlgorithm}
                onChange={(e) => setManifestAlgorithm(e.target.value as 'sha256' | 'sha512' | 'sha1' | 'md5')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs"
              >
                <option value="sha256">SHA-256 (Recommended)</option>
                <option value="sha512">SHA-512</option>
                <option value="sha1">SHA-1 (Legacy)</option>
                <option value="md5">MD5 (Legacy)</option>
              </select>
              <button
                type="button"
                disabled={busy || checksumPaths.length === 0}
                onClick={() => void handleGenerateManifest()}
                className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-40"
              >
                Generate Manifest
              </button>
            </div>
          </div>
          <textarea
            value={manifestText}
            onChange={(e) => setManifestText(e.target.value)}
            rows={5}
            placeholder="Paste SHA256SUMS lines (e.g. '<64-hex>  docs/report.pdf') or ZManager JSON manifest here..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-[11px]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              value={manifestBaseDir}
              onChange={(e) => setManifestBaseDir(e.target.value)}
              placeholder="Optional base folder (leave blank for Internal Storage root)"
              className="flex-1 min-w-[200px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 font-mono text-[11px]"
            />
            <div className="flex gap-2">
              {manifestText.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard
                      .writeText(manifestText)
                      .then(() => onNotify('Copied manifest to clipboard', 'success'))
                      .catch(() => onNotify('Clipboard copy failed', 'error'));
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
                >
                  Copy
                </button>
              )}
              <button
                type="button"
                disabled={busy || !manifestText.trim()}
                onClick={() => void handleVerifyManifest()}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white font-semibold disabled:opacity-40"
              >
                Verify Manifest Against Files
              </button>
            </div>
          </div>
          {manifestReport && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                  Verified: {manifestReport.verifiedCount}
                </span>
                <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300">
                  Changed: {manifestReport.changedCount}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">
                  Missing: {manifestReport.missingCount}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  Unreadable: {manifestReport.unreadableCount} · Malformed: {manifestReport.malformedCount}
                </span>
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 max-h-56 overflow-y-auto">
                {manifestReport.items.map((entry, idx) => (
                  <div key={`${entry.path}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold truncate">{entry.path || `(entry #${idx + 1})`}</div>
                      {entry.reason && <div className="text-rose-600 dark:text-rose-400">{entry.reason}</div>}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                        entry.status === 'verified'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                          : entry.status === 'changed' || entry.status === 'malformed'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (workspaceId === 'file_splitter') {
    const runSplit = async () => {
      if (!splitSource) return;
      setBusy(true);
      try {
        const res = await api.toolsSplitFile({
          sourcePath: splitSource,
          partSizeBytes: Math.max(1024, splitPartKb * 1024),
        });
        setSplitResult(res);
        setJoinParts(res.parts.map((p) => p.path));
        setJoinExpectedSha(res.sha256);
        setJoinTarget(`${splitSource}.rejoined`);
        onNotify(`Split into ${res.parts.length} parts + manifest`, 'success');
        onStorageChanged();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Split failed', 'error');
      } finally {
        setBusy(false);
      }
    };

    const runJoin = async () => {
      if (joinParts.length < 2) return;
      setBusy(true);
      try {
        const res = await api.toolsJoinFiles({
          partPaths: joinParts,
          targetPath: joinTarget,
          expectedSha256: joinExpectedSha || undefined,
          confirmOverwrite: joinOverwrite,
        });
        onNotify(
          `Joined ${res.partsJoined} parts -> ${res.outputPath}${
            res.verifiedAgainstManifest ? ' (SHA-256 verified)' : ''
          }`,
          'success'
        );
        onStorageChanged();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Join failed', 'error');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-white dark:bg-slate-950">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Split File into Parts</h3>
          <WorkspaceFilePicker
            mode="file"
            value={splitSource}
            label="Pick Source File"
            onSelect={(p) => setSplitSource(p[0] || '')}
          />
          <div className="flex items-center gap-2 text-xs">
            <span>Part size (KB):</span>
            <input
              type="number"
              min={1}
              value={splitPartKb}
              onChange={(e) => setSplitPartKb(Math.max(1, Number(e.target.value) || 1))}
              className="w-28 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
            />
          </div>
          <button
            type="button"
            disabled={!splitSource || busy}
            onClick={() => void runSplit()}
            className="w-full py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-40"
          >
            {busy ? 'Splitting...' : 'Split File & Generate SHA-256 Manifest'}
          </button>
          {splitResult && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 text-xs space-y-1">
              <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                Created {splitResult.parts.length} parts + {splitResult.manifestPath}
              </div>
              <div className="font-mono text-[10px] break-all text-slate-600 dark:text-slate-300">
                SHA-256: {splitResult.sha256}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-white dark:bg-slate-950">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Join Parts & Verify Integrity</h3>
          <WorkspaceFilePicker
            mode="multi_file"
            selectedPaths={joinParts}
            label={`Select Parts (${joinParts.length} chosen)`}
            onSelect={(p) => setJoinParts([...p].sort())}
          />
          <input
            value={joinTarget}
            onChange={(e) => setJoinTarget(e.target.value)}
            placeholder="Output file path (relative to Internal Storage)"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono"
          />
          <input
            value={joinExpectedSha}
            onChange={(e) => setJoinExpectedSha(e.target.value)}
            placeholder="Optional expected SHA-256 for verification"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono"
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={joinOverwrite}
              onChange={(e) => setJoinOverwrite(e.target.checked)}
            />
            Confirm overwrite if output file exists
          </label>
          <button
            type="button"
            disabled={joinParts.length < 2 || busy}
            onClick={() => void runJoin()}
            className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold disabled:opacity-40"
          >
            {busy ? 'Joining...' : 'Join Parts into Single File'}
          </button>
        </div>
      </div>
    );
  }

  if (workspaceId === 'file_type_detector') {
    const runInspect = async (p: string, nextOffset = 0) => {
      if (!p) return;
      setBusy(true);
      try {
        const res = await api.toolsInspectMagicAndHex(p, nextOffset, 2048);
        setMagicReport(res);
        setHexOffset(nextOffset);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Inspection failed', 'error');
      } finally {
        setBusy(false);
      }
    };
    const runHexSearch = async () => {
      if (!inspectPath || !hexSearchQuery.trim()) return;
      setBusy(true);
      try {
        const res = await api.toolsHexSearch(inspectPath, hexSearchQuery.trim(), hexSearchMode, 40);
        setHexSearchRes(res);
        if (res.matches.length > 0) {
          void runInspect(inspectPath, res.matches[0].offset);
        } else {
          onNotify('No matching byte sequence found within bounded scan window.', 'info');
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Hex search failed', 'error');
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="space-y-4">
        <WorkspaceFilePicker
          mode="file"
          value={inspectPath}
          label="Pick File to Inspect Magic Bytes & Hex"
          onSelect={(p) => {
            if (p[0]) {
              setInspectPath(p[0]);
              setHexSearchRes(null);
              void runInspect(p[0], 0);
            }
          }}
        />
        {magicReport && (
          <div className="space-y-3">
            {(magicReport.signature.polyglotSuspicion || magicReport.signature.isExecutableOrScript) && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/60 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  {magicReport.signature.polyglotSuspicion && (
                    <div className="font-semibold">
                      Polyglot / Embedded Header Indicator: {magicReport.signature.polyglotSuspicion}
                    </div>
                  )}
                  {magicReport.signature.isExecutableOrScript && (
                    <div>
                      Detected executable binary or script header ({magicReport.signature.detectedFormat}). Inspected strictly read-only without execution.
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
                <div className="text-[10px] uppercase text-slate-500">Detected Binary Signature</div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                  {magicReport.signature.detectedFormat}
                </div>
                <div className="text-[11px] font-mono text-slate-500">{magicReport.signature.mimeType}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
                <div className="text-[10px] uppercase text-slate-500">Extension Match</div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    !magicReport.signature.extensionMismatch ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                >
                  {!magicReport.signature.extensionMismatch ? 'Matches Signature' : 'Extension Mismatch'}
                </div>
                <div className="text-[11px] text-slate-500">
                  Actual: .{magicReport.signature.actualExtension || 'none'}
                </div>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
                <div className="text-[10px] uppercase text-slate-500">Header Magic Hex</div>
                <div className="text-xs font-mono text-slate-800 dark:text-sky-300 mt-1 break-all">
                  {magicReport.signature.signatureHex}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
              <select
                value={hexSearchMode}
                onChange={(e) => setHexSearchMode(e.target.value as 'hex' | 'ascii')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
              >
                <option value="hex">Hex Bytes</option>
                <option value="ascii">ASCII Text</option>
              </select>
              <input
                value={hexSearchQuery}
                onChange={(e) => setHexSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void runHexSearch()}
                placeholder={hexSearchMode === 'hex' ? 'e.g. 50 4B 03 04' : 'e.g. JFIF or PK'}
                className="flex-1 min-w-[160px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 font-mono text-xs"
              />
              <button
                type="button"
                disabled={busy || !hexSearchQuery.trim()}
                onClick={() => void runHexSearch()}
                className="px-3 py-1 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-40"
              >
                Find Bytes
              </button>
            </div>
            {hexSearchRes && (
              <div className="space-y-1.5 text-[11px]">
                <div className="text-slate-500">
                  Found {hexSearchRes.matches.length} match(es) across {formatBytes(hexSearchRes.bytesScanned)}
                  {hexSearchRes.truncated ? ' (capped)' : ''}. Click an offset to jump:
                </div>
                {hexSearchRes.matches.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {hexSearchRes.matches.slice(0, 16).map((m, idx) => (
                      <button
                        key={`${m.offset}-${idx}`}
                        type="button"
                        onClick={() => void runInspect(inspectPath, m.offset)}
                        className="px-2 py-0.5 rounded-lg bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 font-mono font-semibold hover:underline"
                      >
                        0x{m.offset.toString(16).toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="flex items-center justify-between text-xs">
              <span>
                Showing bytes {magicReport.offset}–{magicReport.offset + magicReport.bytesRead} of{' '}
                {formatBytes(magicReport.fileSize)}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy || hexOffset === 0}
                  onClick={() => void runInspect(inspectPath, Math.max(0, hexOffset - 2048))}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
                >
                  Prev 2 KB
                </button>
                <button
                  type="button"
                  disabled={busy || hexOffset + 2048 >= magicReport.fileSize}
                  onClick={() => void runInspect(inspectPath, hexOffset + 2048)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
                >
                  Next 2 KB
                </button>
              </div>
            </div>
            <pre className="rounded-2xl bg-slate-950 text-sky-200 p-3.5 text-[11px] font-mono overflow-auto max-h-80">
              {magicReport.hexDump
                .map((l) => `${l.offset}  ${l.hex}  |${l.ascii}|`)
                .join('\n')}
            </pre>
          </div>
        )}
      </div>
    );
  }

  if (workspaceId === 'file_permissions' || workspaceId === 'file_metadata') {
    const loadMeta = async (p: string) => {
      if (!p) return;
      setBusy(true);
      try {
        const res = await api.getProperties('local_internal', null, p);
        setMetaProps(res);
        if (res.permissions) setChmodMode(res.permissions);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to read properties', 'error');
      } finally {
        setBusy(false);
      }
    };
    const applyChmod = async () => {
      if (!metaPath) return;
      try {
        await api.updateFilePermissions({
          providerId: 'local_internal',
          accountId: null,
          path: metaPath,
          modeOctal: chmodMode,
          applyToSubFiles: false,
          applyToSubFolders: false,
        });
        onNotify(`Updated permissions to ${chmodMode}`, 'success');
        void loadMeta(metaPath);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Permission update failed', 'error');
      }
    };
    return (
      <div className="space-y-4">
        <WorkspaceFilePicker
          mode="file"
          value={metaPath}
          label="Pick File to Inspect"
          onSelect={(p) => {
            if (p[0]) {
              setMetaPath(p[0]);
              void loadMeta(p[0]);
            }
          }}
        />
        {metaProps && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><span className="text-slate-500">Name:</span> <strong>{metaProps.name}</strong></div>
              <div><span className="text-slate-500">Size:</span> <strong>{formatBytes(metaProps.size)}</strong></div>
              <div><span className="text-slate-500">MIME:</span> <span className="font-mono">{metaProps.mimeType}</span></div>
              <div><span className="text-slate-500">POSIX Mode:</span> <span className="font-mono">{metaProps.permissions}</span></div>
              <div><span className="text-slate-500">Owner/Group:</span> <span className="font-mono">{metaProps.ownerName} ({metaProps.ownerUid}) : {metaProps.groupName} ({metaProps.groupGid})</span></div>
              <div><span className="text-slate-500">Modified:</span> {formatDateTime(metaProps.modifiedAt)}</div>
            </div>
            {metaProps.sha256 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 font-mono text-[11px] break-all">
                SHA-256: {metaProps.sha256}
              </div>
            )}
            {workspaceId === 'file_permissions' && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <label className="font-semibold">Update Octal Mode:</label>
                <input
                  value={chmodMode}
                  onChange={(e) => setChmodMode(e.target.value)}
                  className="w-24 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                />
                {['0644', '0600', '0755'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setChmodMode(preset)}
                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono"
                  >
                    {preset}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void applyChmod()}
                  className="px-3.5 py-1.5 rounded-xl bg-blue-600 text-white font-semibold"
                >
                  Apply chmod
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (workspaceId === 'folder_size') {
    return (
      <div className="space-y-4">
        <WorkspaceFilePicker
          mode="folder"
          value={folderSizePath}
          label="Choose Folder"
          onSelect={(p) => setFolderSizePath(p[0] ?? '')}
        />
        {folderSizeData && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
                <div className="text-[10px] uppercase text-slate-500">Total Size</div>
                <div className="text-base font-bold">{formatBytes(folderSizeData.totalBytes)}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
                <div className="text-[10px] uppercase text-slate-500">Files</div>
                <div className="text-base font-bold">{folderSizeData.totalFiles}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
                <div className="text-[10px] uppercase text-slate-500">Subfolders</div>
                <div className="text-base font-bold">{folderSizeData.totalFolders}</div>
              </div>
            </div>
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-950">
              {folderSizeData.breakdown.map((b) => {
                const pct =
                  folderSizeData.totalBytes > 0
                    ? Math.round((b.bytes / folderSizeData.totalBytes) * 100)
                    : 0;
                return (
                  <div key={b.path} className="px-4 py-2.5 space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-semibold truncate">{b.name}{b.isDirectory ? '/' : ''}</span>
                      <span className="font-mono text-slate-600 dark:text-slate-300 shrink-0">
                        {formatBytes(b.bytes)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (workspaceId === 'content_search') {
    const runSearch = async () => {
      if (!contentQuery.trim()) return;
      setBusy(true);
      try {
        const res = await api.toolsContentSearch({
          path: contentRoot,
          query: contentQuery,
          isRegex: contentRegex,
        });
        setContentMatches(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Content search failed', 'error');
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="space-y-4">
        <WorkspaceFilePicker
          mode="folder"
          value={contentRoot}
          label="Search Folder"
          onSelect={(p) => setContentRoot(p[0] ?? '')}
        />
        <div className="flex flex-wrap gap-2">
          <input
            value={contentQuery}
            onChange={(e) => setContentQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void runSearch()}
            placeholder="Text or regex to find inside files..."
            className="flex-1 min-w-[200px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <label className="inline-flex items-center gap-1.5 text-xs px-2">
            <input
              type="checkbox"
              checked={contentRegex}
              onChange={(e) => setContentRegex(e.target.checked)}
            />
            Regex
          </label>
          <button
            type="button"
            onClick={() => void runSearch()}
            disabled={busy || !contentQuery.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-40"
          >
            <Search className="w-3.5 h-3.5" /> Search Contents
          </button>
        </div>
        {contentMatches && (
          <div className="space-y-2">
            <div className="text-xs text-slate-500">
              Scanned {contentMatches.filesScanned} text file(s) · {contentMatches.matches.length} matching line(s)
            </div>
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 max-h-80 overflow-y-auto">
              {contentMatches.matches.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">No matches found.</div>
              ) : (
                contentMatches.matches.map((m, i) => (
                  <div key={`${m.path}-${m.lineNumber}-${i}`} className="px-4 py-2 text-xs">
                    <div className="font-semibold text-blue-600 dark:text-sky-400">
                      {m.path}:{m.lineNumber}
                    </div>
                    <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                      {m.linePreview}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (workspaceId === 'folder_sync') {
    const runCompare = async () => {
      setBusy(true);
      try {
        const res = await api.toolsFolderCompare(syncLeft, syncRight, compareHash);
        setFolderDiff(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Folder comparison failed', 'error');
      } finally {
        setBusy(false);
      }
    };
    const runSyncLeftToRight = async () => {
      if (!folderDiff) return;
      const toCopy = folderDiff.entries
        .filter((e) => e.status === 'only_left' || (syncOverwrite && e.status === 'different'))
        .map((e) => e.relativePath);
      if (toCopy.length === 0) {
        onNotify('No files eligible to copy from Left to Right.', 'info');
        return;
      }
      setBusy(true);
      try {
        const res = await api.toolsFolderSync({
          sourcePath: syncLeft,
          targetPath: syncRight,
          relativePaths: toCopy,
          confirmOverwrite: syncOverwrite,
        });
        onNotify(`Copied ${res.copied.length} file(s), skipped ${res.skipped.length}.`, 'success');
        onStorageChanged();
        void runCompare();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Folder sync failed', 'error');
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
            <WorkspaceFilePicker mode="folder" value={syncLeft} label="Source (Left) Folder" onSelect={(p) => setSyncLeft(p[0] ?? '')} />
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
            <WorkspaceFilePicker mode="folder" value={syncRight} label="Target (Right) Folder" onSelect={(p) => setSyncRight(p[0] ?? '')} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={compareHash} onChange={(e) => setCompareHash(e.target.checked)} />
            Compare SHA-256 content hashes
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={syncOverwrite} onChange={(e) => setSyncOverwrite(e.target.checked)} />
            Overwrite changed files on sync
          </label>
          <button
            type="button"
            onClick={() => void runCompare()}
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold"
          >
            Compare Folders
          </button>
          {folderDiff && (
            <button
              type="button"
              onClick={() => void runSyncLeftToRight()}
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
            >
              Sync Left → Right
            </button>
          )}
        </div>
        {folderDiff && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-sky-300 font-semibold">
                Only Left: {folderDiff.summary.onlyLeft}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 font-semibold">
                Only Right: {folderDiff.summary.onlyRight}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                Different: {folderDiff.summary.different}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold">
                Identical: {folderDiff.summary.same}
              </span>
            </div>
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 max-h-72 overflow-y-auto bg-white dark:bg-slate-950">
              {folderDiff.entries.map((e) => (
                <div key={e.relativePath} className="flex items-center justify-between gap-2 px-4 py-2 text-xs">
                  <span className="font-mono truncate">{e.relativePath}</span>
                  <span className="text-[11px] font-semibold uppercase text-slate-500 shrink-0">{e.status.replace('_', ' ')}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (workspaceId === 'file_version_history') {
    const refreshVersions = async (filterPath?: string) => {
      try {
        const res = await api.versionsList(filterPath || undefined);
        setVerData(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to load file versions', 'error');
      }
    };

    return (
      <div className="space-y-4 text-xs">
        <div className="rounded-2xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/40 dark:bg-blue-950/20 p-3.5 text-slate-700 dark:text-slate-200">
          <div className="font-bold flex items-center gap-1.5 text-blue-800 dark:text-sky-300">
            <History className="w-4 h-4" /> Local App-Managed File Version History
          </div>
          <p className="mt-1 text-[11px]">
            {verData?.scopeNote ||
              'Create point-in-time snapshots of local files (up to 15 per file, 25 MB/file cap). Restoring automatically snapshots the current file first so no work is lost. Remote cloud providers manage their own revisions.'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3">
          <WorkspaceFilePicker
            mode="file"
            value={verTargetPath}
            label="Pick Local File to Snapshot or Filter History"
            onSelect={(p) => setVerTargetPath(p[0] || '')}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={verNote}
              onChange={(e) => setVerNote(e.target.value)}
              placeholder="Optional snapshot note (e.g. Before refactor)"
              className="flex-1 min-w-[200px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
            <button
              type="button"
              disabled={!verTargetPath || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.versionsSnapshot(verTargetPath, verNote || 'Manual snapshot');
                  setVerNote('');
                  onNotify(
                    res.deduplicated
                      ? 'Latest snapshot already matches current file SHA-256.'
                      : `Created version snapshot for ${res.version.fileName}`,
                    'success'
                  );
                  await refreshVersions(verTargetPath);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Snapshot failed', 'error');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-40"
            >
              Create Snapshot
            </button>
            {verTargetPath && (
              <button
                type="button"
                onClick={() => setVerTargetPath('')}
                className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
              >
                Show All Files
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between font-bold">
            <span>
              Saved Snapshots ({verData?.versions.length || 0})
            </span>
            <span className="text-[11px] font-normal text-slate-500">
              Total footprint: {formatBytes(verData?.totalBytes || 0)}
            </span>
          </div>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {!verData || verData.versions.length === 0 ? (
              <div className="p-5 text-center text-slate-500">
                No file snapshots saved yet. Pick a local file above and click Create Snapshot.
              </div>
            ) : (
              verData.versions.map((v) => (
                <div key={v.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="font-mono font-bold truncate">{v.relPath}</div>
                    <div className="text-[11px] text-slate-500">
                      {formatDateTime(v.createdAt)} · {formatBytes(v.size)} · {v.note} · SHA-256: {v.sha256.slice(0, 12)}…
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await api.versionsRestore(v.id, false);
                          onNotify(`Restored "${res.restoredPath}" (previous copy snapshotted)`, 'success');
                          onStorageChanged();
                          await refreshVersions(verTargetPath);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Restore failed', 'error');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-40"
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await api.versionsRestore(v.id, true);
                          onNotify(`Restored as copy -> ${res.restoredPath}`, 'success');
                          onStorageChanged();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Restore copy failed', 'error');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold disabled:opacity-40"
                    >
                      Restore Copy
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api.versionsDelete(v.id);
                          onNotify('Deleted version snapshot', 'info');
                          await refreshVersions(verTargetPath);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="p-1.5 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40"
                      title="Delete snapshot"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }

  // Default: batch_organizer
  const runOrganize = async (apply: boolean) => {
    setBusy(true);
    try {
      const res = await api.toolsOrganizeFolder(orgFolder, orgMode, apply);
      setOrgPlan(res);
      if (apply) {
        onNotify(`Organized ${res.movedCount} file(s)`, 'success');
        onStorageChanged();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Organization failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <WorkspaceFilePicker mode="folder" value={orgFolder} label="Folder to Organize" onSelect={(p) => setOrgFolder(p[0] ?? '')} />
      <div className="flex flex-wrap items-center gap-2">
        {([
          { id: 'by_category', label: 'By File Category' },
          { id: 'by_extension', label: 'By Extension' },
          { id: 'by_year_month', label: 'By Year-Month' },
        ] as const).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setOrgMode(m.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              orgMode === m.id ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
            }`}
          >
            {m.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void runOrganize(false)}
          disabled={busy}
          className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900"
        >
          Preview Plan
        </button>
        {orgPlan && orgPlan.plan.length > 0 && !orgPlan.applied && (
          <button
            type="button"
            onClick={() => void runOrganize(true)}
            disabled={busy}
            className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white"
          >
            Apply Moves ({orgPlan.plan.length})
          </button>
        )}
      </div>
      {orgPlan && (
        <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 max-h-72 overflow-y-auto bg-white dark:bg-slate-950">
          {orgPlan.plan.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">No top-level files to organize in this folder.</div>
          ) : (
            orgPlan.plan.map((item) => (
              <div key={item.sourcePath} className="flex items-center gap-2 px-4 py-2 text-xs font-mono">
                <span className="truncate">{item.sourcePath}</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate text-emerald-600 dark:text-emerald-400">{item.targetPath}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
