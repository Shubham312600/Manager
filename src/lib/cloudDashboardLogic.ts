import type {
  CloudQuotaEntry,
  CloudSearchResult,
  CloudSettings,
  OperationRecord,
  StorageProviderId,
  SyncHistoryEntry,
} from '../types/fileManager';
import type { CloudActivityDoc } from './firestoreSyncService';

export const DEFAULT_CLOUD_SETTINGS_CLIENT: CloudSettings = {
  defaultUploadProvider: 'auto',
  defaultDownloadBehavior: 'internal_downloads',
  autoSyncEnabled: false,
  wifiOnlySync: true,
  backgroundSyncEnabled: false,
  maxUploadRateKbps: 0,
  maxDownloadRateKbps: 0,
  conflictPolicy: 'keep_both',
  notificationsEnabled: true,
  backupDestination: 'local_vault',
  storageWarningThresholdPercent: 85,
};

export interface AggregatedQuotaProviderSegment {
  key: string;
  providerId: StorageProviderId;
  providerName: string;
  accountLabel: string;
  usedBytes: number;
  totalBytes: number | null;
  percentOfOwnQuota: number | null;
  percentOfAggregateTotal: number | null;
  unlimited: boolean;
  color: string;
}

export interface CloudQuotaSummary {
  /** Number of providers reporting BOTH real usedBytes and real finite totalBytes */
  finiteQuotaProviderCount: number;
  /** True only when at least one provider reports real finite usedBytes + totalBytes */
  hasAggregateQuota: boolean;
  aggregateUsedBytes: number;
  aggregateTotalBytes: number;
  aggregatePercent: number | null;
  /** True if aggregatePercent >= warningThresholdPercent or any individual provider >= threshold */
  warningTriggered: boolean;
  warningProviders: string[];
  segments: AggregatedQuotaProviderSegment[];
  unavailableProviders: CloudQuotaEntry[];
  erroredProviders: CloudQuotaEntry[];
  /** True when some connected providers report usage without a finite cap (e.g. unlimited quota) */
  hasPartialUnboundedProviders: boolean;
}

const PROVIDER_SEGMENT_COLORS: Record<string, string> = {
  cloud_gdrive: '#2563eb',
  cloud_onedrive: '#7c3aed',
  cloud_dropbox: '#10b981',
  cloud_webdav: '#06b6d4',
  cloud_s3: '#f59e0b',
  cloud_sftp: '#6366f1',
  cloud_smb: '#ec4899',
  cloud_ftps: '#14b8a6',
};

export function normalizeCloudSettings(input?: Partial<CloudSettings> | null): CloudSettings {
  const base = { ...DEFAULT_CLOUD_SETTINGS_CLIENT, ...(input || {}) };
  const threshold = Number(base.storageWarningThresholdPercent);
  const clampedThreshold = Number.isFinite(threshold)
    ? Math.min(99, Math.max(50, Math.round(threshold)))
    : DEFAULT_CLOUD_SETTINGS_CLIENT.storageWarningThresholdPercent;

  const upCap = Number(base.maxUploadRateKbps);
  const downCap = Number(base.maxDownloadRateKbps);

  const validUploadProviders = new Set<CloudSettings['defaultUploadProvider']>([
    'auto',
    'cloud_gdrive',
    'cloud_webdav',
  ]);
  const validDownloadBehaviors = new Set<CloudSettings['defaultDownloadBehavior']>([
    'ask',
    'internal_downloads',
    'browser_download',
  ]);
  const validConflicts = new Set<CloudSettings['conflictPolicy']>([
    'keep_both',
    'overwrite',
    'skip',
  ]);
  const validBackupDest = new Set<CloudSettings['backupDestination']>([
    'local_vault',
    'webdav',
  ]);

  return {
    defaultUploadProvider: validUploadProviders.has(base.defaultUploadProvider)
      ? base.defaultUploadProvider
      : 'auto',
    defaultDownloadBehavior: validDownloadBehaviors.has(base.defaultDownloadBehavior)
      ? base.defaultDownloadBehavior
      : 'internal_downloads',
    autoSyncEnabled: Boolean(base.autoSyncEnabled),
    wifiOnlySync: Boolean(base.wifiOnlySync),
    backgroundSyncEnabled: Boolean(base.backgroundSyncEnabled),
    maxUploadRateKbps: Number.isFinite(upCap) ? Math.min(1_000_000, Math.max(0, Math.round(upCap))) : 0,
    maxDownloadRateKbps: Number.isFinite(downCap)
      ? Math.min(1_000_000, Math.max(0, Math.round(downCap)))
      : 0,
    conflictPolicy: validConflicts.has(base.conflictPolicy) ? base.conflictPolicy : 'keep_both',
    notificationsEnabled: Boolean(base.notificationsEnabled),
    backupDestination: validBackupDest.has(base.backupDestination)
      ? base.backupDestination
      : 'local_vault',
    storageWarningThresholdPercent: clampedThreshold,
  };
}

