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

export interface NativeInstalledApp {
  packageName: string;
  activityName: string;
  label: string;
  iconBase64?: string | null;
}

export interface NativeSafTree {
  uri: string;
  label: string;
  canRead: boolean;
  canWrite: boolean;
  persistedTime: number;
}

export interface NativeSafItem {
  documentId: string;
  uri: string;
  name: string;
  mimeType: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  canWrite: boolean;
  canDelete: boolean;
  canRename: boolean;
}

interface NexusNativeBridgeInterface {
  hasAllFilesAccess?: () => boolean;
  requestAllFilesAccess?: () => boolean;
  getStorageStats?: () => string;
  openFileWithApp?: (pathOrUri: string, mimeType: string) => string;
  queryCompatibleApps?: (pathOrUri: string, mimeType: string) => string;
  isAppAvailable?: (packageName: string, activityName: string) => string;
  openFileWithSpecificApp?: (
    pathOrUri: string,
    mimeType: string,
    packageName: string,
    activityName: string,
    grantWrite: boolean
  ) => string;
  stageBase64ForExternalOpen?: (fileName: string, base64Content: string) => string;
  shareFile?: (pathOrUri: string, mimeType: string) => string;
  requestSafDocumentTree?: () => boolean;
  getPersistedSafTrees?: () => string;
  releaseSafTree?: (treeUriStr: string) => string;
  listSafDirectory?: (treeUriStr: string, parentDocumentId: string) => string;
  listSafDirectoryPaged?: (treeUriStr: string, parentDocumentId: string, limit: number, offset: number) => string;
  getSafMetadata?: (treeUriStr: string, documentId: string) => string;
  getStorageVolumeDetails?: () => string;
  readSafFileChunk?: (treeUriStr: string, documentId: string, offsetBytes: number, maxBytes: number) => string;
  writeSafFileChunk?: (
    treeUriStr: string,
    parentDocumentId: string,
    fileName: string,
    mimeType: string,
    base64Chunk: string,
    append: boolean,
    existingDocumentId: string
  ) => string;
  copySafToInternal?: (
    transferId: string,
    srcTreeUriStr: string,
    srcDocumentId: string,
    destLocalPath: string,
    verifyChecksum: boolean
  ) => string;
  copyInternalToSaf?: (
    transferId: string,
    sourceLocalPath: string,
    destTreeUriStr: string,
    destParentDocId: string,
    destFileName: string,
    mimeType: string,
    verifyChecksum: boolean
  ) => string;
  copyBetweenSaf?: (
    transferId: string,
    srcTreeUriStr: string,
    srcDocumentId: string,
    dstTreeUriStr: string,
    dstParentDocId: string,
    dstFileName: string,
    verifyChecksum: boolean
  ) => string;
  moveSafItem?: (
    transferId: string,
    srcTreeUriStr: string,
    srcParentDocId: string,
    srcDocumentId: string,
    dstTreeUriStr: string,
    dstParentDocId: string,
    dstFileName: string,
    verifyChecksum: boolean
  ) => string;
  cancelSafTransfer?: (transferId: string) => string;
  createSafFolder?: (treeUriStr: string, parentDocumentId: string, name: string) => string;
  renameSafItem?: (treeUriStr: string, documentId: string, newName: string) => string;
  deleteSafItem?: (treeUriStr: string, documentId: string) => string;
  checkRootAvailability?: () => string;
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
  scheduleBackgroundSync?: (configJson: string) => string;
  runBackgroundSyncNow?: (configJson: string) => string;
  cancelBackgroundSync?: (jobId: string) => string;
  cancelAllBackgroundSyncJobs?: () => string;
  getBackgroundSyncJobs?: () => string;
  getMediaStorePermissionStatus?: () => string;
  requestMediaStorePermissions?: (category: string) => boolean;
  queryMediaStoreCategory?: (
    category: string,
    limit: number,
    offset: number,
    searchQuery: string
  ) => string;
  getMediaStoreCategoryCounts?: () => string;
  inspectLocalApk?: (pathOrUri: string) => string;
  listInstalledApps?: (includeSystem: boolean) => string;
  launchInstalledApp?: (packageName: string) => string;
  openAppSystemSettings?: (packageName: string) => string;
  shareInstalledAppApk?: (packageName: string) => string;
  startLanShare?: (folderPath: string, port: number, ttlMinutes: number) => string;
  startLanShareWithMode?: (folderPath: string, port: number, ttlMinutes: number, mode: string) => string;
  stopLanShare?: () => string;
  getLanShareStatus?: () => string;
  checkDeviceLockStatus?: () => string;
  saveCloudCredential?: (
    providerId: string,
    accountId: string,
    secretPayload: string,
    requireDeviceAuth: boolean
  ) => string;
  getCloudCredential?: (providerId: string, accountId: string) => string;
  hasCloudCredential?: (providerId: string, accountId: string) => string;
  deleteCloudCredential?: (providerId: string, accountId: string) => string;
  clearAllCloudCredentials?: () => string;
  getDeviceDiagnostics?: () => string;
  installApkWithConfirmation?: (pathOrUri: string) => string;
}

export type MediaStoreCategory = 'images' | 'videos' | 'audio' | 'documents' | 'downloads';
export type MediaPermissionState = 'granted' | 'partial' | 'denied';

