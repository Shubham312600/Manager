import { Capacitor } from '@capacitor/core';
import { api, clearApiSessionToken, ensureApiSession, isStandaloneMode } from './api';
import {
  isNativeAndroid,
  openNativeFileWithApp,
  openNativeFileWithSpecificApp,
  shareNativeFile,
  stageBase64ForNativeOpen,
} from './capacitorNative';
import { standaloneApi } from './standaloneStorage';
import { standaloneCloudApi } from './standaloneCloudEngine';
import type { StorageItem } from '../types/fileManager';

export interface ResolvedMediaSource {
  url: string;
  revokeOnCleanup: boolean;
  nativeUri: string | null;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const normalized = cleaned.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const buf = Buffer.from(normalized, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 0x2000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...sub);
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export async function saveFileBinaryBytes(
  item: Pick<StorageItem, 'storageProviderId' | 'accountId' | 'path'>,
  bytes: Uint8Array,
  targetPath = item.path
): Promise<{ path: string; size: number; modifiedAt: number }> {
  const base64 = uint8ArrayToBase64(bytes);
  return api.saveBinaryContent(item.storageProviderId, item.accountId, targetPath, base64);
}

/**
 * Resolves a playable/displayable URL for images, video, audio, and other files
 * across ALL runtimes:
 *  - Native Android APK: converts real device file:// URI via Capacitor.convertFileSrc()
 *  - Standalone browser: creates an in-memory Blob URL from local workspace storage
 *  - Web with Express backend: streams from /api/files/raw
 */
export async function resolveFileMediaSource(item: StorageItem): Promise<ResolvedMediaSource> {
  if (Capacitor.isNativePlatform() && item.storageProviderId.startsWith('local_')) {
    const nativeUri = await standaloneApi.getNativeFileUri(item.path);
    if (nativeUri) {
      return {
        url: Capacitor.convertFileSrc(nativeUri),
        revokeOnCleanup: false,
        nativeUri,
      };
    }
    // Fallback if getUri fails: read bytes via Filesystem.readFile into a Blob URL
    return loadFileAsBlobUrl(item);
  }

  if (
    isStandaloneMode() &&
    (item.storageProviderId.startsWith('local_') || item.storageProviderId === 'cloud_webdav')
  ) {
    return loadFileAsBlobUrl(item);
  }

  await ensureApiSession();
  return {
    url: api.getRawFileUrl(item.storageProviderId, item.accountId, item.path, false, item.modifiedAt),
    revokeOnCleanup: false,
    nativeUri: null,
  };
}

/**
 * Reads file bytes directly and produces a local Blob URL.
 * Used as an automatic fallback if Capacitor.convertFileSrc fails (e.g. filenames
 * containing special characters or scoped storage paths) and for offline previews.
 */
export async function loadFileAsBlobUrl(item: StorageItem): Promise<ResolvedMediaSource> {
  const bytes = await loadFileAsUint8Array(item);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: item.mimeType || 'application/octet-stream',
  });
  const url = URL.createObjectURL(blob);
  const nativeUri = Capacitor.isNativePlatform()
    ? await standaloneApi.getNativeFileUri(item.path)
    : null;
  return {
    url,
    revokeOnCleanup: true,
    nativeUri,
  };
}

/**
 * Loads raw binary bytes for PDF.js rendering or binary inspection across Android APK,
 * standalone browser mode, and Express backend mode.
 */
