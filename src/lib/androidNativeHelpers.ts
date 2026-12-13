import type {
  MediaStoreCategory,
  NativeBackgroundSyncConfig,
  NativeMediaStoreItem,
} from './capacitorNative';
import type { StorageItem } from '../types/fileManager';

const MEDIASTORE_CATEGORIES = new Set<string>([
  'images',
  'videos',
  'audio',
  'documents',
  'downloads',
]);

export function toMediaStoreCategory(categoryFilter: string): MediaStoreCategory | null {
  const norm = (categoryFilter || '').trim().toLowerCase();
  if (MEDIASTORE_CATEGORIES.has(norm)) {
    return norm as MediaStoreCategory;
  }
  return null;
}

function getExtFromName(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

/**
 * Converts a native Android MediaStore record into the app's standard StorageItem representation.
 */
export function mediaStoreItemToStorageItem(item: NativeMediaStoreItem): StorageItem {
  const ext = getExtFromName(item.name);
  const cleanRel = (item.relativePath || '').replace(/^\/+|\/+$/g, '');
  return {
    id: item.id,
    name: item.name,
    path: item.contentUri,
    parentId: cleanRel,
    storageProviderId: 'local_internal',
    accountId: null,
    isDirectory: false,
    size: Math.max(0, item.size || 0),
    mimeType: item.mimeType || 'application/octet-stream',
    extension: ext,
    modifiedAt: item.modifiedAt || Date.now(),
    createdAt: item.dateAdded || item.modifiedAt || Date.now(),
    isHidden: item.name.startsWith('.'),
    isReadOnly: false,
    syncState: 'local',
    isFavorite: false,
  };
}

/**
 * Merges paginated MediaStore results while deduplicating by canonical `path` (content:// URI) and `id`.
 */
export function mergeDeduplicatedMediaItems(
  existing: StorageItem[],
  incoming: NativeMediaStoreItem[]
): StorageItem[] {
  const seen = new Set<string>();
  const out: StorageItem[] = [];
  for (const item of existing) {
    const key = item.path || item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  for (const raw of incoming) {
    const converted = mediaStoreItemToStorageItem(raw);
    const key = converted.path || converted.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(converted);
  }
  return out;
}

/**
 * Validates and normalizes an Android WorkManager sync configuration before sending it to the native bridge.
 */
export function validateWorkManagerSyncConfig(
  config: NativeBackgroundSyncConfig
): { ok: true; normalized: NativeBackgroundSyncConfig } | { ok: false; error: string } {
  const jobId = (config.jobId || '').trim().replace(/[^A-Za-z0-9._-]/g, '_');
  const providerId = (config.providerId || '').trim();
  if (!jobId) {
    return { ok: false, error: 'A sync job ID is required.' };
  }
  if (!providerId) {
    return { ok: false, error: 'A storage provider ID is required.' };
  }
  if (providerId !== 'cloud_webdav' && providerId !== 'local_index') {
    return {
      ok: false,
      error: `Provider "${providerId}" is not available for Android WorkManager background sync without native OAuth/provider credentials.`,
    };
  }
  const endpoint = (config.remoteEndpointUrl || '').trim();
  if (providerId === 'cloud_webdav') {
    if (!endpoint.toLowerCase().startsWith('https://')) {
      return { ok: false, error: 'WebDAV background sync requires an HTTPS endpoint URL.' };
    }
    try {
      const parsed = new URL(endpoint);
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host === '169.254.169.254' ||
        host === '0.0.0.0'
      ) {
        return {
          ok: false,
          error: 'Loopback and link-local metadata endpoints are blocked for background sync.',
        };
      }
    } catch {
      return { ok: false, error: 'Invalid remote WebDAV endpoint URL.' };
    }
  }

  const rawInterval = Number(config.intervalMinutes ?? 60);
  const clampedInterval = Number.isFinite(rawInterval)
    ? Math.max(15, Math.min(24 * 60 * 7, Math.round(rawInterval)))
    : 60;

  return {
    ok: true,
    normalized: {
      ...config,
      jobId,
      providerId,
      intervalMinutes: clampedInterval,
      remoteEndpointUrl: endpoint || undefined,
      requiresUnmeteredNetwork: config.requiresUnmeteredNetwork ?? true,
      requiresBatteryNotLow: config.requiresBatteryNotLow ?? true,
      requiresCharging: config.requiresCharging ?? false,
      direction: config.direction ?? 'two_way',
    },
  };
}