export interface NativeBackgroundSyncConfig {
  jobId: string;
  providerId: string;
  intervalMinutes?: number;
  requiresUnmeteredNetwork?: boolean;
  requiresBatteryNotLow?: boolean;
  requiresCharging?: boolean;
  localPath?: string;
  localTreeUri?: string;
  remoteEndpointUrl?: string;
  direction?: 'two_way' | 'upload_only' | 'download_only';
}

export interface NativeBackgroundSyncJobStatus {
  jobId: string;
  providerId: string;
  uniqueWorkName: string;
  workId?: string;
  mode: 'periodic' | 'one_time';
  state: 'enqueued' | 'running' | 'succeeded' | 'failed' | 'blocked' | 'cancelled' | 'unknown';
  runAttemptCount: number;
  progressPercent: number;
  progressStage: string;
  itemsProcessed: number;
  intervalMinutes: number;
  requiresUnmeteredNetwork: boolean;
  requiresBatteryNotLow: boolean;
  requiresCharging: boolean;
  localPath?: string;
  localTreeUri?: string;
  remoteEndpointUrl?: string;
  direction?: string;
  errorCode?: string;
  errorMessage?: string;
  lastRunStatus?: string;
  updatedAt: number;
}

export interface NativeMediaPermissionStatus {
  ok: boolean;
  sdkInt: number;
  allFilesAccess: boolean;
  images: MediaPermissionState;
  videos: MediaPermissionState;
  audio: MediaPermissionState;
  documents: MediaPermissionState;
  downloads: MediaPermissionState;
  error?: string;
}

export interface NativeMediaStoreItem {
  id: string;
  mediaId: number;
  contentUri: string;
  name: string;
  relativePath: string;
  path: string;
  mimeType: string;
  size: number;
  modifiedAt: number;
  dateAdded: number;
  bucketName: string;
  category: MediaStoreCategory;
  source: 'mediastore';
  durationMs?: number;
  width?: number;
  height?: number;
}

export interface NativeMediaStoreQueryResult {
  ok: boolean;
  category: MediaStoreCategory;
  permissionState: MediaPermissionState;
  items: NativeMediaStoreItem[];
  totalCount: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  error?: string;
}

export interface NativeMediaStoreCountsResult {
  ok: boolean;
  categories: Record<
    MediaStoreCategory,
    { permissionState: MediaPermissionState; count: number; totalBytes: number }
  >;
  error?: string;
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

export function queryNativeCompatibleApps(
  pathOrUri: string,
  mimeType: string
): { ok: boolean; apps: NativeInstalledApp[]; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.queryCompatibleApps) {
    try {
      const raw = window.NexusNative.queryCompatibleApps(pathOrUri, mimeType || '*/*');
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        apps?: NativeInstalledApp[];
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        apps: Array.isArray(parsed.apps) ? parsed.apps : [],
        error: parsed.error,
      };
    } catch (err) {
      return {
        ok: false,
        apps: [],
        error: err instanceof Error ? err.message : 'Unable to query installed apps.',
      };
    }
  }
  return { ok: false, apps: [] };
}

export function isNativeAppAvailable(packageName: string, activityName = ''): boolean {
  if (typeof window !== 'undefined' && window.NexusNative?.isAppAvailable) {
    try {
      const raw = window.NexusNative.isAppAvailable(packageName, activityName);
      const parsed = JSON.parse(raw) as { ok?: boolean; available?: boolean };
      return Boolean(parsed.ok && parsed.available);
    } catch {
      return false;
    }
  }
  return false;
}

export function openNativeFileWithSpecificApp(
  pathOrUri: string,
  mimeType: string,
  packageName: string,
  activityName = '',
  grantWrite = false
): { ok: boolean; errorCode?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.openFileWithSpecificApp) {
    try {
      const raw = window.NexusNative.openFileWithSpecificApp(
        pathOrUri,
        mimeType || '*/*',
        packageName,
        activityName,
        grantWrite
      );
      const parsed = JSON.parse(raw) as { ok?: boolean; errorCode?: string; error?: string };
      return { ok: Boolean(parsed.ok), errorCode: parsed.errorCode, error: parsed.error };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to open file with selected app.',
      };
    }
  }
  return { ok: false, error: 'Native Android package launcher is not available on this platform.' };
}

export function stageBase64ForNativeOpen(
  fileName: string,
  base64Content: string
): { ok: boolean; path?: string; contentUri?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.stageBase64ForExternalOpen) {
    try {
      const raw = window.NexusNative.stageBase64ForExternalOpen(fileName, base64Content);
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        path?: string;
        contentUri?: string;
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        path: parsed.contentUri || parsed.path,
        contentUri: parsed.contentUri,
        error: parsed.error,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to stage cloud file.' };
    }
  }
  return { ok: false, error: 'Native staging bridge unavailable.' };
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

/* ==================== SAF (Storage Access Framework) Helpers ==================== */

export function requestNativeSafTree(): boolean {
  if (typeof window !== 'undefined' && window.NexusNative?.requestSafDocumentTree) {
    try {
      return Boolean(window.NexusNative.requestSafDocumentTree());
    } catch {
      return false;
    }
  }
  return false;
}

