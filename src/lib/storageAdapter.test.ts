import test from 'node:test';
import assert from 'node:assert/strict';
import type { StorageItem, StorageProviderId } from '../types/fileManager';
import {
  assertCapability,
  executeSafeAdapterTransfer,
  getDefaultLocationCapabilities,
  makeStableItemId,
  parseStableItemId,
  UnsupportedCapabilityError,
  type StorageLocationKind,
  type StorageSpaceInfo,
  type UnifiedStorageAdapter,
  type UnifiedStorageCapabilities,
} from './storageAdapter';

function createMemoryAdapter(options: {
  id: string;
  providerId: StorageProviderId;
  locationKind: StorageLocationKind;
  displayName: string;
  capabilities?: Partial<UnifiedStorageCapabilities>;
  freeBytes?: number | null;
  failDelete?: boolean;
  corruptWrittenBytes?: boolean;
}): UnifiedStorageAdapter & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const baseCaps = getDefaultLocationCapabilities(options.locationKind, {
    providerId: options.providerId,
    writable: true,
    rootGranted: options.locationKind === 'optional_root',
  });
  const caps: UnifiedStorageCapabilities = { ...baseCaps, ...options.capabilities };

  return {
    id: options.id,
    providerId: options.providerId,
    accountId: null,
    locationKind: options.locationKind,
    displayName: options.displayName,
    files,
    getCapabilities: () => caps,
    async listChildren() {
      const items: StorageItem[] = [];
      for (const [k, data] of files.entries()) {
        items.push({
          id: makeStableItemId({
            locationKind: options.locationKind,
            providerId: options.providerId,
            nativeKey: k,
          }),
          name: k.split('/').pop() || k,
          path: k,
          parentId: '',
          storageProviderId: options.providerId,
          accountId: null,
          isDirectory: false,
          size: data.byteLength,
          modifiedAt: Date.now(),
          createdAt: Date.now(),
          extension: k.includes('.') ? k.split('.').pop() || '' : '',
          mimeType: 'application/octet-stream',
          isHidden: false,
          isReadOnly: !caps.canWrite,
          syncState: 'local',
        });
      }
      return { items, hasMore: false, totalCount: items.length };
    },
    async getMetadata(itemId: string): Promise<StorageItem | null> {
      const data = files.get(itemId);
      if (!data) return null;
      return {
        id: itemId,
        name: itemId.split('/').pop() || itemId,
        path: itemId,
        parentId: '',
        storageProviderId: options.providerId,
        accountId: null,
        isDirectory: false,
        size: data.byteLength,
        modifiedAt: Date.now(),
        createdAt: Date.now(),
        extension: itemId.includes('.') ? itemId.split('.').pop() || '' : '',
        mimeType: 'application/octet-stream',
        isHidden: false,
        isReadOnly: !caps.canWrite,
        syncState: 'local',
      };
    },
    async exists(itemId: string) {
      return files.has(itemId);
    },
    async *openReadStream(itemId: string, opts) {
      const data = files.get(itemId);
      if (!data) throw new Error('NOT_FOUND');
      const chunkSize = opts?.chunkSizeBytes ?? 4;
      if (data.byteLength === 0) return;
      for (let off = 0; off < data.byteLength; off += chunkSize) {
        if (opts?.signal?.aborted) throw new Error('CANCELLED');
        yield data.subarray(off, Math.min(data.byteLength, off + chunkSize));
      }
    },
    async openWriteStream(parentId: string, name: string) {
      const key = parentId ? `${parentId}/${name}` : name;
      const chunks: Uint8Array[] = [];
      let aborted = false;
      return {
        async write(chunk: Uint8Array) {
          chunks.push(new Uint8Array(chunk));
        },
        async close() {
          if (aborted) throw new Error('ABORTED');
          const total = chunks.reduce((s, c) => s + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          if (options.corruptWrittenBytes && merged.byteLength > 0) {
            merged[0] = merged[0] ^ 0xff;
          }
          files.set(key, merged);
          return { itemId: key, bytesWritten: merged.byteLength };
        },
        async abort() {
          aborted = true;
          files.delete(key);
        },
      };
    },
    async createDirectory(parentId: string, name: string) {
      const key = parentId ? `${parentId}/${name}` : name;
      return { itemId: key, name };
    },
    async rename(itemId: string, newName: string) {
      const data = files.get(itemId);
      if (!data) throw new Error('NOT_FOUND');
      const parent = itemId.includes('/') ? itemId.slice(0, itemId.lastIndexOf('/')) : '';
      const nextKey = parent ? `${parent}/${newName}` : newName;
      files.delete(itemId);
      files.set(nextKey, data);
      return { itemId: nextKey, name: newName };
    },
    async delete(itemId: string) {
      if (options.failDelete) {
        throw new Error('EACCES: source delete blocked');
      }
      return { deleted: files.delete(itemId) };
    },
    async getAvailableSpace(): Promise<StorageSpaceInfo | null> {
      if (options.freeBytes === undefined) return null;
      return {
        totalBytes: 1024 * 1024,
        freeBytes: options.freeBytes,
        usedBytes: options.freeBytes !== null ? 1024 * 1024 - options.freeBytes : null,
      };
    },
  };
}

