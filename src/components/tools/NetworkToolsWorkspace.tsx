import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  Globe,
  Loader2,
  Play,
  Radio,
  Server,
  Square,
} from 'lucide-react';
import { api } from '../../lib/api';
import { generateQrMatrix } from '../../lib/exifAndMediaEngine';
import type { NavSection } from '../../types/fileManager';
import { WorkspaceFilePicker } from './ToolIconResolver';

const NET_TABS = [
  { id: 'lan_share', label: 'LAN HTTP Share & QR' },
  { id: 'diagnostics', label: 'Connection Diagnostics' },
  { id: 'protocols', label: 'FTP / SFTP / WebDAV Status' },
] as const;

type NetTab = (typeof NET_TABS)[number]['id'];

function OfflineQrSvg({ text, size = 180 }: { text: string; size?: number }) {
  const qr = useMemo(() => generateQrMatrix(text), [text]);
  const cell = size / (qr.size + 8);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="LAN Share QR Code"
      className="rounded-xl bg-white p-2 border border-slate-200 shadow-sm"
    >
      <rect width={size} height={size} fill="#ffffff" />
      {qr.modules.map((row, r) =>
        row.map((dark, c) =>
          dark ? (
            <rect
              key={`${r}-${c}`}
              x={(c + 4) * cell}
              y={(r + 4) * cell}
              width={cell + 0.15}
              height={cell + 0.15}
              fill="#0f172a"
            />
          ) : null
        )
      )}
    </svg>
  );
}