export function getNativeSafTrees(): NativeSafTree[] {
  if (typeof window !== 'undefined' && window.NexusNative?.getPersistedSafTrees) {
    try {
      const raw = window.NexusNative.getPersistedSafTrees();
      const parsed = JSON.parse(raw) as { ok?: boolean; trees?: NativeSafTree[] };
      return parsed.ok && Array.isArray(parsed.trees) ? parsed.trees : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function releaseNativeSafTree(treeUriStr: string): boolean {
  if (typeof window !== 'undefined' && window.NexusNative?.releaseSafTree) {
    try {
      const parsed = JSON.parse(window.NexusNative.releaseSafTree(treeUriStr)) as { ok?: boolean };
      return Boolean(parsed.ok);
    } catch {
      return false;
    }
  }
  return false;
}

export function listNativeSafDirectory(
  treeUriStr: string,
  parentDocumentId = ''
): { ok: boolean; documentId?: string; items: NativeSafItem[]; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.listSafDirectory) {
    try {
      const parsed = JSON.parse(
        window.NexusNative.listSafDirectory(treeUriStr, parentDocumentId)
      ) as { ok?: boolean; documentId?: string; items?: NativeSafItem[]; error?: string };
      return {
        ok: Boolean(parsed.ok),
        documentId: parsed.documentId,
        items: Array.isArray(parsed.items) ? parsed.items : [],
        error: parsed.error,
      };
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : 'SAF list failed.' };
    }
  }
  return { ok: false, items: [], error: 'SAF bridge unavailable on this platform.' };
}

export function onNativeSafTreeGranted(callback: (treeUri: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<string>;
    if (typeof custom.detail === 'string') {
      callback(custom.detail);
    }
  };
  window.addEventListener('nexus-saf-tree-granted', handler);
  return () => window.removeEventListener('nexus-saf-tree-granted', handler);
}

export function onNativeStorageVolumesChanged(callback: (action: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<string>;
    callback(typeof custom.detail === 'string' ? custom.detail : '');
  };
  window.addEventListener('nexus-storage-volumes-changed', handler);
  return () => window.removeEventListener('nexus-storage-volumes-changed', handler);
}

export interface NativeStorageVolumeDetail {
  description: string;
  uuid: string;
  state: string;
  isPrimary: boolean;
  isRemovable: boolean;
  isEmulated: boolean;
  mountState?: string;
  totalBytes?: number;
  freeBytes?: number;
  usedBytes?: number;
}

export interface NativeSafTransferResult {
  ok: boolean;
  bytesCopied?: number;
  verified?: boolean;
  sha256?: string;
  atomicMove?: boolean;
  sourceDeleted?: boolean;
  sourceRemains?: boolean;
  completedWithWarnings?: boolean;
  warning?: string;
  documentId?: string;
  uri?: string;
  destinationPath?: string;
  errorCode?: string;
  error?: string;
}

export function getNativeStorageVolumeDetails(): {
  ok: boolean;
  volumes: NativeStorageVolumeDetail[];
  error?: string;
} {
  if (typeof window !== 'undefined' && window.NexusNative?.getStorageVolumeDetails) {
    try {
      const parsed = JSON.parse(window.NexusNative.getStorageVolumeDetails()) as {
        ok?: boolean;
        volumes?: NativeStorageVolumeDetail[];
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        volumes: Array.isArray(parsed.volumes) ? parsed.volumes : [],
        error: parsed.error,
      };
    } catch (err) {
      return { ok: false, volumes: [], error: err instanceof Error ? err.message : 'Volume query failed.' };
    }
  }
  return { ok: false, volumes: [], error: 'Storage volume inspection requires the native Android runtime.' };
}

export function createNativeSafFolder(
  treeUriStr: string,
  parentDocumentId: string,
  name: string
): { ok: boolean; uri?: string; errorCode?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.createSafFolder) {
    try {
      return JSON.parse(window.NexusNative.createSafFolder(treeUriStr, parentDocumentId, name)) as {
        ok: boolean;
        uri?: string;
        errorCode?: string;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'SAF create folder failed.' };
    }
  }
  return { ok: false, error: 'SAF bridge unavailable on this platform.' };
}

export function renameNativeSafItem(
  treeUriStr: string,
  documentId: string,
  newName: string
): { ok: boolean; uri?: string; errorCode?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.renameSafItem) {
    try {
      return JSON.parse(window.NexusNative.renameSafItem(treeUriStr, documentId, newName)) as {
        ok: boolean;
        uri?: string;
        errorCode?: string;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'SAF rename failed.' };
    }
  }
  return { ok: false, error: 'SAF bridge unavailable on this platform.' };
}

export function deleteNativeSafItem(
  treeUriStr: string,
  documentId: string
): { ok: boolean; errorCode?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.deleteSafItem) {
    try {
      return JSON.parse(window.NexusNative.deleteSafItem(treeUriStr, documentId)) as {
        ok: boolean;
        errorCode?: string;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'SAF delete failed.' };
    }
  }
  return { ok: false, error: 'SAF bridge unavailable on this platform.' };
}

export function listNativeSafDirectoryPaged(
  treeUriStr: string,
  parentDocumentId = '',
  limit = 100,
  offset = 0
): {
  ok: boolean;
  documentId?: string;
  items: NativeSafItem[];
  hasMore: boolean;
  errorCode?: string;
  error?: string;
} {
  if (typeof window !== 'undefined' && window.NexusNative?.listSafDirectoryPaged) {
    try {
      const parsed = JSON.parse(
        window.NexusNative.listSafDirectoryPaged(treeUriStr, parentDocumentId, limit, offset)
      ) as {
        ok?: boolean;
        documentId?: string;
        items?: NativeSafItem[];
        hasMore?: boolean;
        errorCode?: string;
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        documentId: parsed.documentId,
        items: Array.isArray(parsed.items) ? parsed.items : [],
        hasMore: Boolean(parsed.hasMore),
        errorCode: parsed.errorCode,
        error: parsed.error,
      };
    } catch (err) {
      return { ok: false, items: [], hasMore: false, error: err instanceof Error ? err.message : 'SAF list failed.' };
    }
  }
  return { ok: false, items: [], hasMore: false, error: 'SAF paged listing requires the native Android runtime.' };
}

