import React from 'react';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  FolderOpen,
  HardDrive,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Star,
  Users,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { formatRelativeTime } from '../lib/format';
import type { StorageProviderId } from '../types/fileManager';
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
  onOpenGoogleDrive,
  onNotify,
  onAccountsChanged,
}) => {
  const {
    user: firebaseUser,
    hasDriveToken,
    isLoggingIn,
    authError,
    cloudBookmarks,
    driveFavorites,
    cloudActivity,
    syncingCloud,
    lastSyncedAt,
    signInWithGoogle,
    signOutUser,
    refreshCloudData,
  } = useFirebase();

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
    onNotify('Signed out of Google account', 'info');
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
            Cloud Storage
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            One-tap Google Sign-In for Google Drive &amp; Firebase Cloud Sync
          </p>
        </div>
      </div>

      {/* Primary One-Tap Google Sign-In / Connected Account Card */}
      <section className="rounded-3xl bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-700 p-5 sm:p-6 text-white shadow-lg shadow-indigo-600/20 space-y-5">
        {firebaseUser ? (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                {firebaseUser.photoURL ? (
                  <img
                    src={firebaseUser.photoURL}
                    alt={firebaseUser.displayName || 'Google account'}
                    referrerPolicy="no-referrer"
                    className="w-13 h-13 rounded-2xl object-cover ring-2 ring-white/30 shrink-0"
                  />
                ) : (
                  <span className="w-13 h-13 rounded-2xl bg-white/15 backdrop-blur-xs inline-flex items-center justify-center shrink-0">
                    <GoogleDriveGlyph className="w-7 h-7" />
                  </span>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-display font-bold text-white truncate">
                      {firebaseUser.displayName || 'Google Account'}
                    </h2>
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
                    label="Reconnect Google Drive"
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
          </>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex items-start gap-4 min-w-0">
              <span className="w-12 h-12 rounded-2xl bg-white inline-flex items-center justify-center shadow-sm shrink-0">
                <GoogleDriveGlyph className="w-7 h-7" />
              </span>
              <div className="min-w-0">
                <h2 className="text-lg font-display font-bold text-white">
                  Sign in with Google
                </h2>
                <p className="text-xs sm:text-sm text-indigo-100 mt-1 leading-relaxed">
                  No server URLs, passwords, or manual setup. Connect your Google account in one tap
                  to browse Google Drive and sync bookmarks &amp; settings across devices.
                </p>
              </div>
            </div>
            <div className="shrink-0">
              <GoogleSignInButton
                loading={isLoggingIn}
                label="Sign in with Google"
                onClick={handleGoogleSignIn}
              />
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
            {firebaseUser && hasDriveToken ? 'Open Drive' : 'Sign in to open'}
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
                No synced cloud bookmarks yet. Star or bookmark any folder in Google Drive to sync
                it across your devices.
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
                        {bm.targetPath || 'Google Drive'}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-4 sm:p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Recent Cloud Activity ({cloudActivity.length})
              </h3>
            </div>
            {cloudActivity.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your recent Google Drive uploads, renames, and preference sync events will appear
                here automatically.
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

      {/* Secure & Private Banner */}
      <section className="rounded-2xl border border-indigo-200/80 dark:border-indigo-500/25 bg-gradient-to-r from-indigo-50 via-white to-violet-50 dark:from-[#151b33] dark:via-[#171d38] dark:to-[#1e1d42] p-4 sm:p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              Secure Google Sign-In
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Protected by official Google OAuth 2.0 over HTTPS. Access tokens stay strictly in
              memory and no passwords are ever stored on disk.
            </p>
          </div>
        </div>
        <Lock className="w-7 h-7 text-indigo-400/40 dark:text-violet-400/35 shrink-0 hidden sm:block" />
      </section>
    </div>
  );
};
