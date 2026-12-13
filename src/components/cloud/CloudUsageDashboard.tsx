import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  HardDrive,
  Info,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  computeCloudQuotaSummary,
  computeRingGaugeGeometry,
} from '../../lib/cloudDashboardLogic';
import { formatBytes } from '../../lib/format';
import type { CloudQuotaEntry } from '../../types/fileManager';
import { ProviderGlyph } from './ProviderIcons';
import { useModalEscape } from './useModalEscape';

interface CloudUsageDashboardProps {
  quotas: CloudQuotaEntry[];
  loading: boolean;
  error: string | null;
  warningThresholdPercent: number;
  onRefresh: () => void;
  onOpenManageProviders: () => void;
}

export const CloudUsageDashboard: React.FC<CloudUsageDashboardProps> = ({
  quotas,
  loading,
  error,
  warningThresholdPercent,
  onRefresh,
  onOpenManageProviders,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  useModalEscape(detailsOpen, () => setDetailsOpen(false));

  const summary = computeCloudQuotaSummary(quotas, warningThresholdPercent);
  const ring = computeRingGaugeGeometry(summary.aggregatePercent, 42);
  const connectedCount = quotas.filter((q) => q.connected).length;

  return (
    <>
      <section
        aria-label="Cloud Storage Usage"
        className="rounded-[22px] bg-white dark:bg-[#11192c] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-[0_8px_26px_-12px_rgba(15,23,42,0.12)]"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
          {/* Circular SVG Storage Ring */}
          <div className="relative w-24 h-24 sm:w-28 sm:h-28 shrink-0 self-center sm:self-auto">
            <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90" aria-hidden="true">
              <defs>
                <linearGradient id="cloudRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#1b68f6" />
                  <stop offset="55%" stopColor="#08aeea" />
                  <stop offset="100%" stopColor="#00d2c6" />
                </linearGradient>
              </defs>
              <circle
                cx="50"
                cy="50"
                r="42"
                fill="none"
                strokeWidth="9.5"
                className="stroke-slate-100 dark:stroke-slate-800"
              />
              {summary.hasAggregateQuota && (
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  fill="none"
                  stroke="url(#cloudRingGrad)"
                  strokeWidth="9.5"
                  strokeLinecap="round"
                  strokeDasharray={ring.circumference}
                  strokeDashoffset={ring.dashOffset}
                  className="transition-all duration-700 ease-out"
                />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              {loading ? (
                <RefreshCw className="w-5 h-5 text-blue-500 animate-spin" />
              ) : summary.hasAggregateQuota && summary.aggregatePercent !== null ? (
                <>
                  <span className="text-xl sm:text-2xl font-display font-extrabold text-slate-900 dark:text-white tabular-nums leading-none">
                    {summary.aggregatePercent}%
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1">
                    Used
                  </span>
                </>
              ) : (
                <>
                  <span className="text-base font-display font-bold text-slate-400 dark:text-slate-500">
                    —
                  </span>
                  <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                    {connectedCount === 0 ? 'No Cloud' : 'No Quota'}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right Summary & Breakdown */}
          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-white leading-snug">
                  Cloud Storage Usage
                </h2>
                {loading ? (
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                    Checking live storage quotas…
                  </p>
                ) : summary.hasAggregateQuota ? (
                  <p className="text-sm sm:text-base font-semibold text-slate-700 dark:text-slate-200 tabular-nums mt-0.5">
                    {formatBytes(summary.aggregateUsedBytes)} of {formatBytes(summary.aggregateTotalBytes)}
                  </p>
                ) : connectedCount === 0 ? (
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                    No cloud providers connected yet. Connect Google Drive or WebDAV to track real storage usage.
                  </p>
                ) : (
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                    Connected provider(s) do not report a finite storage quota.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading}
                  aria-label="Refresh storage usage"
                  title="Refresh live storage usage"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setDetailsOpen(true)}
                  className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#ebf3ff] dark:bg-blue-500/15 text-[#1b64f2] dark:text-sky-300 hover:bg-[#dcebff] dark:hover:bg-blue-500/25 text-xs font-bold transition-colors cursor-pointer"
                >
                  View Details
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Linear Segmented Progress Bar */}
            <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              {summary.hasAggregateQuota ? (
                summary.segments
                  .filter((s) => s.percentOfAggregateTotal !== null && s.percentOfAggregateTotal > 0)
                  .map((seg) => (
                    <div
                      key={seg.key}
                      style={{
                        width: `${Math.max(2, seg.percentOfAggregateTotal || 0)}%`,
                        backgroundColor: seg.color,
                      }}
                      title={`${seg.accountLabel}: ${formatBytes(seg.usedBytes)}`}
                      className="h-full first:rounded-l-full last:rounded-r-full transition-all duration-500"
                    />
                  ))
              ) : (
                <div className="w-0 h-full" />
              )}
            </div>

            {/* Per-Provider Breakdown Row */}
            {summary.segments.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5">
                {summary.segments.map((seg) => (
                  <div key={seg.key} className="flex items-start gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full mt-1 shrink-0"
                      style={{ backgroundColor: seg.color }}
                    />
                    <div className="leading-tight min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {seg.accountLabel}
                      </div>
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatBytes(seg.usedBytes)}
                        {seg.totalBytes ? ` / ${formatBytes(seg.totalBytes)}` : ' (Unlimited)'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : !loading && connectedCount === 0 ? (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Real quota metrics appear automatically once a provider is connected.
                </span>
                <button
                  type="button"
                  onClick={onOpenManageProviders}
                  className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline shrink-0 cursor-pointer"
                >
                  Connect Provider
                </button>
              </div>
            ) : null}

            {/* Warning Threshold Banner */}
            {summary.warningTriggered && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-500/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-100 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  Storage usage reached your {warningThresholdPercent}% warning threshold
                  {summary.warningProviders.length > 0
                    ? ` (${summary.warningProviders.join(', ')})`
                    : ''}
                  .
                </span>
              </div>
            )}

            {/* Honest Unavailable / Error Notice */}
            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-500/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Storage Usage Details Modal */}
      {detailsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="storage-details-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailsOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-lg max-h-[85vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <HardDrive className="w-5 h-5 text-blue-600 dark:text-sky-400" />
                <div>
                  <h2
                    id="storage-details-title"
                    className="text-base font-display font-bold text-slate-900 dark:text-white"
                  >
                    Cloud Storage Breakdown
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Live quotas reported directly by connected providers
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailsOpen(false)}
                aria-label="Close storage details"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {quotas.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-5 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    No Connected Providers
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Sign in with Google for Google Drive quota or connect a WebDAV server supporting RFC 4331 quota headers.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {quotas.map((q) => {
                    const pct =
                      q.usedBytes !== null && q.totalBytes && q.totalBytes > 0
                        ? Math.min(100, Math.round((q.usedBytes / q.totalBytes) * 100))
                        : null;
                    return (
                      <div
                        key={`${q.providerId}:${q.accountId || q.accountLabel}`}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ProviderGlyph providerId={q.providerId} className="w-6 h-6 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {q.accountLabel}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {q.providerName}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                              q.connected
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {q.connected ? 'Connected' : 'Disconnected'}
                          </span>
                        </div>

                        {q.quotaSupported && q.usedBytes !== null ? (
                          <>
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {formatBytes(q.usedBytes)} used
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                {q.totalBytes
                                  ? `${formatBytes(q.totalBytes)} total (${pct}%)`
                                  : q.unlimited
                                  ? 'Unlimited quota'
                                  : 'Total capacity not reported'}
                              </span>
                            </div>
                            {pct !== null && (
                              <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  style={{ width: `${pct}%` }}
                                  className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-500"
                                />
                              </div>
                            )}
                          </>
                        ) : (
                          <p className="text-xs text-slate-500 dark:text-slate-400 flex items-start gap-1.5">
                            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                            <span>
                              {q.error || 'This provider does not expose storage quota telemetry.'}
                            </span>
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Aggregate totals only combine providers that report both used bytes and a finite storage cap. Providers without quota reporting are listed individually rather than estimated.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
