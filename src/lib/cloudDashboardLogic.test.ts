import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCloudQuotaSummary,
  computeRingGaugeGeometry,
  filterAndSortCloudSearchResults,
  formatTransferSpeed,
  mergeRecentCloudActivity,
  normalizeCloudSettings,
} from './cloudDashboardLogic';
import type { CloudQuotaEntry, CloudSearchResult, OperationRecord, SyncHistoryEntry } from '../types/fileManager';
import type { CloudActivityDoc } from './firestoreSyncService';

describe('cloudDashboardLogic — honest storage quota aggregation', () => {
  it('returns empty aggregate when no providers are connected or report finite quota', () => {
    const entries: CloudQuotaEntry[] = [
      {
        providerId: 'cloud_webdav',
        providerName: 'WebDAV',
        accountId: 'wd-1',
        accountLabel: 'Nextcloud',
        connected: true,
        quotaSupported: false,
        usedBytes: null,
        totalBytes: null,
        availableBytes: null,
        error: 'Server does not advertise RFC 4331 quota.',
        fetchedAt: Date.now(),
      },
      {
        providerId: 'cloud_onedrive',
        providerName: 'OneDrive',
        accountId: null,
        accountLabel: 'OneDrive',
        connected: false,
        quotaSupported: false,
        usedBytes: null,
        totalBytes: null,
        availableBytes: null,
        fetchedAt: Date.now(),
      },
    ];

    const summary = computeCloudQuotaSummary(entries, 85);
    assert.equal(summary.hasAggregateQuota, false);
    assert.equal(summary.aggregatePercent, null);
    assert.equal(summary.aggregateTotalBytes, 0);
    assert.equal(summary.unavailableProviders.length, 1);
    assert.equal(summary.warningTriggered, false);
  });

  it('aggregates only finite real quotas and flags warning when threshold is met', () => {
    const gb = 1024 * 1024 * 1024;
    const entries: CloudQuotaEntry[] = [
      {
        providerId: 'cloud_gdrive',
        providerName: 'Google Drive',
        accountId: 'gdrive',
        accountLabel: 'Google Drive',
        connected: true,
        quotaSupported: true,
        usedBytes: 14 * gb,
        totalBytes: 15 * gb,
        availableBytes: 1 * gb,
        fetchedAt: Date.now(),
      },
      {
        providerId: 'cloud_webdav',
        providerName: 'WebDAV',
        accountId: 'wd-1',
        accountLabel: 'NAS',
        connected: true,
        quotaSupported: true,
        usedBytes: 10 * gb,
        totalBytes: 50 * gb,
        availableBytes: 40 * gb,
        fetchedAt: Date.now(),
      },
      {
        providerId: 'cloud_webdav',
        providerName: 'WebDAV',
        accountId: 'wd-unbounded',
        accountLabel: 'Unlimited DAV',
        connected: true,
        quotaSupported: true,
        usedBytes: 5 * gb,
        totalBytes: null,
        availableBytes: null,
        unlimited: true,
        fetchedAt: Date.now(),
      },
    ];

    const summary = computeCloudQuotaSummary(entries, 85);
    assert.equal(summary.hasAggregateQuota, true);
    assert.equal(summary.finiteQuotaProviderCount, 2);
    // Only finite entries (14+10 = 24 GB of 65 GB) are summed; unbounded 5 GB is NOT mixed into total
    assert.equal(summary.aggregateUsedBytes, 24 * gb);
    assert.equal(summary.aggregateTotalBytes, 65 * gb);
    assert.equal(summary.aggregatePercent, Math.round((24 / 65) * 100));
    assert.equal(summary.hasPartialUnboundedProviders, true);
    // Google Drive is at 93% >= 85% threshold
    assert.equal(summary.warningTriggered, true);
    assert.deepEqual(summary.warningProviders, ['Google Drive']);
    assert.equal(summary.segments.length, 3);
  });
});

