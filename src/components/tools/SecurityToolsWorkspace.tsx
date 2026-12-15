import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Clock,
  Eye,
  Fingerprint,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import type { FileSafetyReport } from '../../types/fileManager';
import { WorkspaceFilePicker } from './ToolIconResolver';

const SEC_TABS = [
  { id: 'crypto', label: 'AES-256-GCM Encrypt' },
  { id: 'vault', label: 'Secure Vault' },
  { id: 'safety_check', label: 'File Safety Check' },
  { id: 'sensitive', label: 'Sensitive Files' },
  { id: 'hidden', label: 'Hidden Files' },
  { id: 'certificate', label: 'Certificate Inspector' },
  { id: 'privacy', label: 'Privacy Cleanup' },
] as const;

type SecTab = (typeof SEC_TABS)[number]['id'];

interface VaultDeviceSecurityStatus {
  platform: 'android' | 'web';
  deviceScreenLockEnabled: boolean;
  biometricHardwarePresent: boolean;
  biometricEnrolled?: boolean;
  biometricStatus?: string;
  androidKeystoreAvailable: boolean;
  summary: string;
}

function readNativeVaultSecurityStatus(): VaultDeviceSecurityStatus {
  try {
    const bridge = (
      window as unknown as {
        NexusNative?: { getVaultDeviceSecurityStatus?: () => string };
      }
    ).NexusNative;
    if (bridge && typeof bridge.getVaultDeviceSecurityStatus === 'function') {
      const parsed = JSON.parse(bridge.getVaultDeviceSecurityStatus()) as {
        ok?: boolean;
        deviceScreenLockEnabled?: boolean;
        biometricHardwarePresent?: boolean;
        biometricEnrolled?: boolean;
        biometricStatus?: string;
        androidKeystoreAvailable?: boolean;
        summary?: string;
      };
      if (parsed && parsed.ok) {
        return {
          platform: 'android',
          deviceScreenLockEnabled: Boolean(parsed.deviceScreenLockEnabled),
          biometricHardwarePresent: Boolean(parsed.biometricHardwarePresent),
          biometricEnrolled: Boolean(parsed.biometricEnrolled),
          biometricStatus: parsed.biometricStatus,
          androidKeystoreAvailable: Boolean(parsed.androidKeystoreAvailable),
          summary:
            parsed.summary ||
            'Android Keystore detected. Vault payloads remain independently encrypted with AES-256-GCM + passphrase.',
        };
      }
    }
  } catch {
    // fall back to honest web status below
  }
  return {
    platform: 'web',
    deviceScreenLockEnabled: false,
    biometricHardwarePresent: false,
    biometricEnrolled: false,
    biometricStatus: 'unsupported',
    androidKeystoreAvailable: false,
    summary:
      'Running in Web / Desktop browser runtime — native Android BiometricPrompt & AndroidKeyStore are unavailable here. Vault files remain encrypted with real AES-256-GCM + per-file passphrase.',
  };
}

