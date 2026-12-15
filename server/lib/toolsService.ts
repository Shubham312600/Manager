import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { bumpStorageCacheEpoch, INTERNAL_ROOT, normalizeRelPath, STORAGE_BASE } from './storageService';
import { assertRealPathWithinRoot, resolveSafeSubpath, validateSingleName } from './security';
import {
  getDb,
  recordOperation,
  updateManualOrderOnRename,
  updateMetadataPathsOnRename,
} from './database';
import { extractArchive, listArchiveEntries } from './archiveService';
import {
  detectFileSignature,
  formatHexDump,
  parseHexSearchQuery,
  searchBytesInBuffer,
} from '../../src/lib/textCodeToolsEngine';
import {
  ChecksumAlgorithm,
  formatJsonIntegrityManifest,
  formatSha256SumsManifest,
  getAlgorithmSecurityWarning,
  parseIntegrityManifest,
} from '../../src/lib/checksumManifestEngine';
import type {
  IntegrityManifestVerificationItem,
  IntegrityManifestVerificationReport,
} from '../../src/types/fileManager';

async function atomicWriteFile(
  targetFull: string,
  data: Buffer | string,
  encoding?: BufferEncoding
): Promise<void> {
  await fsp.mkdir(path.dirname(targetFull), { recursive: true });
  const tempFull = `${targetFull}.zm_tmp_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  try {
    if (typeof data === 'string') {
      await fsp.writeFile(tempFull, data, encoding || 'utf8');
    } else {
      await fsp.writeFile(tempFull, data);
    }
    await fsp.rename(tempFull, targetFull);
  } catch (err) {
    await fsp.unlink(tempFull).catch(() => {});
    throw err;
  }
}

export const SECURE_VAULT_DIR = path.join(STORAGE_BASE, 'secure_vault');
const VAULT_INDEX_FILE = path.join(SECURE_VAULT_DIR, 'vault-index.json');
const ENCRYPTED_MAGIC = Buffer.from('ZMENC1', 'ascii'); // 6 bytes
const MAX_ENCRYPT_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

function resolveInternal(relPath: string): { normalized: string; fullPath: string } {
  const normalized = normalizeRelPath(relPath);
  const fullPath = resolveSafeSubpath(INTERNAL_ROOT, normalized);
  return { normalized, fullPath };
}

/* ==================== Batch Rename with Recovery Journal & Verified Undo ==================== */

export interface BatchRenameOperationInput {
  sourcePath: string;
  newName: string;
  provider?: string;
}

export interface BatchRenameJournalEntry {
  from: string;
  to: string;
  size: number;
  mtimeMs: number;
}

export interface BatchRenameResult {
  journalId: string;
  renamed: Array<{ from: string; to: string }>;
  undoOperations: BatchRenameOperationInput[];
  journalEntries: BatchRenameJournalEntry[];
}

const RENAME_JOURNAL_FILE = path.join(STORAGE_BASE, 'batch_rename_journal.json');

interface PersistedRenameJournal {
  journalId: string;
  createdAt: number;
  status: 'in_progress' | 'committed' | 'rolled_back';
  entries: BatchRenameJournalEntry[];
}

async function writeRenameJournal(journal: PersistedRenameJournal): Promise<void> {
  await atomicWriteFile(RENAME_JOURNAL_FILE, JSON.stringify(journal, null, 2), 'utf8');
}

export async function getLastBatchRenameJournal(): Promise<PersistedRenameJournal | null> {
  try {
    const raw = await fsp.readFile(RENAME_JOURNAL_FILE, 'utf8');
    const parsed = JSON.parse(raw) as PersistedRenameJournal;
    return parsed?.journalId ? parsed : null;
  } catch {
    return null;
  }
}

export async function applyBatchRename(
  operations: BatchRenameOperationInput[]
): Promise<BatchRenameResult> {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error('At least one rename operation is required.');
  }
  if (operations.length > 500) {
    throw new Error('Batch rename is limited to 500 items per operation.');
  }

  // Reject mixed storage providers in one atomic batch rename
  const providers = new Set(operations.map((o) => o.provider || 'local_internal'));
  if (providers.size > 1) {
    throw new Error('Batch rename cannot span multiple storage providers in one operation.');
  }

  const planned: Array<{
    fromRel: string;
    toRel: string;
    fromFull: string;
    toFull: string;
    tempFull: string;
    size: number;
    mtimeMs: number;
  }> = [];

  const seenSources = new Set<string>();
  const seenTargets = new Set<string>();

  for (const op of operations) {
    const cleanNewName = validateSingleName(String(op.newName || ''));
    const { normalized: fromRel, fullPath: fromFull } = resolveInternal(String(op.sourcePath || ''));
    if (!fromRel) {
      throw new Error('Cannot rename the storage root directory.');
    }
    if (seenSources.has(fromRel.toLowerCase())) {
      throw new Error(`Duplicate source path in batch: ${fromRel}`);
    }
    seenSources.add(fromRel.toLowerCase());

    const srcStat = await fsp.lstat(fromFull).catch(() => {
      throw new Error(`Source file not found: ${fromRel}`);
    });

    const parentRel = fromRel.includes('/') ? fromRel.slice(0, fromRel.lastIndexOf('/')) : '';
    const toRel = parentRel ? `${parentRel}/${cleanNewName}` : cleanNewName;
    if (toRel === fromRel) continue;

    const toKey = toRel.toLowerCase();
    if (seenTargets.has(toKey)) {
      throw new Error(`Name collision in batch target: ${toRel}`);
    }
    seenTargets.add(toKey);

    const toFull = resolveSafeSubpath(INTERNAL_ROOT, toRel);
    const tempFull = path.join(
      path.dirname(fromFull),
      `.zmanager_rename_${crypto.randomBytes(6).toString('hex')}`
    );
    planned.push({
      fromRel,
      toRel,
      fromFull,
      toFull,
      tempFull,
      size: srcStat.size,
      mtimeMs: srcStat.mtimeMs,
    });
  }

  const journalId = `ren_${crypto.randomBytes(8).toString('hex')}`;
  if (planned.length === 0) {
    return { journalId, renamed: [], undoOperations: [], journalEntries: [] };
  }

  // Check for pre-existing target files that are NOT themselves being renamed away
  const sourceFullSet = new Set(planned.map((p) => p.fromFull.toLowerCase()));
  for (const item of planned) {
    if (!sourceFullSet.has(item.toFull.toLowerCase())) {
      const exists = await fsp
        .access(item.toFull)
        .then(() => true)
        .catch(() => false);
      if (exists) {
        throw new Error(`Target already exists: ${item.toRel}`);
      }
    }
  }

  // Persist recovery journal BEFORE filesystem mutations
  await writeRenameJournal({
    journalId,
    createdAt: Date.now(),
    status: 'in_progress',
    entries: planned.map((p) => ({
      from: p.fromRel,
      to: p.toRel,
      size: p.size,
      mtimeMs: p.mtimeMs,
    })),
  });

  // Two-phase rename prevents collisions on circular renames (A -> B, B -> A)
  const staged: typeof planned = [];
  const committed: typeof planned = [];
  try {
    for (const item of planned) {
      await fsp.rename(item.fromFull, item.tempFull);
      staged.push(item);
    }
    for (const item of staged) {
      await fsp.rename(item.tempFull, item.toFull);
      committed.push(item);
    }
  } catch (err) {
    for (const item of [...committed].reverse()) {
      await fsp.rename(item.toFull, item.tempFull).catch(() => {});
    }
    for (const item of [...staged].reverse()) {
      const tempExists = await fsp
        .access(item.tempFull)
        .then(() => true)
        .catch(() => false);
      if (tempExists) {
        await fsp.rename(item.tempFull, item.fromFull).catch(() => {});
      }
    }
    await writeRenameJournal({
      journalId,
      createdAt: Date.now(),
      status: 'rolled_back',
      entries: planned.map((p) => ({
        from: p.fromRel,
        to: p.toRel,
        size: p.size,
        mtimeMs: p.mtimeMs,
      })),
    }).catch(() => {});
    throw err;
  }

  const db = getDb();
  const renamed: Array<{ from: string; to: string }> = [];
  const undoOperations: BatchRenameOperationInput[] = [];
  const journalEntries: BatchRenameJournalEntry[] = [];

  for (const item of planned) {
    const parentRel = item.fromRel.includes('/')
      ? item.fromRel.slice(0, item.fromRel.lastIndexOf('/'))
      : '';
    updateManualOrderOnRename(db, 'local_internal', null, parentRel, item.fromRel, item.toRel);
    updateMetadataPathsOnRename(
      db,
      'local_internal',
      null,
      item.fromRel,
      item.toRel,
      path.basename(item.toRel)
    );
    const postStat = await fsp.lstat(item.toFull).catch(() => null);
    renamed.push({ from: item.fromRel, to: item.toRel });
    undoOperations.push({
      sourcePath: item.toRel,
      newName: path.basename(item.fromRel),
    });
    journalEntries.push({
      from: item.fromRel,
      to: item.toRel,
      size: postStat?.size ?? item.size,
      mtimeMs: postStat?.mtimeMs ?? item.mtimeMs,
    });
  }

  await writeRenameJournal({
    journalId,
    createdAt: Date.now(),
    status: 'committed',
    entries: journalEntries,
  });
  bumpStorageCacheEpoch();

  const now = Date.now();
  recordOperation(db, {
    id: crypto.randomUUID(),
    type: 'rename',
    status: 'completed',
    title: `Batch renamed ${renamed.length} item(s)`,
    sourcePath: renamed[0]?.from || '',
    destinationPath: renamed[0]?.to || undefined,
    progress: 100,
    totalBytes: renamed.length,
    processedBytes: renamed.length,
    createdAt: now,
    completedAt: now,
  });

  return { journalId, renamed, undoOperations, journalEntries };
}

/**
 * Verifies against the persisted rename journal that targets were not externally
 * modified or replaced before undoing a batch rename.
 */
export async function undoVerifiedBatchRename(
  journalIdOrEntries?: string | BatchRenameJournalEntry[]
): Promise<{
  journalId: string;
  restored: Array<{ from: string; to: string }>;
  reverted: Array<{ from: string; to: string }>;
  skipped: Array<{ path: string; reason: string }>;
}> {
  const latest = await getLastBatchRenameJournal();
  let entries: BatchRenameJournalEntry[] = [];
  let journalId = latest?.journalId || 'manual';

  if (Array.isArray(journalIdOrEntries) && journalIdOrEntries.length > 0) {
    entries = journalIdOrEntries;
  } else {
    if (typeof journalIdOrEntries === 'string' && latest && latest.journalId !== journalIdOrEntries) {
      throw new Error('Requested batch rename journal ID does not match the latest persisted journal.');
    }
    entries = latest?.entries || [];
  }

  if (entries.length === 0) {
    throw new Error('No verifiable batch rename journal is available to undo.');
  }

  const eligibleOps: BatchRenameOperationInput[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];

  for (const entry of entries) {
    const current = resolveInternal(entry.to);
    const stat = await fsp.lstat(current.fullPath).catch(() => null);
    if (!stat) {
      skipped.push({ path: entry.to, reason: 'File no longer exists at renamed path (moved or deleted externally).' });
      continue;
    }
    if (stat.size !== entry.size || Math.abs(stat.mtimeMs - entry.mtimeMs) > 2000) {
      skipped.push({
        path: entry.to,
        reason: 'File was modified externally after rename; skipped undo to avoid clobbering changes.',
      });
      continue;
    }
    eligibleOps.push({
      sourcePath: entry.to,
      newName: path.basename(entry.from),
    });
  }

  if (eligibleOps.length === 0) {
    return { journalId, restored: [], reverted: [], skipped };
  }

  const res = await applyBatchRename(eligibleOps);
  return { journalId, restored: res.renamed, reverted: res.renamed, skipped };
}

/* ==================== Streaming Checksum Generator & Integrity Manifests ==================== */

export type HashAlgorithm = ChecksumAlgorithm;

export interface FileChecksumResult {
  path: string;
  name: string;
  size: number;
  hashes: Partial<Record<HashAlgorithm, string>>;
  algorithmWarnings?: Partial<Record<HashAlgorithm, string>>;
  error?: string;
}

async function streamFileHashes(
  fullPath: string,
  algorithms: HashAlgorithm[],
  signal?: AbortSignal
): Promise<Partial<Record<HashAlgorithm, string>>> {
  if (signal?.aborted) {
    throw new Error('Checksum computation cancelled.');
  }
  const hashers = algorithms.map((alg) => ({ alg, hasher: crypto.createHash(alg) }));
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(fullPath, { highWaterMark: 128 * 1024 });
    const onAbort = () => {
      stream.destroy(new Error('Checksum computation cancelled.'));
    };
    if (signal) {
      if (signal.aborted) {
        stream.destroy(new Error('Checksum computation cancelled.'));
        reject(new Error('Checksum computation cancelled.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    stream.on('data', (chunk) => {
      for (const h of hashers) h.hasher.update(chunk);
    });
    stream.on('error', (err) => {
      cleanup();
      reject(err);
    });
    stream.on('end', () => {
      cleanup();
      resolve();
    });
  });

  const hashes: Partial<Record<HashAlgorithm, string>> = {};
  for (const h of hashers) {
    hashes[h.alg] = h.hasher.digest('hex');
  }
  return hashes;
}

export async function computeFileChecksums(
  relPaths: string[],
  algorithms: HashAlgorithm[] = ['md5', 'sha1', 'sha256', 'sha512'],
  options?: { signal?: AbortSignal }
): Promise<FileChecksumResult[]> {
  if (!Array.isArray(relPaths) || relPaths.length === 0) {
    throw new Error('At least one file path is required.');
  }
  const allowed: HashAlgorithm[] = ['md5', 'sha1', 'sha256', 'sha512'];
  const activeAlgs = algorithms.filter((a) => allowed.includes(a));
  if (activeAlgs.length === 0) {
    throw new Error('Select at least one valid hash algorithm (MD5, SHA-1, SHA-256, SHA-512).');
  }

  const warnings: Partial<Record<HashAlgorithm, string>> = {};
  for (const alg of activeAlgs) {
    const warn = getAlgorithmSecurityWarning(alg);
    if (warn) warnings[alg] = warn;
  }

  const results: FileChecksumResult[] = [];
  for (const rawPath of relPaths.slice(0, 100)) {
    if (options?.signal?.aborted) {
      throw new Error('Checksum batch cancelled by user.');
    }
    // Security boundary check MUST fail fast (HTTP 400) rather than being swallowed into per-item errors
    const { normalized, fullPath } = resolveInternal(rawPath);
    try {
      const stat = await fsp.stat(fullPath);
      if (!stat.isFile()) {
        results.push({
          path: normalized,
          name: path.basename(fullPath),
          size: 0,
          hashes: {},
          error: 'Path is not a regular file.',
        });
        continue;
      }

      const hashes = await streamFileHashes(fullPath, activeAlgs, options?.signal);
      results.push({
        path: normalized,
        name: path.basename(fullPath),
        size: stat.size,
        hashes,
        ...(Object.keys(warnings).length > 0 ? { algorithmWarnings: warnings } : {}),
      });
    } catch (err) {
      if (options?.signal?.aborted) {
        throw new Error('Checksum batch cancelled by user.');
      }
      results.push({
        path: normalized,
        name: path.basename(fullPath),
        size: 0,
        hashes: {},
        error: err instanceof Error ? err.message : 'Unable to read file for checksum.',
      });
    }
  }
  return results;
}

export async function generateIntegrityManifest(
  relPaths: string[],
  format: 'sha256sums' | 'zmanager_json' = 'sha256sums',
  algorithm: HashAlgorithm = 'sha256',
  signal?: AbortSignal
): Promise<{
  format: 'sha256sums' | 'zmanager_json';
  algorithm: HashAlgorithm;
  manifestText: string;
  entryCount: number;
  skippedErrors: Array<{ path: string; error: string }>;
  securityWarning: string | null;
}> {
  const checksums = await computeFileChecksums(relPaths, [algorithm], { signal });
  const validItems = checksums
    .filter((item) => !item.error && item.hashes[algorithm])
    .map((item) => ({
      path: item.path,
      hash: item.hashes[algorithm]!,
      size: item.size,
    }));
  const skippedErrors = checksums
    .filter((item) => Boolean(item.error))
    .map((item) => ({ path: item.path, error: item.error || 'Read error' }));

  const manifestText =
    format === 'zmanager_json'
      ? formatJsonIntegrityManifest(validItems, algorithm)
      : formatSha256SumsManifest(validItems, algorithm);

  return {
    format,
    algorithm,
    manifestText,
    entryCount: validItems.length,
    skippedErrors,
    securityWarning: getAlgorithmSecurityWarning(algorithm),
  };
}

export async function verifyIntegrityManifest(
  manifestText: string,
  baseRelDir = '',
  defaultAlgorithm: HashAlgorithm = 'sha256',
  signal?: AbortSignal
): Promise<IntegrityManifestVerificationReport> {
  const parsed = parseIntegrityManifest(manifestText, defaultAlgorithm);
  const normalizedBase = normalizeRelPath(baseRelDir);
  const items: IntegrityManifestVerificationItem[] = [];
  let verifiedCount = 0;
  let changedCount = 0;
  let missingCount = 0;
  let unreadableCount = 0;
  let malformedCount = 0;

  for (const row of parsed.rows) {
    if (signal?.aborted) {
      throw new Error('Manifest verification cancelled by user.');
    }

    if (row.malformedReason || !row.safePath) {
      malformedCount++;
      items.push({
        path: row.rawPath,
        algorithm: row.algorithm,
        expectedHash: row.expectedHash,
        actualHash: null,
        status: 'malformed',
        reason: row.malformedReason || 'Malformed manifest entry.',
      });
      continue;
    }

    const combinedRel = normalizedBase ? `${normalizedBase}/${row.safePath}` : row.safePath;
    let fullPath: string;
    try {
      fullPath = resolveSafeSubpath(INTERNAL_ROOT, combinedRel);
    } catch (err) {
      malformedCount++;
      items.push({
        path: row.safePath,
        algorithm: row.algorithm,
        expectedHash: row.expectedHash,
        actualHash: null,
        status: 'malformed',
        reason: err instanceof Error ? err.message : 'Path rejected by security boundary.',
      });
      continue;
    }

    const stat = await fsp.lstat(fullPath).catch(() => null);
    if (!stat) {
      missingCount++;
      items.push({
        path: row.safePath,
        algorithm: row.algorithm,
        expectedHash: row.expectedHash,
        actualHash: null,
        status: 'missing',
        reason: 'Target file does not exist.',
      });
      continue;
    }
    try {
      await assertRealPathWithinRoot(INTERNAL_ROOT, fullPath);
    } catch (err) {
      malformedCount++;
      items.push({
        path: row.safePath,
        algorithm: row.algorithm,
        expectedHash: row.expectedHash,
        actualHash: null,
        status: 'malformed',
        reason: err instanceof Error ? err.message : 'Path rejected by symlink/root security boundary.',
      });
      continue;
    }
    if (!stat.isFile()) {
      unreadableCount++;
      items.push({
        path: row.safePath,
        algorithm: row.algorithm,
        expectedHash: row.expectedHash,
        actualHash: null,
        status: 'unreadable',
        reason: 'Target path is a directory or non-regular file.',
      });
      continue;
    }

    try {
      const hashes = await streamFileHashes(fullPath, [row.algorithm], signal);
      const actualHash = hashes[row.algorithm] || null;
      if (actualHash && actualHash.toLowerCase() === row.expectedHash.toLowerCase()) {
        verifiedCount++;
        items.push({
          path: row.safePath,
          algorithm: row.algorithm,
          expectedHash: row.expectedHash,
          actualHash,
          status: 'verified',
        });
      } else {
        changedCount++;
        items.push({
          path: row.safePath,
          algorithm: row.algorithm,
          expectedHash: row.expectedHash,
          actualHash,
          status: 'changed',
          reason: 'Computed digest differs from manifest expectation.',
        });
      }
    } catch (err) {
      if (signal?.aborted) {
        throw new Error('Manifest verification cancelled by user.');
      }
      unreadableCount++;
      items.push({
        path: row.safePath,
        algorithm: row.algorithm,
        expectedHash: row.expectedHash,
        actualHash: null,
        status: 'unreadable',
        reason: err instanceof Error ? err.message : 'Failed to read file.',
      });
    }
  }

  const overallStatus: IntegrityManifestVerificationReport['overallStatus'] =
    items.length > 0 && verifiedCount === items.length
      ? 'verified'
      : verifiedCount > 0
      ? 'partially_verified'
      : 'failed';

  return {
    verifiedAt: Date.now(),
    format: parsed.format,
    totalEntries: items.length,
    verifiedCount,
    changedCount,
    missingCount,
    unreadableCount,
    malformedCount,
    overallStatus,
    items,
  };
}

/* ==================== File Splitter & Joiner ==================== */

export interface SplitFileResult {
  sourcePath: string;
  sourceSize: number;
  sha256: string;
  partSizeBytes: number;
  parts: Array<{ path: string; name: string; size: number }>;
  manifestPath: string;
}

export async function splitFileOnDisk(
  sourceRelPath: string,
  options: {
    partSizeBytes?: number;
    partCount?: number;
    targetFolder?: string;
  }
): Promise<SplitFileResult> {
  const { normalized, fullPath } = resolveInternal(sourceRelPath);
  const stat = await fsp.stat(fullPath);
  if (!stat.isFile()) throw new Error('Source path must be a regular file.');
  if (stat.size === 0) throw new Error('Cannot split an empty (0-byte) file.');

  let partSizeBytes = Number(options.partSizeBytes || 0);
  if (!partSizeBytes && options.partCount) {
    const count = Math.max(2, Math.min(200, Math.floor(options.partCount)));
    partSizeBytes = Math.ceil(stat.size / count);
  }
  if (!Number.isFinite(partSizeBytes) || partSizeBytes < 1024) {
    throw new Error('Part size must be at least 1,024 bytes (1 KB).');
  }

  const estimatedParts = Math.ceil(stat.size / partSizeBytes);
  if (estimatedParts > 200) {
    throw new Error(`Split would create ${estimatedParts} parts (maximum 200 parts allowed).`);
  }

  const targetRelDir =
    options.targetFolder !== undefined
      ? normalizeRelPath(options.targetFolder)
      : normalized.includes('/')
      ? normalized.slice(0, normalized.lastIndexOf('/'))
      : '';
  const targetDirFull = resolveSafeSubpath(INTERNAL_ROOT, targetRelDir);
  await fsp.mkdir(targetDirFull, { recursive: true });

  const baseName = path.basename(fullPath);
  const parts: Array<{ path: string; name: string; size: number }> = [];
  const hasher = crypto.createHash('sha256');
  const fh = await fsp.open(fullPath, 'r');

  try {
    let offset = 0;
    let index = 1;
    const chunkBuf = Buffer.alloc(Math.min(256 * 1024, partSizeBytes));

    while (offset < stat.size) {
      const partName = `${baseName}.part${String(index).padStart(3, '0')}`;
      const partRel = targetRelDir ? `${targetRelDir}/${partName}` : partName;
      const partFull = resolveSafeSubpath(INTERNAL_ROOT, partRel);
      const out = fs.createWriteStream(partFull);
      let streamErr: Error | null = null;
      out.on('error', (err) => {
        streamErr = err;
      });
      let writtenForPart = 0;

      try {
        while (writtenForPart < partSizeBytes && offset < stat.size) {
          if (streamErr) throw streamErr;
          const toRead = Math.min(chunkBuf.length, partSizeBytes - writtenForPart, stat.size - offset);
          const { bytesRead } = await fh.read(chunkBuf, 0, toRead, offset);
          if (bytesRead <= 0) break;
          const slice = chunkBuf.subarray(0, bytesRead);
          hasher.update(slice);
          if (!out.write(slice)) {
            await new Promise<void>((resolve, reject) => {
              if (streamErr) return reject(streamErr);
              const onDrain = () => {
                out.off('error', onErr);
                resolve();
              };
              const onErr = (e: Error) => {
                out.off('drain', onDrain);
                reject(e);
              };
              out.once('drain', onDrain);
              out.once('error', onErr);
            });
          }
          writtenForPart += bytesRead;
          offset += bytesRead;
        }
        if (streamErr) throw streamErr;
        await new Promise<void>((resolve, reject) => {
          if (streamErr) return reject(streamErr);
          out.once('error', reject);
          out.end(() => resolve());
        });
      } catch (err) {
        out.destroy();
        throw err;
      }

      parts.push({ path: partRel, name: partName, size: writtenForPart });
      index++;
    }
  } finally {
    await fh.close();
  }

  const sha256 = hasher.digest('hex');
  const manifestName = `${baseName}.split-manifest.json`;
  const manifestRel = targetRelDir ? `${targetRelDir}/${manifestName}` : manifestName;
  const manifestFull = resolveSafeSubpath(INTERNAL_ROOT, manifestRel);
  const manifestPayload = {
    version: 1,
    originalName: baseName,
    originalSize: stat.size,
    sha256,
    partCount: parts.length,
    parts: parts.map((p) => p.name),
    createdAt: Date.now(),
  };
  await fsp.writeFile(manifestFull, JSON.stringify(manifestPayload, null, 2), 'utf8');

  return {
    sourcePath: normalized,
    sourceSize: stat.size,
    sha256,
    partSizeBytes,
    parts,
    manifestPath: manifestRel,
  };
}

export interface JoinFileResult {
  outputPath: string;
  totalBytes: number;
  sha256: string;
  verifiedAgainstManifest: boolean | null;
  partsJoined: number;
}

export async function joinFilePartsOnDisk(
  partRelPaths: string[],
  targetRelPath: string,
  options?: { expectedSha256?: string; confirmOverwrite?: boolean }
): Promise<JoinFileResult> {
  if (!Array.isArray(partRelPaths) || partRelPaths.length < 2) {
    throw new Error('Select at least 2 part files in order to join.');
  }
  const { normalized: outRel, fullPath: outFull } = resolveInternal(targetRelPath);
  if (!outRel) throw new Error('Target output file path is required.');

  const outExists = await fsp
    .access(outFull)
    .then(() => true)
    .catch(() => false);
  if (outExists && !options?.confirmOverwrite) {
    throw new Error(`Target file already exists: ${outRel}. Confirm overwrite to replace it.`);
  }

  // Verify every part exists before writing output
  const resolvedParts: Array<{ rel: string; full: string }> = [];
  for (const p of partRelPaths) {
    const r = resolveInternal(p);
    const st = await fsp.stat(r.fullPath).catch(() => null);
    if (!st || !st.isFile()) {
      throw new Error(`Missing or unreadable split part: ${r.normalized}`);
    }
    resolvedParts.push({ rel: r.normalized, full: r.fullPath });
  }

  await fsp.mkdir(path.dirname(outFull), { recursive: true });
  const tempFull = `${outFull}.joining_${crypto.randomBytes(6).toString('hex')}`;
  const hasher = crypto.createHash('sha256');
  let totalBytes = 0;

  try {
    const out = fs.createWriteStream(tempFull);
    let outErr: Error | null = null;
    out.on('error', (err) => {
      outErr = err;
    });
    for (const part of resolvedParts) {
      if (outErr) throw outErr;
      await new Promise<void>((resolve, reject) => {
        const inp = fs.createReadStream(part.full, { highWaterMark: 128 * 1024 });
        const onOutErr = (e: Error) => {
          inp.destroy();
          reject(e);
        };
        out.once('error', onOutErr);
        inp.on('data', (chunk: string | Buffer) => {
          if (outErr) {
            inp.destroy();
            return;
          }
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          hasher.update(buf);
          totalBytes += buf.length;
          if (!out.write(buf)) {
            inp.pause();
            out.once('drain', () => inp.resume());
          }
        });
        inp.on('error', (e) => {
          out.off('error', onOutErr);
          reject(e);
        });
        inp.on('end', () => {
          out.off('error', onOutErr);
          if (outErr) reject(outErr);
          else resolve();
        });
      });
    }
    if (outErr) throw outErr;
    await new Promise<void>((resolve, reject) => {
      if (outErr) return reject(outErr);
      out.once('error', reject);
      out.end(() => resolve());
    });

    const sha256 = hasher.digest('hex');
    let verifiedAgainstManifest: boolean | null = null;
    if (options?.expectedSha256 && options.expectedSha256.trim()) {
      verifiedAgainstManifest =
        sha256.toLowerCase() === options.expectedSha256.trim().toLowerCase();
      if (!verifiedAgainstManifest) {
        await fsp.unlink(tempFull).catch(() => {});
        throw new Error(
          `Integrity check failed: joined SHA-256 (${sha256.slice(0, 16)}...) does not match expected checksum.`
        );
      }
    }

    await fsp.rename(tempFull, outFull);
    return {
      outputPath: outRel,
      totalBytes,
      sha256,
      verifiedAgainstManifest,
      partsJoined: resolvedParts.length,
    };
  } catch (err) {
    await fsp.unlink(tempFull).catch(() => {});
    throw err;
  }
}

/* ==================== Magic Byte Detector & Bounded Hex Inspector ==================== */

export async function inspectFileMagicAndHex(
  relPath: string,
  offset = 0,
  length = 2048
) {
  const { normalized, fullPath } = resolveInternal(relPath);
  const stat = await fsp.stat(fullPath);
  if (!stat.isFile()) {
    throw new Error('Hex and file-type inspection requires a regular file.');
  }

  const safeOffset = Math.max(0, Math.min(stat.size, Math.floor(offset)));
  const safeLength = Math.max(64, Math.min(8192, Math.floor(length)));
  const fh = await fsp.open(fullPath, 'r');
  try {
    // Inspect first 8 KB for magic + conservative polyglot detection
    const headSize = Math.min(8192, stat.size);
    const headBuf = Buffer.alloc(headSize);
    if (headSize > 0) {
      await fh.read(headBuf, 0, headSize, 0);
    }

    const sliceSize = Math.min(safeLength, Math.max(0, stat.size - safeOffset));
    const sliceBuf = Buffer.alloc(sliceSize);
    if (sliceSize > 0) {
      await fh.read(sliceBuf, 0, sliceSize, safeOffset);
    }

    const signature = detectFileSignature(new Uint8Array(headBuf), path.basename(fullPath));
    const hexDump = formatHexDump(new Uint8Array(sliceBuf), safeOffset, safeLength);

    return {
      path: normalized,
      name: path.basename(fullPath),
      fileSize: stat.size,
      offset: safeOffset,
      bytesRead: sliceSize,
      signature,
      hexDump,
    };
  } finally {
    await fh.close();
  }
}

/**
 * Bounded streaming byte/ASCII search for the Hex Viewer.
 * Reads in 256 KB chunks with overlap so multi-hundred-MB files never spike RAM.
 */
export async function searchHexPattern(
  relPath: string,
  query: string,
  mode: 'hex' | 'ascii' = 'hex',
  maxMatches = 50,
  maxScanBytes = 32 * 1024 * 1024
): Promise<{
  path: string;
  query: string;
  mode: 'hex' | 'ascii';
  fileSize: number;
  bytesScanned: number;
  truncated: boolean;
  matches: Array<{ offset: number; offsetHex: string }>;
}> {
  const needle = parseHexSearchQuery(query, mode);
  const { normalized, fullPath } = resolveInternal(relPath);
  const stat = await fsp.stat(fullPath);
  if (!stat.isFile()) {
    throw new Error('Hex search requires a regular file.');
  }

  const boundedLimit = Math.max(1, Math.min(200, Math.floor(maxMatches)));
  const chunkSize = 256 * 1024;
  const overlap = Math.max(0, needle.length - 1);
  const scanLimit = Math.min(stat.size, maxScanBytes);
  const foundOffsets: number[] = [];

  const fh = await fsp.open(fullPath, 'r');
  try {
    let filePos = 0;
    let tail = new Uint8Array(0);
    const readBuf = Buffer.alloc(chunkSize);

    while (filePos < scanLimit && foundOffsets.length < boundedLimit) {
      const toRead = Math.min(chunkSize, scanLimit - filePos);
      const { bytesRead } = await fh.read(readBuf, 0, toRead, filePos);
      if (bytesRead <= 0) break;

      const combined = new Uint8Array(tail.length + bytesRead);
      combined.set(tail, 0);
      combined.set(readBuf.subarray(0, bytesRead), tail.length);

      const baseOffset = filePos - tail.length;
      const chunkHits = searchBytesInBuffer(
        combined,
        needle,
        baseOffset,
        boundedLimit - foundOffsets.length
      );
      for (const hit of chunkHits) {
        if (foundOffsets.length === 0 || hit > foundOffsets[foundOffsets.length - 1]) {
          foundOffsets.push(hit);
        }
      }

      filePos += bytesRead;
      tail = overlap > 0 ? combined.slice(Math.max(0, combined.length - overlap)) : new Uint8Array(0);
    }

    return {
      path: normalized,
      query,
      mode,
      fileSize: stat.size,
      bytesScanned: filePos,
      truncated: filePos < stat.size || foundOffsets.length >= boundedLimit,
      matches: foundOffsets.map((off) => ({
        offset: off,
        offsetHex: `0x${off.toString(16).padStart(8, '0').toUpperCase()}`,
      })),
    };
  } finally {
    await fh.close();
  }
}

/* ==================== Folder Size, Empty Folders, Large Files, Tree, Age, Content Search ==================== */

export async function calculateFolderSize(relPath = '') {
  const { normalized, fullPath } = resolveInternal(relPath);
  const stat = await fsp.stat(fullPath);
  if (!stat.isDirectory()) {
    throw new Error('Folder size calculator requires a folder path.');
  }

  let totalBytes = 0;
  let totalFiles = 0;
  let totalFolders = 0;
  let visited = 0;

  async function measureDir(dir: string, depth: number): Promise<{ bytes: number; files: number; folders: number }> {
    let bytes = 0;
    let files = 0;
    let folders = 0;
    if (depth > 20 || visited > 25000) return { bytes, files, folders };
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (visited > 25000) break;
      visited++;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        folders++;
        const sub = await measureDir(full, depth + 1);
        bytes += sub.bytes;
        files += sub.files;
        folders += sub.folders;
      } else if (ent.isFile()) {
        const st = await fsp.lstat(full).catch(() => null);
        if (st) {
          bytes += st.size;
          files++;
        }
      }
    }
    return { bytes, files, folders };
  }

  const children = await fsp.readdir(fullPath, { withFileTypes: true }).catch(() => []);
  const breakdown: Array<{
    name: string;
    path: string;
    isDirectory: boolean;
    bytes: number;
    fileCount: number;
    folderCount: number;
  }> = [];

  for (const ent of children) {
    const childFull = path.join(fullPath, ent.name);
    const childRel = normalized ? `${normalized}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      totalFolders++;
      const sub = await measureDir(childFull, 1);
      totalBytes += sub.bytes;
      totalFiles += sub.files;
      totalFolders += sub.folders;
      breakdown.push({
        name: ent.name,
        path: childRel,
        isDirectory: true,
        bytes: sub.bytes,
        fileCount: sub.files,
        folderCount: sub.folders,
      });
    } else if (ent.isFile()) {
      const st = await fsp.lstat(childFull).catch(() => null);
      const sz = st?.size || 0;
      totalBytes += sz;
      totalFiles++;
      breakdown.push({
        name: ent.name,
        path: childRel,
        isDirectory: false,
        bytes: sz,
        fileCount: 1,
        folderCount: 0,
      });
    }
  }

  breakdown.sort((a, b) => b.bytes - a.bytes);
  return {
    path: normalized || '/',
    totalBytes,
    totalFiles,
    totalFolders,
    breakdown,
  };
}