export function readNativeSafFileChunk(
  treeUriStr: string,
  documentId: string,
  offsetBytes = 0,
  maxBytes = 512 * 1024
): { ok: boolean; offset?: number; bytesRead?: number; eof?: boolean; base64?: string; errorCode?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.readSafFileChunk) {
    try {
      return JSON.parse(window.NexusNative.readSafFileChunk(treeUriStr, documentId, offsetBytes, maxBytes)) as {
        ok: boolean;
        offset?: number;
        bytesRead?: number;
        eof?: boolean;
        base64?: string;
        errorCode?: string;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'SAF chunk read failed.' };
    }
  }
  return { ok: false, error: 'SAF chunk read requires the native Android runtime.' };
}

export function writeNativeSafFileChunk(params: {
  treeUriStr: string;
  parentDocumentId?: string;
  fileName?: string;
  mimeType?: string;
  base64Chunk: string;
  append?: boolean;
  existingDocumentId?: string;
}): { ok: boolean; documentId?: string; uri?: string; bytesWritten?: number; errorCode?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.writeSafFileChunk) {
    try {
      return JSON.parse(
        window.NexusNative.writeSafFileChunk(
          params.treeUriStr,
          params.parentDocumentId || '',
          params.fileName || '',
          params.mimeType || 'application/octet-stream',
          params.base64Chunk,
          Boolean(params.append),
          params.existingDocumentId || ''
        )
      ) as { ok: boolean; documentId?: string; uri?: string; bytesWritten?: number; errorCode?: string; error?: string };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'SAF chunk write failed.' };
    }
  }
  return { ok: false, error: 'SAF chunk write requires the native Android runtime.' };
}

export function copyNativeSafToInternal(
  transferId: string,
  srcTreeUriStr: string,
  srcDocumentId: string,
  destLocalPath: string,
  verifyChecksum = true
): NativeSafTransferResult {
  if (typeof window !== 'undefined' && window.NexusNative?.copySafToInternal) {
    try {
      return JSON.parse(
        window.NexusNative.copySafToInternal(transferId, srcTreeUriStr, srcDocumentId, destLocalPath, verifyChecksum)
      ) as NativeSafTransferResult;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'SAF copy to internal failed.' };
    }
  }
  return { ok: false, error: 'SAF copy requires the native Android runtime.' };
}

export function copyNativeInternalToSaf(
  transferId: string,
  sourceLocalPath: string,
  destTreeUriStr: string,
  destParentDocId: string,
  destFileName: string,
  mimeType = 'application/octet-stream',
  verifyChecksum = true
): NativeSafTransferResult {
  if (typeof window !== 'undefined' && window.NexusNative?.copyInternalToSaf) {
    try {
      return JSON.parse(
        window.NexusNative.copyInternalToSaf(
          transferId,
          sourceLocalPath,
          destTreeUriStr,
          destParentDocId,
          destFileName,
          mimeType,
          verifyChecksum
        )
      ) as NativeSafTransferResult;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Internal copy to SAF failed.' };
    }
  }
  return { ok: false, error: 'SAF copy requires the native Android runtime.' };
}

export function copyNativeBetweenSaf(
  transferId: string,
  srcTreeUriStr: string,
  srcDocumentId: string,
  dstTreeUriStr: string,
  dstParentDocId: string,
  dstFileName: string,
  verifyChecksum = true
): NativeSafTransferResult {
  if (typeof window !== 'undefined' && window.NexusNative?.copyBetweenSaf) {
    try {
      return JSON.parse(
        window.NexusNative.copyBetweenSaf(
          transferId,
          srcTreeUriStr,
          srcDocumentId,
          dstTreeUriStr,
          dstParentDocId,
          dstFileName,
          verifyChecksum
        )
      ) as NativeSafTransferResult;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Cross-SAF copy failed.' };
    }
  }
  return { ok: false, error: 'Cross-SAF copy requires the native Android runtime.' };
}

export function moveNativeSafItem(
  transferId: string,
  srcTreeUriStr: string,
  srcParentDocId: string,
  srcDocumentId: string,
  dstTreeUriStr: string,
  dstParentDocId: string,
  dstFileName: string,
  verifyChecksum = true
): NativeSafTransferResult {
  if (typeof window !== 'undefined' && window.NexusNative?.moveSafItem) {
    try {
      return JSON.parse(
        window.NexusNative.moveSafItem(
          transferId,
          srcTreeUriStr,
          srcParentDocId,
          srcDocumentId,
          dstTreeUriStr,
          dstParentDocId,
          dstFileName,
          verifyChecksum
        )
      ) as NativeSafTransferResult;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'SAF move failed.' };
    }
  }
  return { ok: false, error: 'SAF move requires the native Android runtime.' };
}

export function cancelNativeSafTransfer(transferId: string): boolean {
  if (typeof window !== 'undefined' && window.NexusNative?.cancelSafTransfer) {
    try {
      const parsed = JSON.parse(window.NexusNative.cancelSafTransfer(transferId)) as { ok?: boolean };
      return Boolean(parsed.ok);
    } catch {
      return false;
    }
  }
  return false;
}

