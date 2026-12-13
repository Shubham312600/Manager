import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Search, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { WorkspaceFilePicker } from './ToolIconResolver';

const ARCHIVE_TABS = [
  { id: 'batch_extract', label: 'Batch Extract' },
  { id: 'integrity', label: 'Integrity Check' },
  { id: 'benchmark', label: 'Compression Benchmark' },
  { id: 'search', label: 'Search Inside Archives' },
  { id: 'compare', label: 'Compare Archives' },
  { id: 'capabilities', label: 'Format Support' },
] as const;

type ArchiveTab = (typeof ARCHIVE_TABS)[number]['id'];

export function ArchiveProWorkspace({
  initialTab = 'batch_extract',
  onNotify,
  onStorageChanged,
}: {
  initialTab?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onStorageChanged: () => void;
}) {
  const [tab, setTab] = useState<ArchiveTab>(
    ARCHIVE_TABS.some((t) => t.id === initialTab) ? (initialTab as ArchiveTab) : 'batch_extract'
  );

  useEffect(() => {
    if (initialTab && ARCHIVE_TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as ArchiveTab);
    }
  }, [initialTab]);
  const [busy, setBusy] = useState(false);

  // Batch extract
  const [extractArchives, setExtractArchives] = useState<string[]>([]);
  const [extractTarget, setExtractTarget] = useState('Extracted');
  const [extractOverwrite, setExtractOverwrite] = useState(false);
  const [extractResults, setExtractResults] = useState<
    Array<{ archivePath: string; destination: string; ok: boolean; extractedFiles?: number; error?: string }>
  >([]);

  // Integrity check
  const [integrityPath, setIntegrityPath] = useState('');
  const [integrityResult, setIntegrityResult] = useState<{
    ok: boolean;
    format: string;
    entryCount: number;
    totalBytes: number;
    issues: string[];
  } | null>(null);

  // Benchmark
  const [benchPath, setBenchPath] = useState('');
  const [benchResult, setBenchResult] = useState<Awaited<ReturnType<typeof api.toolsArchiveBenchmark>> | null>(null);

  // Search inside archives
  const [searchFolder, setSearchFolder] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResult, setSearchResult] = useState<Awaited<ReturnType<typeof api.toolsArchiveSearch>> | null>(null);

  // Compare archives
  const [cmpLeft, setCmpLeft] = useState('');
  const [cmpRight, setCmpRight] = useState('');
  const [cmpResult, setCmpResult] = useState<Awaited<ReturnType<typeof api.toolsArchiveCompare>> | null>(null);

  // Capabilities
  const [capabilities, setCapabilities] = useState<
    Array<{
      format: string;
      extensions: string[];
      extractSupported: boolean;
      createSupported: boolean;
      modifySupported: boolean;
      note: string;
    }>
  >([]);

  useEffect(() => {
    let cancelled = false;
    if (tab === 'capabilities' && capabilities.length === 0) {
      void api
        .getArchiveCapabilities()
        .then((r) => {
          if (!cancelled) setCapabilities(r.capabilities);
        })
        .catch((err) => {
          if (!cancelled) {
            onNotify(err instanceof Error ? err.message : 'Unable to load archive format capabilities.', 'error');
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [tab, capabilities.length, onNotify]);

  const runArchiveSearch = async () => {
    if (!searchQuery.trim() || busy) return;
    setBusy(true);
    try {
      setSearchResult(await api.toolsArchiveSearch(searchFolder, searchQuery));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Search failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {ARCHIVE_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              tab === t.id
                ? 'bg-purple-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'batch_extract' && (
        <div className="space-y-3">
          <WorkspaceFilePicker
            mode="multi_file"
            selectedPaths={extractArchives}
            extensionsFilter={['.zip', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz']}
            label={`Pick Archives (${extractArchives.length} selected)`}
            onSelect={setExtractArchives}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={extractTarget}
              onChange={(e) => setExtractTarget(e.target.value)}
              placeholder="Target output folder"
              className="flex-1 min-w-[180px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
            />
            <label className="inline-flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={extractOverwrite}
                onChange={(e) => setExtractOverwrite(e.target.checked)}
              />
              Allow overwrite
            </label>
            <button
              type="button"
              disabled={extractArchives.length === 0 || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.toolsArchiveBatchExtract(
                    extractArchives,
                    extractTarget,
                    extractOverwrite
                  );
                  setExtractResults(res.results);
                  onStorageChanged();
                  onNotify(`Processed ${res.results.length} archive(s)`, 'success');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Batch extraction failed', 'error');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-purple-600 text-white text-xs font-semibold disabled:opacity-40"
            >
              {busy ? 'Extracting...' : 'Extract Selected'}
            </button>
          </div>
          {extractResults.map((r) => (
            <div key={r.archivePath} className="rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs flex justify-between gap-2 bg-white dark:bg-slate-950">
              <span className="font-mono truncate">{r.archivePath} → {r.destination}</span>
              <span className={r.ok ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                {r.ok ? `${r.extractedFiles ?? 0} files` : r.error}
              </span>
            </div>
          ))}
        </div>
      )}

      {tab === 'integrity' && (
        <div className="space-y-3">
          <WorkspaceFilePicker
            mode="file"
            value={integrityPath}
            extensionsFilter={['.zip', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz', '.apk']}
            label="Select Archive to Verify"
            onSelect={async (p) => {
              if (!p[0]) return;
              setIntegrityPath(p[0]);
              setBusy(true);
              try {
                const res = await api.testArchive('local_internal', null, p[0]);
                setIntegrityResult(res);
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Integrity test failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
          {busy && <Loader2 className="w-4 h-4 animate-spin text-purple-600" />}
          {integrityResult && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 text-xs space-y-2">
              <div className="flex items-center gap-2 font-bold">
                {integrityResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600" />
                )}
                {integrityResult.ok
                  ? `${integrityResult.format.toUpperCase()} Integrity Verified (ZIP Slip & Bomb Safe)`
                  : 'Archive Failed Integrity Checks'}
              </div>
              <div>
                Entries: {integrityResult.entryCount} · Uncompressed Size: {formatBytes(integrityResult.totalBytes)}
              </div>
              {integrityResult.issues.map((e, i) => (
                <div key={i} className="text-rose-600">{e}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'benchmark' && (
        <div className="space-y-3">
          <WorkspaceFilePicker
            mode="file"
            value={benchPath}
            label="Pick File to Benchmark ZIP Levels (0, 1, 6, 9)"
            onSelect={async (p) => {
              if (!p[0]) return;
              setBenchPath(p[0]);
              setBusy(true);
              try {
                const res = await api.toolsArchiveBenchmark(p[0]);
                setBenchResult(res);
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Benchmark failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
          {benchResult && (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              {benchResult.results.map((r) => (
                <div key={r.level} className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span className="font-semibold">{r.label}</span>
                  <span className="font-mono">
                    {formatBytes(r.compressedBytes)} ({r.ratioPercent}% saved · {r.elapsedMs}ms)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'search' && (
        <div className="space-y-3">
          <WorkspaceFilePicker mode="folder" value={searchFolder} label="Folder Containing Archives" onSelect={(p) => setSearchFolder(p[0] ?? '')} />
          <div className="flex gap-2">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void runArchiveSearch();
                }
              }}
              placeholder="Filename substring inside ZIP/TAR/APK..."
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <button
              type="button"
              disabled={!searchQuery.trim() || busy}
              onClick={() => void runArchiveSearch()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 text-white text-xs font-semibold disabled:opacity-40"
            >
              <Search className="w-3.5 h-3.5" /> Search
            </button>
          </div>
          {searchResult && (
            <div className="space-y-1.5 text-xs">
              <div className="text-slate-500">
                Scanned {searchResult.archivesScanned} archive(s) · {searchResult.matches.length} match(es)
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 max-h-72 overflow-y-auto">
                {searchResult.matches.map((m, idx) => (
                  <div key={idx} className="px-4 py-2 font-mono">
                    <span className="text-purple-600 dark:text-purple-400">{m.archivePath}</span> :: {m.entryName} ({formatBytes(m.size)})
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'compare' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <WorkspaceFilePicker mode="file" value={cmpLeft} extensionsFilter={['.zip', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz', '.apk']} label="Left Archive" onSelect={(p) => setCmpLeft(p[0] || '')} />
            <WorkspaceFilePicker mode="file" value={cmpRight} extensionsFilter={['.zip', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz', '.apk']} label="Right Archive" onSelect={(p) => setCmpRight(p[0] || '')} />
          </div>
          <button
            type="button"
            disabled={!cmpLeft || !cmpRight || busy}
            onClick={async () => {
              setBusy(true);
              try {
                setCmpResult(await api.toolsArchiveCompare(cmpLeft, cmpRight));
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Comparison failed', 'error');
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 rounded-xl bg-purple-600 text-white text-xs font-semibold disabled:opacity-40"
          >
            Compare Archives
          </button>
          {cmpResult && (
            <div className="space-y-2 text-xs">
              <div>
                Only Left: {cmpResult.summary.onlyLeft} · Only Right: {cmpResult.summary.onlyRight} · Size Changed: {cmpResult.summary.differentSize} · Same: {cmpResult.summary.same}
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 max-h-64 overflow-y-auto bg-white dark:bg-slate-950">
                {cmpResult.entries.map((e) => (
                  <div key={e.name} className="flex justify-between px-3 py-1.5 font-mono">
                    <span className="truncate">{e.name}</span>
                    <span className="uppercase text-[10px] text-slate-500">{e.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'capabilities' && (
        <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
          {capabilities.map((cap) => (
            <div key={cap.format} className="p-4 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold">{cap.format} ({cap.extensions.join(', ')})</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    cap.extractSupported
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                  }`}
                >
                  {cap.extractSupported ? 'Supported' : 'Requires Native Codec'}
                </span>
              </div>
              <p className="text-slate-500">{cap.note}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