export function SecurityToolsWorkspace({
  initialTab = 'crypto',
  onNotify,
  onStorageChanged,
}: {
  initialTab?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onStorageChanged: () => void;
}) {
  const [tab, setTab] = useState<SecTab>(
    SEC_TABS.some((t) => t.id === initialTab) ? (initialTab as SecTab) : 'crypto'
  );

  useEffect(() => {
    if (initialTab && SEC_TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as SecTab);
    }
  }, [initialTab]);
  const [busy, setBusy] = useState(false);

  // AES-256-GCM File Encrypt / Decrypt
  const [cryptoMode, setCryptoMode] = useState<'encrypt' | 'decrypt'>('encrypt');
  const [cryptoPath, setCryptoPath] = useState('');
  const [cryptoPassword, setCryptoPassword] = useState('');
  const [cryptoOverwrite, setCryptoOverwrite] = useState(false);

  // Vault + Auto-Lock + Device Security Status
  const [vaultItems, setVaultItems] = useState<
    Array<{ id: string; label: string; encryptedBytes: number; createdAt: number; algorithm: 'AES-256-GCM' }>
  >([]);
  const [vaultSource, setVaultSource] = useState('');
  const [vaultLabel, setVaultLabel] = useState('');
  const [vaultPassword, setVaultPassword] = useState('');
  const [vaultRemoveOriginal, setVaultRemoveOriginal] = useState(false);
  const [unlockPassById, setUnlockPassById] = useState<Record<string, string>>({});
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(5);
  const [lastVaultActivity, setLastVaultActivity] = useState<number>(() => Date.now());
  const [deviceSecStatus, setDeviceSecStatus] = useState<VaultDeviceSecurityStatus>(() =>
    typeof window !== 'undefined'
      ? readNativeVaultSecurityStatus()
      : {
          platform: 'web',
          deviceScreenLockEnabled: false,
          biometricHardwarePresent: false,
          androidKeystoreAvailable: false,
          summary: 'AES-256-GCM passphrase encryption active.',
        }
  );

  const lockVaultNow = useCallback(
    (silent = false) => {
      setVaultPassword('');
      setUnlockPassById({});
      if (!silent) {
        onNotify('Vault locked — cleared all in-memory passphrases.', 'info');
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (tab !== 'vault' || autoLockMinutes <= 0) return;
    const hasOpenPassphrase = Boolean(
      vaultPassword || Object.values(unlockPassById).some((v) => v.length > 0)
    );
    if (!hasOpenPassphrase) return;
    const remainingMs = Math.max(1000, autoLockMinutes * 60_000 - (Date.now() - lastVaultActivity));
    const timer = window.setTimeout(() => {
      lockVaultNow(false);
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [tab, autoLockMinutes, lastVaultActivity, vaultPassword, unlockPassById, lockVaultNow]);

  // Sensitive & Hidden files
  const [scanFolder, setScanFolder] = useState('');
  const [customPatternsText, setCustomPatternsText] = useState('');
  const [excludeFoldersText, setExcludeFoldersText] = useState('.git, node_modules, .zmanager_versions');
  const [scanContentOptIn, setScanContentOptIn] = useState(false);
  const [sensitiveNote, setSensitiveNote] = useState<string>('');
  const [sensitiveFindings, setSensitiveFindings] = useState<
    Array<{
      path: string;
      name: string;
      size: number;
      modifiedAt: number;
      category: string;
      advice: string;
      matchSource?: 'filename' | 'content';
    }>
  >([]);
  const [hiddenFiles, setHiddenFiles] = useState<
    Array<{ path: string; name: string; isDirectory: boolean; size: number; modifiedAt: number }>
  >([]);

  // Certificate inspector
  const [certPath, setCertPath] = useState('');
  const [certReport, setCertReport] = useState<
    Awaited<ReturnType<typeof api.toolsInspectCertificate>>['certificate'] | null
  >(null);

  // File Safety Check (Heuristic Inspection — NOT Antivirus)
  const [safetyPath, setSafetyPath] = useState('');
  const [safetyReport, setSafetyReport] = useState<FileSafetyReport | null>(null);

  const loadVault = async () => {
    try {
      const res = await api.toolsListVault();
      setVaultItems(res.items);
      setDeviceSecStatus(readNativeVaultSecurityStatus());
    } catch {
      // ignore
    }
  };

  const runSensitiveScan = useCallback(async () => {
    setBusy(true);
    try {
      const customPatterns = customPatternsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const excludeFolders = excludeFoldersText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const r = await api.toolsFindSensitiveFiles(scanFolder, {
        customPatterns,
        excludeFolders,
        scanContent: scanContentOptIn,
      });
      setSensitiveFindings(r.findings);
      setSensitiveNote(
        r.falsePositiveNote ||
          'Local heuristic scan only — review matches manually before moving or deleting files. Example/template files (.env.example) may trigger filename matches.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sensitive file scan failed', 'error');
    } finally {
      setBusy(false);
    }
  }, [scanFolder, customPatternsText, excludeFoldersText, scanContentOptIn, onNotify]);

  useEffect(() => {
    let cancelled = false;
    if (tab === 'vault') void loadVault();
    if (tab === 'sensitive') {
      void runSensitiveScan();
    }
    if (tab === 'hidden') {
      void api
        .toolsListHiddenFiles(scanFolder)
        .then((r) => {
          if (!cancelled) setHiddenFiles(r.hidden);
        })
        .catch((err) => {
          if (!cancelled) onNotify(err instanceof Error ? err.message : 'Hidden file scan failed', 'error');
        });
    }
    return () => {
      cancelled = true;
    };
  }, [tab, scanFolder, onNotify, runSensitiveScan]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {SEC_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
              tab === t.id
                ? 'bg-teal-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'crypto' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3.5 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (cryptoMode !== 'encrypt') {
                  setCryptoMode('encrypt');
                  setCryptoPath('');
                  setCryptoPassword('');
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl font-semibold ${
                cryptoMode === 'encrypt' ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
              }`}
            >
              <Lock className="w-3.5 h-3.5" /> Encrypt (.zmenc)
            </button>
            <button
              type="button"
              onClick={() => {
                if (cryptoMode !== 'decrypt') {
                  setCryptoMode('decrypt');
                  setCryptoPath('');
                  setCryptoPassword('');
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl font-semibold ${
                cryptoMode === 'decrypt' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
              }`}
            >
              <Unlock className="w-3.5 h-3.5" /> Decrypt (.zmenc)
            </button>
          </div>
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3 flex items-start gap-2 text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Files are encrypted with real <strong>AES-256-GCM</strong> and a per-file <strong>scrypt / PBKDF2-SHA256</strong> derived key. Passphrases are never stored or logged — if you lose your passphrase, the encrypted file cannot be recovered.
            </span>
          </div>
          <WorkspaceFilePicker
            mode="file"
            value={cryptoPath}
            extensionsFilter={cryptoMode === 'decrypt' ? ['.zmenc'] : undefined}
            label={cryptoMode === 'encrypt' ? 'Choose File to Encrypt' : 'Choose .zmenc File to Decrypt'}
            onSelect={(p) => setCryptoPath(p[0] || '')}
          />
          <input
            type="password"
            value={cryptoPassword}
            onChange={(e) => setCryptoPassword(e.target.value)}
            placeholder="Strong passphrase (min 6 characters)"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
          />
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={cryptoOverwrite}
              onChange={(e) => setCryptoOverwrite(e.target.checked)}
            />
            Overwrite output file if it already exists
          </label>
          <div>
            <button
              type="button"
              disabled={!cryptoPath || cryptoPassword.length < 6 || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  if (cryptoMode === 'encrypt') {
                    const res = await api.toolsEncryptFile({
                      sourcePath: cryptoPath,
                      password: cryptoPassword,
                      confirmOverwrite: cryptoOverwrite,
                    });
                    onNotify(`Encrypted -> ${res.outputPath}`, 'success');
                  } else {
                    const res = await api.toolsDecryptFile({
                      sourcePath: cryptoPath,
                      password: cryptoPassword,
                      confirmOverwrite: cryptoOverwrite,
                    });
                    onNotify(`Decrypted -> ${res.outputPath}`, 'success');
                  }
                  setCryptoPassword('');
                  onStorageChanged();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Crypto operation failed', 'error');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-5 py-2 rounded-xl bg-teal-600 text-white font-semibold disabled:opacity-40"
            >
              {busy ? 'Working...' : cryptoMode === 'encrypt' ? 'Encrypt File (AES-256-GCM)' : 'Decrypt File'}
            </button>
          </div>
        </div>
      )}

      {tab === 'vault' && (
        <div className="space-y-4 text-xs">
          {/* Vault Hardening Controls: Auto-Lock, Lock Now, Biometric / Keystore Status */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 bg-white dark:bg-slate-950 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
                  <Clock className="w-4 h-4 text-teal-600" /> Session Auto-Lock Policy
                </div>
                <button
                  type="button"
                  onClick={() => lockVaultNow(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold text-[11px]"
                >
                  <Lock className="w-3 h-3" /> Lock Vault Now
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Auto-clear passphrases after inactivity:</span>
                <select
                  aria-label="Vault auto-lock timeout"
                  value={autoLockMinutes}
                  onChange={(e) => {
                    setAutoLockMinutes(Number(e.target.value));
                    setLastVaultActivity(Date.now());
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-semibold"
                >
                  <option value={1}>1 min</option>
                  <option value={5}>5 min</option>
                  <option value={15}>15 min</option>
                  <option value={0}>Manual only</option>
                </select>
              </div>
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 p-2.5 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <KeyRound className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  <strong>No Backdoor / Recovery Key Notice:</strong> ZManager never saves or uploads your vault passphrase. Keep an offline copy of your passphrase in a password manager — forgotten passphrases cannot be reset.
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 bg-white dark:bg-slate-950 space-y-2">
              <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
                <Fingerprint className="w-4 h-4 text-teal-600" /> Biometric & AndroidKeyStore Status
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span className="px-2 py-0.5 rounded-md font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                  Runtime: {deviceSecStatus.platform === 'android' ? 'Android Native' : 'Web / Desktop'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md font-semibold ${
                    deviceSecStatus.androidKeystoreAvailable
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                  }`}
                >
                  Keystore: {deviceSecStatus.androidKeystoreAvailable ? 'Available' : 'Not Available Here'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md font-semibold ${
                    deviceSecStatus.biometricEnrolled && deviceSecStatus.deviceScreenLockEnabled
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : deviceSecStatus.biometricHardwarePresent
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Biometrics:{' '}
                  {deviceSecStatus.biometricEnrolled && deviceSecStatus.deviceScreenLockEnabled
                    ? 'Strong Enrolled'
                    : deviceSecStatus.biometricHardwarePresent
                      ? 'Hardware (Not Enrolled)'
                      : 'Passphrase Mode'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {deviceSecStatus.summary}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3">
            <div className="font-bold text-sm">Lock File into Encrypted Secure Vault</div>
            <p className="text-slate-500">
              Vault files are encrypted (payload + original filename) with AES-256-GCM and stored outside ordinary storage browsing.
            </p>
            <WorkspaceFilePicker mode="file" value={vaultSource} label="Pick File to Lock" onSelect={(p) => setVaultSource(p[0] || '')} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={vaultLabel}
                onChange={(e) => setVaultLabel(e.target.value)}
                placeholder="Optional vault label (non-sensitive)"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
              <input
                type="password"
                value={vaultPassword}
                onChange={(e) => {
                  setVaultPassword(e.target.value);
                  setLastVaultActivity(Date.now());
                }}
                placeholder="Vault passphrase (min 6 chars)"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={vaultRemoveOriginal}
                  onChange={(e) => setVaultRemoveOriginal(e.target.checked)}
                />
                Remove original unencrypted copy after locking
              </label>
              <button
                type="button"
                disabled={!vaultSource || vaultPassword.length < 6 || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api.toolsLockVault({
                      sourcePath: vaultSource,
                      password: vaultPassword,
                      label: vaultLabel || undefined,
                      removeOriginal: vaultRemoveOriginal,
                    });
                    setVaultPassword('');
                    setVaultLabel('');
                    onNotify('Locked file into encrypted Secure Vault', 'success');
                    onStorageChanged();
                    void loadVault();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Vault lock failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white font-semibold disabled:opacity-40"
              >
                Lock into Vault
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
            <div className="p-3.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/50 rounded-t-2xl">
              <div className="font-bold text-slate-800 dark:text-slate-100">
                Locked Vault Items ({vaultItems.length})
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await api.toolsRecoverVault();
                    setVaultItems(res.items);
                    onNotify(
                      `Vault scan complete: ${res.totalItems} item(s) verified, ${res.recoveredCount} recovered, ${res.cleanedTempCount} stale temp file(s) cleaned.`,
                      res.recoveredCount > 0 ? 'success' : 'info'
                    );
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Vault recovery scan failed', 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Scan &amp; Recover Vault Index
              </button>
            </div>
            {vaultItems.length === 0 ? (
              <div className="p-5 text-center text-slate-500">Your Secure Vault is currently empty.</div>
            ) : (
              vaultItems.map((item) => (
                <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{item.label}</div>
                    <div className="text-[11px] text-slate-500">
                      {item.algorithm} · {formatBytes(item.encryptedBytes)} · Locked {formatDateTime(item.createdAt)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      value={unlockPassById[item.id] || ''}
                      onChange={(e) => {
                        setUnlockPassById((p) => ({ ...p, [item.id]: e.target.value }));
                        setLastVaultActivity(Date.now());
                      }}
                      placeholder="Passphrase"
                      className="w-36 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await api.toolsUnlockVault({
                            vaultId: item.id,
                            password: unlockPassById[item.id] || '',
                            conflictPolicy: 'rename',
                          });
                          setUnlockPassById((p) => {
                            const next = { ...p };
                            delete next[item.id];
                            return next;
                          });
                          onNotify(`Restored ${res.restoredPath}`, 'success');
                          onStorageChanged();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unlock failed', 'error');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-40"
                    >
                      Unlock & Restore
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api.toolsDeleteVaultItem(item.id, true);
                          setUnlockPassById((p) => {
                            const next = { ...p };
                            delete next[item.id];
                            return next;
                          });
                          onNotify('Deleted vault item', 'info');
                          void loadVault();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="p-1.5 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40"
                      title="Delete vault entry"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'safety_check' && (
        <div className="space-y-4 text-xs">
          <div className="rounded-2xl border border-amber-300 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 text-amber-950 dark:text-amber-200 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Heuristic File Safety Check — Not an Antivirus Scanner
            </div>
            <p className="leading-relaxed">
              Performs read-only structural checks (extension vs. magic-byte mismatch, double
              extensions, polyglot markers, archive path traversal/zip-bomb ratios, embedded active
              PDF/HTML/SVG scripts, and image header/EXIF checks). Inspected files are never
              executed. Does not replace dedicated antivirus software.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3">
            <WorkspaceFilePicker
              mode="file"
              value={safetyPath}
              label="Select Any File for Read-Only Safety Check"
              onSelect={(p) => setSafetyPath(p[0] || '')}
            />
            <button
              type="button"
              disabled={!safetyPath || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.toolsFileSafetyCheck(safetyPath);
                  setSafetyReport(res.report);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Safety check failed', 'error');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-teal-600 text-white font-semibold disabled:opacity-40"
            >
              {busy ? 'Inspecting...' : 'Run Heuristic Safety Check'}
            </button>
          </div>

          {safetyReport && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    {safetyReport.fileName}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    /{safetyReport.relativePath} · {formatBytes(safetyReport.fileSize)} · Detected:{' '}
                    {safetyReport.detectedFormat}
                  </div>
                </div>
                <span
                  className={`px-3 py-1 rounded-full font-bold uppercase text-[11px] ${
                    safetyReport.riskSummary === 'elevated_risk'
                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300'
                      : safetyReport.riskSummary === 'caution'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                  }`}
                >
                  Heuristic Risk: {safetyReport.riskSummary.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                {safetyReport.disclaimer}
              </div>

              {safetyReport.indicators.length === 0 ? (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 text-emerald-800 dark:text-emerald-300 font-medium">
                  No heuristic structural warnings detected. (Remember: this is not a malware
                  clearance.)
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                  {safetyReport.indicators.map((f, idx) => (
                    <div key={`${f.code}-${idx}`} className="p-3 space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            f.severity === 'high'
                              ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                              : f.severity === 'medium'
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                              : 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                          }`}
                        >
                          {f.severity}
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">{f.title}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">{f.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'sensitive' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-3">
            <WorkspaceFilePicker mode="folder" value={scanFolder} label="Scan Folder" onSelect={(p) => setScanFolder(p[0] ?? '')} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Custom Filename Patterns (comma-separated)
                </span>
                <input
                  value={customPatternsText}
                  onChange={(e) => setCustomPatternsText(e.target.value)}
                  placeholder="e.g. secret, credentials, *.kdbx"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Excluded Folders (comma-separated)
                </span>
                <input
                  value={excludeFoldersText}
                  onChange={(e) => setExcludeFoldersText(e.target.value)}
                  placeholder=".git, node_modules, .zmanager_versions"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scanContentOptIn}
                  onChange={(e) => setScanContentOptIn(e.target.checked)}
                />
                <span>
                  Opt-in: Scan small text file contents locally (≤512 KB, never uploaded) for PEM private keys &amp; API tokens
                </span>
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runSensitiveScan()}
                className="px-4 py-1.5 rounded-xl bg-teal-600 text-white font-semibold disabled:opacity-40"
              >
                {busy ? 'Scanning...' : 'Run Local Scan'}
              </button>
            </div>
            {sensitiveNote && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                <span>{sensitiveNote}</span>
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
            {sensitiveFindings.length === 0 ? (
              <div className="p-5 text-center text-slate-500">
                No sensitive key/secret matches detected in {scanFolder || 'Internal Storage'}.
              </div>
            ) : (
              sensitiveFindings.map((f) => (
                <div key={`${f.path}-${f.matchSource || 'filename'}`} className="p-3.5 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold truncate">{f.path}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                          f.matchSource === 'content'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                        }`}
                      >
                        {f.matchSource === 'content' ? 'Content Match' : 'Filename Match'}
                      </span>
                    </div>
                    <div className="text-amber-700 dark:text-amber-300 font-semibold">{f.category}</div>
                    <div className="text-slate-500">{f.advice}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'hidden' && (
        <div className="space-y-3 text-xs">
          <WorkspaceFilePicker mode="folder" value={scanFolder} label="Inspect Folder" onSelect={(p) => setScanFolder(p[0] ?? '')} />
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
            {hiddenFiles.length === 0 ? (
              <div className="p-5 text-center text-slate-500">No hidden dotfiles found in {scanFolder || 'Internal Storage'}.</div>
            ) : (
              hiddenFiles.map((h) => (
                <div key={h.path} className="px-4 py-2.5 flex justify-between items-center">
                  <div className="flex items-center gap-2 min-w-0">
                    <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-mono truncate">{h.path}</span>
                  </div>
                  <span className="text-slate-500 shrink-0">{h.isDirectory ? 'Folder' : formatBytes(h.size)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'certificate' && (
        <div className="space-y-3 text-xs">
          <WorkspaceFilePicker
            mode="file"
            value={certPath}
            extensionsFilter={['.pem', '.crt', '.cer', '.der']}
            label="Pick X.509 Certificate (.pem / .crt / .der)"
            onSelect={async (p) => {
              if (!p[0]) return;
              setCertPath(p[0]);
              try {
                const res = await api.toolsInspectCertificate(p[0]);
                setCertReport(res.certificate);
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Unable to parse X.509 certificate', 'error');
              }
            }}
          />
          {certReport && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 space-y-1.5">
              <div className="font-bold flex items-center gap-1.5 text-sm">
                <Award className="w-4 h-4 text-teal-600" /> {certReport.name}
              </div>
              <div><span className="text-slate-500">Subject:</span> {certReport.subject}</div>
              <div><span className="text-slate-500">Issuer:</span> {certReport.issuer}</div>
              <div><span className="text-slate-500">Valid:</span> {certReport.validFrom} → {certReport.validTo} ({certReport.isCurrentlyValid ? 'Active' : 'Expired / Not Yet Valid'})</div>
              <div><span className="text-slate-500">Public Key:</span> {certReport.publicKeyType} · CA: {certReport.ca ? 'Yes' : 'No'} · Self-Signed: {certReport.isSelfSigned ? 'Yes' : 'No'}</div>
              <div className="font-mono text-[11px] break-all"><span className="text-slate-500">SHA-256:</span> {certReport.fingerprint256}</div>
            </div>
          )}
        </div>
      )}

      {tab === 'privacy' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 p-4 space-y-1.5">
            <div className="font-bold text-amber-900 dark:text-amber-200">
              Honest Flash Storage &amp; Secure Deletion Notice
            </div>
            <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
              Modern Android flash storage (UFS/eMMC) and SSDs use wear-leveling and copy-on-write layers, so multi-pass file overwriting cannot guarantee physical erasure of flash blocks. For confidential files, encrypt them before saving using AES-256-GCM or the Secure Vault.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 flex items-center justify-between gap-3">
              <div>
                <div className="font-bold">Clear Recent Activity History</div>
                <div className="text-slate-500">Resets your recent files timestamp in SQLite.</div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await api.clearRecentHistory();
                    onNotify('Cleared recent activity history', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Failed to clear history', 'error');
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-teal-600 text-white font-semibold shrink-0"
              >
                Clear
              </button>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-950 flex items-center justify-between gap-3">
              <div>
                <div className="font-bold">Clear Offline Remote Cache</div>
                <div className="text-slate-500">Removes locally cached remote WebDAV files.</div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await api.clearOfflineCache();
                    onNotify('Cleared offline remote cache', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Failed to clear cache', 'error');
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-rose-600 text-white font-semibold shrink-0"
              >
                Clear Cache
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