export async function findEmptyFolders(relPath = '') {
  const { normalized, fullPath } = resolveInternal(relPath);
  const emptyFolders: Array<{ path: string; name: string; modifiedAt: number }> = [];
  let visited = 0;

  async function walk(dir: string, currentRel: string, depth: number): Promise<boolean> {
    if (depth > 20 || visited > 25000) return false;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    if (entries.length === 0) {
      if (currentRel) {
        const st = await fsp.lstat(dir).catch(() => null);
        emptyFolders.push({
          path: currentRel,
          name: path.basename(dir),
          modifiedAt: st ? st.mtimeMs : Date.now(),
        });
      }
      return true;
    }

    let allEmpty = true;
    for (const ent of entries) {
      if (visited > 25000) {
        allEmpty = false;
        break;
      }
      visited++;
      const childFull = path.join(dir, ent.name);
      const childRel = currentRel ? `${currentRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        const childEmpty = await walk(childFull, childRel, depth + 1);
        if (!childEmpty) allEmpty = false;
      } else {
        allEmpty = false;
      }
    }
    if (allEmpty && currentRel) {
      const st = await fsp.lstat(dir).catch(() => null);
      emptyFolders.push({
        path: currentRel,
        name: path.basename(dir),
        modifiedAt: st ? st.mtimeMs : Date.now(),
      });
    }
    return allEmpty;
  }

  await walk(fullPath, normalized, 0);
  // Deepest folders first so deletion order is bottom-up
  emptyFolders.sort((a, b) => b.path.split('/').length - a.path.split('/').length);
  return { rootPath: normalized || '/', emptyFolders };
}

export async function deleteEmptyFolders(folderRelPaths: string[], confirmDelete: boolean) {
  if (!confirmDelete) {
    throw new Error('Explicit user confirmation is required before deleting empty folders.');
  }
  const sorted = [...folderRelPaths]
    .map((p) => normalizeRelPath(p))
    .filter(Boolean)
    .sort((a, b) => b.split('/').length - a.split('/').length);

  const deleted: string[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];

  for (const rel of sorted) {
    const full = resolveSafeSubpath(INTERNAL_ROOT, rel);
    try {
      const entries = await fsp.readdir(full);
      if (entries.length > 0) {
        skipped.push({ path: rel, reason: 'Folder is no longer empty' });
        continue;
      }
      await fsp.rmdir(full);
      deleted.push(rel);
    } catch (err) {
      skipped.push({
        path: rel,
        reason: err instanceof Error ? err.message : 'Unable to remove folder',
      });
    }
  }
  return { deleted, skipped };
}

export async function findLargeFiles(relPath = '', minBytes = 1024 * 1024, limit = 100) {
  const { normalized, fullPath } = resolveInternal(relPath);
  const files: Array<{
    path: string;
    name: string;
    size: number;
    modifiedAt: number;
    extension: string;
  }> = [];
  let visited = 0;

  async function walk(dir: string, currentRel: string, depth: number) {
    if (depth > 20 || visited > 25000) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (visited > 25000) break;
      visited++;
      const childFull = path.join(dir, ent.name);
      const childRel = currentRel ? `${currentRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(childFull, childRel, depth + 1);
      } else if (ent.isFile()) {
        const st = await fsp.lstat(childFull).catch(() => null);
        if (st && st.size >= minBytes) {
          files.push({
            path: childRel,
            name: ent.name,
            size: st.size,
            modifiedAt: st.mtimeMs,
            extension: path.extname(ent.name).replace(/^\./, '').toLowerCase(),
          });
        }
      }
    }
  }

  await walk(fullPath, normalized, 0);
  files.sort((a, b) => b.size - a.size);
  const capped = files.slice(0, Math.min(250, Math.max(10, limit)));
  return {
    rootPath: normalized || '/',
    minBytes,
    totalMatches: files.length,
    totalBytes: files.reduce((s, f) => s + f.size, 0),
    files: capped,
  };
}