test('covers all 7 storage location capability profiles honestly', () => {
  const kinds: StorageLocationKind[] = [
    'app_private_internal',
    'shared_internal',
    'sdcard_saf',
    'usb_otg_saf',
    'mediastore',
    'cloud',
    'optional_root',
  ];
  for (const kind of kinds) {
    const caps = getDefaultLocationCapabilities(kind, {
      providerId: kind === 'cloud' ? 'cloud_sftp' : 'local_internal',
      rootGranted: false,
    });
    assert.equal(caps.locationKind, kind);
  }

  // MediaStore is read-only by default
  const mediaCaps = getDefaultLocationCapabilities('mediastore');
  assert.equal(mediaCaps.canRead, true);
  assert.equal(mediaCaps.canWrite, false);

  // Unconfigured cloud provider is honestly non-readable/non-writable
  const unconfiguredCloud = getDefaultLocationCapabilities('cloud', { providerId: 'cloud_s3' });
  assert.equal(unconfiguredCloud.canRead, false);
  assert.equal(unconfiguredCloud.canWrite, false);

  // Live SFTP cloud provider is readable/writable with encrypted transport
  const sftpCaps = getDefaultLocationCapabilities('cloud', { providerId: 'cloud_sftp' });
  assert.equal(sftpCaps.canRead, true);
  assert.equal(sftpCaps.canWrite, true);
  assert.equal(sftpCaps.encryptedTransport, true);

  // Root denied unless explicitly granted
  assert.equal(getDefaultLocationCapabilities('optional_root', { rootGranted: false }).canRead, false);
  assert.equal(getDefaultLocationCapabilities('optional_root', { rootGranted: true }).canWrite, true);
});

test('makeStableItemId and parseStableItemId round-trip safely with special characters', () => {
  const id = makeStableItemId({
    locationKind: 'sdcard_saf',
    providerId: 'local_sdcard',
    accountId: 'vol:1A2B-3C4D',
    nativeKey: 'content://com.android.externalstorage.documents/tree/1A2B-3C4D%3A/document/1A2B-3C4D%3ADocs/a:b.txt',
  });
  const parsed = parseStableItemId(id);
  assert.ok(parsed);
  assert.equal(parsed.locationKind, 'sdcard_saf');
  assert.equal(parsed.providerId, 'local_sdcard');
  assert.equal(parsed.accountId, 'vol:1A2B-3C4D');
  assert.ok(parsed.nativeKey.includes('a:b.txt'));
  assert.equal(parseStableItemId('invalid-id'), null);
});

test('assertCapability throws UnsupportedCapabilityError without silent simulation', () => {
  const media = createMemoryAdapter({
    id: 'ms',
    providerId: 'local_internal',
    locationKind: 'mediastore',
    displayName: 'Android MediaStore',
  });
  assert.throws(
    () => assertCapability(media, 'canWrite'),
    (err: unknown) => err instanceof UnsupportedCapabilityError && err.code === 'UNSUPPORTED_CAPABILITY'
  );
});

test('executeSafeAdapterTransfer handles multi-chunk copy, zero-byte files, and SHA-256 verification', async () => {
  const src = createMemoryAdapter({
    id: 'src',
    providerId: 'local_internal',
    locationKind: 'shared_internal',
    displayName: 'Internal',
  });
  const dst = createMemoryAdapter({
    id: 'dst',
    providerId: 'local_sdcard',
    locationKind: 'sdcard_saf',
    displayName: 'SD Card',
    freeBytes: 100_000,
  });

  const payload = new TextEncoder().encode('Hello Z-Manager safe streaming copy payload!');
  src.files.set('docs/report.txt', payload);
  src.files.set('docs/empty.txt', new Uint8Array(0));

  const stages: string[] = [];
  const res = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'docs/report.txt',
    destAdapter: dst,
    destParentId: 'backup',
    destName: 'report.txt',
    options: {
      verifyChecksum: true,
      chunkSizeBytes: 8,
      onProgress: (p) => stages.push(p.stage),
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.verified, true);
  assert.equal(res.bytesTransferred, payload.byteLength);
  assert.ok(res.sha256 && res.sha256.length === 64);
  assert.equal(res.atomicMove, false);
  assert.deepEqual(dst.files.get('backup/report.txt'), payload);
  assert.ok(stages.includes('preparing'));
  assert.ok(stages.includes('streaming'));
  assert.ok(stages.includes('verifying'));
  assert.ok(stages.includes('finalizing'));

  // Zero-byte file copy
  const zeroRes = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'docs/empty.txt',
    destAdapter: dst,
    destParentId: 'backup',
    destName: 'empty.txt',
    options: { verifyChecksum: true },
  });
  assert.equal(zeroRes.ok, true);
  assert.equal(zeroRes.bytesTransferred, 0);
  assert.equal(dst.files.get('backup/empty.txt')?.byteLength, 0);
});