export function checkNativeRootAvailability(): { available: boolean; reason: string } | null {
  if (typeof window !== 'undefined' && window.NexusNative?.checkRootAvailability) {
    try {
      const parsed = JSON.parse(window.NexusNative.checkRootAvailability()) as {
        ok?: boolean;
        available?: boolean;
        reason?: string;
      };
      if (parsed.ok) {
        return {
          available: Boolean(parsed.available),
          reason: parsed.reason || '',
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

/* ==================== Properties, Timestamps, Permissions, Owner ==================== */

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

/* ==================== AndroidX WorkManager Background Sync Helpers ==================== */

export function hasNativeWorkManagerBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.NexusNative?.scheduleBackgroundSync === 'function' &&
    typeof window.NexusNative?.getBackgroundSyncJobs === 'function'
  );
}

export function scheduleNativeBackgroundSync(config: NativeBackgroundSyncConfig): {
  ok: boolean;
  jobId?: string;
  workId?: string;
  uniqueWorkName?: string;
  intervalMinutes?: number;
  error?: string;
} {
  if (!config.jobId?.trim() || !config.providerId?.trim()) {
    return { ok: false, error: 'jobId and providerId are required.' };
  }
  if (typeof window !== 'undefined' && window.NexusNative?.scheduleBackgroundSync) {
    try {
      const raw = window.NexusNative.scheduleBackgroundSync(JSON.stringify(config));
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        jobId?: string;
        workId?: string;
        uniqueWorkName?: string;
        intervalMinutes?: number;
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        jobId: parsed.jobId,
        workId: parsed.workId,
        uniqueWorkName: parsed.uniqueWorkName,
        intervalMinutes: parsed.intervalMinutes,
        error: parsed.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to schedule Android WorkManager job.',
      };
    }
  }
  return {
    ok: false,
    error: 'Android WorkManager background sync is only available inside the native Android APK.',
  };
}

export function runNativeBackgroundSyncNow(config: NativeBackgroundSyncConfig): {
  ok: boolean;
  jobId?: string;
  workId?: string;
  uniqueWorkName?: string;
  error?: string;
} {
  if (!config.jobId?.trim() || !config.providerId?.trim()) {
    return { ok: false, error: 'jobId and providerId are required.' };
  }
  if (typeof window !== 'undefined' && window.NexusNative?.runBackgroundSyncNow) {
    try {
      const raw = window.NexusNative.runBackgroundSyncNow(JSON.stringify(config));
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        jobId?: string;
        workId?: string;
        uniqueWorkName?: string;
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        jobId: parsed.jobId,
        workId: parsed.workId,
        uniqueWorkName: parsed.uniqueWorkName,
        error: parsed.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to trigger immediate WorkManager sync.',
      };
    }
  }
  return {
    ok: false,
    error: 'Android WorkManager background sync is only available inside the native Android APK.',
  };
}

export function cancelNativeBackgroundSync(jobId: string): { ok: boolean; error?: string } {
  if (!jobId?.trim()) return { ok: false, error: 'jobId is required.' };
  if (typeof window !== 'undefined' && window.NexusNative?.cancelBackgroundSync) {
    try {
      const parsed = JSON.parse(window.NexusNative.cancelBackgroundSync(jobId.trim())) as {
        ok?: boolean;
        error?: string;
      };
      return { ok: Boolean(parsed.ok), error: parsed.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to cancel sync job.' };
    }
  }
  return { ok: false, error: 'Android WorkManager bridge is unavailable on this platform.' };
}

export function cancelAllNativeBackgroundSyncJobs(): { ok: boolean; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.cancelAllBackgroundSyncJobs) {
    try {
      const parsed = JSON.parse(window.NexusNative.cancelAllBackgroundSyncJobs()) as {
        ok?: boolean;
        error?: string;
      };
      return { ok: Boolean(parsed.ok), error: parsed.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to cancel sync jobs.' };
    }
  }
  return { ok: false, error: 'Android WorkManager bridge is unavailable on this platform.' };
}

export function getNativeBackgroundSyncJobs(): {
  ok: boolean;
  jobs: NativeBackgroundSyncJobStatus[];
  error?: string;
} {
  if (typeof window !== 'undefined' && window.NexusNative?.getBackgroundSyncJobs) {
    try {
      const parsed = JSON.parse(window.NexusNative.getBackgroundSyncJobs()) as {
        ok?: boolean;
        jobs?: NativeBackgroundSyncJobStatus[];
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
        error: parsed.error,
      };
    } catch (err) {
      return {
        ok: false,
        jobs: [],
        error: err instanceof Error ? err.message : 'Unable to read WorkManager job statuses.',
      };
    }
  }
  return { ok: false, jobs: [], error: 'Android WorkManager bridge is unavailable on this platform.' };
}

/* ==================== Scoped Android MediaStore Indexing Helpers ==================== */

export function hasNativeMediaStoreBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.NexusNative?.queryMediaStoreCategory === 'function' &&
    typeof window.NexusNative?.getMediaStorePermissionStatus === 'function'
  );
}

