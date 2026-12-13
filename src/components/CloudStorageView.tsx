import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  FolderOpen,
  Globe,
  HardDrive,
  Lock,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Star,
  Trash2,
  Users,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { api } from '../lib/api';
import {
  cancelNativeBackgroundSync,
  getNativeBackgroundSyncJobs,
  hasNativeWorkManagerBridge,
  isNativeAndroid,
  runNativeBackgroundSyncNow,
  scheduleNativeBackgroundSync,
  type NativeBackgroundSyncJobStatus,
} from '../lib/capacitorNative';
import { validateWorkManagerSyncConfig } from '../lib/androidNativeHelpers';
import { formatRelativeTime } from '../lib/format';
import type { CloudAccount, StorageProviderId } from '../types/fileManager';

interface CloudProviderCatalogEntry {
  providerId: StorageProviderId;
  name: string;
  authType: string;
  encryptedByDefault: boolean;
  warning?: string;
  runtimeSupport: string;
  description: string;
}
import { AuthProviderBadge, EmailAuthForm } from './EmailAuthForm';
import { GoogleSignInButton } from './GoogleSignInButton';

interface CloudStorageViewProps {
  onBrowseAccount?: (providerId: StorageProviderId, accountId: string, label: string) => void;
  onOpenGoogleDrive: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onAccountsChanged?: () => void;
}

const GoogleDriveGlyph: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 87.3 78" className={className} aria-hidden="true">
    <path
      d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z"
      fill="#0066da"
    />
    <path
      d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z"
      fill="#00ac47"
    />
    <path
      d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z"
      fill="#ea4335"
    />
    <path
      d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z"
      fill="#00832d"
    />
    <path
      d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"
      fill="#2684fc"
    />
    <path
      d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
      fill="#ffba00"
    />
  </svg>
);

