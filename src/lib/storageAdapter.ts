import type { StorageItem, StorageProviderId } from '../types/fileManager';

/**
 * Master File 2 §1.1 & §1.2:
 * Unified capability-aware storage adapter contract covering all 7 required storage locations:
 * 1. app_private_internal
 * 2. shared_internal
 * 3. sdcard_saf
 * 4. usb_otg_saf
 * 5. mediastore
 * 6. cloud
 * 7. optional_root (only when granted & supported)
 */

export type StorageLocationKind =
  | 'app_private_internal'
  | 'shared_internal'
  | 'sdcard_saf'
  | 'usb_otg_saf'
  | 'mediastore'
  | 'cloud'
  | 'optional_root';

export interface UnifiedStorageCapabilities {
  locationKind: StorageLocationKind;
  canRead: boolean;
  canWrite: boolean;
  canCreateDirectory: boolean;
  canRename: boolean;
  canDelete: boolean;
  canCopy: boolean;
  canMove: boolean;
  supportsAtomicMove: boolean;
  supportsRandomAccess: boolean;
  supportsStreaming: boolean;
  supportsServerCopy: boolean;
  supportsResumableUpload: boolean;
  supportsCustomMetadata: boolean;
  supportsAvailableSpaceQuery: boolean;
  supportsAccessRevocation: boolean;
  supportsChecksumVerification: boolean;
  supportsPauseResume: boolean;
  encryptedTransport: boolean;
  notes?: string;
}

export interface StorageSpaceInfo {
  totalBytes: number | null;
  freeBytes: number | null;
  usedBytes: number | null;
  isEstimated?: boolean;
}

export interface StorageStreamChunk {
  offset: number;
  bytes: Uint8Array;
  eof: boolean;
}

export interface SafeTransferOptions {
  signal?: AbortSignal;
  verifyChecksum?: boolean;
  conflictPolicy?: 'skip' | 'replace' | 'keep_both' | 'fail';
  chunkSizeBytes?: number;
  onProgress?: (progress: {
    transferredBytes: number;
    totalBytes: number | null;
    stage: 'preparing' | 'streaming' | 'verifying' | 'finalizing';
  }) => void;
}

export interface SafeTransferOutcome {
  ok: boolean;
  bytesTransferred: number;
  verified: boolean;
  sha256?: string;
  atomicMove?: boolean;
  sourceDeleted?: boolean;
  sourceRemains?: boolean;
  completedWithWarnings?: boolean;
  warning?: string;
  destinationId?: string;
  errorCode?: string;
  error?: string;
}

export interface UnifiedStorageAdapter {
  readonly id: string;
  readonly providerId: StorageProviderId;
  readonly accountId: string | null;
  readonly locationKind: StorageLocationKind;
  readonly displayName: string;

  getCapabilities(): UnifiedStorageCapabilities;
  listChildren(
    parentId: string,
    options?: { limit?: number; offset?: number; showHidden?: boolean }
  ): Promise<{ items: StorageItem[]; hasMore: boolean; totalCount?: number }>;
  getMetadata(itemId: string): Promise<StorageItem | null>;
  exists(itemId: string): Promise<boolean>;
  openReadStream(itemId: string, options?: { chunkSizeBytes?: number; signal?: AbortSignal }): AsyncIterable<Uint8Array>;
  openWriteStream(
    parentId: string,
    name: string,
    options?: { mimeType?: string; signal?: AbortSignal }
  ): Promise<{
    write: (chunk: Uint8Array) => Promise<void>;
    close: () => Promise<{ itemId: string; bytesWritten: number }>;
    abort: () => Promise<void>;
  }>;
  createDirectory(parentId: string, name: string): Promise<{ itemId: string; name: string }>;
  rename(itemId: string, newName: string): Promise<{ itemId: string; name: string }>;
  delete(itemId: string, options?: { confirmed?: boolean }): Promise<{ deleted: boolean }>;
  copy?(sourceId: string, destParentId: string, destName: string, options?: SafeTransferOptions): Promise<SafeTransferOutcome>;
  move?(sourceId: string, destParentId: string, destName: string, options?: SafeTransferOptions): Promise<SafeTransferOutcome>;
  requestAccess?(): Promise<{ granted: boolean; reason?: string }>;
  revokeAccess?(): Promise<{ revoked: boolean; reason?: string }>;
  getAvailableSpace?(): Promise<StorageSpaceInfo | null>;
}

