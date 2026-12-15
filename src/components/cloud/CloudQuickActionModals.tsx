import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  CloudUpload,
  File as FileIcon,
  Folder,
  FolderUp,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import { api } from '../../lib/api';
import { validateWorkManagerSyncConfig } from '../../lib/androidNativeHelpers';
import {
  cancelNativeBackgroundSync,
  getNativeBackgroundSyncJobs,
  hasNativeWorkManagerBridge,
  isNativeAndroid,
  runNativeBackgroundSyncNow,
  scheduleNativeBackgroundSync,
  type NativeBackgroundSyncJobStatus,
} from '../../lib/capacitorNative';
import { formatTransferSpeed } from '../../lib/cloudDashboardLogic';
import { formatBytes, formatRelativeTime } from '../../lib/format';
import {
  downloadDriveBlob,
  listDriveFiles,
  setDriveFileTrashed,
  uploadFileToDrive,
} from '../../lib/googleDriveService';
import type {
  BackupRecord,
  CloudAccount,
  CloudSettings,
  StorageItem,
  StorageProviderId,
  SyncConflictItem,
  SyncHistoryEntry,
  SyncPair,
} from '../../types/fileManager';
import type { ActiveCloudTask } from './CloudProgressTray';
import { useModalEscape } from './useModalEscape';

export type QuickActionKind = 'upload' | 'sync' | 'transfer' | 'backup' | null;

interface CloudQuickActionModalsProps {
  webdavAccounts: CloudAccount[];
  cloudSettings: CloudSettings;
  onRefreshAll: () => Promise<void>;
  onUpsertTask: (task: ActiveCloudTask) => void;
  onOpenManageProviders: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface UploadQueueItem {
  id: string;
  file: File;
  status: 'queued' | 'uploading' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  bytesPerSec: number;
  error?: string;
}

interface TransferEndpointOption {
  key: string;
  providerId: StorageProviderId;
  accountId: string | null;
  label: string;
}

export const CloudQuickActionModals: React.FC<CloudQuickActionModalsProps> = ({
  webdavAccounts,
  cloudSettings,
  onRefreshAll,
  onUpsertTask,
  onOpenManageProviders,
  onNotify,
}) => {
  const {
    user: firebaseUser,
    hasDriveToken,
    getDriveToken,
    lastSyncedAt,
    syncingCloud,
    refreshCloudData,
    recordCloudActivity,
  } = useFirebase();

  const [activeModal, setActiveModal] = useState<QuickActionKind>(null);
  useModalEscape(activeModal !== null, () => setActiveModal(null));

  const connectedWebDav = useMemo(
    () => webdavAccounts.filter((a) => a.status === 'connected'),
    [webdavAccounts]
  );
  const isDriveConnected = Boolean(firebaseUser && hasDriveToken);

  /* ==================== 1. Upload Files State ==================== */
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [uploadTargetKey, setUploadTargetKey] = useState<string>('');
  const [uploadDestFolder, setUploadDestFolder] = useState<string>('');
  const [uploadingNow, setUploadingNow] = useState(false);

  const uploadDestinations = useMemo<TransferEndpointOption[]>(() => {
    const opts: TransferEndpointOption[] = [];
    if (isDriveConnected) {
      opts.push({
        key: 'cloud_gdrive:root',
        providerId: 'cloud_gdrive',
        accountId: null,
        label: `Google Drive (${firebaseUser?.email || 'My Drive'})`,
      });
    }
    for (const wd of connectedWebDav) {
      opts.push({
        key: `cloud_webdav:${wd.id}`,
        providerId: 'cloud_webdav',
        accountId: wd.id,
        label: `WebDAV · ${wd.displayName}`,
      });
    }
    return opts;
  }, [isDriveConnected, firebaseUser?.email, connectedWebDav]);

  useEffect(() => {
    if (uploadDestinations.length === 0) {
      setUploadTargetKey('');
      return;
    }
    if (!uploadDestinations.some((d) => d.key === uploadTargetKey)) {
      const preferred =
        cloudSettings.defaultUploadProvider === 'cloud_webdav'
          ? uploadDestinations.find((d) => d.providerId === 'cloud_webdav')
          : cloudSettings.defaultUploadProvider === 'cloud_gdrive'
          ? uploadDestinations.find((d) => d.providerId === 'cloud_gdrive')
          : uploadDestinations[0];
      setUploadTargetKey((preferred || uploadDestinations[0]).key);
    }
  }, [uploadDestinations, uploadTargetKey, cloudSettings.defaultUploadProvider]);

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: UploadQueueItem[] = Array.from(files).map((file) => ({
      id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      status: 'queued',
      progress: 0,
      bytesPerSec: 0,
    }));
    setUploadQueue((prev) => [...prev, ...next]);
  };