test('executeSafeAdapterTransfer rejects checksum corruption, insufficient space, and conflict policies', async () => {
  const src = createMemoryAdapter({
    id: 'src',
    providerId: 'local_internal',
    locationKind: 'shared_internal',
    displayName: 'Internal',
  });
  src.files.set('file.bin', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));

  // Checksum mismatch aborts and cleans temporary file
  const corruptDst = createMemoryAdapter({
    id: 'corrupt',
    providerId: 'local_sdcard',
    locationKind: 'sdcard_saf',
    displayName: 'Corrupt SD',
    corruptWrittenBytes: true,
  });
  const corruptRes = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'file.bin',
    destAdapter: corruptDst,
    destParentId: '',
    destName: 'file.bin',
    options: { verifyChecksum: true },
  });
  assert.equal(corruptRes.ok, false);
  assert.equal(corruptRes.errorCode, 'CHECKSUM_MISMATCH');
  assert.equal(corruptDst.files.size, 0);

  // Insufficient space check
  const tinyDst = createMemoryAdapter({
    id: 'tiny',
    providerId: 'local_sdcard',
    locationKind: 'sdcard_saf',
    displayName: 'Full SD',
    freeBytes: 2,
  });
  const spaceRes = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'file.bin',
    destAdapter: tinyDst,
    destParentId: '',
    destName: 'file.bin',
  });
  assert.equal(spaceRes.ok, false);
  assert.equal(spaceRes.errorCode, 'INSUFFICIENT_SPACE');

  // Conflict policies: fail, skip, keep_both, replace
  const dst = createMemoryAdapter({
    id: 'dst',
    providerId: 'local_sdcard',
    locationKind: 'sdcard_saf',
    displayName: 'SD',
  });
  dst.files.set('file.bin', new Uint8Array([9, 9]));

  const failRes = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'file.bin',
    destAdapter: dst,
    destParentId: '',
    destName: 'file.bin',
    options: { conflictPolicy: 'fail' },
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.errorCode, 'DESTINATION_EXISTS');

  const skipRes = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'file.bin',
    destAdapter: dst,
    destParentId: '',
    destName: 'file.bin',
    options: { conflictPolicy: 'skip' },
  });
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.completedWithWarnings, true);
  assert.deepEqual(dst.files.get('file.bin'), new Uint8Array([9, 9]));

  const keepBothRes = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'file.bin',
    destAdapter: dst,
    destParentId: '',
    destName: 'file.bin',
    options: { conflictPolicy: 'keep_both' },
  });
  assert.equal(keepBothRes.ok, true);
  assert.equal(keepBothRes.destinationId, 'file (1).bin');
  assert.equal(dst.files.has('file (1).bin'), true);

  const replaceRes = await executeSafeAdapterTransfer({
    mode: 'copy',
    sourceAdapter: src,
    sourceItemId: 'file.bin',
    destAdapter: dst,
    destParentId: '',
    destName: 'file.bin',
    options: { conflictPolicy: 'replace' },
  });
  assert.equal(replaceRes.ok, true);
  assert.deepEqual(dst.files.get('file.bin'), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
});

test('executeSafeAdapterTransfer preserves source on cancel and reports sourceRemains when move delete fails', async () => {
  const src = createMemoryAdapter({
    id: 'src',
    providerId: 'local_internal',
    locationKind: 'shared_internal',
    displayName: 'Internal',
    failDelete: true,
  });
  const dst = createMemoryAdapter({
    id: 'dst',
    providerId: 'local_sdcard',
    locationKind: 'sdcard_saf',
    displayName: 'SD',
  });
  src.files.set('important.dat', new Uint8Array(64).fill(42));

  // Mid-stream cancel cleans temp file and preserves source
  const ac = new AbortController();
  const cancelRes = await executeSafeAdapterTransfer({
    mode: 'move',
    sourceAdapter: src,
    sourceItemId: 'important.dat',
    destAdapter: dst,
    destParentId: '',
    destName: 'important.dat',
    options: {
      signal: ac.signal,
      chunkSizeBytes: 8,
      onProgress: (p) => {
        if (p.transferredBytes >= 8) ac.abort();
      },
    },
  });
  assert.equal(cancelRes.ok, false);
  assert.equal(cancelRes.errorCode, 'CANCELLED');
  assert.equal(src.files.has('important.dat'), true);
  assert.equal(dst.files.size, 0);

  // Move where destination succeeds & verifies, but source delete fails
  const moveWarnRes = await executeSafeAdapterTransfer({
    mode: 'move',
    sourceAdapter: src,
    sourceItemId: 'important.dat',
    destAdapter: dst,
    destParentId: '',
    destName: 'important.dat',
    options: { verifyChecksum: true },
  });
  assert.equal(moveWarnRes.ok, true);
  assert.equal(moveWarnRes.verified, true);
  assert.equal(moveWarnRes.sourceDeleted, false);
  assert.equal(moveWarnRes.sourceRemains, true);
  assert.equal(moveWarnRes.completedWithWarnings, true);
  assert.equal(src.files.has('important.dat'), true);
  assert.equal(dst.files.has('important.dat'), true);
});
