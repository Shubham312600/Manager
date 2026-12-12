import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';

export interface NativeVolumeStat {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
}

export interface NativeStorageStats {
  internal?: NativeVolumeStat;
  sdCard?: NativeVolumeStat;
  usbOtg?: NativeVolumeStat;
  hasAllFilesAccess?: boolean;
}

interface NexusNativeBridgeInterface {
  hasAllFilesAccess?: () => boolean;
  requestAllFilesAccess?: () => boolean;
  getStorageStats?: () => string;
  openFileWithApp?: (pathOrUri: string, mimeType: string) => string;
  shareFile?: (pathOrUri: string, mimeType: string) => string;
  getDetailedProperties?: (pathOrUri: string) => string;
  modifyFileTime?: (
    pathOrUri: string,
    timeMs: number,
    applySubFiles: boolean,
    applySubFolders: boolean
  ) => string;
  changeFilePermissions?: (
    pathOrUri: string,
    octalMode: string,
    applySubFiles: boolean,
    applySubFolders: boolean
  ) => string;
  changeFileOwner?: (
    pathOrUri: string,
    uid: number,
    gid: number,
    applySubFiles: boolean,
    applySubFolders: boolean
  ) => string;
}

export interface NativeDetailedProperties {
  ok: boolean;
  error?: string;
  name?: string;
  parentPath?: string;
  isDirectory?: boolean;
  size?: number;
  modifiedAt?: number;
  createdAt?: number;
  permissions?: string;
  ownerUid?: number;
  ownerName?: string;
  groupGid?: number;
  groupName?: string;
  fileCount?: number;
  folderCount?: number;
}

declare global {
  interface Window {
    NexusNative?: NexusNativeBridgeInterface;
  }
}

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function getNativeStorageStats(): NativeStorageStats | null {
  if (typeof window === 'undefined' || !window.NexusNative?.getStorageStats) {
    return null;
  }
  try {
    const raw = window.NexusNative.getStorageStats();
    const parsed = JSON.parse(raw) as NativeStorageStats;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function hasNativeAllFilesAccess(): boolean {
  if (!isNativeAndroid()) return true;
  if (typeof window !== 'undefined' && window.NexusNative?.hasAllFilesAccess) {
    try {
      return Boolean(window.NexusNative.hasAllFilesAccess());
    } catch {
      return true;
    }
  }
  return true;
}

export function requestNativeAllFilesAccess(): boolean {
  if (typeof window !== 'undefined' && window.NexusNative?.requestAllFilesAccess) {
    try {
      return Boolean(window.NexusNative.requestAllFilesAccess());
    } catch {
      return false;
    }
  }
  return false;
}

export function openNativeFileWithApp(
  pathOrUri: string,
  mimeType: string
): { ok: boolean; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.openFileWithApp) {
    try {
      const raw = window.NexusNative.openFileWithApp(pathOrUri, mimeType || '*/*');
      const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
      return { ok: Boolean(parsed.ok), error: parsed.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to open file.' };
    }
  }
  return { ok: false, error: 'Native Android file opener is not available on this platform.' };
}

export function shareNativeFile(
  pathOrUri: string,
  mimeType: string
): { ok: boolean; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.shareFile) {
    try {
      const raw = window.NexusNative.shareFile(pathOrUri, mimeType || '*/*');
      const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
      return { ok: Boolean(parsed.ok), error: parsed.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to share file.' };
    }
  }
  return { ok: false, error: 'Native Android file sharing is not available on this platform.' };
}

export function getNativeDetailedProperties(pathOrUri: string): NativeDetailedProperties | null {
  if (typeof window !== 'undefined' && window.NexusNative?.getDetailedProperties) {
    try {
      const raw = window.NexusNative.getDetailedProperties(pathOrUri);
      return JSON.parse(raw) as NativeDetailedProperties;
    } catch {
      return null;
    }
  }
  return null;
}

export function modifyNativeFileTime(
  pathOrUri: string,
  timeMs: number,
  applySubFiles: boolean,
  applySubFolders: boolean
): { ok: boolean; updatedCount?: number; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.modifyFileTime) {
    try {
      const raw = window.NexusNative.modifyFileTime(pathOrUri, timeMs, applySubFiles, applySubFolders);
      const parsed = JSON.parse(raw) as { ok?: boolean; updatedCount?: number; error?: string };
      return { ok: Boolean(parsed.ok), updatedCount: parsed.updatedCount, error: parsed.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to modify timestamp.' };
    }
  }
  return { ok: false, error: 'Native Android timestamp editor is unavailable.' };
}

export function changeNativeFilePermissions(
  pathOrUri: string,
  octalMode: string,
  applySubFiles: boolean,
  applySubFolders: boolean
): { ok: boolean; updatedCount?: number; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.changeFilePermissions) {
    try {
      const raw = window.NexusNative.changeFilePermissions(
        pathOrUri,
        octalMode,
        applySubFiles,
        applySubFolders
      );
      const parsed = JSON.parse(raw) as { ok?: boolean; updatedCount?: number; error?: string };
      return { ok: Boolean(parsed.ok), updatedCount: parsed.updatedCount, error: parsed.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to change permissions.' };
    }
  }
  return { ok: false, error: 'Native Android chmod bridge is unavailable.' };
}

export function changeNativeFileOwner(
  pathOrUri: string,
  uid: number,
  gid: number,
  applySubFiles: boolean,
  applySubFolders: boolean
): { ok: boolean; updatedCount?: number; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.changeFileOwner) {
    try {
      const raw = window.NexusNative.changeFileOwner(
        pathOrUri,
        uid,
        gid,
        applySubFiles,
        applySubFolders
      );
      const parsed = JSON.parse(raw) as { ok?: boolean; updatedCount?: number; error?: string };
      return { ok: Boolean(parsed.ok), updatedCount: parsed.updatedCount, error: parsed.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to change owner/group.' };
    }
  }
  return { ok: false, error: 'Native Android chown bridge is unavailable.' };
}

export function onNativeResume(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback();
  window.addEventListener('nexus-native-resume', handler);
  return () => window.removeEventListener('nexus-native-resume', handler);
}

export async function syncNativeStatusBar(isDark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: isDark ? '#070b14' : '#f4f7fb' });
    }
  } catch {
    // Ignore when running on platforms without StatusBar support
  }
}

export function registerAndroidBackButton(onBack: () => boolean): () => void {
  if (!isNativeAndroid()) return () => {};

  let removed = false;
  let cleanupHandle: { remove: () => Promise<void> } | null = null;

  void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
    const handled = onBack();
    if (!handled) {
      if (canGoBack) {
        window.history.back();
      } else {
        void CapacitorApp.exitApp();
      }
    }
  }).then((handle) => {
    if (removed) {
      void handle.remove();
    } else {
      cleanupHandle = handle;
    }
  });

  return () => {
    removed = true;
    if (cleanupHandle) {
      void cleanupHandle.remove();
    }
  };
}
