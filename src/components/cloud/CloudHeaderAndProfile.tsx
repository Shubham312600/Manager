import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Cloud,
  FolderOpen,
  LogOut,
  Mail,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import { formatRelativeTime } from '../../lib/format';
import { AuthProviderBadge, EmailAuthForm } from '../EmailAuthForm';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { ManagerFolderLogo } from './ProviderIcons';
import { useModalEscape } from './useModalEscape';

interface CloudHeaderAndProfileProps {
  theme: 'light' | 'dark' | 'system';
  onToggleTheme?: () => void;
  onOpenDrawer?: () => void;
  onOpenCloudSearch: () => void;
  onOpenCloudSettings: () => void;
  onOpenGoogleDrive: () => void;
  onAccountsChanged?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const CloudHeaderAndProfile: React.FC<CloudHeaderAndProfileProps> = ({
  theme,
  onToggleTheme,
  onOpenDrawer,
  onOpenCloudSearch,
  onOpenCloudSettings,
  onOpenGoogleDrive,
  onAccountsChanged,
  onNotify,
}) => {
  const {
    user: firebaseUser,
    authProvider,
    hasDriveToken,
    isLoggingIn,
    authError,
    syncingCloud,
    lastSyncedAt,
    signInWithGoogle,
    sendVerificationEmail,
    refreshAuthUser,
    signOutUser,
    refreshCloudData,
    clearAuthError,
  } = useFirebase();

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [sendingVerify, setSendingVerify] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  useModalEscape(accountModalOpen, () => setAccountModalOpen(false));

  const isDarkActive =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const handleGoogleSignIn = async () => {
    try {
      const res = await signInWithGoogle();
      if (res) {
        onNotify(`Signed in as ${res.user.email || res.user.displayName}`, 'success');
        onAccountsChanged?.();
        setAccountModalOpen(false);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
      onAccountsChanged?.();
      onNotify('Signed out of account', 'info');
      setAccountModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sign out failed.', 'error');
    }
  };

  const handleRefreshAccountStatus = async () => {
    setRefreshingStatus(true);
    try {
      const updated = await refreshAuthUser();
      await refreshCloudData();
      if (updated?.emailVerified) {
        onNotify('Account status refreshed — email verified.', 'success');
      } else if (updated) {
        onNotify('Account status refreshed.', 'info');
      } else {
        onNotify('Not signed in.', 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to refresh account status.', 'error');
    } finally {
      setRefreshingStatus(false);
    }
  };

  const displayName = firebaseUser
    ? firebaseUser.displayName ||
      (authProvider.isEmailPassword ? 'Email Account' : 'Cloud Account')
    : 'Sign in to Cloud Account';

  const displayEmail = firebaseUser?.email || 'Sign in with Google or Email';

  const isVerified = Boolean(firebaseUser?.emailVerified);

  return (
    <div className="relative">
      {/* Deep Royal-to-Cobalt Blue Material Hero Banner */}
      <header className="relative overflow-hidden bg-gradient-to-br from-[#0a1d66] via-[#123ea8] to-[#0f64d6] dark:from-[#07133a] dark:via-[#0d2a78] dark:to-[#0a4699] text-white pt-safe pb-16 sm:pb-18 px-4 sm:px-6 lg:px-8 rounded-b-[30px] lg:rounded-b-[34px] shadow-md shadow-blue-950/20">
        {/* Soft atmospheric cloud contours matching reference */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -right-12 w-64 h-64 rounded-full bg-cyan-400/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 right-8 w-44 h-24 rounded-full bg-sky-300/12 blur-2xl"
        />

        <div className="relative max-w-6xl mx-auto space-y-4 pt-3 sm:pt-4">
          {/* Top Action Bar */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              {onOpenDrawer && (
                <button
                  type="button"
                  onClick={onOpenDrawer}
                  aria-label="Open navigation menu"
                  className="lg:hidden min-h-[42px] min-w-[40px] -ml-1.5 inline-flex items-center justify-center rounded-xl text-white/95 hover:bg-white/15 active:bg-white/20 transition-colors cursor-pointer shrink-0"
                >
                  <Menu className="w-6 h-6" />
                </button>
              )}
              <ManagerFolderLogo className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 shadow-md shadow-blue-950/30 rounded-xl" />
              <div className="min-w-0 leading-tight">
                <div className="font-display font-bold text-base sm:text-lg tracking-tight text-white truncate">
                  Manager
                </div>
                <div className="text-[10.5px] sm:text-[11px] text-blue-100/90 whitespace-nowrap truncate">
                  File Manager · Organize · Access
                </div>
              </div>
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              <button
                type="button"
                onClick={onOpenCloudSearch}
                aria-label="Search cloud files"
                title="Search connected cloud files"
                className="min-h-[40px] min-w-[38px] sm:min-h-[44px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-white/95 hover:bg-white/15 active:bg-white/20 transition-colors cursor-pointer"
              >
                <Search className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={onOpenCloudSettings}
                aria-label="Cloud settings"
                title="Cloud settings"
                className="min-h-[40px] min-w-[38px] sm:min-h-[44px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-white/95 hover:bg-white/15 active:bg-white/20 transition-colors cursor-pointer"
              >
                <Settings className="w-5 h-5" />
              </button>
              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={isDarkActive ? 'Switch to light mode' : 'Switch to dark mode'}
                  className="min-h-[40px] min-w-[38px] sm:min-h-[44px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-white/95 hover:bg-white/15 active:bg-white/20 transition-colors cursor-pointer"
                >
                  {isDarkActive ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
                </button>
              )}
            </div>
          </div>

          {/* Page Title Row */}
          <div className="flex items-center gap-3.5 pt-1">
            <span className="w-11 h-11 rounded-2xl bg-white/12 border border-white/20 inline-flex items-center justify-center shrink-0">
              <Cloud className="w-6 h-6 text-white" strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl lg:text-[26px] font-display font-bold tracking-tight text-white leading-tight">
                Cloud Storage &amp; Account
              </h1>
              <p className="text-xs sm:text-sm text-blue-100/90 mt-0.5">
                Manage your cloud accounts and sync files securely
              </p>
            </div>
          </div>
        </div>
      </header>

      {/* Overlapping Vivid Blue -> Cyan -> Turquoise Account Profile Card */}
      <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 -mt-11">
        <button
          type="button"
          onClick={() => {
            clearAuthError();
            setAccountModalOpen(true);
          }}
          className="w-full text-left rounded-[22px] bg-gradient-to-r from-[#246bfd] via-[#129bf1] to-[#00d3e3] p-4 sm:p-5 text-white shadow-[0_14px_30px_-8px_rgba(14,116,214,0.45)] hover:brightness-[1.03] active:scale-[0.995] transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-sky-300 focus:ring-offset-2 dark:focus:ring-offset-[#070b14]"
        >
          <div className="flex items-center justify-between gap-3.5">
            <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
              {firebaseUser?.photoURL ? (
                <img
                  src={firebaseUser.photoURL}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover ring-[3px] ring-white/40 shadow-md shrink-0"
                />
              ) : (
                <span className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#1b57dc]/70 ring-[3px] ring-white/35 inline-flex items-center justify-center shrink-0 shadow-inner">
                  {firebaseUser ? (
                    <span className="text-xl font-display font-bold text-white">
                      {(firebaseUser.displayName || firebaseUser.email || 'U')
                        .slice(0, 1)
                        .toUpperCase()}
                    </span>
                  ) : (
                    <User className="w-7 h-7 text-white" />
                  )}
                </span>
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-base sm:text-lg font-display font-bold text-white truncate">
                    {displayName}
                  </span>
                  {firebaseUser ? (
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full shadow-xs ${
                        isVerified
                          ? 'bg-emerald-500 text-white'
                          : 'bg-amber-500 text-white'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {isVerified ? 'Verified' : 'Unverified'}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white/20 text-white">
                      Tap to Sign In
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 text-xs sm:text-sm text-white/95 mt-1 min-w-0">
                  <Mail className="w-3.5 h-3.5 shrink-0 opacity-90" />
                  <span className="truncate">{displayEmail}</span>
                </div>

                {firebaseUser && (
                  <div className="flex items-center gap-2 flex-wrap mt-1.5 text-[11px] text-white/85">
                    <span>{authProvider.label}</span>
                    {hasDriveToken && <span>· Google Drive Active</span>}
                    {lastSyncedAt && <span>· Synced {formatRelativeTime(lastSyncedAt)}</span>}
                  </div>
                )}
              </div>
            </div>

            <span className="w-9 h-9 rounded-full bg-white/15 inline-flex items-center justify-center shrink-0">
              <ChevronRight className="w-5 h-5 text-white" />
            </span>
          </div>
        </button>

        {/* Inline Unverified Email Prompt (only if real signed-in user is unverified) */}
        {firebaseUser && authProvider.isEmailPassword && !firebaseUser.emailVerified && (
          <div className="mt-3 rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/35 px-4 py-3 text-xs text-amber-900 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                Verify <strong>{firebaseUser.email}</strong> to enable cloud bookmark &amp; preference writes.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={sendingVerify}
                onClick={async () => {
                  setSendingVerify(true);
                  try {
                    const ok = await sendVerificationEmail();
                    if (ok) onNotify(`Verification email sent to ${firebaseUser.email}`, 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Unable to send verification email.', 'error');
                  } finally {
                    setSendingVerify(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                {sendingVerify ? 'Sending…' : 'Send Verification'}
              </button>
              <button
                type="button"
                disabled={refreshingStatus}
                onClick={() => void handleRefreshAccountStatus()}
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-600/40 text-amber-900 dark:text-amber-200 font-semibold cursor-pointer"
              >
                Refresh Status
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Account Management & Dual Sign-In Modal */}
      {accountModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cloud-account-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAccountModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div>
                <h2
                  id="cloud-account-modal-title"
                  className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-white"
                >
                  {firebaseUser ? 'Account Details & Security' : 'Sign In to Cloud Account'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {firebaseUser
                    ? 'Manage Firebase authentication, verification, and Google Drive access'
                    : 'Use Firebase Email/Password or Google Sign-In'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                aria-label="Close account modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {firebaseUser ? (
                <>
                  <div className="rounded-2xl bg-gradient-to-r from-[#246bfd] via-[#129bf1] to-[#00d3e3] p-4 text-white flex items-center gap-3.5">
                    {firebaseUser.photoURL ? (
                      <img
                        src={firebaseUser.photoURL}
                        alt={displayName}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-full object-cover ring-2 ring-white/40 shrink-0"
                      />
                    ) : (
                      <span className="w-12 h-12 rounded-full bg-white/20 inline-flex items-center justify-center font-bold text-lg shrink-0">
                        {displayName.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-base truncate">{displayName}</div>
                      <div className="text-xs text-white/90 truncate">{firebaseUser.email}</div>
                      <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                        <AuthProviderBadge provider={authProvider} onDarkSurface />
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/20">
                          {isVerified ? 'Email Verified' : 'Email Unverified'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <dt className="text-slate-500 dark:text-slate-400">Authentication Provider</dt>
                      <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {authProvider.label}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <dt className="text-slate-500 dark:text-slate-400">Google Drive OAuth Token</dt>
                      <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {hasDriveToken ? 'Active session' : 'Not connected'}
                      </dd>
                    </div>
                  </dl>

                  {authError && (
                    <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{authError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2.5">
                    {hasDriveToken ? (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountModalOpen(false);
                          onOpenGoogleDrive();
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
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
                      disabled={refreshingStatus || syncingCloud}
                      onClick={() => void handleRefreshAccountStatus()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${refreshingStatus || syncingCloud ? 'animate-spin' : ''}`}
                      />
                      Refresh Account Status
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 text-xs font-semibold cursor-pointer ml-auto"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-5">
                  <div className="rounded-2xl bg-gradient-to-r from-[#1953d8] to-[#00b6d4] p-4 text-white space-y-3">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5" />
                      <h3 className="text-sm font-bold">Sign in with Google &amp; Google Drive</h3>
                    </div>
                    <p className="text-xs text-white/90">
                      Sign in with Google to browse Google Drive files, read live Drive storage quota, and sync cloud bookmarks.
                    </p>
                    <GoogleSignInButton
                      loading={isLoggingIn}
                      label="Sign in with Google"
                      className="w-full"
                      onClick={handleGoogleSignIn}
                    />
                  </div>

                  <div className="relative flex items-center justify-center">
                    <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                    <span className="px-3 text-[11px] font-semibold text-slate-400 bg-white dark:bg-[#11192c] uppercase tracking-wider shrink-0">
                      Or Email &amp; Password
                    </span>
                    <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                  </div>

                  <EmailAuthForm
                    variant="card"
                    onSuccess={(msg) => {
                      onNotify(msg, 'success');
                      onAccountsChanged?.();
                      setAccountModalOpen(false);
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