/**
 * Produces a stable, collision-resistant identifier preserving provider, account, and native resource key.
 * Display names are never used as unique IDs.
 */
export function makeStableItemId(params: {
  locationKind: StorageLocationKind;
  providerId: StorageProviderId;
  accountId?: string | null;
  nativeKey: string;
}): string {
  const acct = params.accountId ? encodeURIComponent(params.accountId) : '_';
  const key = encodeURIComponent(params.nativeKey);
  return `zm:${params.locationKind}:${params.providerId}:${acct}:${key}`;
}

export function parseStableItemId(stableId: string): {
  locationKind: StorageLocationKind;
  providerId: StorageProviderId;
  accountId: string | null;
  nativeKey: string;
} | null {
  if (!stableId.startsWith('zm:')) return null;
  const parts = stableId.split(':');
  if (parts.length < 5) return null;
  const locationKind = parts[1] as StorageLocationKind;
  const providerId = parts[2] as StorageProviderId;
  const acctRaw = parts[3];
  const keyRaw = parts.slice(4).join(':');
  try {
    return {
      locationKind,
      providerId,
      accountId: acctRaw === '_' ? null : decodeURIComponent(acctRaw),
      nativeKey: decodeURIComponent(keyRaw),
    };
  } catch {
    return null;
  }
}

export class UnsupportedCapabilityError extends Error {
  public readonly code = 'UNSUPPORTED_CAPABILITY';
  public readonly capability: keyof UnifiedStorageCapabilities;

  constructor(locationName: string, capability: keyof UnifiedStorageCapabilities, detail?: string) {
    super(
      detail ||
        `"${locationName}" does not support ${String(capability)}. Operation aborted without fallback simulation.`
    );
    this.name = 'UnsupportedCapabilityError';
    this.capability = capability;
  }
}

export function assertCapability(
  adapter: Pick<UnifiedStorageAdapter, 'displayName' | 'getCapabilities'>,
  capability: keyof UnifiedStorageCapabilities,
  detail?: string
): void {
  const caps = adapter.getCapabilities();
  if (!caps[capability]) {
    throw new UnsupportedCapabilityError(adapter.displayName, capability, detail);
  }
}

/**
 * Returns honest, verified capability profiles for each storage location type.
 */
