import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Edit3,
  FolderOpen,
  Lock,
  Plus,
  RefreshCw,
  Settings,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import { api, type CloudProviderCatalogItem } from '../../lib/api';
import type { CloudAccount, StorageProviderId } from '../../types/fileManager';
import {
  DropboxLogo,
  GoogleDriveLogo,
  OneDriveLogo,
  ProviderGlyph,
  WebDavLogo,
} from './ProviderIcons';
import { useModalEscape } from './useModalEscape';

interface ConnectedProvidersSectionProps {
  webdavAccounts: CloudAccount[];
  providerCatalog: CloudProviderCatalogItem[];
  backendLoadError: string | null;
  manageModalOpen: boolean;
  onSetManageModalOpen: (open: boolean) => void;
  onRefreshBackends: () => Promise<void>;
  onBrowseAccount?: (providerId: StorageProviderId, accountId: string, label: string) => void;
  onOpenGoogleDrive: () => void;
  onAccountsChanged?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ConnectedProvidersSection: React.FC<ConnectedProvidersSectionProps> = ({
  webdavAccounts,
  providerCatalog,
  backendLoadError,
  manageModalOpen,
  onSetManageModalOpen,
  onRefreshBackends,
  onBrowseAccount,
  onOpenGoogleDrive,
  onAccountsChanged,
  onNotify,
}) => {
  const {
    user: firebaseUser,
    hasDriveToken,
    isLoggingIn,
    signInWithGoogle,
    signOutUser,
  } = useFirebase();

  const [focusedProvider, setFocusedProvider] = useState<StorageProviderId | null>(null);
  useModalEscape(manageModalOpen, () => {
    onSetManageModalOpen(false);
    setFocusedProvider(null);
  });
  const [showAddWebDav, setShowAddWebDav] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [wdName, setWdName] = useState('');
  const [wdEndpoint, setWdEndpoint] = useState('');
  const [wdUsername, setWdUsername] = useState('');
  const [wdPassword, setWdPassword] = useState('');
  const [wdAllowLan, setWdAllowLan] = useState(false);
  const [wdAllowInsecureHttp, setWdAllowInsecureHttp] = useState(false);
  const [wdSaving, setWdSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const isHttpWebDavEndpoint = wdEndpoint.trim().toLowerCase().startsWith('http://');

  const connectedWebDav = webdavAccounts.filter((a) => a.status === 'connected');
  const erroredWebDav = webdavAccounts.filter((a) => a.status === 'error');
  const isDriveConnected = Boolean(firebaseUser && hasDriveToken);

  const openManageFor = (pid: StorageProviderId | null) => {
    setFocusedProvider(pid);
    if (pid === 'cloud_webdav' && webdavAccounts.length === 0) {
      setShowAddWebDav(true);
    }
    onSetManageModalOpen(true);
  };

  const resetWebDavForm = () => {
    setEditingAccountId(null);
    setWdName('');
    setWdEndpoint('');
    setWdUsername('');
    setWdPassword('');
    setWdAllowLan(false);
    setWdAllowInsecureHttp(false);
    setShowAddWebDav(false);
  };

  const startEditWebDav = (acc: CloudAccount) => {
    setEditingAccountId(acc.id);
    setWdName(acc.displayName);
    setWdEndpoint(acc.endpointUrl || '');
    setWdUsername(acc.accountIdentity !== acc.endpointUrl ? acc.accountIdentity : '');
    setWdPassword('');
    setWdAllowLan(Boolean(acc.allowLocalNetwork));
    setWdAllowInsecureHttp(Boolean(acc.allowInsecureHttp));
    setShowAddWebDav(true);
  };

  const handleSaveWebDav = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wdName.trim() || !wdEndpoint.trim()) return;
    if (isHttpWebDavEndpoint && !wdAllowInsecureHttp) {
      onNotify(
        'Unencrypted HTTP WebDAV requires explicit opt-in acknowledgment before connecting.',
        'error'
      );
      return;
    }
    setWdSaving(true);
    try {
      if (editingAccountId) {
        const res = await api.updateCloudAccount(editingAccountId, {
          displayName: wdName.trim(),
          accountIdentity: wdUsername.trim() || wdEndpoint.trim(),
          endpointUrl: wdEndpoint.trim(),
          ...(wdUsername.trim() ? { username: wdUsername.trim() } : {}),
          ...(wdPassword ? { password: wdPassword } : {}),
          allowLocalNetwork: wdAllowLan,
          allowInsecureHttp: isHttpWebDavEndpoint ? wdAllowInsecureHttp : false,
        });
        onNotify(
          res.account.status === 'connected'
            ? `Updated and verified "${res.account.displayName}"`
            : res.account.statusDetail,
          res.account.status === 'connected' ? 'success' : 'error'
        );
      } else {
        const res = await api.addCloudAccount({
          providerId: 'cloud_webdav',
          displayName: wdName.trim(),
          accountIdentity: wdUsername.trim() || wdEndpoint.trim(),
          endpointUrl: wdEndpoint.trim(),
          username: wdUsername.trim() || undefined,
          password: wdPassword || undefined,
          allowLocalNetwork: wdAllowLan,
          allowInsecureHttp: isHttpWebDavEndpoint ? wdAllowInsecureHttp : false,
        });
        onNotify(
          res.account.status === 'connected'
            ? `Connected WebDAV server "${res.account.displayName}"`
            : res.account.statusDetail,
          res.account.status === 'connected' ? 'success' : 'error'
        );
      }
      resetWebDavForm();
      await onRefreshBackends();
      onAccountsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save WebDAV server.', 'error');
    } finally {
      setWdSaving(false);
    }
  };

