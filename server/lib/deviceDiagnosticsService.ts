/**
 * Privacy-Safe Device & System Diagnostics Service (Node/Web Host Runtime).
 * Strictly distinguishes whole-host RAM from app-process memory and accessible
 * storage volumes, and NEVER exposes sensitive hardware identifiers.
 */

import os from 'node:os';
import type { DeviceDiagnosticsReport, StorageVolumeSummary } from '../../src/types/fileManager';
import { getStorageLocations } from './storageService';

export async function getHostDeviceDiagnostics(appVersion = '2.10.0'): Promise<DeviceDiagnosticsReport> {
  const memUsage = process.memoryUsage();
  const totalRam = os.totalmem();
  const freeRam = os.freemem();
  const locations = await getStorageLocations();

  const storageVolumes: StorageVolumeSummary[] = locations.map((loc) => ({
    id: loc.id,
    label: loc.label,
    scope: loc.isEstimated ? 'app_accessible' : 'whole_volume',
    totalBytes: loc.totalBytes ?? null,
    freeBytes: loc.freeBytes ?? null,
    usedBytes: loc.usedBytes ?? null,
    isEstimated: Boolean(loc.isEstimated),
    note: loc.subtitle,
  }));

  return {
    collectedAt: Date.now(),
    platform: 'web_backend',
    privacyNotice:
      'Privacy-safe diagnostics: IMEI, hardware serial numbers, SIM/IMSI, MAC addresses, and advertising IDs are never collected or displayed.',
    os: {
      name: os.type(),
      version: os.release(),
      apiLevel: null,
      manufacturer: null,
      model: `Node.js ${process.version} Host (${os.platform()})`,
      supportedAbis: [os.arch()],
    },
    app: {
      name: 'ZManager',
      versionName: appVersion,
      versionCode: 28,
      buildType: process.env.NODE_ENV === 'production' ? 'release' : 'development',
    },
    memory: {
      deviceTotalBytes: totalRam,
      deviceAvailableBytes: freeRam,
      deviceLowMemory: totalRam > 0 ? freeRam / totalRam < 0.1 : null,
      appProcessUsedBytes: memUsage.rss,
      appProcessMaxBytes: memUsage.heapTotal,
      scopeLabel:
        'Whole-host physical RAM reported alongside Node backend app-process RSS & V8 heap.',
    },
    storageVolumes,
    permissions: [
      {
        name: 'App Workspace Storage',
        status: 'granted',
        detail: 'Node backend manages scoped workspace storage root.',
      },
      {
        name: 'Android Runtime Permissions',
        status: 'not_applicable',
        detail: 'Native Android permissions apply only inside the Android APK.',
      },
    ],
    connectivity: {
      online: true,
      type: 'Localhost / Host Network',
      metered: null,
    },
  };
}