export function getDefaultLocationCapabilities(
  kind: StorageLocationKind,
  opts: {
    writable?: boolean;
    rootGranted?: boolean;
    providerId?: StorageProviderId;
    encryptedTransport?: boolean;
  } = {}
): UnifiedStorageCapabilities {
  const writable = opts.writable !== false;
  switch (kind) {
    case 'app_private_internal':
      return {
        locationKind: kind,
        canRead: true,
        canWrite: true,
        canCreateDirectory: true,
        canRename: true,
        canDelete: true,
        canCopy: true,
        canMove: true,
        supportsAtomicMove: true,
        supportsRandomAccess: true,
        supportsStreaming: true,
        supportsServerCopy: false,
        supportsResumableUpload: false,
        supportsCustomMetadata: false,
        supportsAvailableSpaceQuery: true,
        supportsAccessRevocation: false,
        supportsChecksumVerification: true,
        supportsPauseResume: true,
        encryptedTransport: true,
        notes: 'App-private sandbox directory (always accessible; separate from Shared Internal Storage).',
      };
    case 'shared_internal':
      return {
        locationKind: kind,
        canRead: true,
        canWrite: writable,
        canCreateDirectory: writable,
        canRename: writable,
        canDelete: writable,
        canCopy: true,
        canMove: writable,
        supportsAtomicMove: writable,
        supportsRandomAccess: true,
        supportsStreaming: true,
        supportsServerCopy: false,
        supportsResumableUpload: false,
        supportsCustomMetadata: false,
        supportsAvailableSpaceQuery: true,
        supportsAccessRevocation: false,
        supportsChecksumVerification: true,
        supportsPauseResume: true,
        encryptedTransport: true,
        notes: 'User-accessible shared internal storage (/storage/emulated/0 or local workspace).',
      };
    case 'sdcard_saf':
    case 'usb_otg_saf':
      return {
        locationKind: kind,
        canRead: true,
        canWrite: writable,
        canCreateDirectory: writable,
        canRename: writable,
        canDelete: writable,
        canCopy: true,
        canMove: writable,
        supportsAtomicMove: false, // Provider-dependent; safe copy-verify-delete unless FLAG_SUPPORTS_MOVE
        supportsRandomAccess: false,
        supportsStreaming: true,
        supportsServerCopy: false,
        supportsResumableUpload: false,
        supportsCustomMetadata: false,
        supportsAvailableSpaceQuery: true,
        supportsAccessRevocation: true,
        supportsChecksumVerification: true,
        supportsPauseResume: false,
        encryptedTransport: true,
        notes:
          kind === 'sdcard_saf'
            ? 'Removable SD Card accessed via persisted Android Storage Access Framework (SAF) tree grant.'
            : 'Removable USB OTG storage accessed via persisted Android SAF document provider.',
      };
    case 'mediastore':
      return {
        locationKind: kind,
        canRead: true,
        canWrite: false,
        canCreateDirectory: false,
        canRename: false,
        canDelete: false,
        canCopy: true,
        canMove: false,
        supportsAtomicMove: false,
        supportsRandomAccess: false,
        supportsStreaming: true,
        supportsServerCopy: false,
        supportsResumableUpload: false,
        supportsCustomMetadata: false,
        supportsAvailableSpaceQuery: false,
        supportsAccessRevocation: false,
        supportsChecksumVerification: true,
        supportsPauseResume: false,
        encryptedTransport: true,
        notes: 'Scoped Android MediaStore collection (read/index via content:// URIs).',
      };
    case 'cloud': {
      const pid = opts.providerId;
      const isLive = pid === 'cloud_gdrive' || pid === 'cloud_webdav' || pid === 'cloud_sftp';
      return {
        locationKind: kind,
        canRead: isLive,
        canWrite: isLive && writable,
        canCreateDirectory: isLive && writable,
        canRename: isLive && writable,
        canDelete: isLive && writable,
        canCopy: isLive,
        canMove: isLive && writable,
        supportsAtomicMove: pid === 'cloud_sftp' || pid === 'cloud_gdrive',
        supportsRandomAccess: false,
        supportsStreaming: isLive,
        supportsServerCopy: pid === 'cloud_gdrive' || pid === 'cloud_webdav',
        supportsResumableUpload: pid === 'cloud_gdrive',
        supportsCustomMetadata: pid === 'cloud_gdrive',
        supportsAvailableSpaceQuery: pid === 'cloud_gdrive' || pid === 'cloud_webdav',
        supportsAccessRevocation: true,
        supportsChecksumVerification: true,
        supportsPauseResume: pid === 'cloud_gdrive',
        encryptedTransport: opts.encryptedTransport !== false,
        notes: isLive
          ? 'Live cloud/network provider.'
          : 'Provider requires external OAuth registration or native protocol driver before operations can run.',
      };
    }
    case 'optional_root': {
      const granted = Boolean(opts.rootGranted);
      return {
        locationKind: kind,
        canRead: granted,
        canWrite: granted,
        canCreateDirectory: granted,
        canRename: granted,
        canDelete: granted,
        canCopy: granted,
        canMove: granted,
        supportsAtomicMove: granted,
        supportsRandomAccess: granted,
        supportsStreaming: granted,
        supportsServerCopy: false,
        supportsResumableUpload: false,
        supportsCustomMetadata: false,
        supportsAvailableSpaceQuery: granted,
        supportsAccessRevocation: true,
        supportsChecksumVerification: granted,
        supportsPauseResume: false,
        encryptedTransport: true,
        notes: granted
          ? 'Root access explicitly granted on rooted Android device.'
          : 'Root access is not granted or unsupported on this device.',
      };
    }
  }
}