export interface DirectoryTreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  children?: DirectoryTreeNode[];
}

export async function buildDirectoryTree(relPath = '', maxDepth = 4) {
  const { normalized, fullPath } = resolveInternal(relPath);
  const safeDepth = Math.max(1, Math.min(8, maxDepth));
  let nodeCount = 0;

  async function walk(dir: string, curRel: string, depth: number): Promise<DirectoryTreeNode> {
    nodeCount++;
    const st = await fsp.lstat(dir);
    const node: DirectoryTreeNode = {
      name: curRel ? path.basename(dir) : 'Internal Storage',
      path: curRel,
      isDirectory: true,
      size: 0,
      children: [],
    };
    if (depth >= safeDepth || nodeCount > 1500) {
      node.size = st.size;
      return node;
    }

    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const ent of entries) {
      if (nodeCount > 1500) break;
      const childFull = path.join(dir, ent.name);
      const childRel = curRel ? `${curRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        const childNode = await walk(childFull, childRel, depth + 1);
        node.size += childNode.size;
        node.children?.push(childNode);
      } else if (ent.isFile()) {
        nodeCount++;
        const cst = await fsp.lstat(childFull).catch(() => null);
        const sz = cst?.size || 0;
        node.size += sz;
        node.children?.push({
          name: ent.name,
          path: childRel,
          isDirectory: false,
          size: sz,
        });
      }
    }
    return node;
  }

  const root = await walk(fullPath, normalized, 0);

  // Build ASCII tree text
  const asciiLines: string[] = [`${root.name}/`];
  function renderAscii(children: DirectoryTreeNode[] | undefined, prefix: string) {
    if (!children) return;
    children.forEach((child, idx) => {
      const last = idx === children.length - 1;
      asciiLines.push(`${prefix}${last ? '└── ' : '├── '}${child.name}${child.isDirectory ? '/' : ''}`);
      if (child.isDirectory && child.children && child.children.length > 0) {
        renderAscii(child.children, `${prefix}${last ? '    ' : '│   '}`);
      }
    });
  }
  renderAscii(root.children, '');

  return {
    tree: root,
    ascii: asciiLines.join('\n'),
    truncated: nodeCount >= 1500,
  };
}

export async function analyzeFileAgeAndTemp(relPath = '') {
  const { normalized, fullPath } = resolveInternal(relPath);
  const now = Date.now();
  const buckets = {
    last24h: { label: 'Last 24 Hours', count: 0, bytes: 0 },
    last7d: { label: '2 – 7 Days', count: 0, bytes: 0 },
    last30d: { label: '8 – 30 Days', count: 0, bytes: 0 },
    last90d: { label: '31 – 90 Days', count: 0, bytes: 0 },
    older90d: { label: 'Older than 90 Days', count: 0, bytes: 0 },
  };
  const tempCandidates: Array<{ path: string; name: string; size: number; modifiedAt: number; reason: string }> = [];
  const tempExtRegex = /\.(tmp|temp|bak|old|log|cache|part|crdownload|swp)$/i;

  let visited = 0;
  async function walk(dir: string, curRel: string, depth: number) {
    if (depth > 20 || visited > 25000) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (visited > 25000) break;
      visited++;
      const childFull = path.join(dir, ent.name);
      const childRel = curRel ? `${curRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(childFull, childRel, depth + 1);
      } else if (ent.isFile()) {
        const st = await fsp.lstat(childFull).catch(() => null);
        if (!st) continue;
        const ageMs = Math.max(0, now - st.mtimeMs);
        const day = 86_400_000;
        const bucket =
          ageMs <= day
            ? buckets.last24h
            : ageMs <= 7 * day
            ? buckets.last7d
            : ageMs <= 30 * day
            ? buckets.last30d
            : ageMs <= 90 * day
            ? buckets.last90d
            : buckets.older90d;
        bucket.count++;
        bucket.bytes += st.size;

        if (tempExtRegex.test(ent.name) || ent.name.startsWith('~$') || st.size === 0) {
          tempCandidates.push({
            path: childRel,
            name: ent.name,
            size: st.size,
            modifiedAt: st.mtimeMs,
            reason: st.size === 0 ? '0-byte empty file' : 'Temporary/cache/backup file pattern',
          });
        }
      }
    }
  }

  await walk(fullPath, normalized, 0);
  tempCandidates.sort((a, b) => b.size - a.size);
  return {
    rootPath: normalized || '/',
    buckets: Object.values(buckets),
    tempCandidates: tempCandidates.slice(0, 150),
    tempTotalBytes: tempCandidates.reduce((s, f) => s + f.size, 0),
  };
}