  const runUploads = async (onlyIds?: string[]) => {
    const dest = uploadDestinations.find((d) => d.key === uploadTargetKey);
    if (!dest) {
      onNotify('Connect Google Drive or a WebDAV server before uploading.', 'error');
      return;
    }
    const itemsToRun = uploadQueue.filter((item) =>
      onlyIds
        ? onlyIds.includes(item.id)
        : item.status === 'queued' || item.status === 'failed' || item.status === 'cancelled'
    );
    if (itemsToRun.length === 0) return;

    setUploadingNow(true);
    let succeededCount = 0;

    for (const item of itemsToRun) {
      const controller = new AbortController();
      uploadAbortRef.current = controller;

      setUploadQueue((prev) =>
        prev.map((q) =>
          q.id === item.id ? { ...q, status: 'uploading', progress: 0, error: undefined } : q
        )
      );

      const taskId = `upload:${item.id}`;
      onUpsertTask({
        id: taskId,
        kind: 'upload',
        title: `Uploading ${item.file.name}`,
        providerLabel: dest.label,
        progressPercent: 2,
        status: 'running',
        canCancel: true,
        onCancel: () => controller.abort(),
      });

      try {
        if (dest.providerId === 'cloud_gdrive') {
          const token = await getDriveToken();
          if (!token) throw new Error('Google Drive session expired. Please sign in again.');
          await uploadFileToDrive(token, uploadDestFolder.trim() || 'root', item.file, {
            signal: controller.signal,
            onProgress: (loaded, total, bps) => {
              const pct = Math.min(100, Math.round((loaded / Math.max(1, total)) * 100));
              setUploadQueue((prev) =>
                prev.map((q) =>
                  q.id === item.id ? { ...q, progress: pct, bytesPerSec: bps } : q
                )
              );
              onUpsertTask({
                id: taskId,
                kind: 'upload',
                title: `Uploading ${item.file.name}`,
                providerLabel: dest.label,
                progressPercent: pct,
                bytesPerSec: bps,
                status: 'running',
                canCancel: true,
                onCancel: () => controller.abort(),
              });
            },
          });
          await recordCloudActivity({
            action: 'drive_upload',
            targetName: item.file.name,
            status: 'completed',
          });
        } else {
          await api.uploadFilesWithProgress(
            'cloud_webdav',
            dest.accountId,
            uploadDestFolder.trim().replace(/^\/+/, ''),
            [item.file],
            {
              signal: controller.signal,
              onProgress: (loaded, total, bps) => {
                const pct = Math.min(100, Math.round((loaded / Math.max(1, total)) * 100));
                setUploadQueue((prev) =>
                  prev.map((q) =>
                    q.id === item.id ? { ...q, progress: pct, bytesPerSec: bps } : q
                  )
                );
                onUpsertTask({
                  id: taskId,
                  kind: 'upload',
                  title: `Uploading ${item.file.name}`,
                  providerLabel: dest.label,
                  progressPercent: pct,
                  bytesPerSec: bps,
                  status: 'running',
                  canCancel: true,
                  onCancel: () => controller.abort(),
                });
              },
            }
          );
        }

        succeededCount++;
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'completed', progress: 100, bytesPerSec: 0 } : q
          )
        );
        onUpsertTask({
          id: taskId,
          kind: 'upload',
          title: `Uploaded ${item.file.name}`,
          providerLabel: dest.label,
          progressPercent: 100,
          status: 'completed',
          detail: formatBytes(item.file.size),
        });
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        const message = isAbort
          ? 'Upload cancelled'
          : err instanceof Error
          ? err.message
          : 'Upload failed';
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? {
                  ...q,
                  status: isAbort ? 'cancelled' : 'failed',
                  bytesPerSec: 0,
                  error: message,
                }
              : q
          )
        );
        onUpsertTask({
          id: taskId,
          kind: 'upload',
          title: `Upload ${isAbort ? 'cancelled' : 'failed'}: ${item.file.name}`,
          providerLabel: dest.label,
          progressPercent: item.progress,
          status: isAbort ? 'cancelled' : 'failed',
          detail: message,
          onRetry: () => void runUploads([item.id]),
        });
      } finally {
        uploadAbortRef.current = null;
      }
    }

    setUploadingNow(false);
    if (succeededCount > 0) {
      onNotify(`Uploaded ${succeededCount} file(s) to ${dest.label}`, 'success');
      await onRefreshAll();
    }
  };

  /* ==================== 2. Sync Now State ==================== */
  const [syncPairs, setSyncPairs] = useState<SyncPair[]>([]);
  const [syncHistory, setSyncHistory] = useState<SyncHistoryEntry[]>([]);
  const [syncLoading, setSyncLoading] = useState(false);
  const [runningPairId, setRunningPairId] = useState<string | null>(null);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictItem[]>([]);
  const [showNewSyncPair, setShowNewSyncPair] = useState(false);
  const [spName, setSpName] = useState('');
  const [spLocalPath, setSpLocalPath] = useState('');
  const [spAccountId, setSpAccountId] = useState('');
  const [spRemotePath, setSpRemotePath] = useState('');
  const [spDirection, setSpDirection] = useState<'upload' | 'download' | 'two_way'>('two_way');
  const [spConflict, setSpConflict] = useState<'keep_local' | 'keep_remote' | 'keep_both' | 'review'>('keep_both');

  // Native Android WorkManager jobs
  const nativeWorkAvailable = isNativeAndroid() && hasNativeWorkManagerBridge();
  const [workJobs, setWorkJobs] = useState<NativeBackgroundSyncJobStatus[]>([]);
  const [workIntervalMin, setWorkIntervalMin] = useState(60);
  const [workWifiOnly, setWorkWifiOnly] = useState(cloudSettings.wifiOnlySync);
  const [workBatterySafe, setWorkBatterySafe] = useState(true);

  const loadSyncState = useCallback(async () => {
    setSyncLoading(true);
    try {
      const res = await api.getSyncPairs();
      setSyncPairs(res.pairs || []);
      setSyncHistory(res.history || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load sync pairs.', 'error');
    } finally {
      setSyncLoading(false);
    }
    if (nativeWorkAvailable) {
      const wRes = getNativeBackgroundSyncJobs();
      if (wRes.ok) setWorkJobs(wRes.jobs);
    }
  }, [nativeWorkAvailable, onNotify]);

  const handleCreateSyncPair = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAccId = spAccountId || connectedWebDav[0]?.id;
    if (!targetAccId) {
      onNotify('Connect a WebDAV server first to create a folder sync pair.', 'error');
      return;
    }
    try {
      await api.createSyncPair({
        name: spName.trim() || 'WebDAV Folder Sync',
        localPath: spLocalPath.trim().replace(/^\/+/, ''),
        remoteProviderId: 'cloud_webdav',
        remoteAccountId: targetAccId,
        remotePath: spRemotePath.trim().replace(/^\/+/, ''),
        direction: spDirection,
        conflictPolicy: spConflict,
        scheduleMinutes: workIntervalMin,
      });
      setSpName('');
      setSpLocalPath('');
      setSpRemotePath('');
      setShowNewSyncPair(false);
      onNotify('Created folder sync pair', 'success');
      await loadSyncState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create sync pair.', 'error');
    }
  };

  const handleRunPair = async (pair: SyncPair) => {
    setRunningPairId(pair.id);
    setSyncConflicts([]);
    const taskId = `sync:${pair.id}`;
    onUpsertTask({
      id: taskId,
      kind: 'sync',
      title: `Syncing "${pair.name}"`,
      providerLabel: 'Folder Sync',
      progressPercent: 35,
      status: 'running',
    });
    try {
      const res = await api.runSyncPair(pair.id);
      setSyncConflicts(res.conflicts || []);
      if (res.history.status === 'failed') {
        onUpsertTask({
          id: taskId,
          kind: 'sync',
          title: `Sync failed: "${pair.name}"`,
          providerLabel: 'Folder Sync',
          progressPercent: 0,
          status: 'failed',
          detail: res.history.summary,
          onRetry: () => void handleRunPair(pair),
        });
        onNotify(res.history.summary, 'error');
      } else {
        onUpsertTask({
          id: taskId,
          kind: 'sync',
          title: `Synced "${pair.name}"`,
          providerLabel: 'Folder Sync',
          progressPercent: 100,
          status: 'completed',
          detail: res.history.summary,
        });
        onNotify(res.history.summary, res.conflicts.length > 0 ? 'info' : 'success');
      }
      await loadSyncState();
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      onUpsertTask({
        id: taskId,
        kind: 'sync',
        title: `Sync failed: "${pair.name}"`,
        providerLabel: 'Folder Sync',
        progressPercent: 0,
        status: 'failed',
        detail: msg,
        onRetry: () => void handleRunPair(pair),
      });
      onNotify(msg, 'error');
    } finally {
      setRunningPairId(null);
    }
  };

  const handleScheduleWorkManager = (account: CloudAccount | null) => {
    const rawConfig = account
      ? {
          jobId: `webdav_${account.id}`,
          providerId: 'cloud_webdav',
          remoteEndpointUrl: account.endpointUrl || '',
          intervalMinutes: workIntervalMin,
          requiresUnmeteredNetwork: workWifiOnly,
          requiresBatteryNotLow: workBatterySafe,
          direction: 'two_way' as const,
        }
      : {
          jobId: 'local_storage_index',
          providerId: 'local_index',
          intervalMinutes: workIntervalMin,
          requiresUnmeteredNetwork: false,
          requiresBatteryNotLow: workBatterySafe,
          direction: 'two_way' as const,
        };

    const validated = validateWorkManagerSyncConfig(rawConfig);
    if (!validated.ok) {
      onNotify(validated.error, 'error');
      return;
    }
    const result = scheduleNativeBackgroundSync(validated.normalized);
    if (!result.ok) {
      onNotify(result.error || 'Failed to schedule WorkManager sync.', 'error');
      return;
    }
    onNotify(`Scheduled Android WorkManager job "${result.jobId}"`, 'success');
    const wRes = getNativeBackgroundSyncJobs();
    if (wRes.ok) setWorkJobs(wRes.jobs);
  };

  /* ==================== 3. Transfer Files State ==================== */
  const transferAbortRef = useRef<AbortController | null>(null);
  const transferEndpoints = useMemo<TransferEndpointOption[]>(() => {
    const list: TransferEndpointOption[] = [
      {
        key: 'local_internal:',
        providerId: 'local_internal',
        accountId: null,
        label: 'Internal Storage',
      },
    ];
    if (isDriveConnected) {
      list.push({
        key: 'cloud_gdrive:root',
        providerId: 'cloud_gdrive',
        accountId: null,
        label: `Google Drive (${firebaseUser?.email || 'My Drive'})`,
      });
    }
    for (const wd of connectedWebDav) {
      list.push({
        key: `cloud_webdav:${wd.id}`,
        providerId: 'cloud_webdav',
        accountId: wd.id,
        label: `WebDAV · ${wd.displayName}`,
      });
    }
    return list;
  }, [isDriveConnected, firebaseUser?.email, connectedWebDav]);

  const [transferAction, setTransferAction] = useState<'copy' | 'move'>('copy');
  const [sourceKey, setSourceKey] = useState('local_internal:');
  const [destKey, setDestKey] = useState('');
  const [sourcePath, setSourcePath] = useState('');
  const [destPath, setDestPath] = useState('');
  const [transferConflict, setTransferConflict] = useState<'rename' | 'overwrite' | 'skip'>(
    cloudSettings.conflictPolicy === 'overwrite'
      ? 'overwrite'
      : cloudSettings.conflictPolicy === 'skip'
      ? 'skip'
      : 'rename'
  );
  const [sourceItems, setSourceItems] = useState<StorageItem[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [transferring, setTransferring] = useState(false);

  useEffect(() => {
    if (!transferEndpoints.some((e) => e.key === sourceKey)) {
      setSourceKey(transferEndpoints[0]?.key || 'local_internal:');
    }
    if (!transferEndpoints.some((e) => e.key === destKey) || destKey === sourceKey) {
      const other = transferEndpoints.find((e) => e.key !== sourceKey);
      setDestKey(other?.key || '');
    }
  }, [transferEndpoints, sourceKey, destKey]);

  const loadTransferSourceDir = useCallback(
    async (epKey: string, dir: string) => {
      const ep = transferEndpoints.find((e) => e.key === epKey);
      if (!ep) return;
      setSourceLoading(true);
      setSelectedSourceIds([]);
      try {
        if (ep.providerId === 'cloud_gdrive') {
          const token = await getDriveToken();
          if (!token) throw new Error('Google Drive token unavailable.');
          const res = await listDriveFiles(token, {
            section: 'my_drive',
            folderId: dir || 'root',
            pageSize: 60,
          });
          setSourceItems(
            res.files.map((f) => ({
              id: f.id,
              name: f.name,
              path: f.id,
              parentId: dir || 'root',
              storageProviderId: 'cloud_gdrive',
              accountId: null,
              isDirectory: f.mimeType === 'application/vnd.google-apps.folder',
              size: f.size,
              modifiedAt: Date.parse(f.modifiedTime) || Date.now(),
              createdAt: Date.parse(f.createdTime || f.modifiedTime) || Date.now(),
              extension: f.name.includes('.') ? f.name.split('.').pop()?.toLowerCase() || '' : '',
              mimeType: f.mimeType,
              isHidden: false,
              isReadOnly: false,
              syncState: 'cloud_only',
            }))
          );
        } else {
          const res = await api.listDirectory(ep.providerId, ep.accountId, dir, false);
          setSourceItems(res.items || []);
        }
      } catch (err) {
        setSourceItems([]);
        onNotify(err instanceof Error ? err.message : 'Unable to browse source folder.', 'error');
      } finally {
        setSourceLoading(false);
      }
    },
    [transferEndpoints, getDriveToken, onNotify]
  );

  const handleRunTransfer = async () => {
    const src = transferEndpoints.find((e) => e.key === sourceKey);
    const dst = transferEndpoints.find((e) => e.key === destKey);
    if (!src || !dst) {
      onNotify('Select both a connected source and destination provider.', 'error');
      return;
    }
    if (src.key === dst.key) {
      onNotify('Source and destination must be different providers or accounts.', 'error');
      return;
    }
    const chosen = sourceItems.filter(
      (item) => selectedSourceIds.includes(item.path) && !item.isDirectory
    );
    if (chosen.length === 0) {
      onNotify('Select at least one file to transfer.', 'error');
      return;
    }

    setTransferring(true);
    const controller = new AbortController();
    transferAbortRef.current = controller;
    const taskId = `transfer:${Date.now()}`;

    onUpsertTask({
      id: taskId,
      kind: 'transfer',
      title: `${transferAction === 'move' ? 'Moving' : 'Transferring'} ${chosen.length} file(s)`,
      providerLabel: `${src.label} → ${dst.label}`,
      progressPercent: 15,
      status: 'running',
      canCancel: true,
      onCancel: () => controller.abort(),
    });

    try {
      if (src.providerId !== 'cloud_gdrive' && dst.providerId !== 'cloud_gdrive') {
        // Backend real transfer between local_internal and connected WebDAV
        const res = await api.transferCloudFiles(
          {
            action: transferAction,
            sourceProviderId: src.providerId,
            sourceAccountId: src.accountId,
            sourcePaths: chosen.map((c) => c.path),
            destProviderId: dst.providerId,
            destAccountId: dst.accountId,
            destDir: destPath.trim().replace(/^\/+/, ''),
            conflictPolicy: transferConflict,
          },
          controller.signal
        );
        const okCount = res.transferred.length;
        onUpsertTask({
          id: taskId,
          kind: 'transfer',
          title: `${transferAction === 'move' ? 'Moved' : 'Transferred'} ${okCount} file(s)`,
          providerLabel: `${src.label} → ${dst.label}`,
          progressPercent: 100,
          status: res.failed.length > 0 && okCount === 0 ? 'failed' : 'completed',
          detail:
            res.failed.length > 0
              ? `${okCount} ok, ${res.failed.length} failed`
              : formatBytes(res.totalBytes),
        });
        onNotify(
          `Transferred ${okCount} file(s)${res.skipped.length ? `, skipped ${res.skipped.length}` : ''}${
            res.failed.length ? `, ${res.failed.length} failed` : ''
          }`,
          res.failed.length > 0 ? 'error' : 'success'
        );
      } else {
        // Real Google Drive ↔ Local/WebDAV browser-bridged transfer
        const token = await getDriveToken();
        if (!token) throw new Error('Google Drive session expired. Sign in again.');
        let completed = 0;

        for (const item of chosen) {
          if (controller.signal.aborted) {
            throw new DOMException('Transfer cancelled', 'AbortError');
          }
          let fileObj: File;
          if (src.providerId === 'cloud_gdrive') {
            const dl = await downloadDriveBlob(token, {
              id: item.id,
              name: item.name,
              mimeType: item.mimeType,
              size: item.size,
              modifiedTime: new Date(item.modifiedAt).toISOString(),
              starred: false,
              trashed: false,
              shared: false,
              parents: [item.parentId],
            });
            fileObj = new File([dl.blob], dl.filename, {
              type: dl.blob.type || item.mimeType || 'application/octet-stream',
            });
          } else {
            const blob = await api.readRawFileBlob(
              src.providerId,
              src.accountId,
              item.path,
              controller.signal
            );
            fileObj = new File([blob], item.name, {
              type: blob.type || item.mimeType || 'application/octet-stream',
            });
          }

          if (dst.providerId === 'cloud_gdrive') {
            await uploadFileToDrive(token, destPath.trim() || 'root', fileObj, {
              signal: controller.signal,
            });
            await recordCloudActivity({
              action: 'drive_upload',
              targetName: fileObj.name,
              status: 'completed',
            });
          } else {
            await api.uploadFilesWithProgress(
              dst.providerId,
              dst.accountId,
              destPath.trim().replace(/^\/+/, ''),
              [fileObj],
              { signal: controller.signal }
            );
          }

          if (transferAction === 'move') {
            if (src.providerId === 'cloud_gdrive') {
              await setDriveFileTrashed(token, item.id, true);
              await recordCloudActivity({
                action: 'drive_trash',
                targetName: item.name,
                targetId: item.id,
                status: 'completed',
              });
            } else {
              await api.deleteItems(src.providerId, src.accountId, [item.path], false);
            }
          }

          completed++;
          onUpsertTask({
            id: taskId,
            kind: 'transfer',
            title: `${transferAction === 'move' ? 'Moving' : 'Transferring'} (${completed}/${chosen.length})`,
            providerLabel: `${src.label} → ${dst.label}`,
            progressPercent: Math.round((completed / chosen.length) * 100),
            status: 'running',
            canCancel: true,
            onCancel: () => controller.abort(),
          });
        }

        onUpsertTask({
          id: taskId,
          kind: 'transfer',
          title: `${transferAction === 'move' ? 'Moved' : 'Transferred'} ${completed} file(s)`,
          providerLabel: `${src.label} → ${dst.label}`,
          progressPercent: 100,
          status: 'completed',
        });
        onNotify(
          `${transferAction === 'move' ? 'Moved' : 'Transferred'} ${completed} file(s) to ${dst.label}`,
          'success'
        );
      }

      setSelectedSourceIds([]);
      await loadTransferSourceDir(sourceKey, sourcePath);
      await onRefreshAll();
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const msg = isAbort ? 'Transfer cancelled' : err instanceof Error ? err.message : 'Transfer failed';
      onUpsertTask({
        id: taskId,
        kind: 'transfer',
        title: `Transfer ${isAbort ? 'cancelled' : 'failed'}`,
        providerLabel: `${src.label} → ${dst.label}`,
        progressPercent: 0,
        status: isAbort ? 'cancelled' : 'failed',
        detail: msg,
        onRetry: () => void handleRunTransfer(),
      });
      onNotify(msg, 'error');
    } finally {
      transferAbortRef.current = null;
      setTransferring(false);
    }
  };

  /* ==================== 4. Backup & Restore State ==================== */
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [bkSettings, setBkSettings] = useState(true);
  const [bkBookmarks, setBkBookmarks] = useState(true);
  const [bkManualOrder, setBkManualOrder] = useState(true);
  const [bkAppAssoc, setBkAppAssoc] = useState(true);
  const [bkSyncConfig, setBkSyncConfig] = useState(true);
  const [bkLabel, setBkLabel] = useState('Local Verified Backups Vault');
  const [restoreConfirmTarget, setRestoreConfirmTarget] = useState<BackupRecord | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    try {
      const res = await api.getBackups();
      setBackups(res.backups || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load backups.', 'error');
    } finally {
      setBackupsLoading(false);
    }
  }, [onNotify]);

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    const taskId = `backup:${Date.now()}`;
    onUpsertTask({
      id: taskId,
      kind: 'backup',
      title: 'Creating SHA-256 verified backup',
      providerLabel: bkLabel,
      progressPercent: 40,
      status: 'running',
    });
    try {
      const res = await api.createBackup({
        includeSettings: bkSettings,
        includeBookmarksFavorites: bkBookmarks,
        includeManualOrder: bkManualOrder,
        includeAppAssociations: bkAppAssoc,
        includeSyncConfig: bkSyncConfig,
        destinationLabel: bkLabel.trim() || 'Local Verified Backups Vault',
      });
      onUpsertTask({
        id: taskId,
        kind: 'backup',
        title: `Created backup ${res.backup.filename}`,
        providerLabel: res.backup.destinationLabel,
        progressPercent: 100,
        status: 'completed',
        detail: `${formatBytes(res.backup.sizeBytes)} · SHA-256 verified`,
      });
      onNotify(`Backup "${res.backup.filename}" created and SHA-256 verified.`, 'success');
      await loadBackups();
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backup creation failed';
      onUpsertTask({
        id: taskId,
        kind: 'backup',
        title: 'Backup failed',
        providerLabel: bkLabel,
        progressPercent: 0,
        status: 'failed',
        detail: msg,
        onRetry: () => void handleCreateBackup(),
      });
      onNotify(msg, 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreConfirmTarget) return;
    const target = restoreConfirmTarget;
    setRestoringId(target.id);
    const taskId = `restore:${target.id}`;
    onUpsertTask({
      id: taskId,
      kind: 'restore',
      title: `Restoring ${target.filename}`,
      providerLabel: target.destinationLabel,
      progressPercent: 50,
      status: 'running',
    });
    try {
      const res = await api.restoreBackup(target.id);
      onUpsertTask({
        id: taskId,
        kind: 'restore',
        title: `Restored ${target.filename}`,
        providerLabel: target.destinationLabel,
        progressPercent: 100,
        status: 'completed',
        detail: `Verified & restored: ${res.restoredScopes.join(', ')}`,
      });
      onNotify(
        `Integrity verified! Restored: ${res.restoredScopes.join(', ')}`,
        'success'
      );
      setRestoreConfirmTarget(null);
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore failed';
      onUpsertTask({
        id: taskId,
        kind: 'restore',
        title: `Restore failed: ${target.filename}`,
        providerLabel: target.destinationLabel,
        progressPercent: 0,
        status: 'failed',
        detail: msg,
      });
      onNotify(msg, 'error');
    } finally {
      setRestoringId(null);
    }
  };

  const openQuickAction = (kind: QuickActionKind) => {
    setActiveModal(kind);
    if (kind === 'sync') {
      void loadSyncState();
    } else if (kind === 'transfer') {
      void loadTransferSourceDir(sourceKey, sourcePath);
    } else if (kind === 'backup') {
      void loadBackups();
    }
  };

  const quickActions = [
    {
      id: 'upload' as const,
      title: 'Upload Files',
      subtitle: 'Add files to cloud',
      icon: CloudUpload,
      iconBg: 'bg-[#e7f0ff] dark:bg-blue-500/15',
      iconColor: 'text-[#1b64f2] dark:text-sky-400',
      chevronBg: 'bg-[#ebf3ff] dark:bg-blue-500/15 text-[#1b64f2] dark:text-sky-400',
    },
    {
      id: 'sync' as const,
      title: 'Sync Now',
      subtitle: 'Keep data up to date',
      icon: RefreshCw,
      iconBg: 'bg-[#e5f7ee] dark:bg-emerald-500/15',
      iconColor: 'text-[#129b5b] dark:text-emerald-400',
      chevronBg: 'bg-[#e7f8ef] dark:bg-emerald-500/15 text-[#129b5b] dark:text-emerald-400',
    },
    {
      id: 'transfer' as const,
      title: 'Transfer Files',
      subtitle: 'Move between clouds',
      icon: ArrowLeftRight,
      iconBg: 'bg-[#efe8ff] dark:bg-violet-500/15',
      iconColor: 'text-[#7c3aed] dark:text-violet-400',
      chevronBg: 'bg-[#f1ebff] dark:bg-violet-500/15 text-[#7c3aed] dark:text-violet-400',
    },
    {
      id: 'backup' as const,
      title: 'Backup & Restore',
      subtitle: 'Protect your data',
      icon: ShieldCheck,
      iconBg: 'bg-[#fff1df] dark:bg-amber-500/15',
      iconColor: 'text-[#ea7c10] dark:text-amber-400',
      chevronBg: 'bg-[#fff3e3] dark:bg-amber-500/15 text-[#ea7c10] dark:text-amber-400',
    },
  ];

  return (
    <>
      {/* 2x2 Quick Actions Grid matching Reference */}
      <section aria-label="Quick Actions" className="space-y-3">
        <div className="flex items-center gap-2">
          <Zap className="w-5 h-5 text-amber-500 fill-amber-400" />
          <h2 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-white">
            Quick Actions
          </h2>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {quickActions.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.id}
                type="button"
                onClick={() => openQuickAction(action.id)}
                className="group min-h-[70px] sm:min-h-[76px] rounded-[18px] sm:rounded-[20px] bg-white dark:bg-[#11192c] border border-slate-200/80 dark:border-slate-800 px-3 py-3 sm:px-4 sm:py-3.5 shadow-[0_6px_22px_-12px_rgba(15,23,42,0.12)] hover:border-blue-300 dark:hover:border-sky-500/40 active:scale-[0.99] transition-all flex items-center justify-between gap-2 sm:gap-3 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
                  <span
                    className={`w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl inline-flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${action.iconBg} ${action.iconColor}`}
                  >
                    <Icon className="w-5 h-5 sm:w-6 sm:h-6" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13px] sm:text-[15px] font-display font-bold text-slate-900 dark:text-white leading-tight truncate">
                      {action.title}
                    </div>
                    <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {action.subtitle}
                    </div>
                  </div>
                </div>
                <span
                  className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full inline-flex items-center justify-center shrink-0 ${action.chevronBg}`}
                >
                  <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ==================== MODAL 1: UPLOAD FILES ==================== */}
      {activeModal === 'upload' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveModal(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <CloudUpload className="w-5 h-5 text-blue-600 dark:text-sky-400" />
                <div>
                  <h2 id="upload-modal-title" className="text-base font-display font-bold text-slate-900 dark:text-white">
                    Upload Files to Cloud
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Real progress, transfer speed, cancellation, and retry support
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                aria-label="Close upload modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {uploadDestinations.length === 0 ? (
                <div className="rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/35 p-4 space-y-2.5">
                  <div className="font-bold text-amber-900 dark:text-amber-100 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" />
                    No Connected Cloud Destination
                  </div>
                  <p className="text-amber-800 dark:text-amber-200">
                    Connect Google Drive or a WebDAV server before uploading files.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveModal(null);
                      onOpenManageProviders();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    Connect Cloud Provider
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="up-dest" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Destination Provider
                      </label>
                      <select
                        id="up-dest"
                        value={uploadTargetKey}
                        onChange={(e) => setUploadTargetKey(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        {uploadDestinations.map((d) => (
                          <option key={d.key} value={d.key}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="up-folder" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Destination Folder (optional)
                      </label>
                      <input
                        id="up-folder"
                        type="text"
                        value={uploadDestFolder}
                        onChange={(e) => setUploadDestFolder(e.target.value)}
                        placeholder={uploadTargetKey.startsWith('cloud_gdrive') ? 'root (My Drive)' : 'e.g. Documents/Uploads'}
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <input
                    ref={uploadInputRef}
                    type="file"
                    multiple
                    onChange={(e) => {
                      handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="w-full rounded-2xl border-2 border-dashed border-blue-300 dark:border-sky-500/40 bg-blue-50/50 dark:bg-blue-950/20 hover:bg-blue-50 dark:hover:bg-blue-950/35 p-5 flex flex-col items-center justify-center gap-2 text-blue-700 dark:text-sky-300 transition-colors cursor-pointer"
                  >
                    <FolderUp className="w-7 h-7" />
                    <span className="font-bold text-sm">Select Files to Upload</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Choose one or more files from your device
                    </span>
                  </button>

                  {uploadQueue.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-800 dark:text-slate-100">
                          Upload Queue ({uploadQueue.length})
                        </span>
                        <button
                          type="button"
                          disabled={uploadingNow}
                          onClick={() => setUploadQueue([])}
                          className="text-rose-600 dark:text-rose-400 font-semibold hover:underline disabled:opacity-50 cursor-pointer"
                        >
                          Clear list
                        </button>
                      </div>
                      <ul className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {uploadQueue.map((item) => (
                          <li
                            key={item.id}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-white truncate">
                                  {item.file.name}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {formatBytes(item.file.size)}
                                  {item.status === 'uploading' && item.bytesPerSec > 0
                                    ? ` · ${formatTransferSpeed(item.bytesPerSec)}`
                                    : ''}
                                  {item.error ? ` · ${item.error}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {item.status === 'uploading' && (
                                  <>
                                    <span className="font-bold text-blue-600 dark:text-sky-400 tabular-nums">
                                      {item.progress}%
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => uploadAbortRef.current?.abort()}
                                      className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 font-semibold cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                )}
                                {item.status === 'completed' && (
                                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                                    <CheckCircle2 className="w-4 h-4" />
                                    Done
                                  </span>
                                )}
                                {(item.status === 'failed' || item.status === 'cancelled') && (
                                  <button
                                    type="button"
                                    onClick={() => void runUploads([item.id])}
                                    className="px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-500/20 text-blue-700 dark:text-sky-300 font-semibold cursor-pointer"
                                  >
                                    Retry
                                  </button>
                                )}
                                {item.status === 'queued' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setUploadQueue((prev) => prev.filter((q) => q.id !== item.id))
                                    }
                                    aria-label={`Remove ${item.file.name}`}
                                    className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            {item.status === 'uploading' && (
                              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  style={{ width: `${Math.max(5, item.progress)}%` }}
                                  className="h-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all"
                                />
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="px-4 py-2.5 rounded-xl text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={
                        uploadingNow ||
                        !uploadQueue.some((q) => q.status === 'queued' || q.status === 'failed')
                      }
                      onClick={() => void runUploads()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {uploadingNow ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      {uploadingNow ? 'Uploading…' : 'Start Upload'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL 2: SYNC NOW & WORKMANAGER ==================== */}
      {activeModal === 'sync' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveModal(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <RefreshCw className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h2 id="sync-modal-title" className="text-base font-display font-bold text-slate-900 dark:text-white">
                    Sync Engine &amp; Background Workers
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    SHA-256 content-verified folder sync, Firebase account sync, and Android WorkManager
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                aria-label="Close sync modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              {/* Firebase Account & Bookmarks Sync */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    Firebase Account, Bookmarks &amp; Activity Sync
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {firebaseUser
                      ? lastSyncedAt
                        ? `Last synced ${formatRelativeTime(lastSyncedAt)}`
                        : 'Ready to sync with Firestore'
                      : 'Sign in with Firebase to sync bookmarks & preferences across devices.'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!firebaseUser || syncingCloud}
                  onClick={async () => {
                    await refreshCloudData();
                    await onRefreshAll();
                    onNotify('Synced Firebase cloud profile, bookmarks & activity', 'success');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
                  Sync Account Now
                </button>
              </div>

              {/* WebDAV Folder Sync Pairs */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      Folder Sync Pairs ({syncPairs.length})
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Compares local and connected WebDAV folders via SHA-256 content hashes
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewSyncPair((v) => !v)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {showNewSyncPair ? 'Close' : 'New Pair'}
                  </button>
                </div>

                {showNewSyncPair && (
                  <form
                    onSubmit={handleCreateSyncPair}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-3.5 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        required
                        value={spName}
                        onChange={(e) => setSpName(e.target.value)}
                        placeholder="Sync pair name (e.g. Work Docs)"
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                      <select
                        value={spAccountId || connectedWebDav[0]?.id || ''}
                        onChange={(e) => setSpAccountId(e.target.value)}
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      >
                        {connectedWebDav.length === 0 ? (
                          <option value="">No connected WebDAV servers</option>
                        ) : (
                          connectedWebDav.map((wd) => (
                            <option key={wd.id} value={wd.id}>
                              WebDAV · {wd.displayName}
                            </option>
                          ))
                        )}
                      </select>
                      <input
                        type="text"
                        value={spLocalPath}
                        onChange={(e) => setSpLocalPath(e.target.value)}
                        placeholder="Local folder (e.g. Documents)"
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                      />
                      <input
                        type="text"
                        value={spRemotePath}
                        onChange={(e) => setSpRemotePath(e.target.value)}
                        placeholder="Remote WebDAV path (e.g. Backup)"
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                      />
                      <select
                        value={spDirection}
                        onChange={(e) =>
                          setSpDirection(e.target.value as 'upload' | 'download' | 'two_way')
                        }
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      >
                        <option value="two_way">Two-Way Sync</option>
                        <option value="upload">Upload Only</option>
                        <option value="download">Download Only</option>
                      </select>
                      <select
                        value={spConflict}
                        onChange={(e) =>
                          setSpConflict(
                            e.target.value as 'keep_local' | 'keep_remote' | 'keep_both' | 'review'
                          )
                        }
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      >
                        <option value="keep_both">Conflict: Keep Both</option>
                        <option value="review">Conflict: Manual Review</option>
                        <option value="keep_local">Conflict: Keep Local</option>
                        <option value="keep_remote">Conflict: Keep Remote</option>
                      </select>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={connectedWebDav.length === 0}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        Save Sync Pair
                      </button>
                    </div>
                  </form>
                )}

                {syncLoading ? (
                  <div className="py-4 text-center text-slate-500">Loading sync pairs…</div>
                ) : syncPairs.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">
                    No folder sync pairs configured yet. Connect a WebDAV server and create a pair to sync folders automatically.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {syncPairs.map((pair) => (
                      <li key={pair.id} className="py-3 flex flex-wrap items-center justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <span className="truncate">{pair.name}</span>
                            {pair.paused && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px]">
                                Paused
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            /{pair.localPath || ''} ↔ /{pair.remotePath || ''} ({pair.direction})
                          </div>
                          {pair.lastStatus && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {pair.lastStatus}
                              {pair.lastRunAt ? ` · ${formatRelativeTime(pair.lastRunAt)}` : ''}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={pair.paused || runningPairId === pair.id}
                            onClick={() => void handleRunPair(pair)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${runningPairId === pair.id ? 'animate-spin' : ''}`}
                            />
                            Sync
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.togglePauseSyncPair(pair.id, !pair.paused);
                              await loadSyncState();
                            }}
                            title={pair.paused ? 'Resume pair' : 'Pause pair'}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {pair.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteSyncPair(pair.id);
                              await loadSyncState();
                            }}
                            title="Delete sync pair"
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {syncConflicts.length > 0 && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/35 p-3 space-y-1">
                    <div className="font-bold text-amber-900 dark:text-amber-100">
                      Sync Conflicts Detected ({syncConflicts.length})
                    </div>
                    {syncConflicts.map((c) => (
                      <div key={c.relativePath} className="text-[11px] text-amber-800 dark:text-amber-200">
                        <span className="font-mono">{c.relativePath}</span> — {c.reason}
                      </div>
                    ))}
                  </div>
                )}

                {syncHistory.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      Recent Sync Runs
                    </div>
                    {syncHistory.slice(0, 3).map((h) => (
                      <div key={h.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-700 dark:text-slate-200 truncate">
                          <strong>{h.syncPairName}:</strong> {h.summary}
                        </span>
                        <span className="text-slate-400 shrink-0">
                          {formatRelativeTime(h.completedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Native Android WorkManager Section (Preserved & Integrated) */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <div className="font-bold text-slate-900 dark:text-white">
                    Android Background Sync (WorkManager)
                  </div>
                </div>
                {!nativeWorkAvailable ? (
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    AndroidX WorkManager executes persistent periodic background sync inside the Android APK. Browser tabs do not simulate closed-tab background workers.
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <select
                        value={workIntervalMin}
                        onChange={(e) => setWorkIntervalMin(Number(e.target.value))}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                      >
                        <option value={15}>Every 15 min</option>
                        <option value={30}>Every 30 min</option>
                        <option value={60}>Every 1 hour</option>
                        <option value={360}>Every 6 hours</option>
                        <option value={1440}>Daily</option>
                      </select>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={workWifiOnly}
                          onChange={(e) => setWorkWifiOnly(e.target.checked)}
                        />
                        Wi-Fi only
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={workBatterySafe}
                          onChange={(e) => setWorkBatterySafe(e.target.checked)}
                        />
                        Battery safe
                      </label>
                      <button
                        type="button"
                        onClick={() => handleScheduleWorkManager(connectedWebDav[0] ?? null)}
                        className="ml-auto px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
                      >
                        Schedule Job
                      </button>
                    </div>
                    {workJobs.map((job) => (
                      <div key={job.jobId} className="flex items-center justify-between gap-2 py-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {job.jobId} ({job.state})
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {job.providerId} · Every {job.intervalMinutes} min
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              runNativeBackgroundSyncNow({
                                jobId: job.jobId,
                                providerId: job.providerId,
                                remoteEndpointUrl: job.remoteEndpointUrl,
                                localPath: job.localPath,
                                localTreeUri: job.localTreeUri,
                                requiresUnmeteredNetwork: false,
                                requiresBatteryNotLow: false,
                              });
                              onNotify(`Triggered immediate WorkManager run for "${job.jobId}"`, 'info');
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                          >
                            Run
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              cancelNativeBackgroundSync(job.jobId);
                              const wRes = getNativeBackgroundSyncJobs();
                              if (wRes.ok) setWorkJobs(wRes.jobs);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL 3: TRANSFER FILES ==================== */}
      {activeModal === 'transfer' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="transfer-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveModal(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <ArrowLeftRight className="w-5 h-5 text-violet-600 dark:text-violet-400" />
                <div>
                  <h2 id="transfer-modal-title" className="text-base font-display font-bold text-slate-900 dark:text-white">
                    Transfer Files Between Storage &amp; Clouds
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Copy or move files between connected providers with conflict handling
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                aria-label="Close transfer modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {transferEndpoints.length < 2 ? (
                <div className="rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/35 p-4 space-y-2.5">
                  <div className="font-bold text-amber-900 dark:text-amber-100">
                    Connect at least one cloud provider to transfer files
                  </div>
                  <p className="text-amber-800 dark:text-amber-200">
                    Once Google Drive or a WebDAV server is connected, you can copy or move files between Internal Storage and cloud accounts.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveModal(null);
                      onOpenManageProviders();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    Connect Cloud Provider
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="tr-src" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Source Provider
                      </label>
                      <select
                        id="tr-src"
                        value={sourceKey}
                        onChange={(e) => {
                          setSourceKey(e.target.value);
                          setSourcePath('');
                          void loadTransferSourceDir(e.target.value, '');
                        }}
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        {transferEndpoints.map((ep) => (
                          <option key={ep.key} value={ep.key}>
                            {ep.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="tr-dst" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Destination Provider
                      </label>
                      <select
                        id="tr-dst"
                        value={destKey}
                        onChange={(e) => setDestKey(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        {transferEndpoints.map((ep) => (
                          <option key={ep.key} value={ep.key} disabled={ep.key === sourceKey}>
                            {ep.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-1">
                      <label htmlFor="tr-mode" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Action
                      </label>
                      <select
                        id="tr-mode"
                        value={transferAction}
                        onChange={(e) => setTransferAction(e.target.value as 'copy' | 'move')}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        <option value="copy">Copy (keep original)</option>
                        <option value="move">Move (delete source after transfer)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-1">
                      <label htmlFor="tr-conflict" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        If file exists
                      </label>
                      <select
                        id="tr-conflict"
                        value={transferConflict}
                        onChange={(e) =>
                          setTransferConflict(e.target.value as 'rename' | 'overwrite' | 'skip')
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        <option value="rename">Keep Both (Rename)</option>
                        <option value="overwrite">Overwrite</option>
                        <option value="skip">Skip</option>
                      </select>
                    </div>
                    <div className="sm:col-span-1">
                      <label htmlFor="tr-dst-dir" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Destination Folder
                      </label>
                      <input
                        id="tr-dst-dir"
                        type="text"
                        value={destPath}
                        onChange={(e) => setDestPath(e.target.value)}
                        placeholder="Root (/)"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {/* Source File Browser */}
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-slate-700 dark:text-slate-200 truncate font-mono">
                          /{sourcePath || ''}
                        </span>
                        {sourcePath && (
                          <button
                            type="button"
                            onClick={() => {
                              const parent = sourcePath.includes('/')
                                ? sourcePath.slice(0, sourcePath.lastIndexOf('/'))
                                : '';
                              setSourcePath(parent);
                              void loadTransferSourceDir(sourceKey, parent);
                            }}
                            className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Up
                          </button>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {selectedSourceIds.length} selected
                      </span>
                    </div>

                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {sourceLoading ? (
                        <div className="py-8 flex items-center justify-center gap-2 text-slate-500">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Loading files…
                        </div>
                      ) : sourceItems.length === 0 ? (
                        <div className="py-8 text-center text-slate-500">Folder is empty.</div>
                      ) : (
                        sourceItems.map((item) => {
                          const checked = selectedSourceIds.includes(item.path);
                          return (
                            <div
                              key={item.id}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                            >
                              {item.isDirectory ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSourcePath(item.path);
                                    void loadTransferSourceDir(sourceKey, item.path);
                                  }}
                                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                                >
                                  <Folder className="w-4 h-4 text-blue-500 shrink-0" />
                                  <span className="font-semibold text-slate-900 dark:text-white truncate">
                                    {item.name}
                                  </span>
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 ml-auto" />
                                </button>
                              ) : (
                                <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedSourceIds((prev) =>
                                        prev.includes(item.path)
                                          ? prev.filter((p) => p !== item.path)
                                          : [...prev, item.path]
                                      )
                                    }
                                    className="w-4 h-4 accent-violet-600"
                                  />
                                  <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                                  <span className="text-slate-800 dark:text-slate-100 truncate">
                                    {item.name}
                                  </span>
                                  <span className="text-[11px] text-slate-400 ml-auto tabular-nums shrink-0">
                                    {formatBytes(item.size)}
                                  </span>
                                </label>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {transferring && (
                      <button
                        type="button"
                        onClick={() => transferAbortRef.current?.abort()}
                        className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 font-semibold cursor-pointer mr-auto"
                      >
                        Cancel Transfer
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="px-4 py-2 rounded-xl text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={transferring || selectedSourceIds.length === 0 || !destKey}
                      onClick={() => void handleRunTransfer()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {transferring ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ArrowLeftRight className="w-4 h-4" />
                      )}
                      {transferring
                        ? 'Transferring…'
                        : `${transferAction === 'move' ? 'Move' : 'Transfer'} ${
                            selectedSourceIds.length || ''
                          } File(s)`}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL 4: BACKUP & RESTORE ==================== */}
      {activeModal === 'backup' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="backup-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveModal(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                <div>
                  <h2 id="backup-modal-title" className="text-base font-display font-bold text-slate-900 dark:text-white">
                    Versioned Backup &amp; Restore
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    SHA-256 integrity-verified ZIP snapshots (credentials &amp; tokens always excluded)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRestoreConfirmTarget(null);
                  setActiveModal(null);
                }}
                aria-label="Close backup modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              {/* Create Backup Card */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
                <div className="font-bold text-slate-900 dark:text-white">
                  Create Verified Backup Snapshot
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={bkSettings} onChange={(e) => setBkSettings(e.target.checked)} className="w-4 h-4 accent-amber-600" />
                    App &amp; Cloud Settings
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={bkBookmarks} onChange={(e) => setBkBookmarks(e.target.checked)} className="w-4 h-4 accent-amber-600" />
                    Bookmarks &amp; Favorites
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={bkManualOrder} onChange={(e) => setBkManualOrder(e.target.checked)} className="w-4 h-4 accent-amber-600" />
                    Manual Folder Order &amp; Groups
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={bkAppAssoc} onChange={(e) => setBkAppAssoc(e.target.checked)} className="w-4 h-4 accent-amber-600" />
                    File Type App Associations
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
                    <input type="checkbox" checked={bkSyncConfig} onChange={(e) => setBkSyncConfig(e.target.checked)} className="w-4 h-4 accent-amber-600" />
                    Sync Pair Configurations (non-secret metadata only)
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={bkLabel}
                    onChange={(e) => setBkLabel(e.target.value)}
                    placeholder="Backup destination label"
                    className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={creatingBackup}
                    onClick={() => void handleCreateBackup()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {creatingBackup ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    {creatingBackup ? 'Creating…' : 'Create Backup'}
                  </button>
                </div>
              </div>

              {/* Explicit Overwrite Confirmation Prompt before Restore */}
              {restoreConfirmTarget && (
                <div
                  role="alertdialog"
                  aria-labelledby="restore-confirm-title"
                  className="rounded-2xl border-2 border-amber-400 dark:border-amber-500 bg-amber-50 dark:bg-amber-950/45 p-4 space-y-3"
                >
                  <div id="restore-confirm-title" className="font-bold text-amber-950 dark:text-amber-100 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    Confirm Overwrite &amp; Restore
                  </div>
                  <p className="text-amber-900 dark:text-amber-200 leading-relaxed">
                    Restoring <strong className="font-mono">{restoreConfirmTarget.filename}</strong> will verify its SHA-256 digest and overwrite existing local{' '}
                    <strong>{restoreConfirmTarget.includedScopes.join(', ')}</strong> records. Credentials in the vault will not be affected.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setRestoreConfirmTarget(null)}
                      className="px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-100 font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={restoringId === restoreConfirmTarget.id}
                      onClick={() => void handleConfirmRestore()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {restoringId === restoreConfirmTarget.id ? 'Verifying & Restoring…' : 'Verify & Overwrite Restore'}
                    </button>
                  </div>
                </div>
              )}

              {/* Backup History */}
              <div className="space-y-2.5">
                <div className="font-bold text-slate-900 dark:text-white">
                  Backup History ({backups.length})
                </div>
                {backupsLoading ? (
                  <div className="py-6 text-center text-slate-500">Loading backups…</div>
                ) : backups.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">
                    No backup snapshots created yet. Create a verified backup above to protect your settings, bookmarks, and folder configurations.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                    {backups.map((bk) => (
                      <li key={bk.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2.5 bg-white dark:bg-[#11192c]">
                        <div className="min-w-0 flex-1">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                            {bk.filename}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                            <span>{formatBytes(bk.sizeBytes)}</span>
                            <span>· {formatRelativeTime(bk.createdAt)}</span>
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              · SHA-256 {bk.sha256.slice(0, 8)}…
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            Scopes: {bk.includedScopes.join(', ')}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRestoreConfirmTarget(bk)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Restore
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteBackup(bk.id);
                              onNotify(`Deleted backup ${bk.filename}`, 'info');
                              await loadBackups();
                            }}
                            aria-label={`Delete ${bk.filename}`}
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
