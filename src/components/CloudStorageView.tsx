import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFirebase } from '../context/FirebaseContext';
import { api, type CloudProviderCatalogItem } from '../lib/api';
import { isNativeAndroid } from '../lib/capacitorNative';
import {
  DEFAULT_CLOUD_SETTINGS_CLIENT,
  mergeRecentCloudActivity,
  normalizeCloudSettings,
} from '../lib/cloudDashboardLogic';
import { DriveAuthError, getDriveAbout } from '../lib/googleDriveService';
import type {
  BookmarkEntry,
  CloudAccount,
  CloudQuotaEntry,
  CloudSettings,
  OperationRecord,
  StorageProviderId,
  SyncHistoryEntry,
  UserPreferences,
} from '../types/fileManager';
import { CloudActivityAndBookmarks } from './cloud/CloudActivityAndBookmarks';
import { CloudHeaderAndProfile } from './cloud/CloudHeaderAndProfile';
import { CloudProgressTray, type ActiveCloudTask } from './cloud/CloudProgressTray';
import { CloudQuickActionModals } from './cloud/CloudQuickActionModals';
import { CloudSearchModal } from './cloud/CloudSearchModal';
import { CloudSettingsModal } from './cloud/CloudSettingsModal';
import { CloudUsageDashboard } from './cloud/CloudUsageDashboard';
import { ConnectedProvidersSection } from './cloud/ConnectedProvidersSection';
import { SecurityTrustBanner } from './cloud/SecurityInfoModal';

interface CloudStorageViewProps {
  onBrowseAccount?: (
    providerId: StorageProviderId,
    accountId: string,
    label: string,
    initialPath?: string
  ) => void;
  onOpenGoogleDrive: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onAccountsChanged?: () => void;
  onOpenDrawer?: () => void;
  theme?: 'light' | 'dark' | 'system';
  onToggleTheme?: () => void;
  preferences?: UserPreferences;
  onUpdatePreferences?: (patch: Partial<UserPreferences>) => Promise<void>;
}