export async function searchFileContents(
  relPath: string,
  query: string,
  options?: { isRegex?: boolean; caseSensitive?: boolean; maxMatches?: number }
) {
  if (!query || !query.trim()) {
    throw new Error('Search text or regex pattern is required.');
  }
  const { normalized, fullPath } = resolveInternal(relPath);
  const caseSensitive = Boolean(options?.caseSensitive);
  const maxMatches = Math.max(10, Math.min(200, options?.maxMatches || 100));

  if (options?.isRegex) {
    if (query.length > 250) {
      throw new Error('Regex pattern exceeds maximum length of 250 characters.');
    }
    // Reject obvious catastrophic backtracking (nested quantifier) patterns
    if (/\([^)]*[+*?][^)]*\)[+*{]/.test(query) || /(\.\*){3,}/.test(query)) {
      throw new Error('Unsafe regex pattern rejected (nested quantifiers can cause excessive CPU usage).');
    }
  }

  let matcher: RegExp;
  try {
    matcher = options?.isRegex
      ? new RegExp(query, caseSensitive ? 'g' : 'gi')
      : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
  } catch (err) {
    throw new Error(`Invalid regex pattern: ${err instanceof Error ? err.message : String(err)}`);
  }

  const matches: Array<{
    path: string;
    name: string;
    lineNumber: number;
    linePreview: string;
  }> = [];

  let filesScanned = 0;
  let visited = 0;

  async function walk(dir: string, curRel: string, depth: number) {
    if (depth > 15 || visited > 5000 || matches.length >= maxMatches) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (visited > 5000 || matches.length >= maxMatches) break;
      visited++;
      const childFull = path.join(dir, ent.name);
      const childRel = curRel ? `${curRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(childFull, childRel, depth + 1);
      } else if (ent.isFile()) {
        const st = await fsp.lstat(childFull).catch(() => null);
        if (!st || st.size === 0 || st.size > 2 * 1024 * 1024) continue;
        const buf = await fsp.readFile(childFull).catch(() => null);
        if (!buf) continue;
        // Skip binary files containing NUL byte in first 4KB
        const sample = buf.subarray(0, Math.min(4096, buf.length));
        if (sample.includes(0)) continue;

        filesScanned++;
        const lines = buf.toString('utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length && matches.length < maxMatches; i++) {
          matcher.lastIndex = 0;
          if (matcher.test(lines[i])) {
            matches.push({
              path: childRel,
              name: ent.name,
              lineNumber: i + 1,
              linePreview: lines[i].trim().slice(0, 180),
            });
          }
        }
      }
    }
  }

  await walk(fullPath, normalized, 0);
  return { rootPath: normalized || '/', query, filesScanned, matches };
}

/* ==================== Folder Compare & One-Way Sync ==================== */

export interface FolderCompareEntry {
  relativePath: string;
  status: 'only_left' | 'only_right' | 'different' | 'same';
  leftSize: number | null;
  rightSize: number | null;
  leftModifiedAt: number | null;
  rightModifiedAt: number | null;
}

export async function compareTwoFolders(
  leftRelPath: string,
  rightRelPath: string,
  compareHash = false
) {
  const left = resolveInternal(leftRelPath);
  const right = resolveInternal(rightRelPath);
  const [lst, rst] = await Promise.all([fsp.stat(left.fullPath), fsp.stat(right.fullPath)]);
  if (!lst.isDirectory() || !rst.isDirectory()) {
    throw new Error('Both paths must be existing folders.');
  }

  async function collectMap(baseDir: string) {
    const map = new Map<string, { full: string; size: number; modifiedAt: number }>();
    let visited = 0;
    async function walk(dir: string, rel: string, depth: number) {
      if (depth > 15 || visited > 10000) return;
      const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const ent of entries) {
        if (visited > 10000) break;
        visited++;
        const full = path.join(dir, ent.name);
        const childRel = rel ? `${rel}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
          await walk(full, childRel, depth + 1);
        } else if (ent.isFile()) {
          const st = await fsp.lstat(full).catch(() => null);
          if (st) map.set(childRel, { full, size: st.size, modifiedAt: st.mtimeMs });
        }
      }
    }
    await walk(baseDir, '', 0);
    return map;
  }

  const [leftMap, rightMap] = await Promise.all([
    collectMap(left.fullPath),
    collectMap(right.fullPath),
  ]);

  const allKeys = Array.from(new Set([...leftMap.keys(), ...rightMap.keys()])).sort();
  const entries: FolderCompareEntry[] = [];

  for (const key of allKeys) {
    const l = leftMap.get(key) || null;
    const r = rightMap.get(key) || null;
    let status: FolderCompareEntry['status'] = 'same';
    if (l && !r) {
      status = 'only_left';
    } else if (!l && r) {
      status = 'only_right';
    } else if (l && r) {
      if (l.size !== r.size) {
        status = 'different';
      } else if (compareHash && l.size <= 25 * 1024 * 1024) {
        const [lh, rh] = await Promise.all([
          fsp.readFile(l.full).then((b) => crypto.createHash('sha256').update(b).digest('hex')),
          fsp.readFile(r.full).then((b) => crypto.createHash('sha256').update(b).digest('hex')),
        ]);
        status = lh === rh ? 'same' : 'different';
      } else {
        status = Math.abs(l.modifiedAt - r.modifiedAt) > 2000 ? 'different' : 'same';
      }
    }
    entries.push({
      relativePath: key,
      status,
      leftSize: l?.size ?? null,
      rightSize: r?.size ?? null,
      leftModifiedAt: l?.modifiedAt ?? null,
      rightModifiedAt: r?.modifiedAt ?? null,
    });
  }

  return {
    leftPath: left.normalized || '/',
    rightPath: right.normalized || '/',
    summary: {
      total: entries.length,
      onlyLeft: entries.filter((e) => e.status === 'only_left').length,
      onlyRight: entries.filter((e) => e.status === 'only_right').length,
      different: entries.filter((e) => e.status === 'different').length,
      same: entries.filter((e) => e.status === 'same').length,
    },
    entries,
  };
}