async function computeSha256Hex(chunks: Uint8Array[]): Promise<string> {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  const digest = await crypto.subtle.digest('SHA-256', merged);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Master File 2 §2 Safe Copy / Move Algorithm across ANY two UnifiedStorageAdapters:
 * 1. Validate source and destination capabilities.
 * 2. Check destination available space when supported.
 * 3. Write to temporary destination name (.zm_tmp_*).
 * 4. Stream chunks with progress & cancellation support.
 * 5. Verify byte count and optional SHA-256 checksum.
 * 6. Finalize destination by renaming temp -> final name.
 * 7. ONLY THEN delete source for a move; if delete fails, report copy succeeded + sourceRemains=true.
 * 8. Never claim atomic move when streaming fallback is used.
 */
export async function executeSafeAdapterTransfer(params: {
  mode: 'copy' | 'move';
  sourceAdapter: UnifiedStorageAdapter;
  sourceItemId: string;
  destAdapter: UnifiedStorageAdapter;
  destParentId: string;
  destName: string;
  options?: SafeTransferOptions;
}): Promise<SafeTransferOutcome> {
  const { mode, sourceAdapter, sourceItemId, destAdapter, destParentId, destName, options = {} } = params;
  const srcCaps = sourceAdapter.getCapabilities();
  const dstCaps = destAdapter.getCapabilities();

  if (!srcCaps.canRead) {
    return {
      ok: false,
      bytesTransferred: 0,
      verified: false,
      errorCode: 'UNSUPPORTED_CAPABILITY',
      error: `Source "${sourceAdapter.displayName}" does not support reading.`,
    };
  }
  if (!dstCaps.canWrite) {
    return {
      ok: false,
      bytesTransferred: 0,
      verified: false,
      errorCode: 'UNSUPPORTED_CAPABILITY',
      error: `Destination "${destAdapter.displayName}" is read-only or does not support writing.`,
    };
  }
  if (mode === 'move' && !srcCaps.canDelete) {
    return {
      ok: false,
      bytesTransferred: 0,
      verified: false,
      errorCode: 'UNSUPPORTED_CAPABILITY',
      error: `Source "${sourceAdapter.displayName}" does not support deleting after move.`,
    };
  }

  options.onProgress?.({ transferredBytes: 0, totalBytes: null, stage: 'preparing' });

  const meta = await sourceAdapter.getMetadata(sourceItemId);
  if (!meta) {
    return {
      ok: false,
      bytesTransferred: 0,
      verified: false,
      errorCode: 'NOT_FOUND',
      error: 'Source item was not found or its storage volume was disconnected.',
    };
  }
  if (meta.isDirectory) {
    return {
      ok: false,
      bytesTransferred: 0,
      verified: false,
      errorCode: 'UNSUPPORTED_OPERATION',
      error: 'Directory transfers must be expanded into file items by the Operation Center.',
    };
  }

  // Space check where destination supports it
  if (dstCaps.supportsAvailableSpaceQuery && destAdapter.getAvailableSpace && meta.size > 0) {
    const space = await destAdapter.getAvailableSpace();
    if (space?.freeBytes !== null && space?.freeBytes !== undefined && space.freeBytes < meta.size) {
      return {
        ok: false,
        bytesTransferred: 0,
        verified: false,
        errorCode: 'INSUFFICIENT_SPACE',
        error: `Not enough space on "${destAdapter.displayName}" (need ${meta.size} bytes, only ${space.freeBytes} bytes free).`,
      };
    }
  }

  // Conflict check when conflictPolicy is fail or skip
  const destCandidateId = destParentId ? `${destParentId}/${destName}` : destName;
  let finalDestName = destName;
  if (await destAdapter.exists(destCandidateId)) {
    const policy = options.conflictPolicy || 'fail';
    if (policy === 'fail') {
      return {
        ok: false,
        bytesTransferred: 0,
        verified: false,
        errorCode: 'DESTINATION_EXISTS',
        error: `Destination "${destName}" already exists. Choose Skip, Replace, or Keep Both.`,
      };
    }
    if (policy === 'skip') {
      return {
        ok: true,
        bytesTransferred: 0,
        verified: true,
        completedWithWarnings: true,
        warning: `Skipped "${destName}" because destination already exists.`,
      };
    }
    if (policy === 'keep_both') {
      const dotIdx = destName.lastIndexOf('.');
      const stem = dotIdx > 0 ? destName.slice(0, dotIdx) : destName;
      const ext = dotIdx > 0 ? destName.slice(dotIdx) : '';
      let idx = 1;
      while (idx < 1000) {
        const candidateName = `${stem} (${idx})${ext}`;
        const cid = destParentId ? `${destParentId}/${candidateName}` : candidateName;
        if (!(await destAdapter.exists(cid))) {
          finalDestName = candidateName;
          break;
        }
        idx++;
      }
    }
  }

  const tempName = `.zm_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${finalDestName}`;
  const writer = await destAdapter.openWriteStream(destParentId, tempName, {
    mimeType: meta.mimeType,
    signal: options.signal,
  });

  let bytesTransferred = 0;
  const hashChunks: Uint8Array[] = [];
  let tempItemId: string | null = null;

  try {
    for await (const chunk of sourceAdapter.openReadStream(sourceItemId, {
      chunkSizeBytes: options.chunkSizeBytes,
      signal: options.signal,
    })) {
      if (options.signal?.aborted) {
        throw new Error('CANCELLED');
      }
      await writer.write(chunk);
      bytesTransferred += chunk.byteLength;
      if (options.verifyChecksum) {
        hashChunks.push(chunk);
      }
      options.onProgress?.({
        transferredBytes: bytesTransferred,
        totalBytes: meta.size,
        stage: 'streaming',
      });
    }

    const closed = await writer.close();
    tempItemId = closed.itemId;

    // Verification stage BEFORE finalizing or claiming 100%
    options.onProgress?.({
      transferredBytes: bytesTransferred,
      totalBytes: meta.size,
      stage: 'verifying',
    });

    if (closed.bytesWritten !== bytesTransferred || (meta.size >= 0 && closed.bytesWritten !== meta.size)) {
      await destAdapter.delete(tempItemId, { confirmed: true }).catch(() => {});
      return {
        ok: false,
        bytesTransferred,
        verified: false,
        errorCode: 'VERIFICATION_FAILED',
        error: `Byte count mismatch after transfer (expected ${meta.size}, wrote ${closed.bytesWritten}).`,
      };
    }

    let verifiedSha256: string | undefined;
    if (options.verifyChecksum) {
      const expectedSha = await computeSha256Hex(hashChunks);
      const dstChunks: Uint8Array[] = [];
      for await (const c of destAdapter.openReadStream(tempItemId, { signal: options.signal })) {
        dstChunks.push(c);
      }
      const actualSha = await computeSha256Hex(dstChunks);
      if (expectedSha !== actualSha) {
        await destAdapter.delete(tempItemId, { confirmed: true }).catch(() => {});
        return {
          ok: false,
          bytesTransferred,
          verified: false,
          errorCode: 'CHECKSUM_MISMATCH',
          error: 'SHA-256 verification failed after writing destination; temporary file removed.',
        };
      }
      verifiedSha256 = actualSha;
    }

    // Finalize temporary destination -> final name
    options.onProgress?.({
      transferredBytes: bytesTransferred,
      totalBytes: meta.size,
      stage: 'finalizing',
    });

    if (options.conflictPolicy === 'replace' && (await destAdapter.exists(destCandidateId))) {
      await destAdapter.delete(destCandidateId, { confirmed: true });
    }
    const finalized = await destAdapter.rename(tempItemId, finalDestName);
    tempItemId = null;

    if (mode === 'copy') {
      return {
        ok: true,
        bytesTransferred,
        verified: true,
        sha256: verifiedSha256,
        atomicMove: false,
        destinationId: finalized.itemId,
      };
    }

    // Move: ONLY delete source AFTER destination is verified & finalized
    let sourceDeleted = false;
    try {
      const delRes = await sourceAdapter.delete(sourceItemId, { confirmed: true });
      sourceDeleted = Boolean(delRes.deleted);
    } catch {
      sourceDeleted = false;
    }

    return {
      ok: true,
      bytesTransferred,
      verified: true,
      sha256: verifiedSha256,
      atomicMove: false,
      sourceDeleted,
      sourceRemains: !sourceDeleted,
      completedWithWarnings: !sourceDeleted,
      warning: sourceDeleted
        ? undefined
        : 'Copy succeeded and destination was verified, but source could not be deleted and remains intact.',
      destinationId: finalized.itemId,
    };
  } catch (err) {
    if (tempItemId) {
      await destAdapter.delete(tempItemId, { confirmed: true }).catch(() => {});
    } else {
      await writer.abort().catch(() => {});
    }
    const msg = err instanceof Error ? err.message : String(err);
    const isCancel = msg === 'CANCELLED' || options.signal?.aborted;
    return {
      ok: false,
      bytesTransferred,
      verified: false,
      sourceDeleted: false,
      sourceRemains: true,
      errorCode: isCancel ? 'CANCELLED' : 'TRANSFER_FAILED',
      error: isCancel
        ? 'Transfer cancelled safely; temporary destination cleaned up and source preserved.'
        : msg,
    };
  }
}