export async function loadFileAsUint8Array(item: StorageItem): Promise<Uint8Array> {
  if (
    (Capacitor.isNativePlatform() || isStandaloneMode()) &&
    (item.storageProviderId.startsWith('local_') || item.storageProviderId === 'cloud_webdav')
  ) {
    const raw =
      item.storageProviderId === 'cloud_webdav'
        ? await standaloneCloudApi.readWebDavRaw(item.accountId, item.path)
        : await standaloneApi.readRawFileData(
            item.storageProviderId,
            item.accountId,
            item.path
          );
    if ('blob' in raw && raw.blob) {
      const ab = await raw.blob.arrayBuffer();
      return new Uint8Array(ab);
    }
    if (raw.base64 !== undefined) {
      return base64ToUint8Array(raw.base64);
    }
    if ('text' in raw && raw.text !== undefined) {
      return new TextEncoder().encode(raw.text);
    }
    throw new Error('File content is empty or unreadable.');
  }

  const fetchBytes = async (retryAuth: boolean): Promise<Uint8Array> => {
    const token = await ensureApiSession();
    const url = api.getRawFileUrl(item.storageProviderId, item.accountId, item.path, false, item.modifiedAt);
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, { credentials: 'same-origin', headers });
    if (res.status === 401 && retryAuth) {
      clearApiSessionToken();
      const refreshed = await ensureApiSession({ forceRefresh: true });
      if (refreshed) {
        return fetchBytes(false);
      }
    }
    if (!res.ok) {
      throw new Error(`Could not load file (HTTP ${res.status}).`);
    }
    const ab = await res.arrayBuffer();
    return new Uint8Array(ab);
  };
  return fetchBytes(true);
}

/**
 * Opens a file in a specific installed Android app by package/activity name.
 * For non-local (cloud/WebDAV) files on native Android, stages the file inside
 * the scoped FileProvider shared cache before launching with temporary URI grants.
 */
export async function openItemWithSpecificNativeApp(
  item: StorageItem,
  packageName: string,
  activityName = '',
  grantWrite = false
): Promise<{ ok: boolean; errorCode?: string; message: string }> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      errorCode: 'APP_UNAVAILABLE',
      message: `Android app (${packageName}) is only available on native Android devices.`,
    };
  }

  let targetPathOrUri = item.path;
  if (item.storageProviderId.startsWith('local_')) {
    const nativeUri = await standaloneApi.getNativeFileUri(item.path);
    targetPathOrUri = nativeUri || item.path;
  } else {
    try {
      const bytes = await loadFileAsUint8Array(item);
      const staged = stageBase64ForNativeOpen(item.name, uint8ArrayToBase64(bytes));
      if (!staged.ok || !staged.path) {
        return { ok: false, message: staged.error || 'Failed to stage cloud file for external app.' };
      }
      targetPathOrUri = staged.path;
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to download cloud file before opening.',
      };
    }
  }

  const res = openNativeFileWithSpecificApp(
    targetPathOrUri,
    item.mimeType || '*/*',
    packageName,
    activityName,
    grantWrite
  );
  if (res.ok) {
    return { ok: true, message: `Opened "${item.name}" with ${packageName}` };
  }
  return {
    ok: false,
    errorCode: res.errorCode,
    message: res.error || 'Unable to launch selected Android app.',
  };
}

/**
 * Opens a file in an installed Android app via FileProvider + Intent.ACTION_VIEW,
 * or triggers a clean browser download on web.
 */
export async function openItemWithExternalApp(
  item: StorageItem
): Promise<{ ok: boolean; message: string }> {
  if (isNativeAndroid() && item.storageProviderId.startsWith('local_')) {
    const nativeUri = await standaloneApi.getNativeFileUri(item.path);
    const result = openNativeFileWithApp(nativeUri || item.path, item.mimeType || '*/*');
    if (result.ok) {
      return { ok: true, message: `Opened "${item.name}" with Android app chooser` };
    }
    return {
      ok: false,
      message: result.error || 'No installed Android app can open this file type.',
    };
  }

  try {
    const media = await resolveFileMediaSource(item);
    const a = document.createElement('a');
    a.href = media.url;
    a.download = item.name;
    a.rel = 'noopener noreferrer';
    a.click();
    if (media.revokeOnCleanup) {
      window.setTimeout(() => URL.revokeObjectURL(media.url), 10_000);
    }
    return { ok: true, message: `Downloading "${item.name}"` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to open file.',
    };
  }
}

export async function shareItemExternally(
  item: StorageItem
): Promise<{ ok: boolean; message: string }> {
  if (isNativeAndroid() && item.storageProviderId.startsWith('local_')) {
    const nativeUri = await standaloneApi.getNativeFileUri(item.path);
    const result = shareNativeFile(nativeUri || item.path, item.mimeType || '*/*');
    if (result.ok) {
      return { ok: true, message: `Sharing "${item.name}"` };
    }
    return {
      ok: false,
      message: result.error || 'Unable to share this file.',
    };
  }
  return openItemWithExternalApp(item);
}