/**
 * Computes an strictly honest storage usage summary from real provider quota entries.
 * Never fabricates numbers and never combines incomparable/unreported quotas into a misleading total.
 */
export function computeCloudQuotaSummary(
  entries: CloudQuotaEntry[],
  warningThresholdPercent = 85
): CloudQuotaSummary {
  const threshold = Math.min(99, Math.max(50, Math.round(warningThresholdPercent)));
  const finiteEntries: CloudQuotaEntry[] = [];
  const unboundedEntries: CloudQuotaEntry[] = [];
  const unavailableProviders: CloudQuotaEntry[] = [];
  const erroredProviders: CloudQuotaEntry[] = [];

  for (const entry of entries) {
    if (!entry.connected) {
      if (entry.error) erroredProviders.push(entry);
      continue;
    }
    if (
      entry.quotaSupported &&
      typeof entry.usedBytes === 'number' &&
      Number.isFinite(entry.usedBytes) &&
      typeof entry.totalBytes === 'number' &&
      Number.isFinite(entry.totalBytes) &&
      entry.totalBytes > 0
    ) {
      finiteEntries.push(entry);
    } else if (
      entry.quotaSupported &&
      typeof entry.usedBytes === 'number' &&
      Number.isFinite(entry.usedBytes)
    ) {
      unboundedEntries.push(entry);
    } else if (entry.error) {
      unavailableProviders.push(entry);
    } else {
      unavailableProviders.push(entry);
    }
  }

  const aggregateUsedBytes = finiteEntries.reduce((sum, e) => sum + (e.usedBytes ?? 0), 0);
  const aggregateTotalBytes = finiteEntries.reduce((sum, e) => sum + (e.totalBytes ?? 0), 0);
  const hasAggregateQuota = finiteEntries.length > 0 && aggregateTotalBytes > 0;
  const aggregatePercent = hasAggregateQuota
    ? Math.min(100, Math.max(0, Math.round((aggregateUsedBytes / aggregateTotalBytes) * 100)))
    : null;

  const warningProviders: string[] = [];

  const segments: AggregatedQuotaProviderSegment[] = [...finiteEntries, ...unboundedEntries].map(
    (entry, idx) => {
      const used = Math.max(0, entry.usedBytes ?? 0);
      const total = entry.totalBytes && entry.totalBytes > 0 ? entry.totalBytes : null;
      const pctOwn = total ? Math.min(100, Math.round((used / total) * 100)) : null;
      if (pctOwn !== null && pctOwn >= threshold) {
        warningProviders.push(entry.accountLabel || entry.providerName);
      }
      const pctAggregate =
        hasAggregateQuota && total
          ? Math.min(100, (used / aggregateTotalBytes) * 100)
          : null;
      return {
        key: `${entry.providerId}:${entry.accountId ?? idx}`,
        providerId: entry.providerId,
        providerName: entry.providerName,
        accountLabel: entry.accountLabel || entry.providerName,
        usedBytes: used,
        totalBytes: total,
        percentOfOwnQuota: pctOwn,
        percentOfAggregateTotal: pctAggregate,
        unlimited: Boolean(entry.unlimited) || total === null,
        color: PROVIDER_SEGMENT_COLORS[entry.providerId] || '#3b82f6',
      };
    }
  );

  const warningTriggered =
    (aggregatePercent !== null && aggregatePercent >= threshold) || warningProviders.length > 0;

  return {
    finiteQuotaProviderCount: finiteEntries.length,
    hasAggregateQuota,
    aggregateUsedBytes,
    aggregateTotalBytes,
    aggregatePercent,
    warningTriggered,
    warningProviders,
    segments,
    unavailableProviders,
    erroredProviders,
    hasPartialUnboundedProviders: unboundedEntries.length > 0,
  };
}

