import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Globe,
  Loader2,
  Play,
  Radio,
  Server,
  ShieldAlert,
  ShieldCheck,
  Square,
  UploadCloud,
  Users,
} from 'lucide-react';
import { api } from '../../lib/api';
import { generateQrMatrix } from '../../lib/exifAndMediaEngine';
import type { LanShareStatus, NavSection, NetworkDiagnosticsReport } from '../../types/fileManager';
import { WorkspaceFilePicker } from './ToolIconResolver';

export const LAN_SHARE_STATUS_EVENT = 'zmanager-lan-share-changed';

const NET_TABS = [
  { id: 'lan_share', label: 'LAN HTTP Share & QR' },
  { id: 'diagnostics', label: 'Connection Diagnostics' },
  { id: 'protocols', label: 'SFTP / WebDAV / SMB Status' },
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
  const [shareMode, setShareMode] = useState<'send_only' | 'receive_only' | 'two_way'>('send_only');
  const [confirmUnencryptedHttp, setConfirmUnencryptedHttp] = useState(false);
  const [lanStatus, setLanStatus] = useState<LanShareStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const cleanShareFolder = shareFolder.trim().replace(/^\/+|\/+$/g, '');
  const isValidSubfolder = Boolean(cleanShareFolder && cleanShareFolder !== '.');

  const [diagReport, setDiagReport] = useState<NetworkDiagnosticsReport | null>(null);
  const [diagLatencyMs, setDiagLatencyMs] = useState<number | null>(null);

  const broadcastLanStatus = (status: LanShareStatus) => {
    setLanStatus(status);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LAN_SHARE_STATUS_EVENT, { detail: status }));
    }
  };

  const refreshLanStatus = async () => {
    try {
      const res = await api.toolsLanShareStatus();
      broadcastLanStatus(res.status);
    } catch {
      // ignore if unreachable
    }
  };

  useEffect(() => {
    void refreshLanStatus();
    const onExternalChange = (ev: Event) => {
      const custom = ev as CustomEvent<LanShareStatus>;
      if (custom.detail && typeof custom.detail.active === 'boolean') {
        setLanStatus(custom.detail);
      }
    };
    window.addEventListener(LAN_SHARE_STATUS_EVENT, onExternalChange);
    return () => window.removeEventListener(LAN_SHARE_STATUS_EVENT, onExternalChange);
  }, []);

  const activeModeLabel = (status: LanShareStatus | null): string => {
    const mode = status?.mode || (status?.allowUpload ? 'two_way' : 'send_only');
    if (mode === 'receive_only') return 'Receive-Only (Upload Drop Box)';
    if (mode === 'two_way') return 'Two-Way (Download + Upload)';
    return 'Send-Only (Read-Only)';
  };

  const handleStartShare = async () => {
    if (!isValidSubfolder) {
      onNotify(
        'Select a specific subfolder before starting LAN Share. Sharing the entire storage root is blocked.',
        'error'
      );
      return;
    }
    if (!confirmUnencryptedHttp) {
      onNotify('Confirm the unencrypted local HTTP warning before starting LAN Share.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await api.toolsLanShareStart({
        folderPath: cleanShareFolder,
        ttlMinutes,
        mode: shareMode,
        allowUpload: shareMode !== 'send_only',
      });
      broadcastLanStatus(res.status);
      onNotify(
        shareMode === 'receive_only'
          ? 'Token-protected LAN Receive-Only drop box started.'
          : shareMode === 'two_way'
            ? 'Token-protected Two-Way LAN Share server started.'
            : 'Token-protected Send-Only LAN Share server started.',
        'success'
      );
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
      broadcastLanStatus(res.status);
      onNotify('LAN share server stopped and access token revoked.', 'info');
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
      const res = await api.toolsNetworkDiagnostics({ probeRemoteCloud: true });
      setDiagReport(res.report);
      setDiagLatencyMs(Math.max(1, Math.round(performance.now() - t0)));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Diagnostics probe failed', 'error');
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
                Local HTTP LAN File Server ({activeModeLabel(lanStatus)})
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  lanStatus?.active
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {lanStatus?.active
                  ? `Running on ${lanStatus.activeInterface || 'LAN'}:${lanStatus.port}`
                  : 'Stopped'}
              </span>
            </div>

            <div
              role="alert"
              className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/35 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-1.5"
            >
              <div className="flex items-center gap-1.5 font-bold">
                <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>Unencrypted Local HTTP Warning</span>
              </div>
              <p className="text-[11px] leading-relaxed">
                LAN Share serves files over plain <code className="font-mono">http://</code> on your local Wi-Fi/LAN interface only (cellular and VPN interfaces are excluded). Traffic is <strong>not encrypted</strong> — use only on trusted networks. Access token rotates every session and stops when you close ZManager, stop manually, or after 15 min idle.
              </p>
            </div>

            {lanStatus?.networkChanged && !lanStatus.active && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>LAN Share stopped automatically because the bound Wi-Fi/LAN interface changed or disconnected.</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <WorkspaceFilePicker
                mode="folder"
                value={shareFolder}
                label="Choose Subfolder to Share (Required)"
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
            </div>

            <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-2">
              <span className="font-semibold">Share Scope:</span>
              {isValidSubfolder ? (
                <code className="font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200">
                  /{cleanShareFolder}
                </code>
              ) : (
                <span className="text-amber-700 dark:text-amber-300 font-medium">
                  Select a specific subfolder (entire storage root cannot be shared)
                </span>
              )}
            </div>

            {!lanStatus?.active && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <UploadCloud className="w-3.5 h-3.5 text-cyan-600" />
                    Transfer Mode
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        {
                          id: 'send_only',
                          title: 'Send Only (Read-Only)',
                          desc: 'Peers browse & download files. Uploads are blocked (HTTP 405).',
                        },
                        {
                          id: 'receive_only',
                          title: 'Receive Only (Drop Box)',
                          desc: 'Authenticated peers upload files (≤256 MB). Downloads & listings disabled.',
                        },
                        {
                          id: 'two_way',
                          title: 'Two-Way Sharing',
                          desc: 'Authenticated download + streaming non-overwriting uploads (≤256 MB).',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setShareMode(opt.id)}
                        className={`text-left rounded-xl border p-2.5 transition-colors cursor-pointer ${
                          shareMode === opt.id
                            ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/35 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          {opt.desc}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmUnencryptedHttp}
                    onChange={(e) => setConfirmUnencryptedHttp(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded accent-cyan-600"
                  />
                  <span>
                    I confirm this is a trusted local Wi-Fi/LAN network and understand LAN Share uses unencrypted HTTP.
                  </span>
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {!lanStatus?.active ? (
                <button
                  type="button"
                  disabled={busy || !isValidSubfolder || !confirmUnencryptedHttp}
                  onClick={() => void handleStartShare()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Start LAN Share
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStopShare()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" /> Stop Sharing Now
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
                <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap gap-x-3 gap-y-1">
                  <span>
                    <strong>Folder:</strong> /{lanStatus.folderPath}
                  </span>
                  {lanStatus.activeInterface && (
                    <span>
                      <strong>Interface:</strong> {lanStatus.activeInterface} ({lanStatus.bindAddress})
                    </span>
                  )}
                  <span>
                    <strong>Mode:</strong> {activeModeLabel(lanStatus)}
                  </span>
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
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-cyan-600 text-white font-semibold cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy URL
                  </button>
                  <span className="text-slate-500">
                    Requests: {lanStatus.requestsCount} · Downloads: {lanStatus.downloadsCount}
                    {lanStatus.allowUpload ? ` · Uploads: ${lanStatus.uploadsCount ?? 0}` : ''} · Expires:{' '}
                    {lanStatus.expiresAt ? new Date(lanStatus.expiresAt).toLocaleTimeString() : '—'}
                  </span>
                </div>
                {lanStatus.connectedPeers && lanStatus.connectedPeers.length > 0 && (
                  <div className="rounded-xl bg-white/80 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                    <div className="font-bold flex items-center gap-1 text-[11px]">
                      <Users className="w-3.5 h-3.5 text-cyan-600" /> Recent Authenticated Peers ({lanStatus.connectedPeers.length})
                    </div>
                    {lanStatus.connectedPeers.slice(0, 5).map((peer) => (
                      <div key={peer.ip} className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                        {peer.ip} · {new Date(peer.lastSeenAt).toLocaleTimeString()}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'diagnostics' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Activity className="w-4 h-4 text-cyan-600" /> Non-Destructive Network &amp; Cloud Diagnostics
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runDiagnostics()}
              className="px-4 py-1.5 rounded-xl bg-cyan-600 text-white font-semibold disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Run Safe Diagnostics'}
            </button>
          </div>
          <div className="rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 p-3 text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>
              {diagReport?.redactionPolicy ||
                'Strict secret redaction active: Bearer/Basic tokens, cookies, passwords, private keys, and signed URL parameters are never exposed. Diagnostics never start LAN servers or mutate remote files.'}
            </span>
          </div>
          {diagReport && (
            <div className="space-y-2.5 pt-1">
              <div className="text-[11px] text-slate-500">
                Completed at {new Date(diagReport.checkedAt).toLocaleTimeString()}
                {diagLatencyMs !== null ? ` · Total ${diagLatencyMs} ms` : ''}
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                {diagReport.probes.map((probe) => (
                  <div key={probe.id} className="p-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        {probe.status === 'healthy' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        )}
                        <span>{probe.label}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 break-words">
                        {probe.summary}
                      </div>
                      {probe.remediation && (
                        <div className="text-[11px] text-slate-500">{probe.remediation}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {probe.latencyMs !== null && (
                        <span className="font-mono text-[11px] text-slate-500">
                          {probe.latencyMs} ms
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[10px] uppercase ${
                          probe.status === 'healthy'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                            : probe.status === 'inactive' || probe.status === 'not_configured'
                            ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                        }`}
                      >
                        {probe.status}
                      </span>
                    </div>
                  </div>
                ))}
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
              Open Cloud &amp; WebDAV
            </button>
          </div>
          <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 flex items-center justify-between gap-3">
            <div>
              <div className="font-bold flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300">
                <ShieldCheck className="w-4 h-4" /> SFTP / SSH2 (Fully Implemented with Host-Key Pinning)
              </div>
              <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                Real SSH2 SFTP client powered by <code className="font-mono">ssh2</code> with explicit SHA-256 host-key pinning, password or PEM key auth, SSRF guard, and full folder/file operations.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cloud')}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-semibold shrink-0"
            >
              Configure SFTP
            </button>
          </div>
          <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-1.5">
            <div className="font-bold flex items-center gap-1.5 text-amber-800 dark:text-amber-300">
              <Server className="w-4 h-4" /> SMB / CIFS &amp; FTP / FTPS (Not Bundled)
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Dedicated SMB/CIFS and legacy FTP/FTPS protocol clients are not bundled in this runtime and are never mocked. Use SFTP (SSH2), WebDAV, or Token-Protected LAN HTTP Share instead.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
