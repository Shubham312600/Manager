import React from 'react';
import { RefreshCw, ServerOff, Terminal, WifiOff } from 'lucide-react';
import type { BackendConnectionState } from '../lib/api';

interface BackendConnectionProps {
  connection: BackendConnectionState;
  retrying: boolean;
  onRetry: () => void;
}

export const BackendConnectionCard: React.FC<BackendConnectionProps> = ({
  connection,
  retrying,
  onRetry,
}) => {
  const isCustomRemote = Boolean(connection.apiBaseUrl);

  return (
    <div
      role="alert"
      className="p-4 sm:p-6 lg:p-10 max-w-2xl mx-auto my-6 sm:my-10"
    >
      <div className="rounded-3xl border border-rose-200 dark:border-rose-500/30 bg-white dark:bg-[#11192c] shadow-lg shadow-rose-500/5 p-6 sm:p-8 space-y-6">
        <div className="flex items-start gap-4">
          <span className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center shrink-0">
            <ServerOff className="w-6 h-6" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-lg sm:text-xl font-display font-bold text-slate-900 dark:text-white">
              {isCustomRemote ? 'Backend Server Unreachable' : 'Local Backend Server Not Running'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              ZManager could not connect to{' '}
              <span className="font-mono font-medium text-slate-900 dark:text-white">
                {connection.target}
              </span>
              . File operations are paused rather than simulated so your data stays accurate.
            </p>
          </div>
        </div>

        {connection.error && (
          <div className="rounded-2xl border border-rose-200/80 dark:border-rose-500/20 bg-rose-50/70 dark:bg-rose-950/30 px-4 py-3 text-xs sm:text-sm text-rose-800 dark:text-rose-200 break-words">
            {connection.error}
          </div>
        )}

        {!isCustomRemote && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
              <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Start Local Development Server</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              Run this command in your project folder to start both the local backend API and frontend on port 3000 (no hosting account or environment variables required):
            </p>
            <pre className="rounded-xl bg-slate-900 text-emerald-300 px-3.5 py-2.5 text-xs sm:text-sm font-mono overflow-x-auto">
              npm run dev
            </pre>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
            <span>{retrying ? 'Checking Connection...' : 'Retry Connection'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export const BackendDisconnectedBanner: React.FC<BackendConnectionProps> = ({
  connection,
  retrying,
  onRetry,
}) => {
  return (
    <div
      role="alert"
      className="border-b border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/60 px-4 py-2.5"
    >
      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 text-xs sm:text-sm text-rose-900 dark:text-rose-100">
          <WifiOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span className="font-medium">
            {connection.apiBaseUrl
              ? `Cannot reach backend (${connection.target}).`
              : 'Local backend server is not running. Start it with "npm run dev" — file operations will fail until connected.'}
          </span>
        </div>
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
          <span>{retrying ? 'Retrying...' : 'Retry Connection'}</span>
        </button>
      </div>
    </div>
  );
};
