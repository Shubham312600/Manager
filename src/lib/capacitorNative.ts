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