export function getNativeMediaPermissionStatus(): NativeMediaPermissionStatus | null {
  if (typeof window !== 'undefined' && window.NexusNative?.getMediaStorePermissionStatus) {
    try {
      const parsed = JSON.parse(
        window.NexusNative.getMediaStorePermissionStatus()
      ) as NativeMediaPermissionStatus;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function requestNativeMediaPermissions(category: MediaStoreCategory): boolean {
  if (typeof window !== 'undefined' && window.NexusNative?.requestMediaStorePermissions) {
    try {
      return Boolean(window.NexusNative.requestMediaStorePermissions(category));
    } catch {
      return false;
    }
  }
  return false;
}

export function queryNativeMediaStoreCategory(
  category: MediaStoreCategory,
  limit = 60,
  offset = 0,
  searchQuery = ''
): NativeMediaStoreQueryResult {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit || 60)));
  const safeOffset = Math.max(0, Math.floor(offset || 0));
  if (typeof window !== 'undefined' && window.NexusNative?.queryMediaStoreCategory) {
    try {
      const raw = window.NexusNative.queryMediaStoreCategory(
        category,
        safeLimit,
        safeOffset,
        searchQuery || ''
      );
      const parsed = JSON.parse(raw) as Partial<NativeMediaStoreQueryResult>;
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      // Defensive client-side deduplication by contentUri
      const seen = new Set<string>();
      const deduped: NativeMediaStoreItem[] = [];
      for (const item of rawItems) {
        if (!item?.contentUri || seen.has(item.contentUri)) continue;
        seen.add(item.contentUri);
        deduped.push(item);
      }
      return {
        ok: Boolean(parsed.ok),
        category: (parsed.category as MediaStoreCategory) || category,
        permissionState: parsed.permissionState || 'denied',
        items: deduped,
        totalCount: typeof parsed.totalCount === 'number' ? parsed.totalCount : deduped.length,
        limit: typeof parsed.limit === 'number' ? parsed.limit : safeLimit,
        offset: typeof parsed.offset === 'number' ? parsed.offset : safeOffset,
        hasMore: Boolean(parsed.hasMore),
        error: parsed.error,
      };
    } catch (err) {
      return {
        ok: false,
        category,
        permissionState: 'denied',
        items: [],
        totalCount: 0,
        limit: safeLimit,
        offset: safeOffset,
        hasMore: false,
        error: err instanceof Error ? err.message : 'MediaStore query failed.',
      };
    }
  }
  return {
    ok: false,
    category,
    permissionState: 'denied',
    items: [],
    totalCount: 0,
    limit: safeLimit,
    offset: safeOffset,
    hasMore: false,
    error: 'Native Android MediaStore indexing is only available inside the Android APK.',
  };
}