export async function syncFolderEntries(
  sourceRelPath: string,
  targetRelPath: string,
  relativePaths: string[],
  confirmOverwrite = false
) {
  const src = resolveInternal(sourceRelPath);
  const dst = resolveInternal(targetRelPath);
  if (src.fullPath === dst.fullPath) {
    throw new Error('Source and target folders must be different.');
  }

  const copied: string[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];

  for (const rawRel of relativePaths.slice(0, 500)) {
    const cleanRel = normalizeRelPath(rawRel);
    if (!cleanRel) continue;
    const srcFile = resolveSafeSubpath(src.fullPath, cleanRel);
    const dstFile = resolveSafeSubpath(dst.fullPath, cleanRel);

    const exists = await fsp
      .access(dstFile)
      .then(() => true)
      .catch(() => false);
    if (exists && !confirmOverwrite) {
      skipped.push({ path: cleanRel, reason: 'Already exists in target (overwrite disabled)' });
      continue;
    }
    await fsp.mkdir(path.dirname(dstFile), { recursive: true });
    await fsp.copyFile(srcFile, dstFile);
    copied.push(cleanRel);
  }
  return { copied, skipped };
}

/* ==================== Batch File Organizer ==================== */

function classifyExtensionGroup(fileName: string): string {
  const ext = path.extname(fileName).replace(/^\./, '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp', 'heic'].includes(ext)) return 'Images';
  if (['mp4', 'mkv', 'webm', 'mov', 'avi'].includes(ext)) return 'Videos';
  if (['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'].includes(ext)) return 'Audio';
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'csv', 'xlsx', 'pptx'].includes(ext)) return 'Documents';
  if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar'].includes(ext)) return 'Archives';
  if (['apk', 'xapk', 'apks'].includes(ext)) return 'APK_Packages';
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'xml', 'html', 'css', 'py', 'java', 'kt', 'sh', 'yaml', 'yml'].includes(ext)) return 'Code';
  return 'Other';
}