  const handleTestWebDav = async (acc: CloudAccount) => {
    setTestingId(acc.id);
    try {
      const res = await api.testCloudAccount(acc.id);
      onNotify(
        res.account.status === 'connected'
          ? `"${acc.displayName}" connection verified.`
          : res.account.statusDetail,
        res.account.status === 'connected' ? 'success' : 'error'
      );
      await onRefreshBackends();
      onAccountsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Connection test failed.', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteWebDav = async (acc: CloudAccount) => {
    try {
      await api.deleteCloudAccount(acc.id);
      onNotify(`Disconnected "${acc.displayName}"`, 'info');
      await onRefreshBackends();
      onAccountsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to disconnect server.', 'error');
    }
  };

  const handleSetDefault = async (acc: CloudAccount) => {
    try {
      await api.setDefaultCloudAccount(acc.id);
      onNotify(`Set "${acc.displayName}" as default upload target`, 'success');
      await onRefreshBackends();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to set default account.', 'error');
    }
  };

  const handleGoogleAction = async () => {
    if (isDriveConnected) {
      onOpenGoogleDrive();
      return;
    }
    try {
      const res = await signInWithGoogle();
      if (res) {
        onNotify(`Connected Google Drive (${res.user.email || res.user.displayName})`, 'success');
        onAccountsChanged?.();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Drive sign-in failed.', 'error');
    }
  };

  const primaryCards: Array<{
    providerId: StorageProviderId;
    name: string;
    icon: React.ReactNode;
    statusTone: 'connected' | 'not_connected' | 'requires_setup' | 'error';
    statusText: string;
    identity?: string;
    onCardClick: () => void;
    onGearClick: () => void;
  }> = [
    {
      providerId: 'cloud_gdrive',
      name: 'Google Drive',
      icon: <GoogleDriveLogo className="w-9 h-9" />,
      statusTone: isDriveConnected ? 'connected' : 'not_connected',
      statusText: isDriveConnected ? 'Connected' : isLoggingIn ? 'Signing in…' : 'Not Connected',
      identity: isDriveConnected ? firebaseUser?.email || undefined : undefined,
      onCardClick: () => void handleGoogleAction(),
      onGearClick: () => openManageFor('cloud_gdrive'),
    },
    {
      providerId: 'cloud_onedrive',
      name: 'OneDrive',
      icon: <OneDriveLogo className="w-10 h-9" />,
      statusTone: 'requires_setup',
      statusText: 'Requires Setup',
      onCardClick: () => openManageFor('cloud_onedrive'),
      onGearClick: () => openManageFor('cloud_onedrive'),
    },
    {
      providerId: 'cloud_dropbox',
      name: 'Dropbox',
      icon: <DropboxLogo className="w-9 h-9" />,
      statusTone: 'requires_setup',
      statusText: 'Requires Setup',
      onCardClick: () => openManageFor('cloud_dropbox'),
      onGearClick: () => openManageFor('cloud_dropbox'),
    },
    {
      providerId: 'cloud_webdav',
      name: 'WebDAV',
      icon: <WebDavLogo className="w-9 h-9 text-slate-900 dark:text-sky-300" />,
      statusTone:
        connectedWebDav.length > 0
          ? 'connected'
          : erroredWebDav.length > 0
          ? 'error'
          : 'not_connected',
      statusText:
        connectedWebDav.length > 0
          ? connectedWebDav.length === 1
            ? 'Connected'
            : `${connectedWebDav.length} Connected`
          : erroredWebDav.length > 0
          ? 'Error'
          : 'Not Connected',
      identity: connectedWebDav[0]?.displayName,
      onCardClick: () => {
        if (connectedWebDav.length === 1 && onBrowseAccount) {
          onBrowseAccount('cloud_webdav', connectedWebDav[0].id, connectedWebDav[0].displayName);
        } else {
          openManageFor('cloud_webdav');
        }
      },
      onGearClick: () => openManageFor('cloud_webdav'),
    },
  ];

  const dotClass = (tone: 'connected' | 'not_connected' | 'requires_setup' | 'error') => {
    if (tone === 'connected') return 'bg-emerald-500';
    if (tone === 'error') return 'bg-rose-500';
    if (tone === 'requires_setup') return 'bg-amber-400';
    return 'bg-slate-400 dark:bg-slate-500';
  };

  const statusTextClass = (tone: 'connected' | 'not_connected' | 'requires_setup' | 'error') => {
    if (tone === 'connected') return 'text-emerald-600 dark:text-emerald-400';
    if (tone === 'error') return 'text-rose-600 dark:text-rose-400';
    if (tone === 'requires_setup') return 'text-amber-700 dark:text-amber-300';
    return 'text-slate-500 dark:text-slate-400';
  };

  return (
    <>
      <section aria-label="Connected Providers" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cloud className="w-5 h-5 text-slate-800 dark:text-slate-100" />
            <h2 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-white">
              Connected Providers
            </h2>
          </div>
          <button
            type="button"
            onClick={() => openManageFor(null)}
            className="min-h-[36px] inline-flex items-center gap-0.5 text-xs sm:text-sm font-bold text-[#1b64f2] dark:text-sky-400 hover:underline cursor-pointer"
          >
            Manage All
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {backendLoadError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2"
          >
            <span>{backendLoadError}</span>
            <button
              type="button"
              onClick={() => void onRefreshBackends()}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* 4-Card Responsive Provider Grid matching Reference */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {primaryCards.map((card) => (
            <div
              key={card.providerId}
              className="relative rounded-[20px] bg-white dark:bg-[#11192c] border border-slate-200/80 dark:border-slate-800 shadow-[0_6px_22px_-12px_rgba(15,23,42,0.12)] hover:border-blue-300 dark:hover:border-sky-500/40 transition-all group"
            >
              <button
                type="button"
                onClick={card.onGearClick}
                aria-label={`Configure ${card.name}`}
                title={`Manage ${card.name}`}
                className="absolute top-2 right-2 z-10 min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={card.onCardClick}
                className="w-full p-4 pt-5 flex flex-col items-center text-center gap-2.5 cursor-pointer rounded-[20px] focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <span className="h-10 inline-flex items-center justify-center transition-transform group-hover:scale-105">
                  {card.icon}
                </span>
                <div className="min-w-0 w-full space-y-1">
                  <div className="text-xs sm:text-sm font-display font-bold text-slate-900 dark:text-white truncate">
                    {card.name}
                  </div>
                  <div
                    className={`inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold ${statusTextClass(
                      card.statusTone
                    )}`}
                  >
                    <span className={`w-2 h-2 rounded-full ${dotClass(card.statusTone)}`} />
                    <span className="truncate">{card.statusText}</span>
                  </div>
                  {card.identity && (
                    <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate px-1">
                      {card.identity}
                    </div>
                  )}
                </div>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Manage All Providers Modal */}
      {manageModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manage-providers-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onSetManageModalOpen(false);
              setFocusedProvider(null);
            }
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div>
                <h2
                  id="manage-providers-title"
                  className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-white"
                >
                  Manage Cloud &amp; Network Providers
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Connect live Google Drive or WebDAV endpoints and inspect setup requirements for other providers
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSetManageModalOpen(false);
                  setFocusedProvider(null);
                }}
                aria-label="Close provider manager"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {/* Google Drive Section */}
              <div
                className={`rounded-2xl border p-4 space-y-3 ${
                  focusedProvider === 'cloud_gdrive'
                    ? 'border-blue-400 dark:border-sky-500 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <GoogleDriveLogo className="w-8 h-8 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <span>Google Drive</span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isDriveConnected
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isDriveConnected ? 'Connected' : 'Not Connected'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {isDriveConnected
                          ? `${firebaseUser?.email || 'Google Account'} · Live Drive v3 API`
                          : 'Sign in with Google to browse, upload, search, and read live Drive quota.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {isDriveConnected ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onSetManageModalOpen(false);
                            onOpenGoogleDrive();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Browse
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await signOutUser();
                              onAccountsChanged?.();
                              onNotify('Disconnected Google account', 'info');
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Disconnect failed.', 'error');
                            }
                          }}
                          className="px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          Disconnect
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isLoggingIn}
                        onClick={() => void handleGoogleAction()}
                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {isLoggingIn ? 'Connecting…' : 'Connect Google Drive'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* WebDAV Section */}
              <div
                className={`rounded-2xl border p-4 space-y-3.5 ${
                  focusedProvider === 'cloud_webdav'
                    ? 'border-blue-400 dark:border-sky-500 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <WebDavLogo className="w-8 h-8 text-slate-900 dark:text-sky-300 shrink-0" />
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        WebDAV Servers ({webdavAccounts.length})
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Nextcloud, ownCloud, Synology, or any HTTPS WebDAV endpoint
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (showAddWebDav) {
                        resetWebDavForm();
                      } else {
                        setEditingAccountId(null);
                        setShowAddWebDav(true);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {showAddWebDav ? 'Close Form' : 'Add WebDAV'}
                  </button>
                </div>

                {showAddWebDav && (
                  <form
                    onSubmit={handleSaveWebDav}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-3"
                  >
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {editingAccountId ? 'Edit WebDAV Server & Rotate Credentials' : 'Connect New WebDAV Server'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="m-wd-name" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Display Name
                        </label>
                        <input
                          id="m-wd-name"
                          type="text"
                          required
                          value={wdName}
                          onChange={(e) => setWdName(e.target.value)}
                          placeholder="e.g. Nextcloud Work"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="m-wd-url" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          WebDAV Endpoint URL
                        </label>
                        <input
                          id="m-wd-url"
                          type="url"
                          required
                          value={wdEndpoint}
                          onChange={(e) => setWdEndpoint(e.target.value)}
                          placeholder="https://cloud.example.com/remote.php/dav/files/user/"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="m-wd-user" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Username
                        </label>
                        <input
                          id="m-wd-user"
                          type="text"
                          value={wdUsername}
                          onChange={(e) => setWdUsername(e.target.value)}
                          placeholder="Optional username"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="m-wd-pass" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          {editingAccountId ? 'New App Password (leave blank to keep)' : 'App Password'}
                        </label>
                        <input
                          id="m-wd-pass"
                          type="password"
                          value={wdPassword}
                          onChange={(e) => setWdPassword(e.target.value)}
                          placeholder="AES-256-GCM encrypted in vault"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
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
                        Allow private LAN/NAS addresses (10.x, 172.16–31.x, 192.168.x). Loopback &amp; cloud metadata IPs remain blocked for SSRF protection.
                      </span>
                    </label>

                    {isHttpWebDavEndpoint && (
                      <div
                        role="alert"
                        className="rounded-xl border border-amber-300 dark:border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2 text-xs text-amber-900 dark:text-amber-200"
                      >
                        <div className="flex items-center gap-1.5 font-bold">
                          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <span>Unencrypted HTTP Warning</span>
                        </div>
                        <p className="text-[11px] leading-relaxed">
                          This endpoint uses plain <code className="font-mono">http://</code>. WebDAV credentials and file contents are transmitted without TLS encryption. Use <code className="font-mono">https://</code> whenever possible.
                        </p>
                        <label className="flex items-start gap-2 cursor-pointer font-semibold">
                          <input
                            type="checkbox"
                            checked={wdAllowInsecureHttp}
                            onChange={(e) => setWdAllowInsecureHttp(e.target.checked)}
                            className="w-4 h-4 mt-0.5 rounded accent-amber-600"
                          />
                          <span>
                            I understand HTTP is unencrypted and explicitly opt in for this WebDAV connection.
                          </span>
                        </label>
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={resetWebDavForm}
                        className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={wdSaving || (isHttpWebDavEndpoint && !wdAllowInsecureHttp)}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        {wdSaving ? 'Verifying…' : editingAccountId ? 'Update & Test' : 'Connect & Test'}
                      </button>
                    </div>
                  </form>
                )}

                {webdavAccounts.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No WebDAV servers configured yet. Click &ldquo;Add WebDAV&rdquo; to connect a real server.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {webdavAccounts.map((acc) => (
                      <div key={acc.id} className="py-3 flex flex-wrap items-center justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {acc.displayName}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                acc.status === 'connected'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {acc.status === 'connected' ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                <AlertTriangle className="w-3 h-3" />
                              )}
                              {acc.status === 'connected' ? 'Connected' : acc.status}
                            </span>
                            {acc.reauthRequired && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                Re-auth Required
                              </span>
                            )}
                            {acc.isDefaultUpload && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-sky-300">
                                Default Upload
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {acc.endpointUrl || acc.accountIdentity}
                          </div>
                          {acc.statusDetail && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {acc.statusDetail}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {onBrowseAccount && acc.status === 'connected' && (
                            <button
                              type="button"
                              onClick={() => {
                                onSetManageModalOpen(false);
                                onBrowseAccount('cloud_webdav', acc.id, acc.displayName);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                              Browse
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={testingId === acc.id}
                            onClick={() => void handleTestWebDav(acc)}
                            title="Test live connection"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${testingId === acc.id ? 'animate-spin' : ''}`}
                            />
                            Test
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditWebDav(acc)}
                            title="Edit server & credentials"
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {!acc.isDefaultUpload && acc.status === 'connected' && (
                            <button
                              type="button"
                              onClick={() => void handleSetDefault(acc)}
                              title="Set as default upload target"
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                            >
                              <Star className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteWebDav(acc)}
                            title="Disconnect server"
                            aria-label={`Disconnect ${acc.displayName}`}
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Additional Providers (OneDrive, Dropbox, S3, SFTP, SMB, FTPS, FTP) — Honest Setup Status */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Additional Cloud &amp; Network Protocols
                  </h3>
                  <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    No client secrets embedded in app
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {providerCatalog
                    .filter((p) => p.providerId !== 'cloud_gdrive' && p.providerId !== 'cloud_webdav')
                    .map((prov) => (
                      <div
                        key={prov.providerId}
                        className={`rounded-2xl border p-3.5 space-y-1.5 ${
                          focusedProvider === prov.providerId
                            ? 'border-blue-400 dark:border-sky-500 bg-blue-50/40 dark:bg-blue-950/20'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <ProviderGlyph providerId={prov.providerId} className="w-5 h-5 shrink-0" />
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {prov.name}
                            </span>
                          </div>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                            Requires Setup
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          {prov.description}
                        </p>
                        {prov.warning && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                            {prov.warning}
                          </p>
                        )}
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