export interface UnifiedCloudActivityItem {
  id: string;
  source: 'firestore' | 'backend_operation' | 'sync_history';
  providerId: StorageProviderId | 'system';
  providerLabel: string;
  title: string;
  subtitle?: string;
  timestampMs: number;
  status: 'success' | 'failed' | 'running' | 'cancelled';
  errorDetail?: string | null;
}

const FIRESTORE_ACTION_LABELS: Record<string, string> = {
  drive_upload: 'Uploaded to Google Drive',
  drive_mkdir: 'Created folder in Google Drive',
  drive_rename: 'Renamed in Google Drive',
  drive_edit: 'Updated in Google Drive',
  drive_trash: 'Moved to Drive Trash',
  drive_restore: 'Restored in Google Drive',
  drive_delete: 'Deleted from Google Drive',
  drive_download: 'Downloaded from Google Drive',
  drive_import_local: 'Imported from Google Drive',
  settings_sync: 'Synced cloud preferences',
};

function inferProviderFromOperation(op: OperationRecord): {
  providerId: StorageProviderId | 'system';
  providerLabel: string;
} {
  const combined = `${op.title} ${op.sourcePath} ${op.destinationPath || ''}`.toLowerCase();
  if (combined.includes('gdrive') || combined.includes('google drive')) {
    return { providerId: 'cloud_gdrive', providerLabel: 'Google Drive' };
  }
  if (combined.includes('webdav') || combined.includes('nextcloud') || combined.includes('owncloud')) {
    return { providerId: 'cloud_webdav', providerLabel: 'WebDAV' };
  }
  if (combined.includes('onedrive')) {
    return { providerId: 'cloud_onedrive', providerLabel: 'OneDrive' };
  }
  if (combined.includes('dropbox')) {
    return { providerId: 'cloud_dropbox', providerLabel: 'Dropbox' };
  }
  return { providerId: 'system', providerLabel: 'Manager' };
}

/**
 * Merges real Firestore cloud activity, backend cloud/sync/backup operations, and sync history
 * into a single reverse-chronological timeline. Never fabricates events.
 */