export function getNativeMediaStoreCategoryCounts(): NativeMediaStoreCountsResult | null {
  if (typeof window !== 'undefined' && window.NexusNative?.getMediaStoreCategoryCounts) {
    try {
      const parsed = JSON.parse(
        window.NexusNative.getMediaStoreCategoryCounts()
      ) as NativeMediaStoreCountsResult;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function onNativeMediaPermissionsUpdated(
  callback: (status: NativeMediaPermissionStatus) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<string>;
    if (typeof custom.detail === 'string') {
      try {
        const parsed = JSON.parse(custom.detail) as NativeMediaPermissionStatus;
        if (parsed && typeof parsed === 'object') {
          callback(parsed);
        }
      } catch {
        // Ignore malformed event payloads
      }
    }
  };
  window.addEventListener('nexus-media-permissions-updated', handler);
  return () => window.removeEventListener('nexus-media-permissions-updated', handler);
}

/* ==================== Native Android APK Inspector & Installed Apps Manager ==================== */

export interface NativeInstalledAppSummary {
  packageName: string;
  label: string;
  versionName: string;
  versionCode: number;
  isSystem: boolean;
  firstInstallTime: number;
  lastUpdateTime: number;
  apkSizeBytes: number;
  iconBase64?: string;
}

export interface NativeApkInspectResult {
  ok: boolean;
  error?: string;
  fileName?: string;
  filePath?: string;
  fileSize?: number;
  packageName?: string;
  appLabel?: string;
  versionName?: string;
  versionCode?: number;
  minSdkVersion?: number;
  targetSdkVersion?: number;
  debuggable?: boolean;
  permissions?: string[];
  components?: Array<{ type: string; name: string; exported: boolean; permission?: string }>;
  certificates?: Array<{
    sha256: string;
    sha1: string;
    subject?: string;
    issuer?: string;
    validFrom?: string;
    validTo?: string;
  }>;
}

export function inspectNativeApk(pathOrUri: string): NativeApkInspectResult {
  if (typeof window !== 'undefined' && window.NexusNative?.inspectLocalApk) {
    try {
      return JSON.parse(window.NexusNative.inspectLocalApk(pathOrUri)) as NativeApkInspectResult;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Native APK inspection failed.' };
    }
  }
  return {
    ok: false,
    error: 'Native PackageManager APK inspection is available inside the Android APK.',
  };
}

export function listNativeInstalledApps(includeSystem = false): {
  ok: boolean;
  apps: NativeInstalledAppSummary[];
  visibilityNote?: string;
  error?: string;
} {
  if (typeof window !== 'undefined' && window.NexusNative?.listInstalledApps) {
    try {
      const parsed = JSON.parse(window.NexusNative.listInstalledApps(includeSystem)) as {
        ok?: boolean;
        apps?: NativeInstalledAppSummary[];
        visibilityNote?: string;
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        apps: Array.isArray(parsed.apps) ? parsed.apps : [],
        visibilityNote: parsed.visibilityNote,
        error: parsed.error,
      };
    } catch (err) {
      return {
        ok: false,
        apps: [],
        error: err instanceof Error ? err.message : 'Failed to list installed Android apps.',
      };
    }
  }
  return {
    ok: false,
    apps: [],
    error: 'Installed App Manager requires the native Android APK runtime (PackageManager API).',
  };
}

export function launchNativeInstalledApp(packageName: string): { ok: boolean; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.launchInstalledApp) {
    try {
      return JSON.parse(window.NexusNative.launchInstalledApp(packageName)) as {
        ok: boolean;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to launch app.' };
    }
  }
  return { ok: false, error: 'Launching Android apps requires the native Android APK runtime.' };
}

export function openNativeAppSettings(packageName: string): { ok: boolean; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.openAppSystemSettings) {
    try {
      return JSON.parse(window.NexusNative.openAppSystemSettings(packageName)) as {
        ok: boolean;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to open App Info.' };
    }
  }
  return { ok: false, error: 'Android App Info settings require the native Android APK runtime.' };
}

export function shareNativeInstalledAppApk(
  packageName: string
): { ok: boolean; stagedName?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.shareInstalledAppApk) {
    try {
      return JSON.parse(window.NexusNative.shareInstalledAppApk(packageName)) as {
        ok: boolean;
        stagedName?: string;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to share APK.' };
    }
  }
  return { ok: false, error: 'Sharing installed APKs requires the native Android APK runtime.' };
}

/* ==================== Native Android Local Wi-Fi LAN HTTP Share ==================== */

export interface NativeLanShareStatus {
  active: boolean;
  folderPath: string | null;
  port: number | null;
  token: string | null;
  urls: string[];
  primaryUrl: string | null;
  startedAt: number | null;
  expiresAt: number | null;
  downloadsCount: number;
  uploadsCount?: number;
  requestsCount: number;
  connectedPeers?: Array<{ ip: string; userAgent: string; lastSeenAt: number }>;
  activeInterface?: string | null;
  bindAddress?: string | null;
  bindMode?: string;
  mode?: 'send_only' | 'receive_only' | 'two_way';
  readOnly?: boolean;
  allowUpload?: boolean;
  unencryptedWarning?: string;
  lifecyclePolicy?: string;
  idleTimeoutMinutes?: number;
  networkChanged?: boolean;
  activeConnections?: number;
}

export function startNativeLanShare(
  folderPath: string,
  port = 8095,
  ttlMinutes = 30,
  mode: 'send_only' | 'receive_only' | 'two_way' = 'send_only'
): { ok: boolean; status?: NativeLanShareStatus; error?: string; errorCode?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.startLanShareWithMode) {
    try {
      const parsed = JSON.parse(
        window.NexusNative.startLanShareWithMode(folderPath, port, ttlMinutes, mode)
      ) as {
        ok?: boolean;
        status?: NativeLanShareStatus;
        active?: boolean;
        error?: string;
        errorCode?: string;
      };
      if (parsed.error) {
        return { ok: false, error: parsed.error, errorCode: parsed.errorCode };
      }
      const status = parsed.status || (typeof parsed.active === 'boolean' ? (parsed as unknown as NativeLanShareStatus) : undefined);
      return { ok: Boolean(status?.active ?? parsed.ok), status, error: parsed.error, errorCode: parsed.errorCode };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to start LAN share server.' };
    }
  }
  if (typeof window !== 'undefined' && window.NexusNative?.startLanShare) {
    if (mode !== 'send_only') {
      return {
        ok: false,
        errorCode: 'MODE_UNSUPPORTED',
        error: 'Update Android native bridge to use receive_only or two_way LAN sharing.',
      };
    }
    try {
      const parsed = JSON.parse(window.NexusNative.startLanShare(folderPath, port, ttlMinutes)) as {
        ok?: boolean;
        status?: NativeLanShareStatus;
        active?: boolean;
        error?: string;
        errorCode?: string;
      };
      if (parsed.error) {
        return { ok: false, error: parsed.error, errorCode: parsed.errorCode };
      }
      const status = parsed.status || (typeof parsed.active === 'boolean' ? (parsed as unknown as NativeLanShareStatus) : undefined);
      return { ok: Boolean(status?.active ?? parsed.ok), status, error: parsed.error, errorCode: parsed.errorCode };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to start LAN share server.' };
    }
  }
  return {
    ok: false,
    error: 'Native Android LAN HTTP Share server is available inside the Android APK or with the local Node backend.',
  };
}

export function stopNativeLanShare(): { ok: boolean; status?: NativeLanShareStatus; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.stopLanShare) {
    try {
      return JSON.parse(window.NexusNative.stopLanShare()) as {
        ok: boolean;
        status?: NativeLanShareStatus;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to stop LAN share server.' };
    }
  }
  return { ok: false, error: 'Native Android LAN HTTP Share bridge is unavailable on this platform.' };
}

export function getNativeLanShareStatus(): { ok: boolean; status?: NativeLanShareStatus; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.getLanShareStatus) {
    try {
      return JSON.parse(window.NexusNative.getLanShareStatus()) as {
        ok: boolean;
        status?: NativeLanShareStatus;
        error?: string;
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to inspect LAN share status.' };
    }
  }
  return { ok: false, error: 'Native Android LAN HTTP Share bridge is unavailable on this platform.' };
}

/* ==================== Hardware-Backed Android Keystore Credential Vault ==================== */

export interface NativeCredentialResult {
  ok: boolean;
  secret?: string;
  present?: boolean;
  storage?: 'android_keystore';
  requireDeviceAuth?: boolean;
  errorCode?: string;
  error?: string;
}

export function hasNativeCredentialStore(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.NexusNative?.saveCloudCredential === 'function' &&
    typeof window.NexusNative?.getCloudCredential === 'function' &&
    typeof window.NexusNative?.deleteCloudCredential === 'function'
  );
}

