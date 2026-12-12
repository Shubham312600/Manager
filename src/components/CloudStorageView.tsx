import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  FolderOpen,
  HardDriveDownload,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { api, type CloudProviderCatalogItem } from '../lib/api';
import { formatBytes, formatRelativeTime } from '../lib/format';
import type {
  CloudAccount,
  OfflineCacheEntry,
  StorageProviderId,
  SyncConflictItem,
  SyncHistoryEntry,
  SyncPair,
} from '../types/fileManager';

import { useFirebase } from '../context/FirebaseContext';
import { GoogleSignInButton } from './GoogleSignInButton';

interface CloudStorageViewProps {
  onBrowseAccount: (providerId: StorageProviderId, accountId: string, label: string) => void;
  onOpenGoogleDrive: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onAccountsChanged: () => void;
}

export const CloudStorageView: React.FC<CloudStorageViewProps> = ({
  onBrowseAccount,
  onOpenGoogleDrive,
  onNotify,
  onAccountsChanged,
}) => {
  const {
    user: firebaseUser,
    hasDriveToken,
    isLoggingIn,
    signInWithGoogle,
    signOutUser,
  } = useFirebase();
  const [catalog, setCatalog] = useState<CloudProviderCatalogItem[]>([]);
  const [accounts, setAccounts] = useState<CloudAccount[]>([]);
  const [syncPairs, setSyncPairs] = useState<SyncPair[]>([]);
  const [syncHistory, setSyncHistory] = useState<SyncHistoryEntry[]>([]);
  const [offlineCache, setOfflineCache] = useState<{ entries: OfflineCacheEntry[]; totalBytes: number }>({
    entries: [],
    totalBytes: 0,
  });
  const [lastConflicts, setLastConflicts] = useState<SyncConflictItem[]>([]);

  // Add account modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<StorageProviderId>('cloud_webdav');
  const [displayName, setDisplayName] = useState('');
  const [accountIdentity, setAccountIdentity] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [hostKeyFingerprint, setHostKeyFingerprint] = useState('');
  const [ackInsecureFtp, setAckInsecureFtp] = useState(false);
  const [savingAcct, setSavingAcct] = useState(false);

  // Add sync pair modal state
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncName, setSyncName] = useState('Documents Sync');
  const [syncLocalPath, setSyncLocalPath] = useState('Documents');
  const [syncAccountId, setSyncAccountId] = useState('');
  const [syncRemotePath, setSyncRemotePath] = useState('Work');
  const [syncDirection, setSyncDirection] = useState<'upload' | 'download' | 'two_way'>('two_way');
  const [syncConflictPolicy, setSyncConflictPolicy] = useState<
    'keep_local' | 'keep_remote' | 'keep_both' | 'review'
  >('review');

  const loadAll = useCallback(async () => {
    const [catRes, acctRes, syncRes, cacheRes] = await Promise.all([
      api.getCloudCatalog(),
      api.getCloudAccounts(),
      api.getSyncPairs(),
      api.getOfflineCache(),
    ]);
    setCatalog(catRes.providers);
    setAccounts(acctRes.accounts);
    setSyncPairs(syncRes.pairs);
    setSyncHistory(syncRes.history);
    setOfflineCache(cacheRes);
    const firstConnected = acctRes.accounts.find((a) => a.status === 'connected');
    if (firstConnected && !syncAccountId) {
      setSyncAccountId(firstConnected.id);
    }
  }, [syncAccountId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activeCatalogItem = catalog.find((c) => c.providerId === selectedProvider);
  const connectedAccounts = accounts.filter((a) => a.status === 'connected');

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAcct(true);
    try {
      const res = await api.addCloudAccount({
        providerId: selectedProvider,
        displayName: displayName.trim() || activeCatalogItem?.name || 'Remote Account',
        accountIdentity: accountIdentity.trim() || username.trim() || 'Configured Account',
        endpointUrl: endpointUrl.trim() || undefined,
        username: username.trim() || undefined,
        password: password || undefined,
        hostKeyFingerprint: hostKeyFingerprint.trim() || undefined,
        acknowledgeInsecureFtp: ackInsecureFtp,
      });
      onNotify(
        `${res.account.displayName}: ${res.account.statusDetail}`,
        res.account.status === 'connected' ? 'success' : 'info'
      );
      setAddModalOpen(false);
      setDisplayName('');
      setAccountIdentity('');
      setEndpointUrl('');
      setUsername('');
      setPassword('');
      setHostKeyFingerprint('');
      setAckInsecureFtp(false);
      await loadAll();
      onAccountsChanged();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingAcct(false);
    }
  };

  const handleCreateSyncPair = async (e: React.FormEvent) => {
    e.preventDefault();
    const acct = accounts.find((a) => a.id === syncAccountId);
    if (!acct) {
      onNotify('Connect a remote storage account first.', 'error');
      return;
    }
    try {
      await api.createSyncPair({
        name: syncName.trim() || 'Folder Sync',
        localPath: syncLocalPath,
        remoteProviderId: acct.providerId,
        remoteAccountId: acct.id,
        remotePath: syncRemotePath,
        direction: syncDirection,
        conflictPolicy: syncConflictPolicy,
        scheduleMinutes: 0,
      });
      setSyncModalOpen(false);
      onNotify('Created folder synchronization pair', 'success');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleRunSync = async (pairId: string) => {
    try {
      const res = await api.runSyncPair(pairId);
      setLastConflicts(res.conflicts);
      onNotify(res.history.summary, res.conflicts.length > 0 ? 'info' : 'success');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="p-5 lg:p-8 max-w-6xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">
            Cloud & Remote Storage
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Configure real WebDAV servers, an explicit Local Development Cloud Sandbox, or remote
            storage providers. Credentials are encrypted with AES-256-GCM and never logged.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          <Plus className="w-4 h-4" />
          Add Cloud / Remote Account
        </button>
      </div>

      {/* Live Google Drive & Firebase Workspace Card */}
      <section className="rounded-2xl border border-blue-500/30 bg-white dark:bg-[#161d2d] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <span
            className={`w-11 h-11 rounded-xl shrink-0 inline-flex items-center justify-center ${
              firebaseUser && hasDriveToken
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
            }`}
          >
            <Cloud className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Google Drive &amp; Firebase Sync
              </h2>
              <span
                className={`text-xs font-semibold ${
                  firebaseUser && hasDriveToken
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-blue-600 dark:text-blue-400'
                }`}
              >
                {firebaseUser && hasDriveToken ? 'Connected' : firebaseUser ? 'Reconnect Drive' : 'Ready'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {firebaseUser
                ? `Signed in as ${firebaseUser.email || firebaseUser.displayName}. Browse My Drive, Shared, Starred, upload/download files, and sync bookmarks via Firestore.`
                : 'Sign in with Google to browse, upload, edit, and organize your Google Drive files directly inside Nexus File Manager.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {firebaseUser && hasDriveToken ? (
            <>
              <button
                type="button"
                onClick={onOpenGoogleDrive}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
              >
                <FolderOpen className="w-4 h-4" />
                Browse Google Drive
              </button>
              <button
                type="button"
                onClick={async () => {
                  await signOutUser();
                  onNotify('Signed out of Google Drive & Firebase', 'info');
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                Sign Out
              </button>
            </>
          ) : (
            <GoogleSignInButton
              compact
              loading={isLoggingIn}
              label={firebaseUser ? 'Reconnect Google Drive' : 'Sign in with Google'}
              onClick={async () => {
                const res = await signInWithGoogle();
                if (res) {
                  onNotify(`Connected Google Drive as ${res.user.email || res.user.displayName}`, 'success');
                  onOpenGoogleDrive();
                }
              }}
            />
          )}
        </div>
      </section>

      {/* Configured Accounts */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
          Other Remote Accounts ({accounts.length})
        </h2>
        {accounts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#161d2d] p-8 text-center space-y-3">
            <CloudOff className="w-9 h-9 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No cloud or remote accounts connected yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              Unlike mockups, no fake accounts are pre-connected. Connect a real HTTPS WebDAV
              server, or add a clearly labelled Local Cloud Sandbox to test remote manual ordering,
              dual-pane transfers, two-way sync, and offline caching immediately.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedProvider('cloud_sandbox');
                  setDisplayName('Dev Cloud Sandbox');
                  setAccountIdentity('local-sandbox@dev');
                  setAddModalOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                Add Local Cloud Sandbox (Dev Mode)
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedProvider('cloud_webdav');
                  setAddModalOpen(true);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Connect Real WebDAV Server
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {accounts.map((acct) => (
              <div
                key={acct.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-xl shrink-0 inline-flex items-center justify-center ${
                        acct.status === 'connected'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : acct.status === 'error'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      <Cloud className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {acct.displayName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {acct.providerName} · {acct.accountIdentity}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold shrink-0 ${
                      acct.status === 'connected'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : acct.status === 'error'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {acct.status === 'connected'
                      ? 'Connected'
                      : acct.status === 'error'
                      ? 'Error'
                      : 'Not Authorized'}
                  </span>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400">{acct.statusDetail}</p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    {acct.status === 'connected' && (
                      <button
                        type="button"
                        onClick={() =>
                          onBrowseAccount(acct.providerId, acct.id, acct.displayName)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        Browse Files
                      </button>
                    )}
                    {!acct.isDefaultUpload ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.setDefaultCloudAccount(acct.id);
                          onNotify(`Set "${acct.displayName}" as default upload target`, 'info');
                          loadAll();
                        }}
                        className="text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600"
                      >
                        Set Default
                      </button>
                    ) : (
                      <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                        Default Upload Target
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteCloudAccount(acct.id);
                      onNotify(`Disconnected and purged credentials for "${acct.displayName}"`, 'info');
                      await loadAll();
                      onAccountsChanged();
                    }}
                    className="inline-flex items-center gap-1 text-xs text-rose-600 dark:text-rose-400 hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Disconnect
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Folder Synchronization Section (Spec §28) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Folder Synchronization
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              One-way upload, one-way download, and two-way sync using SHA-256 content checks and
              conflict policies.
            </p>
          </div>
          <button
            type="button"
            disabled={connectedAccounts.length === 0}
            onClick={() => setSyncModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            New Sync Pair
          </button>
        </div>

        {syncPairs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No sync pairs configured yet. Connect a remote storage account above to set up folder
            synchronization.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {syncPairs.map((pair) => (
              <div
                key={pair.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {pair.name}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      ({pair.direction.replace('_', '-')} · conflict: {pair.conflictPolicy.replace('_', ' ')})
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono truncate">
                    Local: /{pair.localPath || ''} ↔ Remote: /{pair.remotePath || ''}
                  </div>
                  {pair.lastStatus && (
                    <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      {pair.lastStatus}
                      {pair.lastRunAt ? ` · ${formatRelativeTime(pair.lastRunAt)}` : ''}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pair.paused}
                    onClick={() => handleRunSync(pair.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync Now
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.togglePauseSyncPair(pair.id, !pair.paused);
                      loadAll();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                  >
                    {pair.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    {pair.paused ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteSyncPair(pair.id);
                      loadAll();
                    }}
                    aria-label={`Delete sync pair ${pair.name}`}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {lastConflicts.length > 0 && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-2 text-xs">
            <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              Sync Conflicts Detected ({lastConflicts.length}) — Not Overwritten
            </div>
            {lastConflicts.map((c) => (
              <div key={c.relativePath} className="font-mono text-amber-800 dark:text-amber-300">
                /{c.relativePath} · Local {formatBytes(c.localSize)} vs Remote{' '}
                {formatBytes(c.remoteSize)} — {c.reason}
              </div>
            ))}
          </div>
        )}

        {syncHistory.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Recent Sync Activity
            </h3>
            {syncHistory.slice(0, 4).map((h) => (
              <div key={h.id} className="text-xs flex justify-between gap-2 text-slate-600 dark:text-slate-300">
                <span>
                  {h.syncPairName}: {h.summary}
                </span>
                <span className="tabular-nums text-slate-400">{formatRelativeTime(h.completedAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Offline Cache Section (Spec §29) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Offline Cache
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {offlineCache.entries.length} cached copy(ies) · {formatBytes(offlineCache.totalBytes)}
            </p>
          </div>
          {offlineCache.entries.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                await api.clearOfflineCache();
                onNotify('Cleared offline cache', 'info');
                loadAll();
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
            >
              Clear Offline Cache
            </button>
          )}
        </div>
        {offlineCache.entries.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Pin any remote file from its context menu (&ldquo;Make Available Offline&rdquo;) to store
            a local offline copy.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {offlineCache.entries.map((entry) => (
              <li key={entry.id} className="py-2.5 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <HardDriveDownload className="w-4 h-4 text-sky-500 shrink-0" />
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {entry.itemName}
                  </span>
                  <span className="text-slate-500 font-mono truncate">/{entry.remotePath}</span>
                </div>
                <span className="tabular-nums text-slate-500 shrink-0">
                  {formatBytes(entry.size)} · Cached copy
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Supported Providers Directory */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
          Supported Cloud & Remote Providers
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {catalog.map((p) => (
            <div
              key={p.providerId}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {p.name}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {p.runtimeSupport === 'live_http'
                      ? 'Live HTTP'
                      : p.runtimeSupport === 'local_sandbox'
                      ? 'Dev Sandbox'
                      : 'External Creds'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                  {p.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (p.providerId === 'cloud_gdrive') {
                    onOpenGoogleDrive();
                    return;
                  }
                  setSelectedProvider(p.providerId);
                  setDisplayName(p.name);
                  setAddModalOpen(true);
                }}
                className="self-start text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                {p.providerId === 'cloud_gdrive' ? 'Open Google Drive' : `Configure ${p.name}`}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Add Account Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleAddAccount}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Configure Cloud / Remote Account
              </h3>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                aria-label="Close"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="cloud-provider-select" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Provider
              </label>
              <select
                id="cloud-provider-select"
                value={selectedProvider}
                onChange={(e) => setSelectedProvider(e.target.value as StorageProviderId)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              >
                {catalog.map((p) => (
                  <option key={p.providerId} value={p.providerId}>
                    {p.name}
                  </option>
                ))}
              </select>
              {activeCatalogItem && (
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                  {activeCatalogItem.description}
                </p>
              )}
            </div>

            {activeCatalogItem?.warning && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                <div className="flex items-start gap-2 font-semibold">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{activeCatalogItem.warning}</span>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ackInsecureFtp}
                    onChange={(e) => setAckInsecureFtp(e.target.checked)}
                    className="rounded"
                  />
                  <span>I understand FTP is unencrypted and accept this security risk</span>
                </label>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="acct-display" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Display Label
                </label>
                <input
                  id="acct-display"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Work Cloud"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="acct-identity" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Account Identity
                </label>
                <input
                  id="acct-identity"
                  type="text"
                  value={accountIdentity}
                  onChange={(e) => setAccountIdentity(e.target.value)}
                  placeholder="e.g. user@example.com"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {selectedProvider !== 'cloud_sandbox' && activeCatalogItem?.authType !== 'oauth_pkce' && (
              <>
                <div>
                  <label htmlFor="acct-endpoint" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Server Endpoint URL / Host
                  </label>
                  <input
                    id="acct-endpoint"
                    type="text"
                    required={selectedProvider === 'cloud_webdav'}
                    value={endpointUrl}
                    onChange={(e) => setEndpointUrl(e.target.value)}
                    placeholder={
                      selectedProvider === 'cloud_webdav'
                        ? 'https://cloud.example.com/remote.php/dav/files/user/'
                        : 'sftp.example.com:22'
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="acct-user" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Username / Access Key
                    </label>
                    <input
                      id="acct-user"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="acct-pass" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Password / Secret (AES-256 Vault)
                    </label>
                    <input
                      id="acct-pass"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                {selectedProvider === 'cloud_sftp' && (
                  <div>
                    <label htmlFor="acct-hostkey" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Expected SSH Host-Key Fingerprint (SHA256:...)
                    </label>
                    <input
                      id="acct-hostkey"
                      type="text"
                      value={hostKeyFingerprint}
                      onChange={(e) => setHostKeyFingerprint(e.target.value)}
                      placeholder="SHA256:..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}
              </>
            )}

            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Credentials are encrypted at rest with AES-256-GCM and are never placed in URLs,
                logs, or backup exports.
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAcct}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingAcct ? 'Connecting...' : 'Save & Verify'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Sync Pair Modal */}
      {syncModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSyncPair}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              New Folder Sync Pair
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Sync Name</label>
                <input
                  type="text"
                  required
                  value={syncName}
                  onChange={(e) => setSyncName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Remote Account
                </label>
                <select
                  value={syncAccountId}
                  onChange={(e) => setSyncAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                >
                  {connectedAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName} ({a.providerName})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Local Folder
                  </label>
                  <input
                    type="text"
                    value={syncLocalPath}
                    onChange={(e) => setSyncLocalPath(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Remote Folder
                  </label>
                  <input
                    type="text"
                    value={syncRemotePath}
                    onChange={(e) => setSyncRemotePath(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Direction</label>
                  <select
                    value={syncDirection}
                    onChange={(e) =>
                      setSyncDirection(e.target.value as 'upload' | 'download' | 'two_way')
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="two_way">Two-Way Sync</option>
                    <option value="upload">One-Way Upload</option>
                    <option value="download">One-Way Download</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Conflict Policy
                  </label>
                  <select
                    value={syncConflictPolicy}
                    onChange={(e) =>
                      setSyncConflictPolicy(
                        e.target.value as 'keep_local' | 'keep_remote' | 'keep_both' | 'review'
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="review">Review Manually</option>
                    <option value="keep_both">Keep Both</option>
                    <option value="keep_local">Keep Local</option>
                    <option value="keep_remote">Keep Remote</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSyncModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
              >
                Save Sync Pair
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
