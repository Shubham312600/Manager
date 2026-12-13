import React from 'react';
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import { formatTransferSpeed } from '../../lib/cloudDashboardLogic';

export interface ActiveCloudTask {
  id: string;
  kind: 'upload' | 'download' | 'transfer' | 'sync' | 'backup' | 'restore';
  title: string;
  providerLabel: string;
  progressPercent: number;
  bytesPerSec?: number;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  detail?: string;
  canCancel?: boolean;
  onCancel?: () => void;
  onRetry?: () => void;
}

interface CloudProgressTrayProps {
  tasks: ActiveCloudTask[];
  onDismiss: (id: string) => void;
  onClearCompleted: () => void;
  isNativeAndroid: boolean;
}

export const CloudProgressTray: React.FC<CloudProgressTrayProps> = ({
  tasks,
  onDismiss,
  onClearCompleted,
  isNativeAndroid,
}) => {
  if (tasks.length === 0) return null;

  const hasFinished = tasks.some((t) => t.status !== 'running');

  return (
    <section
      aria-label="Active Cloud Operations"
      className="rounded-[22px] bg-white dark:bg-[#11192c] border border-blue-200/80 dark:border-blue-500/30 p-4 shadow-[0_8px_24px_-12px_rgba(37,99,235,0.2)] space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Loader2
            className={`w-4 h-4 text-blue-600 dark:text-sky-400 ${
              tasks.some((t) => t.status === 'running') ? 'animate-spin' : 'hidden'
            }`}
          />
          <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white">
            Cloud Operations ({tasks.length})
          </h3>
        </div>
        {hasFinished && (
          <button
            type="button"
            onClick={onClearCompleted}
            className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline cursor-pointer"
          >
            Clear finished
          </button>
        )}
      </div>

      <div className="space-y-2.5">
        {tasks.map((task) => (
          <div
            key={task.id}
            className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {task.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                  <span>{task.providerLabel}</span>
                  {task.status === 'running' && task.bytesPerSec && task.bytesPerSec > 0 ? (
                    <span className="tabular-nums">{formatTransferSpeed(task.bytesPerSec)}</span>
                  ) : null}
                  {task.detail && <span className="truncate">{task.detail}</span>}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {task.status === 'running' && (
                  <span className="text-xs font-bold text-blue-600 dark:text-sky-400 tabular-nums">
                    {Math.round(task.progressPercent)}%
                  </span>
                )}
                {task.status === 'completed' && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                )}
                {(task.status === 'failed' || task.status === 'cancelled') && (
                  <XCircle className="w-4 h-4 text-rose-500" />
                )}
                {task.status === 'running' && task.canCancel && task.onCancel && (
                  <button
                    type="button"
                    onClick={task.onCancel}
                    className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 text-[11px] font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                {(task.status === 'failed' || task.status === 'cancelled') && task.onRetry && (
                  <button
                    type="button"
                    onClick={task.onRetry}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-500/20 text-blue-700 dark:text-sky-300 text-[11px] font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry
                  </button>
                )}
                {task.status !== 'running' && (
                  <button
                    type="button"
                    onClick={() => onDismiss(task.id)}
                    aria-label="Dismiss operation"
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {task.status === 'running' && (
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, Math.max(4, task.progressPercent))}%` }}
                  className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all duration-200"
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
        <Smartphone className="w-3.5 h-3.5 shrink-0 text-slate-400" />
        <span>
          {isNativeAndroid
            ? 'Active transfers run immediately; scheduled periodic sync uses Android WorkManager.'
            : 'In web browser mode, active uploads and transfers run while this tab stays open. Background sync scheduling runs natively on Android via WorkManager.'}
        </span>
      </p>
    </section>
  );
};
