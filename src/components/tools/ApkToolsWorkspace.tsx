import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Info,
  Loader2,
  Settings,
  Share2,
  ShieldCheck,
  Smartphone,
  Upload,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import {
  getNativeDeviceDiagnostics,
  installNativeApkWithConfirmation,
  isNativeAndroid,
  launchNativeInstalledApp,
  listNativeInstalledApps,
  openNativeAppSettings,
  shareNativeInstalledAppApk,
  type NativeInstalledAppSummary,
} from '../../lib/capacitorNative';
import type { ApkAnalysisReport, ApkComparisonReport } from '../../../server/lib/apkAnalyzerService';
import { WorkspaceFilePicker } from './ToolIconResolver';

const APK_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'signature', label: 'Signature & Certs' },
  { id: 'manifest', label: 'Manifest' },
  { id: 'dex', label: 'DEX Headers' },
  { id: 'native', label: 'Native Libs' },
  { id: 'contents', label: 'Contents / XAPK' },
  { id: 'compare', label: 'Compare APKs' },
] as const;

type ApkTabId = (typeof APK_TABS)[number]['id'];

export function ApkToolsWorkspace({
  workspaceId,
  initialTab = 'overview',
  onNotify,
}: {
  workspaceId: 'apk_suite' | 'installed_apps';
  initialTab?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [tab, setTab] = useState<ApkTabId>(
    APK_TABS.some((t) => t.id === initialTab) ? (initialTab as ApkTabId) : 'overview'
  );

  useEffect(() => {
    if (initialTab && APK_TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as ApkTabId);
    }
  }, [initialTab]);
  const [apkPath, setApkPath] = useState('');
  const [trustedPublisherSha, setTrustedPublisherSha] = useState('');
  const [report, setReport] = useState<ApkAnalysisReport | null>(null);
  const [loading, setLoading] = useState(false);

  // Compare APKs
  const [leftApk, setLeftApk] = useState('');
  const [rightApk, setRightApk] = useState('');
  const [compareReport, setCompareReport] = useState<ApkComparisonReport | null>(null);

  // Installed Apps (Android Native)
  const [includeSystem, setIncludeSystem] = useState(false);
  const [installedApps, setInstalledApps] = useState<NativeInstalledAppSummary[]>([]);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [appFilter, setAppFilter] = useState('');

  useEffect(() => {
    if (workspaceId === 'installed_apps') {
      const res = listNativeInstalledApps(includeSystem);
      if (res.ok) {
        setInstalledApps(res.apps);
        setAppsError(null);
      } else {
        setInstalledApps([]);
        setAppsError(res.error || 'Android native runtime required.');
      }
    }
  }, [workspaceId, includeSystem]);

  if (workspaceId === 'installed_apps') {
    const filtered = installedApps.filter(
      (a) =>
        !appFilter.trim() ||
        a.label.toLowerCase().includes(appFilter.toLowerCase()) ||
        a.packageName.toLowerCase().includes(appFilter.toLowerCase())
    );
    return (
      <div className="space-y-4">
        {!isNativeAndroid() && (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
            <Smartphone className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">Android APK Runtime Required</div>
              <p>
                {appsError ||
                  'Inspecting installed apps, launching packages, opening Android App Info, and sharing installed APKs uses Android PackageManager APIs via InstalledAppsManager.java inside the native Android APK. Web browsers cannot enumerate installed operating system packages.'}
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={appFilter}
            onChange={(e) => setAppFilter(e.target.value)}
            placeholder="Filter by app name or package ID..."
            className="flex-1 min-w-[200px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <label className="inline-flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={includeSystem}
              onChange={(e) => setIncludeSystem(e.target.checked)}
            />
            Include system launcher apps
          </label>
        </div>

        {filtered.length > 0 && (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
            {filtered.map((app) => (
              <div key={app.packageName} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  {app.iconBase64 ? (
                    <img src={app.iconBase64} alt={app.label} className="w-9 h-9 rounded-xl shrink-0" />
                  ) : (
                    <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-500/20 flex items-center justify-center shrink-0">
                      <Smartphone className="w-4 h-4 text-emerald-600" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {app.label}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {app.packageName} · v{app.versionName} ({app.versionCode}) · {formatBytes(app.apkSizeBytes)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const r = launchNativeInstalledApp(app.packageName);
                      if (!r.ok) onNotify(r.error || 'Launch failed', 'error');
                    }}
                    className="p-2 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-sky-300"
                    title="Launch app"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const r = shareNativeInstalledAppApk(app.packageName);
                      if (!r.ok) onNotify(r.error || 'Share failed', 'error');
                    }}
                    className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    title="Share APK"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const r = openNativeAppSettings(app.packageName);
                      if (!r.ok) onNotify(r.error || 'Unable to open App Info', 'error');
                    }}
                    className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                    title="Android App Info"
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const getDeviceContext = () => {
    const diag = isNativeAndroid() ? getNativeDeviceDiagnostics() : null;
    return {
      trustedPublisherSha256: trustedPublisherSha.trim() || undefined,
      deviceSdk: diag?.ok ? diag.androidApiLevel : undefined,
      deviceAbis: diag?.ok ? diag.supportedAbis : undefined,
    };
  };

  const analyzeWorkspaceApk = async (pathStr: string) => {
    setLoading(true);
    try {
      const res = await api.toolsAnalyzeApkPath(pathStr, getDeviceContext());
      setReport(res.report);
      onNotify(`Analyzed ${res.report.fileName}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'APK analysis failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleUploadApk = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    try {
      const ctx = getDeviceContext();
      const res = await api.toolsAnalyzeApkUpload(file, {
        trustedPublisherSha256: ctx.trustedPublisherSha256,
        deviceSdk: ctx.deviceSdk,
      });
      setReport(res.report);
      onNotify(`Analyzed uploaded ${res.report.fileName}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Uploaded APK analysis failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const runCompare = async () => {
    if (!leftApk || !rightApk) return;
    setLoading(true);
    try {
      const res = await api.toolsCompareApks(leftApk, rightApk);
      setCompareReport(res.report);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'APK comparison failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {APK_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              tab === t.id
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab !== 'compare' ? (
        <>
          <div className="space-y-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3">
              <WorkspaceFilePicker
                mode="file"
                value={apkPath}
                extensionsFilter={['.apk', '.xapk', '.apks']}
                label="Pick APK / XAPK from Workspace"
                onSelect={(p) => {
                  if (p[0]) {
                    setApkPath(p[0]);
                    void analyzeWorkspaceApk(p[0]);
                  }
                }}
              />
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600 text-white cursor-pointer hover:bg-emerald-700">
                <Upload className="w-3.5 h-3.5" /> Upload APK / XAPK / APKS
                <input
                  type="file"
                  accept=".apk,.xapk,.apks"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleUploadApk(file);
                  }}
                />
              </label>
              {isNativeAndroid() && apkPath && apkPath.toLowerCase().endsWith('.apk') && (
                <button
                  type="button"
                  onClick={() => {
                    const res = installNativeApkWithConfirmation(apkPath);
                    if (!res.ok) {
                      onNotify(res.error || 'Unable to launch Android Package Installer.', 'error');
                    } else {
                      onNotify('Opened Android system Package Installer prompt for confirmation.', 'info');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700"
                >
                  <Smartphone className="w-3.5 h-3.5" /> Install APK (System Prompt)
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={trustedPublisherSha}
                onChange={(e) => setTrustedPublisherSha(e.target.value)}
                placeholder="Optional: expected trusted publisher signing cert SHA-256 (64 hex or colon-separated)"
                className="flex-1 min-w-[240px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-[11px] font-mono"
              />
              {apkPath && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void analyzeWorkspaceApk(apkPath)}
                  className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
                >
                  Re-check
                </button>
              )}
            </div>
          </div>

          {loading && (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Parsing binary manifest, DEX headers, ABIs & certificates...
            </div>
          )}

          {!loading && !report && (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500 space-y-1">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                Select or upload an .apk, .xapk, or .apks package to inspect
              </div>
              <p>
                Real static analysis parses ZIP structure, binary AndroidManifest.xml (AXML), DEX headers, native ABI libraries, and X.509 certificates.
              </p>
            </div>
          )}

          {!loading && report && tab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: 'Package ID', value: report.packageName || 'Not found' },
                  { label: 'Version', value: `${report.versionName || '—'} (${report.versionCode || '—'})` },
                  { label: 'Min / Target SDK', value: `${report.minSdkVersion ?? '—'} / ${report.targetSdkVersion ?? '—'}` },
                  { label: 'Package Size', value: formatBytes(report.fileSize) },
                ].map((c) => (
                  <div key={c.label} className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
                    <div className="text-[10px] uppercase text-slate-500">{c.label}</div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5 break-all">{c.value}</div>
                  </div>
                ))}
              </div>
              {report.deviceCompatibility && (
                <div
                  className={`rounded-2xl border p-3.5 text-xs space-y-1 ${
                    report.deviceCompatibility.compatible
                      ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200'
                      : 'border-rose-200 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20 text-rose-900 dark:text-rose-200'
                  }`}
                >
                  <div className="font-bold">
                    Device Compatibility (API {report.deviceCompatibility.deviceSdk} ·{' '}
                    {report.deviceCompatibility.deviceAbis.join(', ') || 'ABI n/a'}):{' '}
                    {report.deviceCompatibility.compatible ? 'Compatible' : 'Incompatible / Warnings'}
                  </div>
                  {report.deviceCompatibility.warnings.map((w, idx) => (
                    <div key={idx} className="text-[11px]">
                      • {w}
                    </div>
                  ))}
                </div>
              )}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 bg-white dark:bg-slate-950 text-xs space-y-1.5">
                <div className="font-bold">Static Configuration Observations (Not Confirmed Vulnerabilities)</div>
                {report.observations.length === 0 ? (
                  <div className="text-slate-500">No notable static manifest flags reported.</div>
                ) : (
                  report.observations.map((o, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      {o.severity === 'warning' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      ) : (
                        <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold">{o.title}</div>
                        <div className="text-[11px] text-slate-500">{o.detail}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/70 p-3 text-[11px] text-slate-500 space-y-1">
                {report.analysisNotes.map((n, i) => (
                  <div key={i}>• {n}</div>
                ))}
              </div>
            </div>
          )}

          {!loading && report && tab === 'permissions' && (
            <div className="space-y-3">
              <div className="rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60 px-3.5 py-2.5 text-[11px] text-blue-900 dark:text-blue-200">
                <strong>Static Manifest Declarations Only:</strong> These permissions are declared in <code className="font-mono">AndroidManifest.xml</code>. Current runtime grant status cannot be inferred from an APK file alone and requires querying Android <code className="font-mono">PackageManager</code> on an installed app.
              </div>
              <div className="text-xs font-semibold">
                {report.permissions.length} Declared Manifest Permission(s)
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                {report.permissions.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">No uses-permission entries found.</div>
                ) : (
                  report.permissions.map((p) => (
                    <div key={p.name} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold truncate">{p.name}</div>
                        <div className="text-[11px] text-slate-500">{p.description}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                          p.severity === 'special'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                            : p.severity === 'signature'
                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-300'
                            : p.severity === 'dangerous'
                            ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                            : p.severity === 'custom'
                            ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {p.severity}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {!loading && report && tab === 'signature' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 bg-white dark:bg-slate-950">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">1. Certificate Parsed</div>
                  <div className={`font-bold mt-0.5 ${report.signatureSchemesDetected.certificateParsed ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
                    {report.signatureSchemesDetected.certificateParsed
                      ? `Yes (${report.signatureSchemesDetected.signerCount} signer cert${report.signatureSchemesDetected.signerCount === 1 ? '' : 's'})`
                      : 'No X.509 cert parsed'}
                  </div>
                </div>
                <div className="rounded-2xl border border-amber-200 dark:border-amber-800/70 p-3.5 bg-amber-50/40 dark:bg-amber-950/20">
                  <div className="text-[10px] uppercase text-amber-700 dark:text-amber-300 font-semibold">2. Cryptographic Verification</div>
                  <div className="font-bold mt-0.5 text-amber-900 dark:text-amber-200">
                    Not Verified Offline
                  </div>
                  <div className="text-[10px] text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                    Requires Android PackageManager or apksigner
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 bg-white dark:bg-slate-950">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">3. Signer Trust Policy</div>
                  <div className="font-bold mt-0.5 text-slate-800 dark:text-slate-200">
                    {report.signatureSchemesDetected.signerTrustState === 'unsigned'
                      ? 'Unsigned Archive'
                      : 'Unpinned (Inspect SHA-256)'}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 text-xs space-y-2">
                <div className="flex flex-wrap items-center gap-2 font-bold">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Signing Schemes:</span>
                  {report.signatureSchemesDetected.schemes ? (
                    (['v1', 'v2', 'v3', 'v4'] as const).map((sch) => (
                      <span
                        key={sch}
                        className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-mono uppercase"
                      >
                        {sch}: {report.signatureSchemesDetected.schemes[sch].replace(/_/g, ' ')}
                      </span>
                    ))
                  ) : (
                    <span>
                      v1 ({report.signatureSchemesDetected.v1JarSignature ? 'Present' : 'Absent'}) · v2/v3 ({report.signatureSchemesDetected.apkSigningBlockV2V3Present ? 'Marker Found' : 'Absent'})
                    </span>
                  )}
                </div>
                {report.signatureSchemesDetected.trustedPublisherComparison && (
                  <div
                    className={`rounded-xl px-3 py-2 text-[11px] font-semibold ${
                      report.signatureSchemesDetected.trustedPublisherComparison.status === 'matched'
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
                        : 'bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800'
                    }`}
                  >
                    Trusted Publisher Check ({report.signatureSchemesDetected.trustedPublisherComparison.status.replace(/_/g, ' ')}):{' '}
                    {report.signatureSchemesDetected.trustedPublisherComparison.detail}
                  </div>
                )}
                <p className="text-slate-500">{report.signatureSchemesDetected.verificationNote}</p>
                <div className="font-mono text-[11px] break-all">APK SHA-256: {report.sha256}</div>
              </div>
              {report.certificates.map((c, idx) => (
                <div key={idx} className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 text-xs space-y-1.5">
                  <div className="font-bold">
                    {c.sourceEntry} ({c.publicKeyType}) {c.isSelfSigned ? '· Self-Signed' : ''}
                  </div>
                  <div><span className="text-slate-500">Subject:</span> {c.subject}</div>
                  <div><span className="text-slate-500">Issuer:</span> {c.issuer}</div>
                  <div><span className="text-slate-500">Serial:</span> <span className="font-mono">{c.serialNumber}</span></div>
                  <div><span className="text-slate-500">Validity:</span> {c.validFrom} → {c.validTo}</div>
                  <div className="font-mono text-[11px] break-all"><span className="text-slate-500">SHA-256:</span> {c.fingerprint256}</div>
                </div>
              ))}
            </div>
          )}

          {!loading && report && tab === 'manifest' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                  Debuggable: {report.debuggable === null ? 'Not declared' : String(report.debuggable)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                  Allow Backup: {report.allowBackup === null ? 'Not declared' : String(report.allowBackup)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                  Cleartext Traffic: {report.usesCleartextTraffic === null ? 'Default' : String(report.usesCleartextTraffic)}
                </span>
              </div>
              {report.components.length > 0 && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                  <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
                    Declared Components ({report.components.length})
                  </div>
                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-56 overflow-y-auto text-xs">
                    {report.components.map((comp, idx) => (
                      <div key={`${comp.type}-${comp.name}-${idx}`} className="px-4 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 mr-2">
                            {comp.type}
                          </span>
                          <span className="font-mono text-[11px] break-all">{comp.name}</span>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            comp.exported === true
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {comp.exported === true ? 'exported=true' : comp.exported === false ? 'exported=false' : 'implicit'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <pre className="rounded-2xl bg-slate-950 text-emerald-200 p-4 text-[11px] font-mono overflow-auto max-h-96">
                {report.manifestXmlPreview}
              </pre>
            </div>
          )}

          {!loading && report && tab === 'dex' && (
            <div className="space-y-3">
              <div className="text-[11px] text-slate-500">
                Real DEX binary header, class descriptor, and string table index inspection (does not claim Java/Kotlin/Smali source decompilation).
              </div>
              {report.dexFiles.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500">
                  No classes*.dex entries found in this package.
                </div>
              ) : (
                report.dexFiles.map((d) => (
                  <div key={d.entryName} className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 text-xs space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div><span className="text-slate-500">File:</span> <strong>{d.entryName}</strong></div>
                      <div><span className="text-slate-500">DEX Version:</span> <strong>{d.version}</strong></div>
                      <div><span className="text-slate-500">Methods:</span> <strong>{d.methodIdsCount.toLocaleString()}</strong></div>
                      <div><span className="text-slate-500">Classes:</span> <strong>{d.classDefsCount.toLocaleString()}</strong></div>
                      <div><span className="text-slate-500">Strings:</span> {d.stringIdsCount.toLocaleString()}</div>
                      <div><span className="text-slate-500">Fields:</span> {d.fieldIdsCount.toLocaleString()}</div>
                      <div><span className="text-slate-500">Size:</span> {formatBytes(d.fileSize)}</div>
                      <div><span className="text-slate-500">Adler32:</span> <span className="font-mono">{d.checksumAdler32}</span></div>
                    </div>
                    {d.validationWarnings && d.validationWarnings.length > 0 && (
                      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 space-y-0.5">
                        <div className="font-bold">DEX Header Bounds Warnings (Header Valid: {String(d.headerValid)})</div>
                        {d.validationWarnings.map((w, wi) => (
                          <div key={wi}>• {w}</div>
                        ))}
                      </div>
                    )}
                    {d.sampleClasses && d.sampleClasses.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                          Class Definitions Index Sample ({d.sampleClasses.length} of {d.classDefsCount})
                        </div>
                        <div className="max-h-36 overflow-y-auto rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5 font-mono text-[11px] space-y-0.5">
                          {d.sampleClasses.map((cls, i) => (
                            <div key={`${cls}-${i}`} className="truncate">{cls}</div>
                          ))}
                        </div>
                      </div>
                    )}
                    {d.sampleStrings && d.sampleStrings.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                          String Pool Sample ({d.sampleStrings.length} of {d.stringIdsCount})
                        </div>
                        <div className="flex flex-wrap gap-1 max-h-32 overflow-y-auto">
                          {d.sampleStrings.map((str, i) => (
                            <span key={`${i}-${str.slice(0, 12)}`} className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] break-all">
                              {str}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {!loading && report && tab === 'native' && (
            <div className="space-y-3">
              {report.nativeLibs.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500">
                  No native .so libraries found under lib/.
                </div>
              ) : (
                report.nativeLibs.map((group) => (
                  <div key={group.abi} className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-2.5">
                    <div className="flex justify-between text-xs font-bold">
                      <span>ABI: {group.abi} ({group.libraries.length} libraries)</span>
                      <span>{formatBytes(group.totalBytes)}</span>
                    </div>
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200/70 dark:border-slate-800">
                      {group.libraries.map((lib) => (
                        <div key={lib.path} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {lib.name}{' '}
                            <span className="text-slate-500 font-normal">({formatBytes(lib.uncompressedSize)})</span>
                          </div>
                          {lib.elf ? (
                            <span className="px-2 py-0.5 rounded-lg bg-cyan-50 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 font-mono text-[10px]">
                              {lib.elf.bits} · {lib.elf.machine} · {lib.elf.elfType} · {lib.elf.sectionHeaderCount} sections
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">ELF header unavailable</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {!loading && report && tab === 'contents' && (
            <div className="space-y-3">
              {report.bundleSplits.length > 0 && (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 p-3.5 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs space-y-1">
                  <div className="font-bold">Bundle Splits / OBB ({report.bundleSplits.length})</div>
                  {report.bundleSplits.map((s) => (
                    <div key={s.name} className="flex justify-between font-mono">
                      <span>{s.name}</span>
                      <span>{formatBytes(s.size)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 max-h-80 overflow-y-auto">
                {report.topEntries.map((e) => (
                  <div key={e.name} className="flex justify-between gap-2 px-4 py-2 text-xs font-mono">
                    <span className="truncate">{e.name}</span>
                    <span className="shrink-0 text-slate-500">{formatBytes(e.uncompressedSize)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
              <WorkspaceFilePicker
                mode="file"
                value={leftApk}
                extensionsFilter={['.apk', '.xapk', '.apks']}
                label="Baseline APK (Old)"
                onSelect={(p) => setLeftApk(p[0] || '')}
              />
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950">
              <WorkspaceFilePicker
                mode="file"
                value={rightApk}
                extensionsFilter={['.apk', '.xapk', '.apks']}
                label="Target APK (New)"
                onSelect={(p) => setRightApk(p[0] || '')}
              />
            </div>
          </div>
          <button
            type="button"
            disabled={!leftApk || !rightApk || loading}
            onClick={() => void runCompare()}
            className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold disabled:opacity-40"
          >
            {loading ? 'Comparing...' : 'Compare Two APKs'}
          </button>
          {compareReport && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 text-xs space-y-2">
              <div className="font-bold">
                Size Delta: {compareReport.sizeDeltaBytes >= 0 ? '+' : '-'}
                {formatBytes(Math.abs(compareReport.sizeDeltaBytes))} · DEX Methods Delta:{' '}
                {compareReport.methodCountDelta >= 0 ? '+' : ''}
                {compareReport.methodCountDelta}
              </div>
              <div className={compareReport.signingCertChanged ? 'text-amber-700 dark:text-amber-300 font-semibold' : 'text-emerald-700 dark:text-emerald-300'}>
                Signing Certificate Fingerprints:{' '}
                {compareReport.signingCertChanged ? 'Changed / Mismatched between builds' : 'Identical (or both unsigned)'}
              </div>
              <div>Added Permissions: {compareReport.addedPermissions.join(', ') || 'None'}</div>
              <div>Removed Permissions: {compareReport.removedPermissions.join(', ') || 'None'}</div>
              <div>Added ABIs: {compareReport.addedAbis.join(', ') || 'None'} · Removed ABIs: {compareReport.removedAbis.join(', ') || 'None'}</div>
              <div>
                Entries Added: {compareReport.addedEntriesCount} · Entries Removed: {compareReport.removedEntriesCount}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