describe('cloudDashboardLogic — real activity merging', () => {
  it('merges Firestore, sync history, and cloud operations in descending timestamp order with zero fake entries', () => {
    const fsEvents: CloudActivityDoc[] = [
      {
        id: 'a1',
        ownerId: 'user-1',
        action: 'drive_upload',
        targetName: 'report.pdf',
        status: 'completed',
        createdAtMs: 2000,
      },
    ];
    const syncHistory: SyncHistoryEntry[] = [
      {
        id: 's1',
        syncPairId: 'p1',
        syncPairName: 'Work Docs',
        startedAt: 2500,
        completedAt: 3000,
        uploadedCount: 2,
        downloadedCount: 1,
        conflictCount: 0,
        status: 'completed',
        summary: 'Uploaded 2, downloaded 1.',
      },
    ];
    const ops: OperationRecord[] = [
      {
        id: 'o1',
        type: 'backup',
        title: 'Created verified backup zmanager_backup.zip',
        sourcePath: 'settings',
        destinationPath: 'Local Backups Vault',
        status: 'completed',
        progress: 100,
        totalBytes: 1024,
        processedBytes: 1024,
        createdAt: 1000,
        completedAt: 1500,
      },
      {
        id: 'o2',
        type: 'rename', // Non-cloud rename should be excluded
        title: 'Renamed local file',
        sourcePath: 'notes.txt',
        status: 'completed',
        progress: 100,
        totalBytes: 0,
        processedBytes: 0,
        createdAt: 4000,
        completedAt: 4000,
      },
    ];

    const merged = mergeRecentCloudActivity(fsEvents, ops, syncHistory);
    assert.equal(merged.length, 3);
    assert.equal(merged[0].id, 'sync:s1');
    assert.equal(merged[1].id, 'fs:a1');
    assert.equal(merged[2].id, 'op:o1');
  });
});

describe('cloudDashboardLogic — search filtering, sorting, settings & ring geometry', () => {
  it('filters cloud search results by provider, extension, folder, modified date, and sorts accurately', () => {
    const sample: CloudSearchResult[] = [
      {
        id: '1',
        name: 'budget_2026.pdf',
        path: 'Finance/budget_2026.pdf',
        parentPath: 'Finance',
        providerId: 'cloud_gdrive',
        providerName: 'Google Drive',
        accountId: null,
        accountLabel: 'Google Drive',
        isDirectory: false,
        size: 5000,
        modifiedAt: 2000,
        extension: 'pdf',
        mimeType: 'application/pdf',
      },
      {
        id: '2',
        name: 'alpha.pdf',
        path: 'Finance/alpha.pdf',
        parentPath: 'Finance',
        providerId: 'cloud_webdav',
        providerName: 'WebDAV',
        accountId: 'wd-1',
        accountLabel: 'Nextcloud',
        isDirectory: false,
        size: 9000,
        modifiedAt: 3000,
        extension: 'pdf',
        mimeType: 'application/pdf',
      },
      {
        id: '3',
        name: 'photo.jpg',
        path: 'Photos/photo.jpg',
        parentPath: 'Photos',
        providerId: 'cloud_webdav',
        providerName: 'WebDAV',
        accountId: 'wd-1',
        accountLabel: 'Nextcloud',
        isDirectory: false,
        size: 12000,
        modifiedAt: 1000,
        extension: 'jpg',
        mimeType: 'image/jpeg',
      },
    ];

    const pdfsByName = filterAndSortCloudSearchResults(sample, {
      extension: '.pdf',
      folder: 'Finance',
      sortBy: 'name',
      sortDirection: 'asc',
    });
    assert.deepEqual(
      pdfsByName.map((r) => r.name),
      ['alpha.pdf', 'budget_2026.pdf']
    );

    const onlyWebDav = filterAndSortCloudSearchResults(sample, {
      providerId: 'cloud_webdav',
      modifiedAfterMs: 1500,
    });
    assert.equal(onlyWebDav.length, 1);
    assert.equal(onlyWebDav[0].id, '2');
  });

  it('clamps settings bounds and calculates SVG ring stroke dashOffset accurately', () => {
    const normalized = normalizeCloudSettings({
      storageWarningThresholdPercent: 150,
      maxUploadRateKbps: -50,
      conflictPolicy: 'overwrite',
    });
    assert.equal(normalized.storageWarningThresholdPercent, 99);
    assert.equal(normalized.maxUploadRateKbps, 0);
    assert.equal(normalized.conflictPolicy, 'overwrite');

    const ring50 = computeRingGaugeGeometry(50, 40);
    assert.ok(Math.abs(ring50.dashOffset - ring50.circumference / 2) < 0.001);
    assert.equal(formatTransferSpeed(1536), '1.5 KB/s');
    assert.equal(formatTransferSpeed(0), '—');
  });
});
