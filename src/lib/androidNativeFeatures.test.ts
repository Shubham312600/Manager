import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  mediaStoreItemToStorageItem,
  mergeDeduplicatedMediaItems,
  toMediaStoreCategory,
  validateWorkManagerSyncConfig,
} from './androidNativeHelpers';
import {
  cancelNativeBackgroundSync,
  getNativeBackgroundSyncJobs,
  getNativeMediaPermissionStatus,
  hasNativeMediaStoreBridge,
  hasNativeWorkManagerBridge,
  queryNativeMediaStoreCategory,
  runNativeBackgroundSyncNow,
  scheduleNativeBackgroundSync,
  type NativeMediaStoreItem,
} from './capacitorNative';

test('validateWorkManagerSyncConfig enforces HTTPS, blocks SSRF/unavailable providers, and clamps intervals >= 15m', () => {
  // Rejects unconfigured / unsupported cloud providers honestly
  const gdrive = validateWorkManagerSyncConfig({
    jobId: 'sync_gdrive',
    providerId: 'cloud_gdrive',
    intervalMinutes: 30,
  });
  assert.equal(gdrive.ok, false);
  if (!gdrive.ok) assert.match(gdrive.error, /not available/i);

  // Rejects non-HTTPS WebDAV
  const httpWd = validateWorkManagerSyncConfig({
    jobId: 'wd_1',
    providerId: 'cloud_webdav',
    remoteEndpointUrl: 'http://dav.example.com/files',
  });
  assert.equal(httpWd.ok, false);
  if (!httpWd.ok) assert.match(httpWd.error, /HTTPS/i);

  // Rejects loopback & cloud metadata SSRF endpoints
  for (const bad of ['https://localhost/dav', 'https://127.0.0.1/dav', 'https://169.254.169.254/latest']) {
    const res = validateWorkManagerSyncConfig({
      jobId: 'wd_bad',
      providerId: 'cloud_webdav',
      remoteEndpointUrl: bad,
    });
    assert.equal(res.ok, false, `Expected ${bad} to be blocked`);
  }

  // Accepts valid HTTPS WebDAV and clamps interval < 15 to 15 minutes
  const valid = validateWorkManagerSyncConfig({
    jobId: 'webdav/home sync',
    providerId: 'cloud_webdav',
    remoteEndpointUrl: 'https://cloud.example.com/remote.php/dav/files/alice',
    intervalMinutes: 5,
    requiresUnmeteredNetwork: true,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.normalized.jobId, 'webdav_home_sync');
    assert.equal(valid.normalized.intervalMinutes, 15);
    assert.equal(valid.normalized.requiresUnmeteredNetwork, true);
  }
});