export function NetworkToolsWorkspace({
  initialTab = 'lan_share',
  onNavigate,
  onNotify,
}: {
  initialTab?: string;
  onNavigate: (section: NavSection) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [tab, setTab] = useState<NetTab>(
    NET_TABS.some((t) => t.id === initialTab) ? (initialTab as NetTab) : 'lan_share'
  );

  useEffect(() => {
    if (initialTab && NET_TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as NetTab);
    }
  }, [initialTab]);
  const [shareFolder, setShareFolder] = useState('');
  const [ttlMinutes, setTtlMinutes] = useState(15);
  const [lanStatus, setLanStatus] = useState<Awaited<ReturnType<typeof api.toolsLanShareStatus>>['status'] | null>(null);
  const [busy, setBusy] = useState(false);

  // Diagnostics
  const [diagResult, setDiagResult] = useState<{
    ok: boolean;
    latencyMs: number;
    version: string;
    online: boolean;
    checkedAt: string;
  } | null>(null);

  const refreshLanStatus = async () => {
    try {
      const res = await api.toolsLanShareStatus();
      setLanStatus(res.status);
    } catch {
      // ignore if unreachable
    }
  };

  useEffect(() => {
    void refreshLanStatus();
  }, []);

  const handleStartShare = async () => {
    setBusy(true);
    try {
      const res = await api.toolsLanShareStart({ folderPath: shareFolder, ttlMinutes });
      setLanStatus(res.status);
      onNotify('Token-protected LAN share server started.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start LAN share', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStopShare = async () => {
    setBusy(true);
    try {
      const res = await api.toolsLanShareStop();
      setLanStatus(res.status);
      onNotify('LAN share server stopped.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to stop LAN share', 'error');
    } finally {
      setBusy(false);
    }
  };

  const runDiagnostics = async () => {
    setBusy(true);
    const t0 = performance.now();
    try {
      const health = await api.checkHealth();
      setDiagResult({
        ok: health.ok,
        latencyMs: Math.max(1, Math.round(performance.now() - t0)),
        version: health.version,
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        checkedAt: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Health probe failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {NET_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              tab === t.id
                ? 'bg-cyan-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'lan_share' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Radio className={`w-4 h-4 ${lanStatus?.active ? 'text-emerald-500 animate-pulse' : 'text-slate-400'}`} />
                Local HTTP LAN File Server
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  lanStatus?.active
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {lanStatus?.active ? `Running on port ${lanStatus.port}` : 'Stopped'}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Read-only folder sharing over local Wi-Fi/LAN. Strictly confined to your chosen folder, requires a random one-time access token, and shuts down automatically when expired.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <WorkspaceFilePicker
                mode="folder"
                value={shareFolder}
                label="Choose Folder to Share"
                onSelect={(p) => setShareFolder(p[0] ?? '')}
              />
              <label className="text-xs flex items-center gap-1.5">
                Auto-expire (min):
                <select
                  value={ttlMinutes}
                  onChange={(e) => setTtlMinutes(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
                >
                  <option value={5}>5 min</option>
                  <option value={15}>15 min</option>
                  <option value={30}>30 min</option>
                  <option value={60}>60 min</option>
                </select>
              </label>
              {!lanStatus?.active ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStartShare()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 text-white text-xs font-semibold"
                >
                  <Play className="w-3.5 h-3.5" /> Start LAN Share
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStopShare()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
                >
                  <Square className="w-3.5 h-3.5" /> Stop Server
                </button>
              )}
            </div>
          </div>

          {lanStatus?.active && lanStatus.primaryUrl && (
            <div className="rounded-2xl border border-cyan-200 dark:border-cyan-800/70 bg-cyan-50/40 dark:bg-cyan-950/20 p-4 flex flex-col sm:flex-row items-center gap-5">
              <OfflineQrSvg text={lanStatus.primaryUrl} size={172} />
              <div className="flex-1 min-w-0 space-y-2 text-xs">
                <div className="font-bold text-slate-900 dark:text-white">
                  Scan QR on Same Wi-Fi / LAN (Offline SVG QR)
                </div>
                <div className="font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 break-all">
                  {lanStatus.primaryUrl}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        .writeText(lanStatus.primaryUrl || '')
                        .then(() => onNotify('Copied tokenized LAN share URL', 'success'))
                        .catch(() => onNotify('Unable to copy LAN share URL to clipboard.', 'error'));
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-cyan-600 text-white font-semibold"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy URL
                  </button>
                  <span className="text-slate-500">
                    Requests: {lanStatus.requestsCount} · Downloads: {lanStatus.downloadsCount} · Expires:{' '}
                    {lanStatus.expiresAt ? new Date(lanStatus.expiresAt).toLocaleTimeString() : '—'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'diagnostics' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Activity className="w-4 h-4 text-cyan-600" /> Local Backend & Network Diagnostics
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runDiagnostics()}
              className="px-4 py-1.5 rounded-xl bg-cyan-600 text-white font-semibold"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Run Health Check'}
            </button>
          </div>
          {diagResult && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                <div className="text-[10px] uppercase text-slate-500">API Status</div>
                <div className="font-bold text-emerald-600 flex items-center gap-1 mt-0.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Healthy
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                <div className="text-[10px] uppercase text-slate-500">Round-Trip</div>
                <div className="font-bold mt-0.5">{diagResult.latencyMs} ms</div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                <div className="text-[10px] uppercase text-slate-500">Server Version</div>
                <div className="font-bold mt-0.5">v{diagResult.version}</div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3">
                <div className="text-[10px] uppercase text-slate-500">Navigator Online</div>
                <div className="font-bold mt-0.5">{diagResult.online ? 'Online' : 'Offline'}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'protocols' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 flex items-center justify-between gap-3">
            <div>
              <div className="font-bold flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300">
                <Globe className="w-4 h-4" /> WebDAV (Fully Implemented)
              </div>
              <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                Real HTTPS/HTTP WebDAV browsing, upload, download, move, delete, and sync with SSRF protection.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cloud')}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-semibold shrink-0"
            >
              Open Cloud & WebDAV
            </button>
          </div>
          <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-1.5">
            <div className="font-bold flex items-center gap-1.5 text-amber-800 dark:text-amber-300">
              <Server className="w-4 h-4" /> FTP / FTPS / SFTP / SMB (Not Bundled)
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Dedicated FTP, SFTP (SSH2), and SMB/CIFS protocol clients are not bundled in this local runtime and are never mocked. Use WebDAV for remote server browsing or LAN HTTP Share for local transfers.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