export async function organizeFolderFiles(
  relPath: string,
  mode: 'by_category' | 'by_extension' | 'by_year_month',
  apply = false
) {
  const { normalized, fullPath } = resolveInternal(relPath);
  const entries = await fsp.readdir(fullPath, { withFileTypes: true });
  const plan: Array<{ sourcePath: string; targetPath: string; group: string }> = [];

  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.')) continue;
    const childFull = path.join(fullPath, ent.name);
    const st = await fsp.lstat(childFull).catch(() => null);
    let group = 'Other';
    if (mode === 'by_category') {
      group = classifyExtensionGroup(ent.name);
    } else if (mode === 'by_extension') {
      const ext = path.extname(ent.name).replace(/^\./, '').toUpperCase();
      group = ext ? `${ext}_Files` : 'No_Extension';
    } else if (mode === 'by_year_month') {
      const d = new Date(st?.mtimeMs || Date.now());
      group = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    const srcRel = normalized ? `${normalized}/${ent.name}` : ent.name;
    const dstRel = normalized ? `${normalized}/${group}/${ent.name}` : `${group}/${ent.name}`;
    plan.push({ sourcePath: srcRel, targetPath: dstRel, group });
  }

  let movedCount = 0;
  if (apply) {
    for (const item of plan) {
      const srcFull = resolveSafeSubpath(INTERNAL_ROOT, item.sourcePath);
      const dstFull = resolveSafeSubpath(INTERNAL_ROOT, item.targetPath);
      const exists = await fsp
        .access(dstFull)
        .then(() => true)
        .catch(() => false);
      if (exists) continue;
      await fsp.mkdir(path.dirname(dstFull), { recursive: true });
      await fsp.rename(srcFull, dstFull);
      movedCount++;
    }
  }

  return { folder: normalized || '/', mode, applied: apply, movedCount, plan };
}

/* ==================== Archive Pro Utilities ==================== */

