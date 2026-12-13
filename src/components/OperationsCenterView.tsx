import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  Clock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatDateTime } from '../lib/format';
import {
  operationCenter,
  type OperationCenterState,
  type OperationJob,
} from '../lib/operationCenter';
import type { OperationRecord } from '../types/fileManager';

type FilterTab = 'all' | 'active' | 'downloads' | 'needs_action' | 'completed';

const ACTIVE_STATES: Set<OperationCenterState> = new Set([
  'queued',
  'preparing',
  'running',
  'paused',
  'verifying',
  'waiting_for_network',
]);

const ACTION_STATES: Set<OperationCenterState> = new Set([
  'needs_user_action',
  'waiting_for_permission',
  'failed',
  'completed_with_warnings',
]);

const TERMINAL_STATES: Set<OperationCenterState> = new Set([
  'completed',
  'completed_with_warnings',
  'failed',
  'cancelled',
]);

function formatEtaSeconds(etaSeconds: number | null): string | null {
  if (etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds <= 0) return null;
  if (etaSeconds < 60) return `${Math.round(etaSeconds)}s`;
  const mins = Math.floor(etaSeconds / 60);
  const secs = Math.round(etaSeconds % 60);
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function stateBadgeStyle(state: OperationCenterState): string {
  switch (state) {
    case 'completed':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'running':
    case 'preparing':
    case 'verifying':
      return 'bg-blue-500/15 text-blue-700 dark:text-sky-300';
    case 'paused':
    case 'queued':
    case 'waiting_for_network':
      return 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
    case 'needs_user_action':
    case 'waiting_for_permission':
    case 'completed_with_warnings':
      return 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
    case 'failed':
    case 'cancelled':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
    default:
      return 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300';
  }
}

function stateLabel(state: OperationCenterState): string {
  return state.replace(/_/g, ' ');
}

interface OperationsCenterViewProps {
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onStorageChanged?: () => void;
}

export const OperationsCenterView: React.FC<OperationsCenterViewProps> = ({
  onNotify,
  onStorageChanged,
}) => {
  const [jobs, setJobs] = useState<OperationJob[]>(() => operationCenter.getJobs());
  const [serverOps, setServerOps] = useState<OperationRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');

  // Inline Download Manager form state
  const [showDownloadForm, setShowDownloadForm] = useState(false);
  const [dlUrl, setDlUrl] = useState('');
  const [dlFileName, setDlFileName] = useState('');
  const [dlDestDir, setDlDestDir] = useState('Downloads');
  const [dlChecksum, setDlChecksum] = useState('');
  const [dlError, setDlError] = useState<string | null>(null);
  const [dlSubmitting, setDlSubmitting] = useState(false);

  const loadServerOps = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await api.getOperations();
      setServerOps(Array.isArray(res?.operations) ? res.operations : []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load operation history.');
    }
  }, []);

  useEffect(() => {
    const unsub = operationCenter.subscribe(setJobs);
    void loadServerOps();
    return unsub;
  }, [loadServerOps]);

  const counts = useMemo(() => {
    const active = jobs.filter((j) => ACTIVE_STATES.has(j.state)).length;
    const downloads = jobs.filter((j) => j.isDownload || j.kind === 'download').length;
    const needsAction = jobs.filter((j) => ACTION_STATES.has(j.state)).length;
    const completed =
      jobs.filter((j) => j.state === 'completed' || j.state === 'completed_with_warnings').length +
      serverOps.filter((o) => o.status === 'completed').length;
    return {
      all: jobs.length + serverOps.length,
      active,
      downloads,
      needsAction,
      completed,
    };
  }, [jobs, serverOps]);

  const filteredJobs = useMemo(() => {
    return jobs.filter((j) => {
      if (activeTab === 'active') return ACTIVE_STATES.has(j.state);
      if (activeTab === 'downloads') return j.isDownload || j.kind === 'download';
      if (activeTab === 'needs_action') return ACTION_STATES.has(j.state);
      if (activeTab === 'completed') {
        return j.state === 'completed' || j.state === 'completed_with_warnings';
      }
      return true;
    });
  }, [jobs, activeTab]);

  const filteredServerOps = useMemo(() => {
    if (activeTab === 'downloads') {
      return serverOps.filter((o) => o.type === 'download');
    }
    if (activeTab === 'active') {
      return serverOps.filter((o) => o.status === 'running' || o.status === 'queued');
    }
    if (activeTab === 'needs_action') {
      return serverOps.filter((o) => o.status === 'failed');
    }
    if (activeTab === 'completed') {
      return serverOps.filter((o) => o.status === 'completed');
    }
    return serverOps;
  }, [serverOps, activeTab]);

  const handleEnqueueDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    setDlError(null);
    const trimmedUrl = dlUrl.trim();
    if (!trimmedUrl) {
      setDlError('Enter an HTTPS download URL.');
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        setDlError('Only http:// and https:// download URLs are supported.');
        return;
      }
    } catch {
      setDlError('Enter a valid URL (for example, https://example.com/file.zip).');
      return;
    }

    const expectedHash = dlChecksum.trim().toLowerCase();
    if (expectedHash && !/^[a-f0-9]{64}$/.test(expectedHash)) {
      setDlError('Expected SHA-256 checksum must be a 64-character hexadecimal string.');
      return;
    }

    const derivedName =
      dlFileName.trim() ||
      decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || 'download.bin');
    const cleanDest = dlDestDir.trim().replace(/^\/+|\/+$/g, '') || 'Downloads';
    const destFullPath = `${cleanDest}/${derivedName}`;

    setDlSubmitting(true);
    try {
      const enqueueResult = operationCenter.enqueueDownload({
        title: derivedName,
        sourceLabel: trimmedUrl,
        destinationPath: destFullPath,
        destinationProviderId: 'local_internal',
        verifyChecksum: Boolean(expectedHash),
        supportsPauseResume: false,
        executor: async (ctx) => {
          ctx.updateProgress({
            state: 'running',
            currentItemName: derivedName,
            processedItems: 0,
            totalItems: 1,
          });
          ctx.addLog('info', `Connecting to ${parsed.hostname}...`);

          const resp = await fetch(trimmedUrl, { signal: ctx.signal });
          if (!resp.ok) {
            return {
              ok: false,
              verified: false,
              errorMessage: `HTTP ${resp.status} while downloading ${derivedName}.`,
            };
          }

          const totalHeader = Number(resp.headers.get('content-length') || 0);
          const chunks: Uint8Array[] = [];
          let receivedBytes = 0;

          if (resp.body && typeof resp.body.getReader === 'function') {
            const reader = resp.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (ctx.signal.aborted) {
                await reader.cancel().catch(() => {});
                return { ok: false, verified: false, stateOverride: 'cancelled' };
              }
              if (value) {
                chunks.push(value);
                receivedBytes += value.byteLength;
                ctx.updateProgress({
                  state: 'running',
                  transferredBytes: receivedBytes,
                  totalBytes: totalHeader > 0 ? totalHeader : receivedBytes,
                });
              }
            }
          } else {
            const buf = new Uint8Array(await resp.arrayBuffer());
            chunks.push(buf);
            receivedBytes = buf.byteLength;
            ctx.updateProgress({
              state: 'running',
              transferredBytes: receivedBytes,
              totalBytes: totalHeader > 0 ? totalHeader : receivedBytes,
            });
          }

          ctx.updateProgress({
            state: 'verifying',
            transferredBytes: receivedBytes,
            totalBytes: totalHeader > 0 ? totalHeader : receivedBytes,
            processedItems: 1,
            totalItems: 1,
          });

          const merged = new Uint8Array(receivedBytes);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }

          let actualHex: string | undefined;
          if (typeof crypto !== 'undefined' && crypto.subtle) {
            const digest = await crypto.subtle.digest('SHA-256', merged);
            actualHex = Array.from(new Uint8Array(digest))
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('');
            if (expectedHash && actualHex !== expectedHash) {
              return {
                ok: false,
                verified: false,
                errorMessage: `SHA-256 mismatch: expected ${expectedHash.slice(0, 12)}…, received ${actualHex.slice(0, 12)}….`,
              };
            }
          }

          const contentType = resp.headers.get('content-type') || 'application/octet-stream';
          const file = new File([merged], derivedName, { type: contentType });
          await api.uploadFiles('local_internal', null, cleanDest, [file]);
          onNotify?.(`Downloaded "${derivedName}" to /${cleanDest}`, 'success');
          onStorageChanged?.();
          void loadServerOps();

          return {
            ok: true,
            verified: true,
            sha256: actualHex,
          };
        },
      });

      if (!enqueueResult.ok) {
        setDlError(enqueueResult.error || 'Unable to queue download.');
        return;
      }

      setDlUrl('');
      setDlFileName('');
      setDlChecksum('');
      setShowDownloadForm(false);
      onNotify?.(`Queued download "${derivedName}"`, 'info');
    } catch (err) {
      setDlError(err instanceof Error ? err.message : 'Unable to queue download.');
    } finally {
      setDlSubmitting(false);
    }
  };

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'active', label: 'Active Queue', count: counts.active },
    { id: 'downloads', label: 'Downloads', count: counts.downloads },
    { id: 'needs_action', label: 'Needs Action', count: counts.needsAction },
    { id: 'completed', label: 'Completed', count: counts.completed },
  ];

  return (
    <div className="p-5 lg:p-8 max-w-5xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50">
            Operations Center &amp; Downloads
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Persistent queue for file transfers, archives, sync tasks, and verified downloads.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setDlError(null);
              setShowDownloadForm((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            {showDownloadForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {showDownloadForm ? 'Close Download' : 'New Download'}
          </button>
          {jobs.some((j) => TERMINAL_STATES.has(j.state)) && (
            <button
              type="button"
              onClick={() => {
                const removed = operationCenter.clearCompleted();
                if (removed > 0) {
                  onNotify?.(`Cleared ${removed} finished queue job(s)`, 'info');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Finished
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadServerOps()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Inline Unified Download Manager Form */}
      {showDownloadForm && (
        <form
          onSubmit={handleEnqueueDownload}
          className="rounded-2xl border border-blue-200 dark:border-blue-800/60 bg-white dark:bg-[#161d2d] p-5 space-y-4 shadow-sm"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <ArrowDownToLine className="w-4 h-4 text-blue-600 dark:text-sky-400" />
            <span>Queue Verified Download</span>
          </div>
          {dlError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200"
            >
              {dlError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="dl-url-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Download URL
              </label>
              <input
                id="dl-url-input"
                type="url"
                required
                value={dlUrl}
                onChange={(e) => setDlUrl(e.target.value)}
                placeholder="https://example.com/archive.tar.xz"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="dl-name-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                File Name (optional)
              </label>
              <input
                id="dl-name-input"
                type="text"
                value={dlFileName}
                onChange={(e) => setDlFileName(e.target.value)}
                placeholder="Auto-detected from URL"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="dl-dest-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Destination Folder
              </label>
              <input
                id="dl-dest-input"
                type="text"
                value={dlDestDir}
                onChange={(e) => setDlDestDir(e.target.value)}
                placeholder="Downloads"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label
                htmlFor="dl-sha-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Expected SHA-256 Checksum (optional integrity verification)
              </label>
              <input
                id="dl-sha-input"
                type="text"
                value={dlChecksum}
                onChange={(e) => setDlChecksum(e.target.value)}
                placeholder="64-character hex SHA-256 digest"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowDownloadForm(false)}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={dlSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              {dlSubmitting ? 'Queueing…' : 'Start Download'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs */}
      <div role="tablist" aria-label="Operations filter" className="flex flex-wrap gap-1.5">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                  active
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Live Operation Queue (Client Persisted Engine) */}
      {filteredJobs.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Active &amp; Queued Jobs ({filteredJobs.length})
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Progress capped at 99% until write &amp; verification finalize
            </span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredJobs.map((job) => {
              const eta = formatEtaSeconds(job.etaSeconds);
              const isTerminal = TERMINAL_STATES.has(job.state);
              const canRetry =
                job.state === 'failed' ||
                job.state === 'cancelled' ||
                job.state === 'needs_user_action' ||
                job.state === 'completed_with_warnings';
              const canResume =
                job.state === 'paused' ||
                job.state === 'waiting_for_network' ||
                job.state === 'waiting_for_permission';
              return (
                <li key={job.id} className="p-4 sm:px-5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {job.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${stateBadgeStyle(
                            job.state
                          )}`}
                        >
                          {stateLabel(job.state)}
                        </span>
                        {job.partialDestinationDetected && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                            <ShieldAlert className="w-3 h-3" />
                            Recovered after restart
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {job.sourceSummary}
                        {job.destinationPath ? ` → /${job.destinationPath}` : ''}
                      </div>
                    </div>

                    {/* Capability-Gated Action Buttons */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {job.supportsPauseResume &&
                        (job.state === 'running' || job.state === 'queued') && (
                          <button
                            type="button"
                            onClick={() => operationCenter.pauseJob(job.id)}
                            aria-label={`Pause ${job.title}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pause className="w-3.5 h-3.5" />
                            Pause
                          </button>
                        )}
                      {canResume && (
                        <button
                          type="button"
                          onClick={() => operationCenter.resumeJob(job.id)}
                          aria-label={`Resume ${job.title}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Resume
                        </button>
                      )}
                      {canRetry && (
                        <button
                          type="button"
                          onClick={() => operationCenter.retryJob(job.id)}
                          aria-label={`Retry ${job.title}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-sky-400 text-xs font-medium hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retry
                        </button>
                      )}
                      {!isTerminal && (
                        <button
                          type="button"
                          onClick={() => operationCenter.cancelJob(job.id)}
                          aria-label={`Cancel ${job.title}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-xs font-medium hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Progress Bar & Telemetry */}
                  <div className="space-y-1">
                    <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          job.state === 'completed'
                            ? 'bg-emerald-500'
                            : job.state === 'completed_with_warnings'
                            ? 'bg-amber-500'
                            : job.state === 'failed' || job.state === 'cancelled'
                            ? 'bg-rose-500'
                            : 'bg-blue-600'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, job.progressPercent))}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        {job.progressPercent}% ·{' '}
                        {job.totalBytes > 0
                          ? `${formatBytes(job.transferredBytes)} / ${formatBytes(job.totalBytes)}`
                          : `${job.processedItems} / ${Math.max(1, job.totalItems)} item(s)`}
                      </span>
                      <span className="inline-flex items-center gap-2">
                        {job.speedBytesPerSec !== null && job.state === 'running' && (
                          <span>{formatBytes(job.speedBytesPerSec)}/s</span>
                        )}
                        {eta && job.state === 'running' && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            ETA {eta}
                          </span>
                        )}
                        <span>{formatDateTime(job.updatedAt)}</span>
                      </span>
                    </div>
                  </div>

                  {/* Conflict Resolution Prompt */}
                  {job.state === 'needs_user_action' && job.pendingConflict && (
                    <div
                      role="alert"
                      className="rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>
                          Destination already exists:{' '}
                          <code className="font-mono">{job.pendingConflict.itemPath}</code>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(['skip', 'keep_both', 'replace'] as const).map((decision) => (
                          <button
                            key={decision}
                            type="button"
                            onClick={() => operationCenter.resolveConflict(job.id, decision)}
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer"
                          >
                            {decision === 'keep_both'
                              ? 'Keep Both'
                              : decision === 'replace'
                              ? 'Replace'
                              : 'Skip'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Warning / Error Detail */}
                  {job.warningMessage && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {job.warningMessage}
                    </p>
                  )}
                  {job.errorMessage && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{job.errorMessage}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Recorded Backend Operation History */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recorded History ({filteredServerOps.length})
          </h2>
        </div>

        {loadError ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-rose-600 dark:text-rose-400">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadServerOps()}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : filteredServerOps.length === 0 && filteredJobs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No operations match this filter yet. Start a file transfer, archive task, or queue a
            download above.
          </div>
        ) : filteredServerOps.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No completed server operations in this category yet.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredServerOps.map((op) => (
              <li
                key={op.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {op.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : op.status === 'failed' ? (
                      <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-blue-500 shrink-0" />
                    )}
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {op.title}
                    </span>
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
      </section>
    </div>
  );
};
