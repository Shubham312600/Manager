import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  DatabaseBackup,
  FolderKey,
  FolderX,
  HardDrive,
  Layers,
  LogOut,
  Mail,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  Trash2,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { api } from '../lib/api';
import {
  checkNativeRootAvailability,
  releaseNativeSafTree,
  requestNativeSafTree,
} from '../lib/capacitorNative';
import { storagePermissionManager } from '../lib/standaloneStorage';
import type { StorageAccessSnapshot } from '../lib/storagePermissionManager';
import {
  AVAILABLE_HANDLERS,
  buildFileTypeKey,
  getCompatibleHandlers,
  normalizeExtension,
  resolveEffectiveMimeType,
} from '../lib/appAssociationEngine';
import { formatBytes, formatDateTime, formatRelativeTime } from '../lib/format';
import { AuthProviderBadge } from './EmailAuthForm';
import { GoogleSignInButton } from './GoogleSignInButton';
import type {
  AppAssociationMode,
  AppAssociationRecord,
  BackupRecord,
  OrderingMode,
  UserPreferences,
  ViewMode,
} from '../types/fileManager';

interface SettingsViewProps {
  preferences: UserPreferences;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  associations: AppAssociationRecord[];
  onRefreshAssociations: () => Promise<void>;
  onOpenGoogleDriveFolder?: (folderId: string, folderName: string) => void;
  onOpenEmailSignIn?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type SettingsTab =
  | 'general'
  | 'storage_access'
  | 'cloud_sync'
  | 'app_associations'
  | 'backup'
  | 'root_security';

export const SettingsView: React.FC<SettingsViewProps> = ({
  preferences,
  onUpdatePreferences,
  associations,
  onRefreshAssociations,
  onOpenGoogleDriveFolder,
  onOpenEmailSignIn,
  onNotify,
}) => {
  const {
    user: firebaseUser,
    authProvider,
    hasDriveToken,
    isLoggingIn,
    cloudProfile,
    cloudBookmarks,
    driveFavorites,
    cloudActivity,
    syncingCloud,
    lastSyncedAt,
    signInWithGoogle,
    signOutUser,
    syncPreferencesToCloud,
    removeCloudBookmark,
  } = useFirebase();
  const [tab, setTab] = useState<SettingsTab>('general');

  // App Association form state
  const [newExt, setNewExt] = useState('pdf');
  const [newMode, setNewMode] = useState<AppAssociationMode>('built_in');
  const [newHandlerId, setNewHandlerId] = useState('builtin_pdf_viewer');
  const [confirmResetAssoc, setConfirmResetAssoc] = useState(false);

  // Backup state
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [bSettings, setBSettings] = useState(true);
  const [bBookmarks, setBBookmarks] = useState(true);
  const [bManualOrder, setBManualOrder] = useState(true);
  const [bAssociations, setBAssociations] = useState(true);
  const [bSyncConfig, setBSyncConfig] = useState(true);
  const [creatingBackup, setCreatingBackup] = useState(false);

  // Root & Excluded folders state
  const [rootStatus, setRootStatus] = useState<{
    available: boolean;
    enabledByUser: boolean;
    reason: string;
  } | null>(null);
  const [confirmRootEnable, setConfirmRootEnable] = useState(false);
  const [excludedFolders, setExcludedFolders] = useState<string[]>([]);
  const [newExcluded, setNewExcluded] = useState('');
  const [storageAccess, setStorageAccess] = useState<StorageAccessSnapshot>(() =>
    storagePermissionManager.getSnapshot()
  );
  const [refreshingStorage, setRefreshingStorage] = useState(false);

  useEffect(() => {
    const unsub = storagePermissionManager.subscribe((snap) => setStorageAccess(snap));
    void storagePermissionManager.refresh('manual');
    return unsub;
  }, []);

  const loadAux = useCallback(async () => {
    try {
      const [bRes, rRes, exRes] = await Promise.all([
        api.getBackups(),
        api.getRootStatus(),
        api.getExcludedFolders(),
      ]);
      setBackups(bRes.backups);
      const nativeRoot = checkNativeRootAvailability();
      setRootStatus(
        nativeRoot
          ? {
              available: nativeRoot.available,
              enabledByUser: preferences.rootModeEnabled,
              reason: nativeRoot.reason,
            }
          : rRes
      );
      setExcludedFolders(exRes.folders);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load settings metadata.', 'error');
    }
  }, [preferences.rootModeEnabled, onNotify]);

  useEffect(() => {
    loadAux();
  }, [loadAux]);

  const compatibleForExt = getCompatibleHandlers(
    newExt,
    resolveEffectiveMimeType(newExt, undefined),
    AVAILABLE_HANDLERS
  );

  useEffect(() => {
    if (compatibleForExt.length > 0 && !compatibleForExt.some((h) => h.id === newHandlerId)) {
      setNewHandlerId(compatibleForExt[0].id);
    }
  }, [newExt, compatibleForExt, newHandlerId]);

  const handleSaveAssociation = async (e: React.FormEvent) => {
    e.preventDefault();
    const normExt = normalizeExtension(newExt);
    if (!normExt) {
      onNotify('Enter a valid file extension (e.g. pdf, docx, txt, mp4).', 'error');
      return;
    }
    const mimeType = resolveEffectiveMimeType(normExt);
    const key = buildFileTypeKey(normExt, mimeType);
    const handler = AVAILABLE_HANDLERS.find((h) => h.id === newHandlerId) || null;

    try {
      await api.saveAppAssociation({
        fileTypeKey: key,
        extension: normExt,
        mimeType,
        handlerId: newMode === 'ask_every_time' ? null : handler?.id ?? null,
        handlerLabel: newMode === 'ask_every_time' ? null : handler?.label ?? null,
        mode: newMode,
      });
      await onRefreshAssociations();
      onNotify(`Saved in-app association for .${normExt.toUpperCase()}`, 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      const res = await api.createBackup({
        includeSettings: bSettings,
        includeBookmarksFavorites: bBookmarks,
        includeManualOrder: bManualOrder,
        includeAppAssociations: bAssociations,
        includeSyncConfig: bSyncConfig,
      });
      onNotify(
        `Created verified backup ${res.backup.filename} (${formatBytes(res.backup.sizeBytes)})`,
        'success'
      );
      await loadAux();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreBackup = async (id: string) => {
    try {
      const res = await api.restoreBackup(id);
      await onRefreshAssociations();
      onNotify(
        `Integrity verified (SHA-256) · Restored: ${res.restoredScopes.join(', ')}`,
        'success'
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="p-5 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Google account, appearance, file-type app associations, backups, and security controls.
        </p>
      </div>

      {/* Account Card (Email & Password + Google) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {firebaseUser?.photoURL ? (
            <img
              src={firebaseUser.photoURL}
              alt={firebaseUser.displayName || 'Account avatar'}
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-2xl object-cover shrink-0"
            />
          ) : (
            <span className="w-11 h-11 rounded-2xl bg-blue-500/15 text-blue-600 dark:text-blue-400 inline-flex items-center justify-center shrink-0">
              {firebaseUser && authProvider.isEmailPassword && !authProvider.isGoogle ? (
                <Mail className="w-5 h-5" />
              ) : (
                <Cloud className="w-5 h-5" />
              )}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {firebaseUser
                  ? firebaseUser.displayName ||
                    (authProvider.isEmailPassword ? 'Email Account' : 'Google Account')
                  : 'Cloud Account'}
              </div>
              {firebaseUser && <AuthProviderBadge provider={authProvider} />}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {firebaseUser
                ? `${firebaseUser.email || ''} · ${hasDriveToken ? 'Google Drive connected' : 'Signed in'}`
                : 'Sign in with Email & Password or Google for cloud sync & Google Drive'}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {firebaseUser ? (
            <button
              type="button"
              onClick={async () => {
                try {
                  await signOutUser();
                  onNotify('Signed out of account', 'info');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Sign out failed.', 'error');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          ) : (
            <>
              {onOpenEmailSignIn && (
                <button
                  type="button"
                  onClick={onOpenEmailSignIn}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Sign in with Email
                </button>
              )}
              <GoogleSignInButton
                compact
                loading={isLoggingIn}
                label="Sign in with Google"
                onClick={async () => {
                  try {
                    const res = await signInWithGoogle();
                    if (res) {
                      onNotify(`Signed in as ${res.user.email || res.user.displayName}`, 'success');
                    }
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
                  }
                }}
              />
            </>
          )}
        </div>
      </section>

      {/* Settings Tabs */}
      <div
        role="tablist"
        aria-label="Settings categories"
        className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 w-fit"
      >
        {(
          [
            { id: 'general', label: 'General & Theme', icon: SlidersHorizontal },
            { id: 'storage_access', label: 'Storage Access', icon: HardDrive },
            { id: 'cloud_sync', label: 'Firebase Sync', icon: Cloud },
            { id: 'app_associations', label: 'App Associations', icon: Layers },
            { id: 'backup', label: 'Backup & Restore', icon: DatabaseBackup },
            { id: 'root_security', label: 'Root & Exclusions', icon: ShieldAlert },
          ] as Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white dark:bg-[#161d2d] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: GENERAL & THEME */}
      {tab === 'general' && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] divide-y divide-slate-100 dark:divide-slate-800">
          <div className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Color Theme
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Switch seamlessly between Light, Dark, or System appearance (v2.10.0).
              </div>
            </div>
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 gap-1">
              <button
                type="button"
                onClick={() => onUpdatePreferences({ theme: 'light' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  preferences.theme === 'light'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                Light
              </button>
              <button
                type="button"
                onClick={() => onUpdatePreferences({ theme: 'dark' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  preferences.theme === 'dark'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                Dark
              </button>
              <button
                type="button"
                onClick={() => onUpdatePreferences({ theme: 'system' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  preferences.theme === 'system'
                    ? 'bg-white dark:bg-[#1b2740] text-blue-600 dark:text-sky-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                System
              </button>
            </div>
          </div>

          <div className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Default Folder Ordering Mode
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Applied to folders without an explicit saved override.
              </div>
            </div>
            <select
              aria-label="Default folder ordering mode"
              value={preferences.defaultOrderingMode}
              onChange={(e) =>
                onUpdatePreferences({ defaultOrderingMode: e.target.value as OrderingMode })
              }
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="manual">Manual Order (Drag & Drop)</option>
              <option value="auto">Automatic Sorting</option>
              <option value="custom_groups">Custom Groups</option>
            </select>
          </div>

          <div className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Default Browser Layout
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                List or Grid view when opening new folders.
              </div>
            </div>
            <select
              aria-label="Default browser layout"
              value={preferences.defaultViewMode}
              onChange={(e) =>
                onUpdatePreferences({ defaultViewMode: e.target.value as ViewMode })
              }
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="list">List View</option>
              <option value="grid">Grid View</option>
            </select>
          </div>

          <div className="p-5 flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Show Hidden Dotfiles by Default
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Display files and folders starting with a dot (e.g. .env.sample).
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Show hidden files by default"
              checked={preferences.showHiddenFiles}
              onChange={(e) => onUpdatePreferences({ showHiddenFiles: e.target.checked })}
              className="w-5 h-5 rounded text-blue-600"
            />
          </div>

          <div className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recycle Bin Retention Policy
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Days before prompting cleanup of aged Recycle Bin items.
              </div>
            </div>
            <select
              aria-label="Recycle Bin retention days"
              value={preferences.recycleBinRetentionDays}
              onChange={(e) =>
                onUpdatePreferences({ recycleBinRetentionDays: Number(e.target.value) })
              }
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={0}>Keep until manually emptied</option>
            </select>
          </div>
        </section>
      )}

      {/* TAB: STORAGE ACCESS & PERMISSIONS */}
      {tab === 'storage_access' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Active Storage Location &amp; Permissions
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Inspect your active storage scope, read/write access, and persisted Android SAF grants.
                  Switching storage permissions never automatically moves or deletes your files.
                </p>
              </div>
              <button
                type="button"
                disabled={refreshingStorage}
                onClick={async () => {
                  setRefreshingStorage(true);
                  try {
                    const snap = await storagePermissionManager.refresh('manual');
                    setStorageAccess(snap);
                    onNotify(`Storage access refreshed: ${snap.activeLocationLabel}`, 'success');
                  } finally {
                    setRefreshingStorage(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingStorage ? 'animate-spin' : ''}`} />
                Refresh Permissions
              </button>
            </div>

            {storageAccess.recoveryMessage && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/35 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>{storageAccess.recoveryMessage}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                  Active Storage Root
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                  {storageAccess.activeLocationLabel}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {storageAccess.activeLocationDescription}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                  Read / Write Capability
                </div>
                <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                  {storageAccess.readWriteCapability === 'read_write'
                    ? 'Read & Write'
                    : storageAccess.readWriteCapability === 'read_only'
                    ? 'Read-Only'
                    : 'Restricted'}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Last checked {formatRelativeTime(storageAccess.lastCheckedAt)} ({storageAccess.lastRefreshReason.replace(/_/g, ' ')})
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                  Permission Status
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                  {storageAccess.permissionState === 'granted_all_files'
                    ? 'All Files Access Granted'
                    : storageAccess.permissionState === 'scoped_documents'
                    ? 'Scoped Documents Access'
                    : storageAccess.permissionState === 'revoked'
                    ? 'Revoked — Re-grant Required'
                    : storageAccess.permissionState === 'app_private_only'
                    ? 'App-Private Only (Scoped)'
                    : 'Local Workspace Active'}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  SD Card: {storageAccess.sdCardAvailable ? 'Mounted' : 'Not detected'} · USB OTG:{' '}
                  {storageAccess.usbOtgAvailable ? 'Mounted' : 'Not detected'}
                </p>
              </div>
            </div>

            {storageAccess.isNativeAndroid && (
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {!storageAccess.hasAllFilesAccess && (
                  <button
                    type="button"
                    onClick={() => {
                      const res = storagePermissionManager.requestAllFilesAccess(true);
                      if (!res.prompted) {
                        onNotify(res.reason || 'Unable to open Android All Files Access settings.', 'error');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <FolderKey className="w-3.5 h-3.5" />
                    Grant / Re-grant All Files Access
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const launched = requestNativeSafTree();
                    if (!launched) {
                      onNotify('Android SAF folder picker is unavailable on this platform.', 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Grant Folder via Android SAF
                </button>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Persisted SAF Folder Grants ({storageAccess.safTrees.length})
              </span>
            </div>
            {storageAccess.safTrees.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
                {storageAccess.isNativeAndroid
                  ? 'No Storage Access Framework (SAF) folder trees persisted yet. Use "Grant Folder via Android SAF" above to grant scoped access to external SD cards, USB drives, or specific folders.'
                  : 'Persisted Android SAF grants appear here when running inside the native Android APK.'}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {storageAccess.safTrees.map((tree) => (
                  <li key={tree.uri} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {tree.label}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {tree.canRead ? 'Read' : 'No Read'} · {tree.canWrite ? 'Write' : 'Read-Only'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = releaseNativeSafTree(tree.uri);
                        if (ok) {
                          const snap = await storagePermissionManager.refresh('saf_revoke');
                          setStorageAccess(snap);
                          onNotify(`Released SAF grant for "${tree.label}"`, 'info');
                        } else {
                          onNotify('Unable to release SAF folder grant.', 'error');
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      Release Grant
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: FIREBASE CLOUD SYNC */}
      {tab === 'cloud_sync' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Firebase Account &amp; Cloud Sync
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Sync your ZManager preferences, Google Drive bookmarks, pinned file notes, and
                  activity privately in Firebase Firestore.
                </p>
              </div>
              {firebaseUser ? (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await signOutUser();
                      onNotify('Signed out of Firebase', 'info');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Sign out failed.', 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              ) : (
                <GoogleSignInButton
                  compact
                  loading={isLoggingIn}
                  onClick={async () => {
                    try {
                      const res = await signInWithGoogle();
                      if (res) {
                        onNotify(`Signed in as ${res.user.email || res.user.displayName}`, 'success');
                      }
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
                    }
                  }}
                />
              )}
            </div>

            {firebaseUser ? (
              <div className="space-y-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {firebaseUser.displayName || 'Google Account'} ({firebaseUser.email})
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                      Google Drive session: {hasDriveToken ? 'Active' : 'Reconnect required'} ·{' '}
                      {driveFavorites.length} pinned Drive item(s) · {cloudBookmarks.length}{' '}
                      bookmark(s)
                      {lastSyncedAt ? ` · Last checked ${formatRelativeTime(lastSyncedAt)}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={syncingCloud}
                      onClick={async () => {
                        try {
                          await syncPreferencesToCloud(preferences);
                          onNotify('Saved preferences to Firebase Firestore', 'success');
                        } catch (err) {
                          onNotify((err as Error).message, 'error');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                    >
                      <CloudUpload className="w-3.5 h-3.5" />
                      Save Preferences to Cloud
                    </button>
                    {cloudProfile && (
                      <button
                        type="button"
                        disabled={syncingCloud}
                        onClick={async () => {
                          try {
                            await onUpdatePreferences({
                              theme: cloudProfile.theme,
                              showHiddenFiles: cloudProfile.showHiddenFiles,
                              defaultOrderingMode: cloudProfile.defaultOrderingMode,
                              defaultViewMode: cloudProfile.defaultViewMode,
                              gridColumns: cloudProfile.gridColumns,
                              recycleBinRetentionDays: cloudProfile.recycleBinRetentionDays,
                              confirmBeforeDelete: cloudProfile.confirmBeforeDelete,
                            });
                            onNotify('Applied preferences from Firebase Firestore', 'success');
                          } catch (err) {
                            onNotify((err as Error).message || 'Failed to apply cloud preferences.', 'error');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        Load from Cloud
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                Sign in with Google above to enable cross-device Firestore sync for preferences,
                Google Drive bookmarks, pinned notes, and cloud activity.
              </p>
            )}
          </section>

          {firebaseUser && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Cloud Bookmarks ({cloudBookmarks.length})
                </div>
                {cloudBookmarks.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500">No cloud bookmarks saved yet.</div>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {cloudBookmarks.map((bm) => (
                      <li key={bm.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          disabled={bm.isLegacyUnsupported}
                          onClick={() => {
                            if (bm.isLegacyUnsupported) {
                              onNotify(
                                `Legacy bookmark provider "${bm.legacyProviderId || 'unknown'}" is no longer supported. You can delete this bookmark safely.`,
                                'info'
                              );
                              return;
                            }
                            if (bm.providerId === 'cloud_gdrive' && bm.driveFolderId && onOpenGoogleDriveFolder) {
                              onOpenGoogleDriveFolder(bm.driveFolderId, bm.label);
                            }
                          }}
                          className="text-left min-w-0 flex-1 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-60"
                        >
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                            <span>{bm.label}</span>
                            {bm.isLegacyUnsupported && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                                Legacy Unsupported
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 font-mono truncate">{bm.targetPath}</div>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await removeCloudBookmark(bm.id);
                              onNotify(`Removed cloud bookmark "${bm.label}"`, 'info');
                            } catch (err) {
                              onNotify((err as Error).message || 'Failed to remove bookmark.', 'error');
                            }
                          }}
                          aria-label={`Remove cloud bookmark ${bm.label}`}
                          className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Firebase Activity ({cloudActivity.length})
                </div>
                {cloudActivity.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500">No cloud activity logged yet.</div>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {cloudActivity.slice(0, 8).map((act) => (
                      <li key={act.id} className="px-5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-800 dark:text-slate-200 truncate">
                          <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400 mr-1.5">
                            {act.action.replace(/_/g, ' ')}
                          </span>
                          {act.targetName}
                        </span>
                        <span className="text-slate-400 shrink-0 tabular-nums">
                          {formatRelativeTime(act.createdAtMs)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: APP ASSOCIATIONS (Spec §46) */}
      {tab === 'app_associations' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Add or Update File-Type Preference
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Assign independent preferences per file type inside ZManager. Does not
                alter OS system-wide defaults.
              </p>
            </div>

            <form
              onSubmit={handleSaveAssociation}
              className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
            >
              <div className="sm:col-span-3">
                <label htmlFor="assoc-ext" className="block text-xs font-medium text-slate-500 mb-1">
                  Extension
                </label>
                <input
                  id="assoc-ext"
                  type="text"
                  value={newExt}
                  onChange={(e) => setNewExt(e.target.value)}
                  placeholder="pdf, txt, png..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="assoc-mode" className="block text-xs font-medium text-slate-500 mb-1">
                  Behavior Mode
                </label>
                <select
                  id="assoc-mode"
                  value={newMode}
                  onChange={(e) => setNewMode(e.target.value as AppAssociationMode)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="built_in">Use built-in viewer/editor</option>
                  <option value="always">Always use selected handler</option>
                  <option value="ask_every_time">Ask every time</option>
                </select>
              </div>
              <div className="sm:col-span-4">
                <label htmlFor="assoc-handler" className="block text-xs font-medium text-slate-500 mb-1">
                  Compatible Handler
                </label>
                <select
                  id="assoc-handler"
                  disabled={newMode === 'ask_every_time'}
                  value={newHandlerId}
                  onChange={(e) => setNewHandlerId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-40"
                >
                  {compatibleForExt.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                >
                  <Plus className="w-4 h-4" />
                  Save
                </button>
              </div>
            </form>
          </div>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Saved In-App Associations ({associations.length})
              </h2>
              {associations.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmResetAssoc(true)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset All
                </button>
              )}
            </div>
            {associations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No custom file-type preferences saved yet. Supported files open in built-in viewers
                by default, or you can configure any extension above or via &ldquo;Open with&rdquo;.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {associations.map((assoc) => (
                  <li
                    key={assoc.id}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-12 py-1 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-mono font-bold text-center uppercase shrink-0">
                        .{assoc.extension || 'MIME'}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {assoc.mode === 'ask_every_time'
                            ? 'Ask every time'
                            : assoc.handlerLabel || assoc.handlerId || 'Built-in viewer'}
                        </div>
                        <div className="text-xs text-slate-500 font-mono truncate">
                          {assoc.mimeType} · Mode: {assoc.mode.replace(/_/g, ' ')}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.deleteAppAssociation(assoc.id);
                          await onRefreshAssociations();
                          onNotify(`Reset association for .${assoc.extension}`, 'info');
                        } catch (err) {
                          onNotify((err as Error).message || 'Failed to reset association.', 'error');
                        }
                      }}
                      className="text-xs text-rose-600 dark:text-rose-400 hover:underline"
                    >
                      Reset
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {confirmResetAssoc && (
            <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
              <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Reset All App Associations?
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  This removes all {associations.length} saved file-type preferences inside ZManager.
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmResetAssoc(false)}
                    className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.resetAllAppAssociations();
                        await onRefreshAssociations();
                        setConfirmResetAssoc(false);
                        onNotify('Reset all app associations', 'info');
                      } catch (err) {
                        onNotify((err as Error).message || 'Failed to reset associations.', 'error');
                      }
                    }}
                    className="px-4 py-2 rounded-xl text-sm font-medium bg-rose-600 text-white hover:bg-rose-700"
                  >
                    Reset All
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: BACKUP & RESTORE (Spec §30) */}
      {tab === 'backup' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Create Versioned Backup
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Creates a versioned ZIP archive with a SHA-256 verified manifest. Reusable OAuth
                tokens, passwords, and encrypted vault secrets are strictly excluded.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
              {[
                { label: 'Application Settings & Preferences', val: bSettings, set: setBSettings },
                { label: 'Bookmarks & Favorites', val: bBookmarks, set: setBBookmarks },
                { label: 'Manual Ordering & Custom Groups', val: bManualOrder, set: setBManualOrder },
                { label: 'App Associations (Open With)', val: bAssociations, set: setBAssociations },
                { label: 'Sync Pair Configuration (No Secrets)', val: bSyncConfig, set: setBSyncConfig },
              ].map((opt) => (
                <label
                  key={opt.label}
                  className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={opt.val}
                    onChange={(e) => opt.set(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600"
                  />
                  <span className="text-slate-800 dark:text-slate-200 text-xs font-medium">
                    {opt.label}
                  </span>
                </label>
              ))}
            </div>
            <button
              type="button"
              disabled={creatingBackup}
              onClick={handleCreateBackup}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              <DatabaseBackup className="w-4 h-4" />
              {creatingBackup ? 'Creating Backup...' : 'Create Verified Backup'}
            </button>
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 font-semibold text-sm text-slate-900 dark:text-slate-100">
              Backup History ({backups.length})
            </div>
            {backups.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No backups created yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {backups.map((b) => (
                  <li
                    key={b.id}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <span>{b.filename}</span>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" aria-label="Verified" />
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                        Manifest v{b.manifestVersion} · {formatBytes(b.sizeBytes)} ·{' '}
                        {formatDateTime(b.createdAt)} · Scopes: {b.includedScopes.join(', ')}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate max-w-lg">
                        SHA-256: {b.sha256}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleRestoreBackup(b.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                      >
                        Verify & Restore
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api.deleteBackup(b.id);
                            onNotify(`Deleted backup ${b.filename}`, 'info');
                            void loadAux();
                          } catch (err) {
                            onNotify((err as Error).message || 'Failed to delete backup.', 'error');
                          }
                        }}
                        aria-label={`Delete backup ${b.filename}`}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: OPTIONAL ROOT ACCESS & EXCLUDED FOLDERS (Spec §20 & §15) */}
      {tab === 'root_security' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Optional Root Access Module
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Isolated privileged layer. Ordinary file management never requires root access.
                </p>
              </div>
              <input
                type="checkbox"
                aria-label="Enable optional root mode preference"
                checked={preferences.rootModeEnabled}
                onChange={(e) => {
                  if (e.target.checked) {
                    setConfirmRootEnable(true);
                  } else {
                    void onUpdatePreferences({ rootModeEnabled: false });
                  }
                }}
                className="w-5 h-5 rounded text-blue-600 cursor-pointer"
              />
            </div>

            {rootStatus && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Runtime Status: {rootStatus.available ? 'Root Available' : 'Unavailable (Normal Mode)'}
                </div>
                <p>{rootStatus.reason}</p>
              </div>
            )}

            {confirmRootEnable && (
              <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Confirm Optional Root Mode"
                  className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
                >
                  <div className="flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                        Enable Optional Root Mode?
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                        Root mode is only active on rooted Android devices when explicitly granted
                        by your superuser manager. Modifying protected system files can cause data
                        loss or prevent the device from booting. Ordinary file management never
                        requires root access.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmRootEnable(false)}
                      className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmRootEnable(false);
                        await onUpdatePreferences({ rootModeEnabled: true });
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
                    >
                      I Understand, Enable Preference
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Excluded Folders (Duplicate Scanner)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Relative folders ignored during SHA-256 duplicate scans.
              </p>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newExcluded.trim()) return;
                try {
                  const res = await api.addExcludedFolder(newExcluded.trim());
                  setExcludedFolders(res.folders);
                  setNewExcluded('');
                  onNotify('Added excluded folder', 'success');
                } catch (err) {
                  onNotify((err as Error).message || 'Failed to add excluded folder.', 'error');
                }
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={newExcluded}
                onChange={(e) => setNewExcluded(e.target.value)}
                placeholder="e.g. Backups"
                aria-label="Folder path to exclude"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
              >
                Exclude
              </button>
            </form>
            {excludedFolders.length === 0 ? (
              <p className="text-xs text-slate-500">No excluded folders configured.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {excludedFolders.map((f) => (
                  <li key={f} className="py-2 flex items-center justify-between text-xs font-mono">
                    <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                      <FolderX className="w-4 h-4 text-slate-400" />/{f}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await api.removeExcludedFolder(f);
                          setExcludedFolders(res.folders);
                        } catch (err) {
                          onNotify((err as Error).message || 'Failed to remove excluded folder.', 'error');
                        }
                      }}
                      className="text-rose-500 hover:underline font-sans"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