test('WorkManager bridge returns honest unavailability on web and delegates scheduling, status, and cancellation on Android', () => {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const prevWindow = g.window;

  try {
    // 1. Browser / non-Android runtime without NexusNative bridge
    delete g.window;
    assert.equal(hasNativeWorkManagerBridge(), false);
    const webSched = scheduleNativeBackgroundSync({
      jobId: 'web_test',
      providerId: 'local_index',
      intervalMinutes: 30,
    });
    assert.equal(webSched.ok, false);
    assert.match(webSched.error || '', /native Android APK/i);

    // 2. Simulated native Android NexusNative bridge
    const scheduledStore = new Map<string, Record<string, unknown>>();
    g.window = {
      NexusNative: {
        scheduleBackgroundSync: (configJson: string) => {
          const cfg = JSON.parse(configJson) as Record<string, unknown>;
          const jobId = String(cfg.jobId);
          scheduledStore.set(jobId, {
            jobId,
            providerId: cfg.providerId,
            uniqueWorkName: `zmanager_sync_periodic_${jobId}`,
            mode: 'periodic',
            state: 'enqueued',
            runAttemptCount: 0,
            progressPercent: 0,
            progressStage: '',
            itemsProcessed: 0,
            intervalMinutes: Math.max(15, Number(cfg.intervalMinutes ?? 60)),
            requiresUnmeteredNetwork: Boolean(cfg.requiresUnmeteredNetwork),
            requiresBatteryNotLow: Boolean(cfg.requiresBatteryNotLow),
            requiresCharging: Boolean(cfg.requiresCharging),
            updatedAt: Date.now(),
          });
          return JSON.stringify({
            ok: true,
            jobId,
            uniqueWorkName: `zmanager_sync_periodic_${jobId}`,
            intervalMinutes: Math.max(15, Number(cfg.intervalMinutes ?? 60)),
          });
        },
        runBackgroundSyncNow: (configJson: string) => {
          const cfg = JSON.parse(configJson) as Record<string, unknown>;
          return JSON.stringify({
            ok: true,
            jobId: cfg.jobId,
            uniqueWorkName: `zmanager_sync_once_${cfg.jobId}`,
          });
        },
        cancelBackgroundSync: (jobId: string) => {
          scheduledStore.delete(jobId);
          return JSON.stringify({ ok: true, jobId, cancelled: true });
        },
        getBackgroundSyncJobs: () =>
          JSON.stringify({
            ok: true,
            jobs: Array.from(scheduledStore.values()),
          }),
      },
    };

    assert.equal(hasNativeWorkManagerBridge(), true);

    const sched = scheduleNativeBackgroundSync({
      jobId: 'webdav_acc1',
      providerId: 'cloud_webdav',
      remoteEndpointUrl: 'https://dav.example.com/files',
      intervalMinutes: 30,
      requiresUnmeteredNetwork: true,
    });
    assert.equal(sched.ok, true);
    assert.equal(sched.uniqueWorkName, 'zmanager_sync_periodic_webdav_acc1');

    // Duplicate schedule updates same unique key (no duplicate job entries)
    scheduleNativeBackgroundSync({
      jobId: 'webdav_acc1',
      providerId: 'cloud_webdav',
      remoteEndpointUrl: 'https://dav.example.com/files',
      intervalMinutes: 60,
      requiresUnmeteredNetwork: false,
    });
    const list1 = getNativeBackgroundSyncJobs();
    assert.equal(list1.ok, true);
    assert.equal(list1.jobs.length, 1);
    assert.equal(list1.jobs[0].intervalMinutes, 60);

    const immediate = runNativeBackgroundSyncNow({
      jobId: 'webdav_acc1',
      providerId: 'cloud_webdav',
      remoteEndpointUrl: 'https://dav.example.com/files',
    });
    assert.equal(immediate.ok, true);

    const cancelRes = cancelNativeBackgroundSync('webdav_acc1');
    assert.equal(cancelRes.ok, true);
    assert.equal(getNativeBackgroundSyncJobs().jobs.length, 0);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
});

test('MediaStore bridge handles permission denial, pagination, deduplication, and StorageItem mapping', () => {
  assert.equal(toMediaStoreCategory('images'), 'images');
  assert.equal(toMediaStoreCategory('DOCUMENTS'), 'documents');
  assert.equal(toMediaStoreCategory('downloads'), 'downloads');
  assert.equal(toMediaStoreCategory('archives'), null);

  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const prevWindow = g.window;

  try {
    // 1. Denied permission state returns empty list cleanly without crashing
    g.window = {
      NexusNative: {
        getMediaStorePermissionStatus: () =>
          JSON.stringify({
            ok: true,
            sdkInt: 34,
            allFilesAccess: false,
            images: 'partial',
            videos: 'denied',
            audio: 'granted',
            documents: 'partial',
            downloads: 'partial',
          }),
        queryMediaStoreCategory: (category: string, limit: number, offset: number) => {
          if (category === 'videos') {
            return JSON.stringify({
              ok: false,
              category: 'videos',
              permissionState: 'denied',
              items: [],
              totalCount: 0,
              limit,
              offset,
              hasMore: false,
              error: 'Media permission denied for videos.',
            });
          }
          const page1: NativeMediaStoreItem[] = [
            {
              id: 'mediastore:images:101',
              mediaId: 101,
              contentUri: 'content://media/external/images/media/101',
              name: 'IMG_001.jpg',
              relativePath: 'DCIM/Camera/',
              path: 'DCIM/Camera/IMG_001.jpg',
              mimeType: 'image/jpeg',
              size: 204800,
              modifiedAt: 1730000000000,
              dateAdded: 1730000000000,
              bucketName: 'Camera',
              category: 'images',
              source: 'mediastore',
              width: 1920,
              height: 1080,
            },
            // Intentional duplicate URI from MediaStore provider to verify deduplication
            {
              id: 'mediastore:images:101-dup',
              mediaId: 101,
              contentUri: 'content://media/external/images/media/101',
              name: 'IMG_001.jpg',
              relativePath: 'DCIM/Camera/',
              path: 'DCIM/Camera/IMG_001.jpg',
              mimeType: 'image/jpeg',
              size: 204800,
              modifiedAt: 1730000000000,
              dateAdded: 1730000000000,
              bucketName: 'Camera',
              category: 'images',
              source: 'mediastore',
            },
          ];
          return JSON.stringify({
            ok: true,
            category: 'images',
            permissionState: 'partial',
            items: offset === 0 ? page1 : [],
            totalCount: 3,
            limit,
            offset,
            hasMore: offset === 0,
          });
        },
      },
    };

    assert.equal(hasNativeMediaStoreBridge(), true);
    const perm = getNativeMediaPermissionStatus();
    assert.ok(perm);
    assert.equal(perm.images, 'partial');
    assert.equal(perm.videos, 'denied');

    const deniedRes = queryNativeMediaStoreCategory('videos', 50, 0, '');
    assert.equal(deniedRes.ok, false);
    assert.equal(deniedRes.permissionState, 'denied');
    assert.equal(deniedRes.items.length, 0);

    const imgRes = queryNativeMediaStoreCategory('images', 50, 0, '');
    assert.equal(imgRes.ok, true);
    assert.equal(imgRes.permissionState, 'partial');
    assert.equal(imgRes.items.length, 1, 'Duplicate MediaStore contentUri must be deduplicated');
    assert.equal(imgRes.hasMore, true);

    const storageItem = mediaStoreItemToStorageItem(imgRes.items[0]);
    assert.equal(storageItem.name, 'IMG_001.jpg');
    assert.equal(storageItem.path, 'content://media/external/images/media/101');
    assert.equal(storageItem.parentId, 'DCIM/Camera');
    assert.equal(storageItem.storageProviderId, 'local_internal');
    assert.equal(storageItem.extension, 'jpg');

    const merged = mergeDeduplicatedMediaItems([storageItem], imgRes.items);
    assert.equal(merged.length, 1, 'Paginated merge must not introduce duplicate items');
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
});

test('Native offline standaloneStorage module remains intact alongside SAF and MediaStore', () => {
  const standalonePath = path.join(process.cwd(), 'src/lib/standaloneStorage.ts');
  assert.ok(fs.existsSync(standalonePath), 'standaloneStorage.ts must be preserved for Android native offline storage');
  const content = fs.readFileSync(standalonePath, 'utf8');
  assert.match(content, /@capacitor\/filesystem/);
  assert.match(content, /export const standaloneApi/);
  assert.doesNotMatch(content, /cloud_sandbox/);
});