export function mergeRecentCloudActivity(
  firestoreActivity: CloudActivityDoc[],
  backendOperations: OperationRecord[],
  syncHistory: SyncHistoryEntry[],
  limit = 50
): UnifiedCloudActivityItem[] {
  const items: UnifiedCloudActivityItem[] = [];
  const seenIds = new Set<string>();

  for (const act of firestoreActivity) {
    const key = `fs:${act.id}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    const verb = FIRESTORE_ACTION_LABELS[act.action] || act.action.replace(/_/g, ' ');
    const isDrive = act.action.startsWith('drive_');
    items.push({
      id: key,
      source: 'firestore',
      providerId: isDrive ? 'cloud_gdrive' : 'system',
      providerLabel: isDrive ? 'Google Drive' : 'Account Sync',
      title: `${verb}: ${act.targetName}`,
      timestampMs: act.createdAtMs || 0,
      status: act.status === 'failed' ? 'failed' : 'success',
      errorDetail: act.status === 'failed' ? 'Cloud operation reported failure.' : null,
    });
  }

  for (const hist of syncHistory) {
    const key = `sync:${hist.id}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    items.push({
      id: key,
      source: 'sync_history',
      providerId: 'cloud_webdav',
      providerLabel: 'Folder Sync',
      title: `Synced "${hist.syncPairName}"`,
      subtitle: hist.summary,
      timestampMs: hist.completedAt || hist.startedAt || 0,
      status: hist.status === 'failed' ? 'failed' : 'success',
      errorDetail: hist.status === 'conflicts' ? hist.summary : null,
    });
  }

  const cloudRelevantTypes = new Set<OperationRecord['type']>([
    'upload',
    'download',
    'sync',
    'backup',
    'copy',
    'move',
    'restore',
  ]);

  for (const op of backendOperations) {
    if (!cloudRelevantTypes.has(op.type)) continue;
    // Skip generic local-only copy/move operations unless they involve cloud/sync/backup
    const text = `${op.title} ${op.sourcePath} ${op.destinationPath || ''}`.toLowerCase();
    const isCloudOrBackup =
      op.type === 'upload' ||
      op.type === 'download' ||
      op.type === 'sync' ||
      op.type === 'backup' ||
      text.includes('cloud_') ||
      text.includes('webdav') ||
      text.includes('drive');
    if (!isCloudOrBackup) continue;

    const key = `op:${op.id}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    const provider = inferProviderFromOperation(op);
    items.push({
      id: key,
      source: 'backend_operation',
      providerId: provider.providerId,
      providerLabel: provider.providerLabel,
      title: op.title,
      subtitle: op.destinationPath ? `${op.sourcePath} → ${op.destinationPath}` : op.sourcePath,
      timestampMs: op.completedAt || op.createdAt || 0,
      status:
        op.status === 'failed'
          ? 'failed'
          : op.status === 'cancelled'
          ? 'cancelled'
          : op.status === 'running' || op.status === 'queued'
          ? 'running'
          : 'success',
      errorDetail: op.errorMessage || null,
    });
  }

  items.sort((a, b) => b.timestampMs - a.timestampMs);
  return items.slice(0, Math.max(1, limit));
}

export interface CloudSearchFilterOptions {
  query?: string;
  extension?: string;
  providerId?: StorageProviderId | 'all';
  folder?: string;
  modifiedAfterMs?: number | null;
  sortBy?: 'name' | 'size' | 'modifiedAt';
  sortDirection?: 'asc' | 'desc';
}

export function filterAndSortCloudSearchResults(
  results: CloudSearchResult[],
  options: CloudSearchFilterOptions
): CloudSearchResult[] {
  const qLower = (options.query || '').trim().toLowerCase();
  const extLower = (options.extension || '').trim().replace(/^\./, '').toLowerCase();
  const folderLower = (options.folder || '').trim().replace(/^\/+|\/+$/g, '').toLowerCase();

  const filtered = results.filter((item) => {
    if (options.providerId && options.providerId !== 'all' && item.providerId !== options.providerId) {
      return false;
    }
    if (qLower) {
      const hay = `${item.name} ${item.path} ${item.accountLabel}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    if (extLower) {
      if (item.isDirectory) return false;
      const itemExt = (item.extension || item.name.split('.').pop() || '').toLowerCase();
      if (itemExt !== extLower) return false;
    }
    if (folderLower) {
      const pathLower = item.path.toLowerCase();
      const parentLower = item.parentPath.toLowerCase();
      if (!pathLower.startsWith(folderLower) && !parentLower.includes(folderLower)) {
        return false;
      }
    }
    if (options.modifiedAfterMs && item.modifiedAt < options.modifiedAfterMs) {
      return false;
    }
    return true;
  });

  const sortBy = options.sortBy || 'modifiedAt';
  const dir = options.sortDirection === 'asc' ? 1 : -1;

  return filtered.sort((a, b) => {
    if (sortBy === 'name') {
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * dir;
    }
    if (sortBy === 'size') {
      return (a.size - b.size) * dir;
    }
    return (a.modifiedAt - b.modifiedAt) * dir;
  });
}

export function formatTransferSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '—';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function computeRingGaugeGeometry(percent: number | null, radius = 42): {
  circumference: number;
  dashOffset: number;
  clampedPercent: number;
} {
  const circumference = 2 * Math.PI * radius;
  const clampedPercent =
    percent === null || !Number.isFinite(percent) ? 0 : Math.min(100, Math.max(0, percent));
  const dashOffset = circumference * (1 - clampedPercent / 100);
  return { circumference, dashOffset, clampedPercent };
}