export async function batchExtractArchives(
  archiveRelPaths: string[],
  targetBaseRelDir: string,
  confirmOverwrite = false
) {
  if (!Array.isArray(archiveRelPaths) || archiveRelPaths.length === 0) {
    throw new Error('Select at least one archive to extract.');
  }
  const { normalized: baseRel, fullPath: baseFull } = resolveInternal(targetBaseRelDir);
  await fsp.mkdir(baseFull, { recursive: true });

  const results: Array<{
    archivePath: string;
    destination: string;
    ok: boolean;
    extractedFiles?: number;
    error?: string;
  }> = [];

  for (const rawArchive of archiveRelPaths.slice(0, 20)) {
    const { normalized: arcRel, fullPath: arcFull } = resolveInternal(rawArchive);
    const folderName = path
      .basename(arcFull)
      .replace(/\.(tar\.gz|tgz|zip|tar|gz)$/i, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_') || 'extracted';
    const destRel = baseRel ? `${baseRel}/${folderName}` : folderName;
    const destFull = resolveSafeSubpath(INTERNAL_ROOT, destRel);

    try {
      const destExists = await fsp
        .access(destFull)
        .then(() => true)
        .catch(() => false);
      if (destExists && !confirmOverwrite) {
        results.push({
          archivePath: arcRel,
          destination: destRel,
          ok: false,
          error: 'Destination folder already exists (enable overwrite to extract).',
        });
        continue;
      }
      const extracted = await extractArchive(
        arcFull,
        destFull,
        undefined,
        confirmOverwrite ? 'overwrite' : 'rename'
      );
      results.push({
        archivePath: arcRel,
        destination: destRel,
        ok: true,
        extractedFiles: extracted.extractedCount,
      });
    } catch (err) {
      results.push({
        archivePath: arcRel,
        destination: destRel,
        ok: false,
        error: err instanceof Error ? err.message : 'Extraction failed.',
      });
    }
  }
  return { results };
}

export async function searchInsideArchives(relFolder = '', query: string) {
  if (!query || !query.trim()) throw new Error('Search query is required.');
  const { normalized, fullPath } = resolveInternal(relFolder);
  const needle = query.trim().toLowerCase();
  const matches: Array<{
    archivePath: string;
    entryName: string;
    size: number;
    isDirectory: boolean;
  }> = [];

  let archivesScanned = 0;
  async function walk(dir: string, curRel: string, depth: number) {
    if (depth > 8 || archivesScanned >= 50 || matches.length >= 200) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (archivesScanned >= 50 || matches.length >= 200) break;
      const childFull = path.join(dir, ent.name);
      const childRel = curRel ? `${curRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(childFull, childRel, depth + 1);
      } else if (/\.(zip|tar|tar\.gz|tgz|gz|apk)$/i.test(ent.name)) {
        archivesScanned++;
        try {
          const list = await listArchiveEntries(childFull);
          for (const item of list.entries) {
            const entryPath = item.path || item.name;
            if (entryPath.toLowerCase().includes(needle)) {
              matches.push({
                archivePath: childRel,
                entryName: entryPath,
                size: item.size,
                isDirectory: item.isDirectory,
              });
              if (matches.length >= 200) break;
            }
          }
        } catch {
          // Skip unreadable or unsupported archive
        }
      }
    }
  }
  await walk(fullPath, normalized, 0);
  return { rootPath: normalized || '/', query, archivesScanned, matches };
}

export async function compareTwoArchives(leftRelPath: string, rightRelPath: string) {
  const left = resolveInternal(leftRelPath);
  const right = resolveInternal(rightRelPath);
  const [leftList, rightList] = await Promise.all([
    listArchiveEntries(left.fullPath),
    listArchiveEntries(right.fullPath),
  ]);

  const leftMap = new Map(leftList.entries.map((e) => [e.path || e.name, e]));
  const rightMap = new Map(rightList.entries.map((e) => [e.path || e.name, e]));
  const allNames = Array.from(new Set([...leftMap.keys(), ...rightMap.keys()])).sort();

  const entries = allNames.map((name) => {
    const l = leftMap.get(name);
    const r = rightMap.get(name);
    const status =
      l && !r ? 'only_left' : !l && r ? 'only_right' : l && r && l.size !== r.size ? 'different_size' : 'same';
    return {
      name,
      status,
      leftSize: l?.size ?? null,
      rightSize: r?.size ?? null,
    };
  });

  return {
    leftPath: left.normalized,
    rightPath: right.normalized,
    summary: {
      total: entries.length,
      onlyLeft: entries.filter((e) => e.status === 'only_left').length,
      onlyRight: entries.filter((e) => e.status === 'only_right').length,
      differentSize: entries.filter((e) => e.status === 'different_size').length,
      same: entries.filter((e) => e.status === 'same').length,
    },
    entries,
  };
}

export async function benchmarkZipCompression(relPath: string) {
  const { normalized, fullPath } = resolveInternal(relPath);
  const stat = await fsp.stat(fullPath);
  if (!stat.isFile()) throw new Error('Compression benchmark requires a regular file.');
  if (stat.size > 20 * 1024 * 1024) {
    throw new Error('Compression benchmark is capped at 20 MB per file.');
  }
  const buf = await fsp.readFile(fullPath);
  const levels = [0, 1, 6, 9];
  const results: Array<{
    level: number;
    label: string;
    compressedBytes: number;
    ratioPercent: number;
    elapsedMs: number;
  }> = [];

  for (const level of levels) {
    const t0 = Date.now();
    const zip = new JSZip();
    zip.file(path.basename(fullPath), buf);
    const out = await zip.generateAsync({
      type: 'nodebuffer',
      compression: level === 0 ? 'STORE' : 'DEFLATE',
      compressionOptions: { level: Math.max(1, level) },
    });
    const elapsedMs = Math.max(1, Date.now() - t0);
    results.push({
      level,
      label: level === 0 ? 'Store (No Compression)' : level === 1 ? 'Fast (Level 1)' : level === 6 ? 'Balanced (Level 6)' : 'Maximum (Level 9)',
      compressedBytes: out.length,
      ratioPercent: stat.size > 0 ? Math.round((1 - out.length / stat.size) * 1000) / 10 : 0,
      elapsedMs,
    });
  }
  return { path: normalized, originalBytes: stat.size, results };
}

/* ==================== AES-256-GCM File Encryption & Secure Vault ==================== */

function deriveAesKey(password: string, salt: Buffer): Buffer {
  if (!password || password.length < 6) {
    throw new Error('Passphrase must be at least 6 characters long.');
  }
  return crypto.scryptSync(password, salt, 32, SCRYPT_PARAMS);
}

export function encryptBufferAesGcm(plaintext: Buffer, password: string): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveAesKey(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  key.fill(0);
  return Buffer.concat([ENCRYPTED_MAGIC, salt, iv, authTag, encrypted]);
}

export function decryptBufferAesGcm(payload: Buffer, password: string): Buffer {
  const headerLen = ENCRYPTED_MAGIC.length + 16 + 12 + 16; // 50 bytes
  if (payload.length < headerLen || !payload.subarray(0, 6).equals(ENCRYPTED_MAGIC)) {
    throw new Error('File is not a valid Manager AES-256-GCM encrypted file (.zmenc).');
  }
  const salt = payload.subarray(6, 22);
  const iv = payload.subarray(22, 34);
  const authTag = payload.subarray(34, 50);
  const ciphertext = payload.subarray(50);
  const key = deriveAesKey(password, salt);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Decryption failed: wrong passphrase or corrupted encrypted file.');
  } finally {
    key.fill(0);
  }
}

export async function encryptFileOnDisk(
  sourceRelPath: string,
  password: string,
  outputRelPath?: string,
  confirmOverwrite = false
) {
  const { normalized: srcRel, fullPath: srcFull } = resolveInternal(sourceRelPath);
  await assertRealPathWithinRoot(INTERNAL_ROOT, srcFull);
  const stat = await fsp.lstat(srcFull);
  if (!stat.isFile()) throw new Error('Source path must be a regular file.');
  if (stat.size > MAX_ENCRYPT_FILE_BYTES) {
    throw new Error('File encryption is capped at 100 MB per file.');
  }

  const targetRel = normalizeRelPath(outputRelPath || `${srcRel}.zmenc`);
  if (!targetRel) throw new Error('Valid output file path is required.');
  const targetFull = resolveSafeSubpath(INTERNAL_ROOT, targetRel);
  if (path.resolve(targetFull) === path.resolve(srcFull)) {
    throw new Error('Output path must be different from the source file path.');
  }
  const exists = await fsp
    .access(targetFull)
    .then(() => true)
    .catch(() => false);
  if (exists && !confirmOverwrite) {
    throw new Error(`Encrypted output already exists: ${targetRel}. Confirm overwrite to replace it.`);
  }

  const plaintext = await fsp.readFile(srcFull);
  const encrypted = encryptBufferAesGcm(plaintext, password);
  await atomicWriteFile(targetFull, encrypted);

  return {
    sourcePath: srcRel,
    outputPath: targetRel,
    algorithm: 'AES-256-GCM + scrypt',
    originalBytes: stat.size,
    encryptedBytes: encrypted.length,
  };
}

export async function decryptFileOnDisk(
  sourceRelPath: string,
  password: string,
  outputRelPath?: string,
  confirmOverwrite = false
) {
  const { normalized: srcRel, fullPath: srcFull } = resolveInternal(sourceRelPath);
  await assertRealPathWithinRoot(INTERNAL_ROOT, srcFull);
  const stat = await fsp.lstat(srcFull);
  if (!stat.isFile()) throw new Error('Source path must be a regular file.');
  if (stat.size > MAX_ENCRYPT_FILE_BYTES + 1024) {
    throw new Error('Encrypted file exceeds 100 MB safety limit.');
  }

  const defaultOut = srcRel.endsWith('.zmenc')
    ? srcRel.slice(0, -'.zmenc'.length)
    : `${srcRel}.decrypted`;
  const targetRel = normalizeRelPath(outputRelPath || defaultOut);
  if (!targetRel) throw new Error('Valid output file path is required.');
  const targetFull = resolveSafeSubpath(INTERNAL_ROOT, targetRel);
  if (path.resolve(targetFull) === path.resolve(srcFull)) {
    throw new Error('Output path must be different from the source encrypted file path.');
  }
  const exists = await fsp
    .access(targetFull)
    .then(() => true)
    .catch(() => false);
  if (exists && !confirmOverwrite) {
    throw new Error(`Decrypted output already exists: ${targetRel}. Confirm overwrite to replace it.`);
  }

  const encrypted = await fsp.readFile(srcFull);
  const plaintext = decryptBufferAesGcm(encrypted, password);
  await atomicWriteFile(targetFull, plaintext);

  return {
    sourcePath: srcRel,
    outputPath: targetRel,
    decryptedBytes: plaintext.length,
  };
}

/* ==================== Secure File Vault ==================== */

export interface VaultItemRecord {
  id: string;
  label: string;
  encryptedBytes: number;
  ciphertextSha256?: string;
  originalSha256?: string;
  createdAt: number;
  algorithm: 'AES-256-GCM';
}

export interface ServerVaultLockFaultHooks {
  failOnCiphertextVerify?: boolean;
  failOnIndexWrite?: boolean;
}

async function readVaultIndex(): Promise<VaultItemRecord[]> {
  await fsp.mkdir(SECURE_VAULT_DIR, { recursive: true });
  try {
    const raw = await fsp.readFile(VAULT_INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw) as VaultItemRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeVaultIndex(items: VaultItemRecord[]): Promise<void> {
  await atomicWriteFile(VAULT_INDEX_FILE, JSON.stringify(items, null, 2), 'utf8');
}

export async function listVaultItems(): Promise<VaultItemRecord[]> {
  return readVaultIndex();
}

export async function lockFileIntoVault(
  sourceRelPath: string,
  password: string,
  label?: string,
  removeOriginal = false,
  faultHooks?: ServerVaultLockFaultHooks
): Promise<VaultItemRecord> {
  const { normalized: srcRel, fullPath: srcFull } = resolveInternal(sourceRelPath);
  await assertRealPathWithinRoot(INTERNAL_ROOT, srcFull);
  const stat = await fsp.lstat(srcFull);
  if (!stat.isFile()) throw new Error('Only regular files can be locked into the Secure Vault.');
  if (stat.size > MAX_ENCRYPT_FILE_BYTES) {
    throw new Error('Vault items are capped at 100 MB per file.');
  }

  const content = await fsp.readFile(srcFull);
  const originalSha256 = crypto.createHash('sha256').update(content).digest('hex');
  const id = `vault_${crypto.randomBytes(10).toString('hex')}`;
  const createdAt = Date.now();
  // Envelope encrypts original name, path, SHA-256 digest, and file payload together
  const envelope = Buffer.from(
    JSON.stringify({
      vaultId: id,
      originalName: path.basename(srcFull),
      originalRelPath: srcRel,
      originalSha256,
      createdAt,
      contentBase64: content.toString('base64'),
    }),
    'utf8'
  );
  const encrypted = encryptBufferAesGcm(envelope, password);
  const expectedCiphertextSha256 = crypto.createHash('sha256').update(encrypted).digest('hex');
  const finalBlobPath = path.join(SECURE_VAULT_DIR, `${id}.zmenc`);

  await fsp.mkdir(SECURE_VAULT_DIR, { recursive: true });

  try {
    await atomicWriteFile(finalBlobPath, encrypted);

    // Verify persisted ciphertext length and SHA-256 before updating index
    if (faultHooks?.failOnCiphertextVerify) {
      throw new Error('Simulated ciphertext verification failure.');
    }
    const writtenCipher = await fsp.readFile(finalBlobPath);
    const actualCipherSha = crypto.createHash('sha256').update(writtenCipher).digest('hex');
    if (writtenCipher.length !== encrypted.length || actualCipherSha !== expectedCiphertextSha256) {
      throw new Error('Vault ciphertext integrity check failed after write.');
    }

    const record: VaultItemRecord = {
      id,
      label: (label && label.trim().slice(0, 80)) || `Locked item (${id.slice(-6)})`,
      encryptedBytes: encrypted.length,
      ciphertextSha256: expectedCiphertextSha256,
      originalSha256,
      createdAt,
      algorithm: 'AES-256-GCM',
    };

    if (faultHooks?.failOnIndexWrite) {
      throw new Error('Simulated vault index persistence failure.');
    }
    const index = await readVaultIndex();
    index.unshift(record);
    await writeVaultIndex(index);

    // Re-read vault index to confirm durable persistence before deleting original
    const verifiedIndex = await readVaultIndex();
    const persisted = verifiedIndex.find((item) => item.id === id);
    if (!persisted || persisted.ciphertextSha256 !== expectedCiphertextSha256) {
      throw new Error('Vault index persistence verification failed; original file preserved.');
    }

    if (removeOriginal) {
      await fsp.unlink(srcFull);
    }
    return record;
  } catch (err) {
    // Transactional rollback: remove orphaned ciphertext and keep original intact
    await fsp.unlink(finalBlobPath).catch(() => {});
    throw err;
  }
}

export async function recoverVaultItems(): Promise<{
  recoveredCount: number;
  cleanedTempCount: number;
  totalItems: number;
  items: VaultItemRecord[];
}> {
  await fsp.mkdir(SECURE_VAULT_DIR, { recursive: true });
  const currentIndex = await readVaultIndex();
  const byId = new Map<string, VaultItemRecord>();
  for (const item of currentIndex) {
    if (item?.id) byId.set(item.id, item);
  }

  const dirEntries = await fsp.readdir(SECURE_VAULT_DIR, { withFileTypes: true });
  const activeBlobIds = new Set<string>();
  let cleanedTempCount = 0;
  let recoveredCount = 0;

  for (const ent of dirEntries) {
    if (!ent.isFile()) continue;
    const full = path.join(SECURE_VAULT_DIR, ent.name);
    if (ent.name.includes('.tmp')) {
      await fsp.unlink(full).catch(() => {});
      cleanedTempCount++;
      continue;
    }
    if (/^vault_[a-f0-9]{20}\.zmenc$/.test(ent.name)) {
      const id = ent.name.slice(0, -6);
      activeBlobIds.add(id);
      if (!byId.has(id)) {
        const st = await fsp.stat(full);
        const raw = await fsp.readFile(full);
        const sha = crypto.createHash('sha256').update(raw).digest('hex');
        byId.set(id, {
          id,
          label: `Recovered Vault Item (${id.slice(-6)})`,
          encryptedBytes: st.size,
          ciphertextSha256: sha,
          createdAt: Math.round(st.mtimeMs || Date.now()),
          algorithm: 'AES-256-GCM',
        });
        recoveredCount++;
      }
    }
  }

  const reconciled = Array.from(byId.values())
    .filter((item) => activeBlobIds.has(item.id))
    .sort((a, b) => b.createdAt - a.createdAt);
  await writeVaultIndex(reconciled);

  return {
    recoveredCount,
    cleanedTempCount,
    totalItems: reconciled.length,
    items: reconciled,
  };
}

export async function unlockVaultFile(
  vaultId: string,
  password: string,
  destinationFolder = '',
  confirmOverwrite = false,
  conflictPolicy?: 'fail' | 'overwrite' | 'rename'
) {
  if (!/^vault_[a-f0-9]{20}$/.test(vaultId)) {
    throw new Error('Invalid vault item identifier.');
  }
  const blobPath = path.join(SECURE_VAULT_DIR, `${vaultId}.zmenc`);
  const encrypted = await fsp.readFile(blobPath).catch(() => {
    throw new Error('Vault item not found.');
  });
  const decrypted = decryptBufferAesGcm(encrypted, password);
  const parsed = JSON.parse(decrypted.toString('utf8')) as {
    originalName: string;
    originalRelPath: string;
    originalSha256?: string;
    contentBase64: string;
  };
  const safeName = validateSingleName(parsed.originalName || 'restored_file.bin');
  const fileBuf = Buffer.from(parsed.contentBase64, 'base64');
  if (parsed.originalSha256) {
    const actualSha = crypto.createHash('sha256').update(fileBuf).digest('hex');
    if (actualSha.toLowerCase() !== parsed.originalSha256.toLowerCase()) {
      throw new Error('Decrypted vault file failed SHA-256 integrity verification.');
    }
  }

  const destDirRel = normalizeRelPath(destinationFolder);
  const policy = conflictPolicy || (confirmOverwrite ? 'overwrite' : 'fail');
  let outRel = destDirRel ? `${destDirRel}/${safeName}` : safeName;
  let outFull = resolveSafeSubpath(INTERNAL_ROOT, outRel);

  const exists = await fsp
    .access(outFull)
    .then(() => true)
    .catch(() => false);
  if (exists) {
    if (policy === 'fail') {
      throw new Error(`Destination file already exists: ${outRel}. Confirm overwrite or use rename to restore.`);
    }
    if (policy === 'rename') {
      const ext = path.extname(safeName);
      const stem = ext ? safeName.slice(0, -ext.length) : safeName;
      let i = 1;
      while (
        await fsp
          .access(outFull)
          .then(() => true)
          .catch(() => false)
      ) {
        const candidateName = `${stem} (${i++})${ext}`;
        outRel = destDirRel ? `${destDirRel}/${candidateName}` : candidateName;
        outFull = resolveSafeSubpath(INTERNAL_ROOT, outRel);
      }
    }
  }

  await atomicWriteFile(outFull, fileBuf);
  return { restoredPath: outRel, bytes: fileBuf.length, originalName: safeName };
}

export async function deleteVaultItem(vaultId: string, confirmDelete: boolean) {
  if (!confirmDelete) {
    throw new Error('Explicit confirmation is required to delete a vault item.');
  }
  if (!/^vault_[a-f0-9]{20}$/.test(vaultId)) {
    throw new Error('Invalid vault item identifier.');
  }
  const blobPath = path.join(SECURE_VAULT_DIR, `${vaultId}.zmenc`);
  await fsp.unlink(blobPath).catch(() => {});
  const index = await readVaultIndex();
  const next = index.filter((item) => item.id !== vaultId);
  await writeVaultIndex(next);
  return { ok: true, remaining: next.length };
}

/* ==================== Sensitive File Finder, Hidden Files & Certificate Inspector ==================== */

const SENSITIVE_PATTERNS: Array<{ test: RegExp; category: string; advice: string }> = [
  { test: /^\.env(\..+)?$/i, category: 'Environment / Secrets File', advice: 'Contains configuration or API credentials; avoid sharing unencrypted.' },
  { test: /\.(pem|key|p8|ppk)$/i, category: 'Private Key Material', advice: 'Cryptographic key file; keep restricted and encrypted.' },
  { test: /\.(jks|keystore|p12|pfx)$/i, category: 'Keystore / Certificate Bundle', advice: 'Signing keystore or PKCS#12 container; protect with strong passphrase.' },
  { test: /^id_(rsa|ed25519|ecdsa)$/i, category: 'SSH Private Key', advice: 'SSH private key should never be exposed on shared storage.' },
  { test: /(credentials|secrets|password|token).*\.(json|txt|yml|yaml|ini)$/i, category: 'Potential Credential File', advice: 'Filename suggests credentials; verify contents and encrypt if sensitive.' },
];

const SENSITIVE_CONTENT_PATTERNS: Array<{ test: RegExp; category: string; advice: string }> = [
  { test: /-----BEGIN (RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/, category: 'Embedded Private Key Block', advice: 'Contains PEM private key header; store encrypted in Secure Vault.' },
  { test: /\bAKIA[0-9A-Z]{16}\b/, category: 'Potential AWS Access Key ID', advice: 'Matches AWS access key format; verify whether active and rotate if exposed.' },
  { test: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, category: 'Potential GitHub Token', advice: 'Matches GitHub personal/app token prefix; verify and keep out of shared folders.' },
  { test: /\bAIza[0-9A-Za-z_-]{35}\b/, category: 'Potential Google API Key', advice: 'Matches Google API key format; restrict key scopes or move to server environment.' },
];

export interface SensitiveScanOptions {
  customPatterns?: string[];
  excludeFolders?: string[];
  scanContent?: boolean;
}

export async function findSensitiveFiles(relPath = '', options: SensitiveScanOptions = {}) {
  const { normalized, fullPath } = resolveInternal(relPath);
  const findings: Array<{
    path: string;
    name: string;
    size: number;
    modifiedAt: number;
    category: string;
    advice: string;
    matchSource: 'filename' | 'content';
  }> = [];

  const excludeSet = new Set(
    (options.excludeFolders && options.excludeFolders.length > 0
      ? options.excludeFolders
      : ['.git', 'node_modules', '.zmanager_versions']
    ).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );

  const customMatchers = (options.customPatterns || [])
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && p.length <= 80)
    .slice(0, 20)
    .map((pattern) => {
      const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      return {
        raw: pattern,
        test: new RegExp(escaped, 'i'),
      };
    });

  const scanContent = Boolean(options.scanContent);

  let visited = 0;
  async function walk(dir: string, curRel: string, depth: number) {
    if (depth > 15 || visited > 20000 || findings.length >= 250) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (visited > 20000 || findings.length >= 250) break;
      visited++;
      if (ent.isDirectory() && excludeSet.has(ent.name.toLowerCase())) {
        continue;
      }
      const childFull = path.join(dir, ent.name);
      const childRel = curRel ? `${curRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(childFull, childRel, depth + 1);
      } else if (ent.isFile()) {
        const matched = SENSITIVE_PATTERNS.find((p) => p.test.test(ent.name));
        const customMatched = !matched ? customMatchers.find((c) => c.test.test(ent.name)) : null;
        if (matched || customMatched) {
          const st = await fsp.lstat(childFull).catch(() => null);
          findings.push({
            path: childRel,
            name: ent.name,
            size: st?.size || 0,
            modifiedAt: st?.mtimeMs || Date.now(),
            category: matched ? matched.category : `Custom Pattern (${customMatched!.raw})`,
            advice: matched
              ? matched.advice
              : 'Matched user-supplied filename pattern; review manually before taking action.',
            matchSource: 'filename',
          });
          continue;
        }
        if (scanContent) {
          const st = await fsp.lstat(childFull).catch(() => null);
          if (!st || st.size === 0 || st.size > 512 * 1024) continue;
          const buf = await fsp.readFile(childFull).catch(() => null);
          if (!buf) continue;
          const sample = buf.subarray(0, Math.min(2048, buf.length));
          if (sample.includes(0)) continue; // skip binary
          const text = buf.toString('utf8');
          const contentHit = SENSITIVE_CONTENT_PATTERNS.find((p) => p.test.test(text));
          if (contentHit) {
            findings.push({
              path: childRel,
              name: ent.name,
              size: st.size,
              modifiedAt: st.mtimeMs,
              category: contentHit.category,
              advice: contentHit.advice,
              matchSource: 'content',
            });
          }
        }
      }
    }
  }
  await walk(fullPath, normalized, 0);
  return {
    rootPath: normalized || '/',
    scannedLocallyOnly: true,
    contentScanEnabled: scanContent,
    excludedFolders: Array.from(excludeSet),
    falsePositiveNote:
      'Findings are heuristic filename/content matches scanned strictly locally and never uploaded. Test fixtures, documentation examples, or dummy keys may trigger false positives — always review before moving or deleting.',
    findings,
  };
}