export const CloudStorageView: React.FC<CloudStorageViewProps> = ({
  onBrowseAccount,
  onOpenGoogleDrive,
  onNotify,
  onAccountsChanged,
}) => {
  const {
    user: firebaseUser,
    authProvider,
    hasDriveToken,
    isLoggingIn,
    authError,
    cloudBookmarks,
    driveFavorites,
    cloudActivity,
    syncingCloud,
    lastSyncedAt,
    signInWithGoogle,
    sendVerificationEmail,
    refreshAuthUser,
    signOutUser,
    refreshCloudData,
  } = useFirebase();

  const [sendingVerify, setSendingVerify] = useState(false);
  const [webdavAccounts, setWebdavAccounts] = useState<CloudAccount[]>([]);
  const [providerCatalog, setProviderCatalog] = useState<CloudProviderCatalogEntry[]>([]);
  const [showWebDavForm, setShowWebDavForm] = useState(false);
  const [wdName, setWdName] = useState('');
  const [wdEndpoint, setWdEndpoint] = useState('');
  const [wdUsername, setWdUsername] = useState('');
  const [wdPassword, setWdPassword] = useState('');
  const [wdAllowLan, setWdAllowLan] = useState(false);
  const [wdSaving, setWdSaving] = useState(false);
  const [backendLoadError, setBackendLoadError] = useState<string | null>(null);
  const [workJobs, setWorkJobs] = useState<NativeBackgroundSyncJobStatus[]>([]);
  const [workIntervalMin, setWorkIntervalMin] = useState(60);
  const [workWifiOnly, setWorkWifiOnly] = useState(true);
  const [workBatterySafe, setWorkBatterySafe] = useState(true);
  const nativeWorkAvailable = isNativeAndroid() && hasNativeWorkManagerBridge();

  const refreshWorkManagerJobs = useCallback(() => {
    if (!nativeWorkAvailable) {
      setWorkJobs([]);
      return;
    }
    const res = getNativeBackgroundSyncJobs();
    if (res.ok) {
      setWorkJobs(res.jobs);
    }
  }, [nativeWorkAvailable]);

  useEffect(() => {
    refreshWorkManagerJobs();
  }, [refreshWorkManagerJobs]);

  const handleScheduleWorkManagerJob = (account: CloudAccount | null) => {
    const rawConfig = account
      ? {
          jobId: `webdav_${account.id}`,
          providerId: 'cloud_webdav',
          remoteEndpointUrl: account.endpointUrl || '',
          intervalMinutes: workIntervalMin,
          requiresUnmeteredNetwork: workWifiOnly,
          requiresBatteryNotLow: workBatterySafe,
          direction: 'two_way' as const,
        }
      : {
          jobId: 'local_storage_index',
          providerId: 'local_index',
          intervalMinutes: workIntervalMin,
          requiresUnmeteredNetwork: false,
          requiresBatteryNotLow: workBatterySafe,
          direction: 'two_way' as const,
        };

    const validated = validateWorkManagerSyncConfig(rawConfig);
    if (!validated.ok) {
      onNotify(validated.error, 'error');
      return;
    }
    const result = scheduleNativeBackgroundSync(validated.normalized);
    if (!result.ok) {
      onNotify(result.error || 'Failed to schedule Android WorkManager job.', 'error');
      return;
    }
    onNotify(
      `Scheduled Android WorkManager job "${result.jobId}" every ${result.intervalMinutes ?? workIntervalMin} min.`,
      'success'
    );
    refreshWorkManagerJobs();
  };

  const handleRunWorkManagerNow = (job: NativeBackgroundSyncJobStatus) => {
    const result = runNativeBackgroundSyncNow({
      jobId: job.jobId,
      providerId: job.providerId,
      remoteEndpointUrl: job.remoteEndpointUrl,
      localPath: job.localPath,
      localTreeUri: job.localTreeUri,
      requiresUnmeteredNetwork: false,
      requiresBatteryNotLow: false,
    });
    if (!result.ok) {
      onNotify(result.error || 'Failed to enqueue immediate sync.', 'error');
      return;
    }
    onNotify(`Queued immediate WorkManager run for "${job.jobId}".`, 'info');
    refreshWorkManagerJobs();
  };

  const handleCancelWorkManagerJob = (jobId: string) => {
    const res = cancelNativeBackgroundSync(jobId);
    if (!res.ok) {
      onNotify(res.error || 'Failed to cancel sync job.', 'error');
      return;
    }
    onNotify(`Cancelled WorkManager job "${jobId}".`, 'info');
    refreshWorkManagerJobs();
  };

  const loadCloudBackends = useCallback(async () => {
    try {
      const [acctRes, catRes] = await Promise.all([api.getCloudAccounts(), api.getCloudCatalog()]);
      setBackendLoadError(null);
      setWebdavAccounts(
        Array.isArray(acctRes?.accounts)
          ? acctRes.accounts.filter((a) => a.providerId === 'cloud_webdav')
          : []
      );
      setProviderCatalog(Array.isArray(catRes?.providers) ? catRes.providers : []);
    } catch (err) {
      setBackendLoadError(
        err instanceof Error
          ? err.message
          : 'Cannot reach the local backend server. Start it with "npm run dev" and retry.'
      );
    }
  }, []);

  useEffect(() => {
    void loadCloudBackends();
  }, [loadCloudBackends]);

  const handleAddWebDav = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wdName.trim() || !wdEndpoint.trim()) return;
    setWdSaving(true);
    try {
      await api.addCloudAccount({
        providerId: 'cloud_webdav',
        displayName: wdName.trim(),
        accountIdentity: wdUsername.trim() || wdEndpoint.trim(),
        endpointUrl: wdEndpoint.trim(),
        username: wdUsername.trim() || undefined,
        password: wdPassword || undefined,
        allowLocalNetwork: wdAllowLan,
      });
      setWdName('');
      setWdEndpoint('');
      setWdUsername('');
      setWdPassword('');
      setWdAllowLan(false);
      setShowWebDavForm(false);
      onNotify('Connected WebDAV server', 'success');
      await loadCloudBackends();
      onAccountsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to connect WebDAV server.', 'error');
    } finally {
      setWdSaving(false);
    }
  };

  const handleDeleteWebDav = async (account: CloudAccount) => {
    try {
      await api.deleteCloudAccount(account.id);
      onNotify(`Disconnected "${account.displayName}"`, 'info');
      await loadCloudBackends();
      onAccountsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to disconnect server.', 'error');
    }
  };

  const handleGoogleSignIn = async () => {
    const res = await signInWithGoogle();
    if (res) {
      onNotify(`Signed in as ${res.user.email || res.user.displayName}`, 'success');
      onAccountsChanged?.();
      onOpenGoogleDrive();
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    onAccountsChanged?.();
    onNotify('Signed out of account', 'info');
  };

  const driveQuickLinks = [
    {
      id: 'my_drive',
      title: 'My Drive',
      subtitle: 'Browse & upload files',
      icon: HardDrive,
      color: 'text-blue-600 dark:text-blue-400',
      bg: 'bg-blue-500/15',
    },
    {
      id: 'shared',
      title: 'Shared with me',
      subtitle: 'Team & shared items',
      icon: Users,
      color: 'text-violet-600 dark:text-violet-400',
      bg: 'bg-violet-500/15',
    },
    {
      id: 'starred',
      title: 'Starred',
      subtitle: 'Pinned Drive files',
      icon: Star,
      color: 'text-amber-600 dark:text-amber-400',
      bg: 'bg-amber-500/15',
    },
    {
      id: 'recent',
      title: 'Recent Drive',
      subtitle: 'Latest cloud activity',
      icon: Clock,
      color: 'text-emerald-600 dark:text-emerald-400',
      bg: 'bg-emerald-500/15',
    },
  ];

  return (
    <div className="p-4 sm:p-5 lg:p-8 max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3.5">
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 via-indigo-500 to-violet-600 text-white inline-flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0">
          <Cloud className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white tracking-tight">
            Cloud Storage &amp; Account
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Sign in with Email &amp; Password or Google for Cloud Sync &amp; Google Drive
          </p>
        </div>
      </div>

      {/* Connected Account Banner OR Dual Sign-In (Email & Password + Google) */}
      {firebaseUser ? (
        <section className="rounded-3xl bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-700 p-5 sm:p-6 text-white shadow-lg shadow-indigo-600/20 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              {firebaseUser.photoURL ? (
                <img
                  src={firebaseUser.photoURL}
                  alt={firebaseUser.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-13 h-13 rounded-2xl object-cover ring-2 ring-white/30 shrink-0"
                />
              ) : (
                <span className="w-13 h-13 rounded-2xl bg-white/15 backdrop-blur-xs inline-flex items-center justify-center shrink-0">
                  {authProvider.isEmailPassword && !authProvider.isGoogle ? (
                    <Mail className="w-6 h-6 text-white" />
                  ) : (
                    <GoogleDriveGlyph className="w-7 h-7" />
                  )}
                </span>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-display font-bold text-white truncate">
                    {firebaseUser.displayName ||
                      (authProvider.isEmailPassword ? 'Email Account' : 'Google Account')}
                  </h2>
                  <AuthProviderBadge provider={authProvider} onDarkSurface />
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/15 text-white">
                    <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                    {hasDriveToken ? 'Drive Active' : 'Signed In'}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-indigo-100 truncate mt-0.5">
                  {firebaseUser.email}
                </p>
                {lastSyncedAt && (
                  <p className="text-[11px] text-indigo-200/90 mt-1">
                    Last synced {formatRelativeTime(lastSyncedAt)}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hasDriveToken ? (
                <button
                  type="button"
                  onClick={onOpenGoogleDrive}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-indigo-700 text-xs sm:text-sm font-bold hover:bg-indigo-50 transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4" />
                  Open Google Drive
                </button>
              ) : (
                <GoogleSignInButton
                  compact
                  loading={isLoggingIn}
                  label="Connect Google Drive"
                  onClick={handleGoogleSignIn}
                />
              )}
              <button
                type="button"
                onClick={() => void refreshCloudData()}
                disabled={syncingCloud}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
                Sync
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-black/20 hover:bg-black/30 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>

          {authProvider.isEmailPassword && !firebaseUser.emailVerified && (
            <div className="rounded-2xl bg-amber-400/20 border border-amber-200/35 px-4 py-3 text-xs text-amber-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-amber-200 shrink-0 mt-0.5" />
                <span>
                  Your email is not verified yet. Verify <strong>{firebaseUser.email}</strong> to
                  enable saving cloud bookmarks and preferences.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={sendingVerify}
                  onClick={async () => {
                    setSendingVerify(true);
                    const ok = await sendVerificationEmail();
                    setSendingVerify(false);
                    if (ok) {
                      onNotify(`Verification email sent to ${firebaseUser.email}`, 'success');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white text-indigo-800 font-semibold text-xs hover:bg-indigo-50 cursor-pointer disabled:opacity-60"
                >
                  {sendingVerify ? 'Sending...' : 'Send Verification Email'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const updated = await refreshAuthUser();
                    if (updated?.emailVerified) {
                      onNotify('Email verified! Cloud sync writes are enabled.', 'success');
                      void refreshCloudData();
                    } else {
                      onNotify('Still unverified — check your inbox link, then refresh.', 'info');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold text-xs cursor-pointer"
                >
                  Refresh Status
                </button>
              </div>
            </div>
          )}

          {authError && (
            <div className="rounded-2xl bg-rose-950/50 border border-rose-300/30 px-4 py-3 text-xs text-rose-100 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}
        </section>
      ) : (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Email & Password Provider Card */}
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex items-start gap-3">
              <span className="w-11 h-11 rounded-2xl bg-sky-500/15 text-sky-600 dark:text-sky-400 inline-flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-white">
                    Sign in with Email
                  </h2>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
                    Email/Password Provider
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Sign in directly with your Firebase email and password — no Google OAuth redirect
                  required.
                </p>
              </div>
            </div>

            <EmailAuthForm
              variant="card"
              onSuccess={(msg) => {
                onNotify(msg, 'success');
                onAccountsChanged?.();
              }}
            />
          </div>

          {/* Google OAuth Provider Card */}
          <div className="rounded-3xl bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-700 p-5 sm:p-6 text-white shadow-lg shadow-indigo-600/20 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex items-start gap-3.5">
                <span className="w-12 h-12 rounded-2xl bg-white inline-flex items-center justify-center shadow-sm shrink-0">
                  <GoogleDriveGlyph className="w-7 h-7" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-display font-bold text-white">
                      Sign in with Google
                    </h2>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/15 text-white">
                      Google Provider
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-indigo-100 mt-1 leading-relaxed">
                    Connect your Google account in one tap to browse Google Drive files, upload
                    documents, and sync bookmarks across devices.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <GoogleSignInButton
                loading={isLoggingIn}
                label="Sign in with Google"
                className="w-full"
                onClick={handleGoogleSignIn}
              />
              <p className="text-[11px] text-indigo-100/90 leading-relaxed">
                Tip: If a Gmail account uses Firebase Email/Password instead of Google OAuth, use
                the <strong>Sign in with Email</strong> form.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Google Drive Quick Access */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
            Google Drive
          </h2>
          <button
            type="button"
            onClick={firebaseUser && hasDriveToken ? onOpenGoogleDrive : handleGoogleSignIn}
            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            {firebaseUser && hasDriveToken ? 'Open Drive' : 'Connect Google Drive'}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {driveQuickLinks.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={firebaseUser && hasDriveToken ? onOpenGoogleDrive : handleGoogleSignIn}
                className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-4 text-left flex flex-col gap-3 hover:border-blue-400 dark:hover:border-blue-500/50 hover:bg-slate-50 dark:hover:bg-[#162038] transition-all cursor-pointer"
              >
                <span
                  className={`w-10 h-10 rounded-xl inline-flex items-center justify-center ${item.bg} ${item.color}`}
                >
                  <Icon className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {item.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Live Firebase Cloud Sync Summary (Real Firestore Data Only) */}
      {firebaseUser && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-amber-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Synced Cloud Bookmarks ({cloudBookmarks.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {driveFavorites.length} pinned Drive files
              </span>
            </div>
            {cloudBookmarks.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No synced cloud bookmarks yet. Star or bookmark any folder to sync it across your
                devices.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {cloudBookmarks.slice(0, 5).map((bm) => (
                  <button
                    key={bm.id}
                    type="button"
                    onClick={onOpenGoogleDrive}
                    className="w-full py-2.5 flex items-center justify-between gap-2 text-left hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {bm.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {bm.targetPath || 'Cloud Folder'}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recent Cloud Activity ({cloudActivity.length})
                </h3>
              </div>
            </div>
            {cloudActivity.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your recent cloud uploads, renames, and preference sync events will appear here
                automatically.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {cloudActivity.slice(0, 5).map((item) => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.targetName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                        {item.action.replace(/_/g, ' ')}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                      {formatRelativeTime(item.createdAtMs)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* WebDAV Servers (Full HTTP/HTTPS CRUD with SSRF protection) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0">
              <Server className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
                WebDAV Servers ({webdavAccounts.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Browse, upload, download, rename, and delete files on real WebDAV / Nextcloud / ownCloud endpoints.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowWebDavForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {showWebDavForm ? 'Hide Form' : 'Connect WebDAV'}
          </button>
        </div>

        {showWebDavForm && (
          <form
            onSubmit={handleAddWebDav}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="wd-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Display Name
                </label>
                <input
                  id="wd-name"
                  type="text"
                  required
                  value={wdName}
                  onChange={(e) => setWdName(e.target.value)}
                  placeholder="e.g. Nextcloud Work"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="wd-url" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  WebDAV URL (HTTPS recommended)
                </label>
                <input
                  id="wd-url"
                  type="url"
                  required
                  value={wdEndpoint}
                  onChange={(e) => setWdEndpoint(e.target.value)}
                  placeholder="https://cloud.example.com/remote.php/dav/files/user/"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="wd-user" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Username
                </label>
                <input
                  id="wd-user"
                  type="text"
                  value={wdUsername}
                  onChange={(e) => setWdUsername(e.target.value)}
                  placeholder="Username"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="wd-pass" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  App Password / Secret
                </label>
                <input
                  id="wd-pass"
                  type="password"
                  value={wdPassword}
                  onChange={(e) => setWdPassword(e.target.value)}
                  placeholder="Stored encrypted with AES-256-GCM"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={wdAllowLan}
                onChange={(e) => setWdAllowLan(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded accent-blue-600"
              />
              <span>
                Allow private local-network (LAN / NAS) addresses (10.x, 172.16-31.x, 192.168.x).
                Loopback and cloud metadata endpoints are always blocked for SSRF protection.
              </span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowWebDavForm(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={wdSaving}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {wdSaving ? 'Connecting...' : 'Save WebDAV Server'}
              </button>
            </div>
          </form>
        )}

        {backendLoadError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200"
          >
            <span>{backendLoadError}</span>
            <button
              type="button"
              onClick={() => void loadCloudBackends()}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {!backendLoadError && webdavAccounts.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No WebDAV servers configured yet. Click &ldquo;Connect WebDAV&rdquo; to add a Nextcloud,
            ownCloud, or NAS WebDAV endpoint.
          </p>
        ) : webdavAccounts.length === 0 ? null : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {webdavAccounts.map((acc) => (
              <li key={acc.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {acc.displayName}
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                    {acc.endpointUrl || acc.accountIdentity}
                    {acc.accountIdentity && acc.endpointUrl && acc.accountIdentity !== acc.endpointUrl
                      ? ` · ${acc.accountIdentity}`
                      : ''}
                    {acc.allowLocalNetwork ? ' · LAN allowed' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {onBrowseAccount && (
                    <button
                      type="button"
                      onClick={() => onBrowseAccount('cloud_webdav', acc.id, acc.displayName)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Browse
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDeleteWebDav(acc)}
                    aria-label={`Disconnect ${acc.displayName}`}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Native Android WorkManager Background Sync */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Android Background Sync (WorkManager)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Persistent scheduled sync with network constraints, exponential retry, cancellation, and revocation safety.
              </p>
            </div>
          </div>
          {nativeWorkAvailable && (
            <button
              type="button"
              onClick={refreshWorkManagerJobs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Jobs
            </button>
          )}
        </div>

        {!nativeWorkAvailable ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            AndroidX WorkManager scheduling executes natively inside the Android APK. In browser development mode, background workers are not simulated. Connect an HTTPS WebDAV account above to schedule persistent sync once installed on Android.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
              <label className="inline-flex items-center gap-1.5">
                <span>Interval:</span>
                <select
                  value={workIntervalMin}
                  onChange={(e) => setWorkIntervalMin(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                >
                  <option value={15}>Every 15 min</option>
                  <option value={30}>Every 30 min</option>
                  <option value={60}>Every 1 hour</option>
                  <option value={360}>Every 6 hours</option>
                  <option value={1440}>Daily</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={workWifiOnly}
                  onChange={(e) => setWorkWifiOnly(e.target.checked)}
                />
                Wi-Fi / unmetered only
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={workBatterySafe}
                  onChange={(e) => setWorkBatterySafe(e.target.checked)}
                />
                Battery not low
              </label>
              <button
                type="button"
                onClick={() => handleScheduleWorkManagerJob(webdavAccounts[0] ?? null)}
                className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {webdavAccounts.length > 0 ? 'Schedule WebDAV Sync' : 'Schedule Local Index Sync'}
              </button>
            </div>

            {workJobs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No Android WorkManager background sync jobs are currently scheduled.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {workJobs.map((job) => (
                  <li key={job.jobId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                        <span>{job.jobId}</span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          {job.state}
                        </span>
                        {job.progressPercent > 0 && job.state === 'running' && (
                          <span className="text-[11px] text-indigo-500 font-mono">
                            {job.progressPercent}%
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {job.providerId} · {job.mode === 'periodic' ? `Every ${job.intervalMinutes} min` : 'One-time'} ·{' '}
                        {job.requiresUnmeteredNetwork ? 'Wi-Fi only' : 'Any network'} · Attempts: {job.runAttemptCount}
                      </div>
                      {job.errorMessage && (
                        <div className="text-[11px] text-rose-500 mt-0.5">
                          {job.errorCode ? `[${job.errorCode}] ` : ''}
                          {job.errorMessage}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleRunWorkManagerNow(job)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Run Now
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancelWorkManagerJob(job.jobId)}
                        className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-800/70 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Honest Cloud & Remote Protocol Capabilities */}
      {providerCatalog.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-5 space-y-3">
          <div className="flex items-center gap-2.5">
            <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Cloud &amp; Network Provider Status
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {providerCatalog.map((prov) => {
                const isLive = prov.runtimeSupport === 'live_http';
                return (
                  <div
                    key={prov.providerId}
                    className="rounded-xl border border-slate-100 dark:border-slate-800 p-3 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {prov.name}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {prov.description}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${
                        isLive
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {isLive ? 'Live' : 'Requires Setup'}
                    </span>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      {/* Secure & Private Banner */}
      <section className="rounded-2xl border border-indigo-200/80 dark:border-indigo-500/25 bg-gradient-to-r from-indigo-50 via-white to-violet-50 dark:from-[#151b33] dark:via-[#171d38] dark:to-[#1e1d42] p-4 sm:p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              Protected by Firebase Authentication
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Supports both Firebase Email/Password and Google Sign-In over HTTPS. Passwords are
              verified directly by Firebase and never stored in plain text.
            </p>
          </div>
        </div>
        <Lock className="w-7 h-7 text-indigo-400/40 dark:text-violet-400/35 shrink-0 hidden sm:block" />
      </section>
    </div>
  );
};