export const CloudStorageView: React.FC<CloudStorageViewProps> = ({
  onBrowseAccount,
  onOpenGoogleDrive,
  onNotify,
  onAccountsChanged,
  onOpenDrawer,
  theme = 'light',
  onToggleTheme,
  preferences,
  onUpdatePreferences,
}) => {
  const {
    user: firebaseUser,
    hasDriveToken,
    getDriveToken,
    invalidateDriveToken,
    cloudActivity,
  } = useFirebase();

  const [webdavAccounts, setWebdavAccounts] = useState<CloudAccount[]>([]);
  const [sftpAccounts, setSftpAccounts] = useState<CloudAccount[]>([]);
  const [providerCatalog, setProviderCatalog] = useState<CloudProviderCatalogItem[]>([]);
  const [backendLoadError, setBackendLoadError] = useState<string | null>(null);
  const [quotas, setQuotas] = useState<CloudQuotaEntry[]>([]);
  const [quotasLoading, setQuotasLoading] = useState(false);
  const [quotaError, setQuotaError] = useState<string | null>(null);

  const [backendOps, setBackendOps] = useState<OperationRecord[]>([]);
  const [syncHistory, setSyncHistory] = useState<SyncHistoryEntry[]>([]);
  const [localBookmarks, setLocalBookmarks] = useState<BookmarkEntry[]>([]);
  const [localCloudSettings, setLocalCloudSettings] = useState<CloudSettings>(() =>
    normalizeCloudSettings(preferences?.cloudSettings)
  );

  const [manageProvidersOpen, setManageProvidersOpen] = useState(false);
  const [cloudSearchOpen, setCloudSearchOpen] = useState(false);
  const [cloudSettingsOpen, setCloudSettingsOpen] = useState(false);
  const [activeTasks, setActiveTasks] = useState<ActiveCloudTask[]>([]);
  const mountedRef = useRef(true);
  const quotaSeqRef = useRef(0);
  const backendSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (preferences?.cloudSettings) {
      setLocalCloudSettings(normalizeCloudSettings(preferences.cloudSettings));
    }
  }, [preferences?.cloudSettings]);

  const upsertTask = useCallback((task: ActiveCloudTask) => {
    setActiveTasks((prev) => {
      const idx = prev.findIndex((t) => t.id === task.id);
      if (idx === -1) return [task, ...prev].slice(0, 8);
      const copy = [...prev];
      copy[idx] = task;
      return copy;
    });
  }, []);

  const loadCloudBackends = useCallback(async () => {
    const seq = ++backendSeqRef.current;
    try {
      const [acctRes, catRes, opsRes, syncRes, bmRes] = await Promise.all([
        api.getCloudAccounts(),
        api.getCloudCatalog(),
        api.getOperations().catch(() => ({ operations: [] as OperationRecord[] })),
        api.getSyncPairs().catch(() => ({ pairs: [], history: [] as SyncHistoryEntry[] })),
        api.getBookmarks().catch(() => ({ bookmarks: [] as BookmarkEntry[] })),
      ]);
      if (!mountedRef.current || seq !== backendSeqRef.current) return;
      setBackendLoadError(null);
      setWebdavAccounts(
        Array.isArray(acctRes?.accounts)
          ? acctRes.accounts.filter((a) => a.providerId === 'cloud_webdav')
          : []
      );
      setSftpAccounts(
        Array.isArray(acctRes?.accounts)
          ? acctRes.accounts.filter((a) => a.providerId === 'cloud_sftp')
          : []
      );
      setProviderCatalog(Array.isArray(catRes?.providers) ? catRes.providers : []);
      setBackendOps(Array.isArray(opsRes?.operations) ? opsRes.operations : []);
      setSyncHistory(Array.isArray(syncRes?.history) ? syncRes.history : []);
      setLocalBookmarks(Array.isArray(bmRes?.bookmarks) ? bmRes.bookmarks : []);
    } catch (err) {
      if (!mountedRef.current || seq !== backendSeqRef.current) return;
      setBackendLoadError(
        err instanceof Error
          ? err.message
          : 'Cannot reach the local backend server. Start it with "npm run dev" and retry.'
      );
    }
  }, []);

  const loadLiveQuotas = useCallback(async () => {
    const seq = ++quotaSeqRef.current;
    setQuotasLoading(true);
    setQuotaError(null);
    const collected: CloudQuotaEntry[] = [];
    const errors: string[] = [];

    // 1. Live Google Drive storageQuota via Drive v3 API (only when really connected)
    if (firebaseUser && hasDriveToken) {
      const token = await getDriveToken();
      if (!mountedRef.current || seq !== quotaSeqRef.current) return;
      if (token) {
        try {
          const about = await getDriveAbout(token);
          const used = about.storageQuota.usage;
          const limit = about.storageQuota.limit;
          collected.push({
            providerId: 'cloud_gdrive',
            providerName: 'Google Drive',
            accountId: firebaseUser.uid,
            accountLabel: 'Google Drive',
            connected: true,
            quotaSupported: true,
            usedBytes: used,
            totalBytes: limit,
            availableBytes: limit !== null ? Math.max(0, limit - used) : null,
            unlimited: limit === null,
            fetchedAt: Date.now(),
          });
        } catch (err) {
          if (err instanceof DriveAuthError) {
            invalidateDriveToken();
          }
          const msg = err instanceof Error ? err.message : 'Unable to fetch Google Drive quota.';
          errors.push(`Google Drive: ${msg}`);
          collected.push({
            providerId: 'cloud_gdrive',
            providerName: 'Google Drive',
            accountId: firebaseUser.uid,
            accountLabel: 'Google Drive',
            connected: true,
            quotaSupported: false,
            usedBytes: null,
            totalBytes: null,
            availableBytes: null,
            error: msg,
            fetchedAt: Date.now(),
          });
        }
      }
    }

    if (!mountedRef.current || seq !== quotaSeqRef.current) return;

    // 2. Live WebDAV RFC 4331 quotas via backend
    try {
      const wdQuotaRes = await api.getCloudQuotas();
      if (Array.isArray(wdQuotaRes?.quotas)) {
        collected.push(...wdQuotaRes.quotas);
      }
    } catch (err) {
      errors.push(
        err instanceof Error ? err.message : 'Could not fetch WebDAV quotas from backend.'
      );
    }

    if (!mountedRef.current || seq !== quotaSeqRef.current) return;
    setQuotas(collected);
    setQuotaError(errors.length > 0 ? errors.join(' · ') : null);
    setQuotasLoading(false);
  }, [firebaseUser, hasDriveToken, getDriveToken, invalidateDriveToken]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadCloudBackends(), loadLiveQuotas()]);
  }, [loadCloudBackends, loadLiveQuotas]);

  useEffect(() => {
    void loadCloudBackends();
  }, [loadCloudBackends]);

  useEffect(() => {
    void loadLiveQuotas();
  }, [loadLiveQuotas, webdavAccounts.length]);

  const unifiedActivities = useMemo(
    () => mergeRecentCloudActivity(cloudActivity, backendOps, syncHistory, 40),
    [cloudActivity, backendOps, syncHistory]
  );

  const handleSaveCloudSettings = async (next: CloudSettings) => {
    const normalized = normalizeCloudSettings(next);
    setLocalCloudSettings(normalized);
    try {
      if (onUpdatePreferences) {
        await onUpdatePreferences({ cloudSettings: normalized });
      } else {
        await api.updatePreferences({ cloudSettings: normalized });
      }
      onNotify('Cloud settings saved', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save cloud settings.', 'error');
    }
  };

  return (
    <div className="min-h-full bg-[#f3f6fc] dark:bg-[#070b14] pb-6">
      {/* Deep Royal Blue Hero Header + Overlapping Vivid Gradient Account Card */}
      <CloudHeaderAndProfile
        theme={theme}
        onToggleTheme={onToggleTheme}
        onOpenDrawer={onOpenDrawer}
        onOpenCloudSearch={() => setCloudSearchOpen(true)}
        onOpenCloudSettings={() => setCloudSettingsOpen(true)}
        onOpenGoogleDrive={onOpenGoogleDrive}
        onAccountsChanged={() => {
          onAccountsChanged?.();
          void refreshAll();
        }}
        onNotify={onNotify}
      />

      {/* Responsive Main Container (full mobile width → clean desktop max-w-6xl) */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-5 space-y-5">
        {/* Live Operations Progress Tray (only visible when active/recent tasks exist) */}
        <CloudProgressTray
          tasks={activeTasks}
          onDismiss={(id) => setActiveTasks((prev) => prev.filter((t) => t.id !== id))}
          onClearCompleted={() =>
            setActiveTasks((prev) => prev.filter((t) => t.status === 'running'))
          }
          isNativeAndroid={isNativeAndroid()}
        />

        {/* Cloud Storage Usage Dashboard (Real Quotas Only) */}
        <CloudUsageDashboard
          quotas={quotas}
          loading={quotasLoading}
          error={quotaError}
          warningThresholdPercent={
            localCloudSettings.storageWarningThresholdPercent ??
            DEFAULT_CLOUD_SETTINGS_CLIENT.storageWarningThresholdPercent
          }
          onRefresh={() => void loadLiveQuotas()}
          onOpenManageProviders={() => setManageProvidersOpen(true)}
        />

        {/* Connected Providers Grid + Manage All Providers Modal */}
        <ConnectedProvidersSection
          webdavAccounts={webdavAccounts}
          sftpAccounts={sftpAccounts}
          providerCatalog={providerCatalog}
          backendLoadError={backendLoadError}
          manageModalOpen={manageProvidersOpen}
          onSetManageModalOpen={setManageProvidersOpen}
          onRefreshBackends={refreshAll}
          onBrowseAccount={onBrowseAccount}
          onOpenGoogleDrive={onOpenGoogleDrive}
          onAccountsChanged={onAccountsChanged}
          onNotify={onNotify}
        />

        {/* 2x2 Quick Actions Grid + Upload / Sync / Transfer / Backup Modals */}
        <CloudQuickActionModals
          webdavAccounts={webdavAccounts}
          cloudSettings={localCloudSettings}
          onRefreshAll={refreshAll}
          onUpsertTask={upsertTask}
          onOpenManageProviders={() => setManageProvidersOpen(true)}
          onNotify={onNotify}
        />

        {/* Recent Activity Timeline + Persistent Cloud Bookmarks */}
        <CloudActivityAndBookmarks
          activities={unifiedActivities}
          localBookmarks={localBookmarks}
          webdavAccounts={webdavAccounts}
          onRefreshBookmarks={loadCloudBackends}
          onOpenGoogleDrive={onOpenGoogleDrive}
          onBrowseAccount={onBrowseAccount}
          onNotify={onNotify}
        />

        {/* Security & Trust Footer Banner + Security Architecture Modal */}
        <SecurityTrustBanner />
      </div>

      {/* Multi-Provider Cloud Search Modal */}
      <CloudSearchModal
        open={cloudSearchOpen}
        onClose={() => setCloudSearchOpen(false)}
        webdavAccounts={webdavAccounts}
        onOpenGoogleDrive={onOpenGoogleDrive}
        onBrowseAccount={onBrowseAccount}
      />

      {/* Dedicated Cloud Settings Modal */}
      <CloudSettingsModal
        open={cloudSettingsOpen}
        onClose={() => setCloudSettingsOpen(false)}
        settings={localCloudSettings}
        isNativeAndroid={isNativeAndroid()}
        onSave={handleSaveCloudSettings}
        onOpenManageProviders={() => setManageProvidersOpen(true)}
      />
    </div>
  );
};