export async function listHiddenFiles(relPath = '') {
  const { normalized, fullPath } = resolveInternal(relPath);
  const hidden: Array<{
    path: string;
    name: string;
    isDirectory: boolean;
    size: number;
    modifiedAt: number;
  }> = [];
  let visited = 0;

  async function walk(dir: string, curRel: string, depth: number) {
    if (depth > 12 || visited > 15000) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (visited > 15000) break;
      visited++;
      const childFull = path.join(dir, ent.name);
      const childRel = curRel ? `${curRel}/${ent.name}` : ent.name;
      if (ent.name.startsWith('.')) {
        const st = await fsp.lstat(childFull).catch(() => null);
        hidden.push({
          path: childRel,
          name: ent.name,
          isDirectory: ent.isDirectory(),
          size: ent.isFile() ? st?.size || 0 : 0,
          modifiedAt: st?.mtimeMs || Date.now(),
        });
      }
      if (ent.isDirectory()) {
        await walk(childFull, childRel, depth + 1);
      }
    }
  }
  await walk(fullPath, normalized, 0);
  return { rootPath: normalized || '/', hidden };
}

export async function inspectCertificateFile(relPath: string) {
  const { normalized, fullPath } = resolveInternal(relPath);
  const stat = await fsp.stat(fullPath);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
    throw new Error('Certificate file must be a regular file under 2 MB.');
  }
  const buf = await fsp.readFile(fullPath);
  const cert = new crypto.X509Certificate(buf);
  const now = Date.now();
  const validToMs = Date.parse(cert.validTo);
  const validFromMs = Date.parse(cert.validFrom);
  return {
    path: normalized,
    name: path.basename(fullPath),
    subject: cert.subject,
    issuer: cert.issuer,
    subjectAltName: cert.subjectAltName || null,
    serialNumber: cert.serialNumber,
    validFrom: cert.validFrom,
    validTo: cert.validTo,
    isCurrentlyValid: Number.isFinite(validFromMs) && Number.isFinite(validToMs) && now >= validFromMs && now <= validToMs,
    isSelfSigned: cert.subject === cert.issuer,
    fingerprint: cert.fingerprint,
    fingerprint256: cert.fingerprint256,
    fingerprint512: cert.fingerprint512,
    publicKeyType: cert.publicKey?.asymmetricKeyType || 'unknown',
    ca: cert.ca,
  };
}