export function saveNativeCloudCredential(
  providerId: string,
  accountId: string,
  secretPayload: string,
  requireDeviceAuth = false
): NativeCredentialResult {
  if (typeof window !== 'undefined' && window.NexusNative?.saveCloudCredential) {
    try {
      return JSON.parse(
        window.NexusNative.saveCloudCredential(providerId, accountId, secretPayload, requireDeviceAuth)
      ) as NativeCredentialResult;
    } catch {
      return { ok: false, errorCode: 'BRIDGE_ERROR', error: 'Failed to store credential in Android Keystore.' };
    }
  }
  return {
    ok: false,
    errorCode: 'UNAVAILABLE',
    error: 'Android Keystore credential vault is only available inside the native Android APK.',
  };
}

export function getNativeCloudCredential(
  providerId: string,
  accountId: string
): NativeCredentialResult {
  if (typeof window !== 'undefined' && window.NexusNative?.getCloudCredential) {
    try {
      return JSON.parse(
        window.NexusNative.getCloudCredential(providerId, accountId)
      ) as NativeCredentialResult;
    } catch {
      return { ok: false, errorCode: 'BRIDGE_ERROR', error: 'Failed to read credential from Android Keystore.' };
    }
  }
  return {
    ok: false,
    errorCode: 'UNAVAILABLE',
    error: 'Android Keystore credential vault is only available inside the native Android APK.',
  };
}

export function hasNativeCloudCredential(
  providerId: string,
  accountId: string
): boolean {
  if (typeof window !== 'undefined' && window.NexusNative?.hasCloudCredential) {
    try {
      const parsed = JSON.parse(
        window.NexusNative.hasCloudCredential(providerId, accountId)
      ) as { ok?: boolean; present?: boolean };
      return Boolean(parsed.ok && parsed.present);
    } catch {
      return false;
    }
  }
  return false;
}

export function deleteNativeCloudCredential(
  providerId: string,
  accountId: string
): { ok: boolean; errorCode?: string; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.deleteCloudCredential) {
    try {
      return JSON.parse(
        window.NexusNative.deleteCloudCredential(providerId, accountId)
      ) as { ok: boolean; errorCode?: string; error?: string };
    } catch {
      return { ok: false, errorCode: 'BRIDGE_ERROR', error: 'Failed to delete credential from Android Keystore.' };
    }
  }
  return { ok: false, errorCode: 'UNAVAILABLE', error: 'Android Keystore credential vault unavailable.' };
}

export function clearAllNativeCloudCredentials(): { ok: boolean; error?: string } {
  if (typeof window !== 'undefined' && window.NexusNative?.clearAllCloudCredentials) {
    try {
      return JSON.parse(window.NexusNative.clearAllCloudCredentials()) as { ok: boolean; error?: string };
    } catch {
      return { ok: false, error: 'Failed to clear Android Keystore credentials.' };
    }
  }
  return { ok: false, error: 'Android Keystore credential vault unavailable.' };
}

export interface NativeDeviceDiagnosticsPayload {
  ok: boolean;
  runtime?: string;
  appVersion?: string;
  appVersionCode?: number;
  osLabel?: string;
  androidApiLevel?: number;
  deviceModel?: string;
  cpuArch?: string;
  supportedAbis?: string[];
  memory?: Array<{
    scope: 'whole_device' | 'app_process';
    label: string;
    totalBytes: number;
    availableBytes: number;
    usedBytes: number;
    lowMemory?: boolean;
  }>;
  volumes?: Array<{
    id: string;
    label: string;
    scope: 'whole_volume' | 'app_accessible';
    totalBytes?: number | null;
    freeBytes?: number | null;
    usedBytes?: number | null;
    accessible?: boolean;
    note?: string;
  }>;
  permissions?: Array<{
    name: string;
    status: string;
    detail: string;
  }>;
  network?: {
    connected?: boolean;
    type?: string;
    isMetered?: boolean | null;
    detail?: string;
  };
  privacyNote?: string;
  collectedAt?: number;
  error?: string;
}

export function getNativeDeviceDiagnostics(): NativeDeviceDiagnosticsPayload | null {
  if (typeof window !== 'undefined' && window.NexusNative?.getDeviceDiagnostics) {
    try {
      const parsed = JSON.parse(window.NexusNative.getDeviceDiagnostics()) as NativeDeviceDiagnosticsPayload;
      return parsed && parsed.ok ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function installNativeApkWithConfirmation(pathOrUri: string): {
  ok: boolean;
  note?: string;
  errorCode?: string;
  error?: string;
} {
  if (typeof window !== 'undefined' && window.NexusNative?.installApkWithConfirmation) {
    try {
      return JSON.parse(window.NexusNative.installApkWithConfirmation(pathOrUri)) as {
        ok: boolean;
        note?: string;
        errorCode?: string;
        error?: string;
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to launch system APK installer.',
      };
    }
  }
  return {
    ok: false,
    error: 'System APK installation handoff is only available inside the native Android APK.',
  };
}
