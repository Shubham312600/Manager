import React, { useEffect, useState } from 'react';
import {
  Bell,
  CloudCog,
  HardDrive,
  RefreshCw,
  Save,
  Shield,
  Sliders,
  Wifi,
  X,
} from 'lucide-react';
import { normalizeCloudSettings } from '../../lib/cloudDashboardLogic';
import type { CloudSettings } from '../../types/fileManager';
import { useModalEscape } from './useModalEscape';

interface CloudSettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: CloudSettings;
  isNativeAndroid: boolean;
  onSave: (next: CloudSettings) => Promise<void>;
  onOpenManageProviders: () => void;
}

export const CloudSettingsModal: React.FC<CloudSettingsModalProps> = ({
  open,
  onClose,
  settings,
  isNativeAndroid,
  onSave,
  onOpenManageProviders,
}) => {
  const [draft, setDraft] = useState<CloudSettings>(() => normalizeCloudSettings(settings));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(normalizeCloudSettings(settings));
    }
  }, [open, settings]);

  useModalEscape(open, onClose);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(normalizeCloudSettings(draft));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <CloudCog className="w-5 h-5 text-blue-600 dark:text-sky-400" />
            <div>
              <h2
                id="cloud-settings-title"
                className="text-base font-display font-bold text-slate-900 dark:text-white"
              >
                Cloud Settings &amp; Preferences
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Persisted to local SQLite preferences (never stores passwords or OAuth tokens)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cloud settings"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-5 text-xs">
          {/* Upload & Download Defaults */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="cs-upload-prov" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Default Upload Provider
              </label>
              <select
                id="cs-upload-prov"
                value={draft.defaultUploadProvider}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    defaultUploadProvider: e.target.value as CloudSettings['defaultUploadProvider'],
                  }))
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="auto">Auto (first connected provider)</option>
                <option value="cloud_gdrive">Google Drive</option>
                <option value="cloud_webdav">WebDAV (default server)</option>
              </select>
            </div>

            <div>
              <label htmlFor="cs-download-beh" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Default Download Behavior
              </label>
              <select
                id="cs-download-beh"
                value={draft.defaultDownloadBehavior}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    defaultDownloadBehavior: e.target.value as CloudSettings['defaultDownloadBehavior'],
                  }))
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="internal_downloads">Save to Internal Downloads</option>
                <option value="browser_download">Direct Browser Download</option>
                <option value="ask">Ask Destination Every Time</option>
              </select>
            </div>
          </div>

          {/* Sync & Network Policies */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-blue-600 dark:text-sky-400" />
              Sync &amp; Background Policy
            </div>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-slate-700 dark:text-slate-200">Automatic sync on app launch</span>
              <input
                type="checkbox"
                checked={draft.autoSyncEnabled}
                onChange={(e) => setDraft((d) => ({ ...d, autoSyncEnabled: e.target.checked }))}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-slate-400" />
                Wi-Fi / unmetered networks only
              </span>
              <input
                type="checkbox"
                checked={draft.wifiOnlySync}
                onChange={(e) => setDraft((d) => ({ ...d, wifiOnlySync: e.target.checked }))}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-slate-700 dark:text-slate-200">
                  Android WorkManager background sync
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isNativeAndroid
                    ? 'Native WorkManager bridge detected on this Android device.'
                    : 'Configured for Android APK runtime; web tabs do not run closed background workers.'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={draft.backgroundSyncEnabled}
                onChange={(e) => setDraft((d) => ({ ...d, backgroundSyncEnabled: e.target.checked }))}
                className="w-4 h-4 accent-blue-600"
              />
            </label>
          </div>

          {/* Conflict Resolution, Backup Destination & Speed Caps */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="cs-conflict" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Conflict Resolution Preference
              </label>
              <select
                id="cs-conflict"
                value={draft.conflictPolicy}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    conflictPolicy: e.target.value as CloudSettings['conflictPolicy'],
                  }))
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="keep_both">Keep Both (auto-rename)</option>
                <option value="overwrite">Overwrite Existing</option>
                <option value="skip">Skip Existing Files</option>
              </select>
            </div>

            <div>
              <label htmlFor="cs-backup-dest" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Preferred Backup Vault
              </label>
              <select
                id="cs-backup-dest"
                value={draft.backupDestination}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    backupDestination: e.target.value as CloudSettings['backupDestination'],
                  }))
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="local_vault">Local Verified Backups Vault</option>
                <option value="webdav">Local Vault + WebDAV Copy</option>
              </select>
            </div>

            <div>
              <label htmlFor="cs-up-cap" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Upload Rate Limit (KB/s, 0 = unlimited)
              </label>
              <input
                id="cs-up-cap"
                type="number"
                min={0}
                max={1000000}
                value={draft.maxUploadRateKbps}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, maxUploadRateKbps: Number(e.target.value) || 0 }))
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="cs-down-cap" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Download Rate Limit (KB/s, 0 = unlimited)
              </label>
              <input
                id="cs-down-cap"
                type="number"
                min={0}
                max={1000000}
                value={draft.maxDownloadRateKbps}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, maxDownloadRateKbps: Number(e.target.value) || 0 }))
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
              />
            </div>
          </div>

          {/* Storage Warning Threshold & Notifications */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <label htmlFor="cs-threshold" className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <HardDrive className="w-4 h-4 text-amber-500" />
                Storage Warning Threshold
              </label>
              <span className="font-bold text-blue-600 dark:text-sky-400 tabular-nums">
                {draft.storageWarningThresholdPercent}%
              </span>
            </div>
            <input
              id="cs-threshold"
              type="range"
              min={50}
              max={99}
              value={draft.storageWarningThresholdPercent}
              onChange={(e) =>
                setDraft((d) => ({ ...d, storageWarningThresholdPercent: Number(e.target.value) }))
              }
              className="w-full accent-blue-600 cursor-pointer"
            />
            <label className="flex items-center justify-between gap-3 cursor-pointer pt-1">
              <span className="text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-slate-400" />
                Show cloud operation &amp; quota notifications
              </span>
              <input
                type="checkbox"
                checked={draft.notificationsEnabled}
                onChange={(e) => setDraft((d) => ({ ...d, notificationsEnabled: e.target.checked }))}
                className="w-4 h-4 accent-blue-600"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenManageProviders();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              Manage Providers
            </button>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400 hidden sm:inline-flex items-center gap-1">
                <Shield className="w-3 h-3" />
                Non-secret settings only
              </span>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Saving…' : 'Save Cloud Settings'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
