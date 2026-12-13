import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import * as tar from 'tar';
import type { ArchiveEntry } from '../../src/types/fileManager';
import {
  checkDecompressionBomb,
  DEFAULT_ARCHIVE_LIMITS,
  validateArchiveEntryPath,
  validateSingleName,
  type ArchiveSecurityLimits,
} from './security';

export type SupportedArchiveFormat = 'zip' | 'tar' | 'tar.gz' | 'gz';

export interface ArchiveFormatCapability {
  format: string;
  extensions: string[];
  extractSupported: boolean;
  createSupported: boolean;
  modifySupported: boolean;
  note: string;
}

export const ARCHIVE_FORMAT_CAPABILITIES: ArchiveFormatCapability[] = [
  {
    format: 'ZIP',
    extensions: ['.zip'],
    extractSupported: true,
    createSupported: true,
    modifySupported: true,
    note: 'Streaming extraction with real-time decompression bomb, ZIP Slip, symlink, and staging cleanup protection.',
  },
  {
    format: 'TAR',
    extensions: ['.tar'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'Full TAR listing, creation, integrity check, and symlink-safe staged extraction.',
  },
  {
    format: 'TAR.GZ',
    extensions: ['.tar.gz', '.tgz'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'GZIP-compressed TAR archives with pre-scan traversal and bomb limits.',
  },
  {
    format: 'GZIP',
    extensions: ['.gz'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'Single-file GZIP streaming compression and decompression using Node zlib.',
  },
  {
    format: '7Z / RAR / BZIP2 / XZ',
    extensions: ['.7z', '.rar', '.bz2', '.xz'],
    extractSupported: false,
    createSupported: false,
    modifySupported: false,
    note: 'Unsupported in this runtime (requires external native codecs such as 7z/unrar/bzip2/xz).',
  },
];

export interface ArchiveOperationOptions {
  limits?: ArchiveSecurityLimits;
  signal?: AbortSignal;
  onProgress?: (progress: {
    processedEntries: number;
    totalEntries: number;
    extractedBytes: number;
  }) => void;
}

export function detectArchiveFormat(filename: string): SupportedArchiveFormat | 'unsupported' {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.zip')) return 'zip';
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
  if (lower.endsWith('.tar')) return 'tar';
  if (lower.endsWith('.gz')) return 'gz';
  return 'unsupported';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Archive operation cancelled by user.');
  }
}

async function assertArchiveFileSizeWithinLimit(
  archiveFullPath: string,
  limits: ArchiveSecurityLimits
): Promise<number> {
  const stat = await fsp.stat(archiveFullPath);
  if (!stat.isFile()) {
    throw new Error('Archive path must reference a regular file.');
  }
  if (stat.size > limits.maxArchiveBytes) {
    throw new Error(
      `Archive file exceeds maximum allowed size (${Math.round(
        limits.maxArchiveBytes / (1024 * 1024)
      )} MB).`
    );
  }
  return stat.size;
}

function isZipSymlink(file: JSZip.JSZipObject): boolean {
  const unixPerms = (file as unknown as { unixPermissions?: number | null }).unixPermissions;
  if (typeof unixPerms === 'number') {
    return (unixPerms & 0o170000) === 0o120000;
  }
  return false;
}

/**
 * Transform stream that enforces per-entry size, total expanded size,
 * compression ratio, and cancellation mid-stream BEFORE bytes accumulate in memory.
 */
function createDecompressionGuardStream(params: {
  compressedBytes: number;
  runningTotalBytes: number;
  entryCount: number;
  limits: ArchiveSecurityLimits;
  signal?: AbortSignal;
  onBytes: (entryBytes: number) => void;
}): Transform {
  let entryBytes = 0;
  return new Transform({
    transform(chunk, _encoding, callback) {
      try {
        throwIfAborted(params.signal);
        entryBytes += chunk.length;
        checkDecompressionBomb(
          params.compressedBytes,
          entryBytes,
          params.runningTotalBytes,
          params.entryCount,
          params.limits
        );
        params.onBytes(entryBytes);
        callback(null, chunk);
      } catch (err) {
        callback(err as Error);
      }
    },
  });
}

function deriveGzipInnerName(archiveFullPath: string): string {
  const base = path.basename(archiveFullPath);
  const stripped = base.replace(/\.gz$/i, '');
  return validateSingleName(stripped && stripped !== base ? stripped : `${base}.out`);
}

export async function listArchiveEntries(
  archiveFullPath: string,
  limits: ArchiveSecurityLimits = DEFAULT_ARCHIVE_LIMITS
): Promise<{
  format: string;
  entries: ArchiveEntry[];
  totalUncompressedBytes: number;
  supportsModification: boolean;
}> {
  const format = detectArchiveFormat(archiveFullPath);
  const archiveSize = await assertArchiveFileSizeWithinLimit(archiveFullPath, limits);

  if (format === 'zip') {
    const buffer = await fsp.readFile(archiveFullPath);
    const zip = await JSZip.loadAsync(buffer);
    const entries: ArchiveEntry[] = [];
    let totalUncompressedBytes = 0;

    zip.forEach((relPath, file) => {
      const cleaned = relPath.replace(/\/$/, '');
      if (!cleaned) return;
      const internalData = (
        file as unknown as { _data?: { uncompressedSize?: number; compressedSize?: number } }
      )._data;
      const size = file.dir ? 0 : internalData?.uncompressedSize ?? 0;
      const compressedSize = file.dir ? 0 : internalData?.compressedSize ?? 0;
      totalUncompressedBytes += size;
      entries.push({
        name: path.basename(cleaned),
        path: cleaned,
        isDirectory: file.dir,
        size,
        compressedSize,
        modifiedAt: file.date ? file.date.getTime() : Date.now(),
      });
    });

    return {
      format: 'ZIP',
      entries,
      totalUncompressedBytes,
      supportsModification: true,
    };
  }

  if (format === 'tar' || format === 'tar.gz') {
    const entries: ArchiveEntry[] = [];
    let totalUncompressedBytes = 0;

    await tar.t({
      file: archiveFullPath,
      strict: true,
      onReadEntry: (entry) => {
        const cleaned = entry.path.replace(/\/$/, '');
        if (!cleaned) return;
        const isDir = entry.type === 'Directory';
        const size = isDir ? 0 : entry.size ?? 0;
        totalUncompressedBytes += size;
        entries.push({
          name: path.basename(cleaned),
          path: cleaned,
          isDirectory: isDir,
          size,
          compressedSize: size,
          modifiedAt: entry.mtime ? entry.mtime.getTime() : Date.now(),
        });
      },
    });
    if (entries.length === 0 && archiveSize > 0) {
      throw new Error('Malformed or empty TAR archive: no valid entries found.');
    }

    return {
      format: format === 'tar.gz' ? 'TAR.GZ' : 'TAR',
      entries,
      totalUncompressedBytes,
      supportsModification: false,
    };
  }

  if (format === 'gz') {
    const stat = await fsp.stat(archiveFullPath);
    const innerName = deriveGzipInnerName(archiveFullPath);
    // Read ISIZE (last 4 bytes of GZIP trailer, mod 2^32) as an approximate hint
    let hintSize = archiveSize;
    if (stat.size >= 4) {
      const fd = await fsp.open(archiveFullPath, 'r');
      try {
        const tail = Buffer.alloc(4);
        await fd.read(tail, 0, 4, stat.size - 4);
        hintSize = tail.readUInt32LE(0);
      } finally {
        await fd.close();
      }
    }
    return {
      format: 'GZIP',
      entries: [
        {
          name: innerName,
          path: innerName,
          isDirectory: false,
          size: hintSize,
          compressedSize: archiveSize,
          modifiedAt: Math.round(stat.mtimeMs),
        },
      ],
      totalUncompressedBytes: hintSize,
      supportsModification: false,
    };
  }

  throw new Error(
    `Archive format for "${path.basename(archiveFullPath)}" is not natively supported by this server runtime (ZIP, TAR, TAR.GZ, and GZIP are supported). 7z, RAR, BZIP2, and XZ require external native codecs.`
  );
}

async function addDirectoryToZip(
  zip: JSZip,
  diskDir: string,
  zipPrefix: string,
  state: { entryCount: number; totalBytes: number },
  limits: ArchiveSecurityLimits = DEFAULT_ARCHIVE_LIMITS,
  depth = 0
): Promise<void> {
  if (depth > limits.maxNestingDepth) {
    throw new Error(`Archive nesting depth exceeded limit (${limits.maxNestingDepth}).`);
  }
  const entries = await fsp.readdir(diskDir, { withFileTypes: true });
  if (entries.length === 0) {
    zip.folder(zipPrefix);
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue; // Do not pack symlinks
    const full = path.join(diskDir, entry.name);
    const rel = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await addDirectoryToZip(zip, full, rel, state, limits, depth + 1);
    } else if (entry.isFile()) {
      const st = await fsp.lstat(full);
      if (st.isSymbolicLink()) continue;
      state.entryCount++;
      state.totalBytes += st.size;
      if (state.entryCount > limits.maxEntryCount) {
        throw new Error(`Archive entry count exceeded limit (${limits.maxEntryCount}).`);
      }
      if (state.totalBytes > limits.maxTotalUncompressedBytes) {
        throw new Error(
          `Archive source size exceeded limit (${Math.round(limits.maxTotalUncompressedBytes / (1024 * 1024))} MB).`
        );
      }
      const data = await fsp.readFile(full);
      zip.file(rel, data);
    }
  }
}

export async function createArchive(
  sourceFullPaths: string[],
  destArchiveFullPath: string,
  format: SupportedArchiveFormat
): Promise<{ sizeBytes: number; entryCount: number }> {
  if (sourceFullPaths.length === 0) {
    throw new Error('Select at least one file or folder to compress.');
  }

  await fsp.mkdir(path.dirname(destArchiveFullPath), { recursive: true });
  const tempPath = `${destArchiveFullPath}.tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  try {
    if (format === 'zip') {
      const zip = new JSZip();
      const state = { entryCount: 0, totalBytes: 0 };
      for (const src of sourceFullPaths) {
        const stat = await fsp.lstat(src);
        if (stat.isSymbolicLink()) {
          throw new Error(`Symbolic links cannot be archived: "${path.basename(src)}"`);
        }
        const base = path.basename(src);
        if (stat.isDirectory()) {
          await addDirectoryToZip(zip, src, base, state, DEFAULT_ARCHIVE_LIMITS, 0);
        } else {
          state.entryCount++;
          state.totalBytes += stat.size;
          if (state.totalBytes > DEFAULT_ARCHIVE_LIMITS.maxTotalUncompressedBytes) {
            throw new Error(
              `Archive source size exceeded limit (${Math.round(DEFAULT_ARCHIVE_LIMITS.maxTotalUncompressedBytes / (1024 * 1024))} MB).`
            );
          }
          const data = await fsp.readFile(src);
          zip.file(base, data);
        }
      }
      await pipeline(
        zip.generateNodeStream({
          type: 'nodebuffer',
          streamFiles: true,
          compression: 'DEFLATE',
          compressionOptions: { level: 6 },
        }),
        fs.createWriteStream(tempPath)
      );
      await fsp.rename(tempPath, destArchiveFullPath);
      const stat = await fsp.stat(destArchiveFullPath);
      const entryCount = Object.keys(zip.files).length;
      return { sizeBytes: stat.size, entryCount };
    }

    if (format === 'tar' || format === 'tar.gz') {
      for (const src of sourceFullPaths) {
        const stat = await fsp.lstat(src);
        if (stat.isSymbolicLink()) {
          throw new Error(`Symbolic links cannot be archived: "${path.basename(src)}"`);
        }
      }
      const resolvedDest = path.resolve(destArchiveFullPath);
      const splitDirs = sourceFullPaths.map((s) => path.dirname(path.resolve(s)).split(path.sep));
      let commonParts = splitDirs[0];
      for (let i = 1; i < splitDirs.length; i++) {
        let j = 0;
        while (j < commonParts.length && j < splitDirs[i].length && commonParts[j] === splitDirs[i][j]) {
          j++;
        }
        commonParts = commonParts.slice(0, j);
      }
      const commonDir = commonParts.join(path.sep) || path.sep;
      const relFiles = sourceFullPaths.map((s) => path.relative(commonDir, path.resolve(s)));
      await tar.c(
        {
          gzip: format === 'tar.gz',
          file: tempPath,
          cwd: commonDir,
          filter: (entryPath, stat) => {
            const full = path.resolve(commonDir, entryPath);
            if (full === resolvedDest || full === path.resolve(tempPath)) return false;
            if (
              stat &&
              (('isSymbolicLink' in stat && typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) ||
                ('type' in stat && (stat.type === 'SymbolicLink' || stat.type === 'Link')))
            ) {
              return false;
            }
            try {
              if (fs.lstatSync(full).isSymbolicLink()) return false;
            } catch {
              return false;
            }
            return true;
          },
        },
        relFiles
      );
      await fsp.rename(tempPath, destArchiveFullPath);
      const stat = await fsp.stat(destArchiveFullPath);
      return { sizeBytes: stat.size, entryCount: relFiles.length };
    }

    if (format === 'gz') {
      if (sourceFullPaths.length !== 1) {
        throw new Error('GZIP (.gz) compresses a single file. Use TAR.GZ or ZIP for multiple items or folders.');
      }
      const stat = await fsp.lstat(sourceFullPaths[0]);
      if (!stat.isFile()) {
        throw new Error('GZIP (.gz) only supports compressing a single regular file. Use TAR.GZ for folders.');
      }
      await pipeline(
        fs.createReadStream(sourceFullPaths[0]),
        zlib.createGzip({ level: 6 }),
        fs.createWriteStream(tempPath)
      );
      await fsp.rename(tempPath, destArchiveFullPath);
      const outStat = await fsp.stat(destArchiveFullPath);
      return { sizeBytes: outStat.size, entryCount: 1 };
    }

    throw new Error(`Unsupported archive creation format: ${format}`);
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      await fsp.unlink(tempPath).catch(() => {});
    }
    throw err;
  }
}

function resolveNonOverwritingPath(targetFullPath: string): string {
  if (!fs.existsSync(targetFullPath)) return targetFullPath;
  const dir = path.dirname(targetFullPath);
  const base = path.basename(targetFullPath);
  const doubleExtMatch = base.match(/\.(tar\.gz|tar\.bz2|tar\.xz)$/i);
  const ext = doubleExtMatch ? doubleExtMatch[0] : path.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(dir, `${stem} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not find a non-conflicting filename for "${base}".`);
}

async function commitStagedDirectory(
  stageDir: string,
  destDir: string,
  conflictPolicy: 'rename' | 'skip' | 'overwrite' | 'fail',
  limits: ArchiveSecurityLimits
): Promise<{ extractedCount: number; extractedBytes: number; skippedCount: number }> {
  let extractedCount = 0;
  let extractedBytes = 0;
  let skippedCount = 0;

  // First pass: check fail conflicts before committing any files so failures leave dest clean
  if (conflictPolicy === 'fail') {
    const checkConflicts = async (curStage: string, relPrefix: string) => {
      const items = await fsp.readdir(curStage, { withFileTypes: true });
      for (const it of items) {
        const src = path.join(curStage, it.name);
        const rel = relPrefix ? `${relPrefix}/${it.name}` : it.name;
        const dst = validateArchiveEntryPath(rel, destDir, limits.maxNestingDepth);
        if (it.isDirectory()) {
          await checkConflicts(src, rel);
        } else if (it.isFile() && fs.existsSync(dst)) {
          throw new Error(`Destination file already exists: "${rel}".`);
        }
      }
    };
    await checkConflicts(stageDir, '');
  }

  const moveStaged = async (curStage: string, relPrefix: string) => {
    const items = await fsp.readdir(curStage, { withFileTypes: true });
    for (const it of items) {
      if (it.isSymbolicLink()) continue;
      const src = path.join(curStage, it.name);
      const rel = relPrefix ? `${relPrefix}/${it.name}` : it.name;
      const dst = validateArchiveEntryPath(rel, destDir, limits.maxNestingDepth);
      if (it.isDirectory()) {
        await fsp.mkdir(dst, { recursive: true });
        await moveStaged(src, rel);
      } else if (it.isFile()) {
        let finalDst = dst;
        if (fs.existsSync(dst)) {
          if (conflictPolicy === 'skip') {
            skippedCount++;
            continue;
          }
          if (conflictPolicy === 'rename') {
            finalDst = resolveNonOverwritingPath(dst);
          }
        }
        const st = await fsp.stat(src);
        await fsp.mkdir(path.dirname(finalDst), { recursive: true });
        await fsp.rename(src, finalDst);
        extractedCount++;
        extractedBytes += st.size;
      }
    }
  };

  await moveStaged(stageDir, '');
  return { extractedCount, extractedBytes, skippedCount };
}

export async function extractArchive(
  archiveFullPath: string,
  destDir: string,
  selectedEntryPaths?: string[],
  conflictPolicy: 'rename' | 'skip' | 'overwrite' | 'fail' = 'rename',
  options: ArchiveOperationOptions = {}
): Promise<{ extractedCount: number; extractedBytes: number; skippedCount: number }> {
  const limits = options.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const format = detectArchiveFormat(archiveFullPath);
  const archiveFileSize = await assertArchiveFileSizeWithinLimit(archiveFullPath, limits);
  throwIfAborted(options.signal);
  await fsp.mkdir(destDir, { recursive: true });

  const selectedSet =
    selectedEntryPaths && selectedEntryPaths.length > 0
      ? new Set(selectedEntryPaths.map((p) => p.replace(/\/$/, '')))
      : null;

  if (format === 'zip') {
    const buffer = await fsp.readFile(archiveFullPath);
    throwIfAborted(options.signal);
    const zip = await JSZip.loadAsync(buffer);
    const allEntries = Object.entries(zip.files);

    // Phase 1: Pre-validate every candidate entry header (paths, depth, symlinks, entry count, declared sizes)
    const selectedEntries: Array<{ normalized: string; file: JSZip.JSZipObject; compressedBytes: number }> = [];
    let declaredRunningBytes = 0;

    for (const [entryName, file] of allEntries) {
      throwIfAborted(options.signal);
      const rawName =
        (file as unknown as { unsafeOriginalName?: string }).unsafeOriginalName || entryName;
      const normalized = rawName.replace(/\/$/, '');
      if (!normalized) continue;

      if (isZipSymlink(file)) {
        throw new Error(`Unsafe archive entry rejected (symbolic link): "${normalized}"`);
      }

      if (selectedSet) {
        const cleanSel = entryName.replace(/\/$/, '');
        const matches =
          selectedSet.has(cleanSel) ||
          Array.from(selectedSet).some((sel) => cleanSel.startsWith(`${sel}/`));
        if (!matches) continue;
      }

      validateArchiveEntryPath(normalized, destDir, limits.maxNestingDepth);

      const internalData = (
        file as unknown as { _data?: { compressedSize?: number; uncompressedSize?: number } }
      )._data;
      const compressedBytes = Math.max(0, internalData?.compressedSize ?? 0);
      const declaredUncompressed = Math.max(0, internalData?.uncompressedSize ?? 0);

      if (!file.dir) {
        checkDecompressionBomb(
          compressedBytes,
          declaredUncompressed,
          declaredRunningBytes,
          selectedEntries.length + 1,
          limits
        );
        declaredRunningBytes += declaredUncompressed;
      }
      selectedEntries.push({ normalized, file, compressedBytes });
    }

    // Phase 2: Stream each entry through a real-time decompression guard into an isolated staging directory
    const stageDir = path.join(
      destDir,
      `.zm_zip_stage_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    );
    await fsp.mkdir(stageDir, { recursive: true });

    let runningActualBytes = 0;
    let processedCount = 0;

    try {
      for (const { normalized, file, compressedBytes } of selectedEntries) {
        throwIfAborted(options.signal);
        const stagedPath = validateArchiveEntryPath(normalized, stageDir, limits.maxNestingDepth);

        if (file.dir) {
          await fsp.mkdir(stagedPath, { recursive: true });
          processedCount++;
          continue;
        }

        await fsp.mkdir(path.dirname(stagedPath), { recursive: true });
        let entryActualBytes = 0;
        const guard = createDecompressionGuardStream({
          compressedBytes,
          runningTotalBytes: runningActualBytes,
          entryCount: processedCount + 1,
          limits,
          signal: options.signal,
          onBytes: (b) => {
            entryActualBytes = b;
          },
        });

        await pipeline(file.nodeStream('nodebuffer'), guard, fs.createWriteStream(stagedPath));

        runningActualBytes += entryActualBytes;
        processedCount++;
        options.onProgress?.({
          processedEntries: processedCount,
          totalEntries: selectedEntries.length,
          extractedBytes: runningActualBytes,
        });
      }

      // Phase 3: Commit validated staged extraction into destDir
      return await commitStagedDirectory(stageDir, destDir, conflictPolicy, limits);
    } finally {
      // Guaranteed cleanup of staging directory on error, bomb abort, or cancellation
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (format === 'tar' || format === 'tar.gz') {
    let entryCount = 0;
    let totalBytes = 0;
    const matchesSelection = (entryPath: string) => {
      if (!selectedSet) return true;
      const norm = entryPath.replace(/\/$/, '');
      return (
        selectedSet.has(norm) ||
        Array.from(selectedSet).some((sel) => norm.startsWith(`${sel}/`))
      );
    };

    let scannedEntries = 0;
    await tar.t({
      file: archiveFullPath,
      strict: true,
      onReadEntry: (entry) => {
        scannedEntries++;
        throwIfAborted(options.signal);
        if (entry.type === 'SymbolicLink' || entry.type === 'Link') {
          throw new Error(`Unsafe archive entry rejected (symbolic/hard link): "${entry.path}"`);
        }
        const cleaned = entry.path.replace(/\/$/, '');
        if (!cleaned) return;
        validateArchiveEntryPath(cleaned, destDir, limits.maxNestingDepth);
        if (!matchesSelection(cleaned)) return;
        entryCount++;
        const entrySize = entry.size ?? 0;
        checkDecompressionBomb(
          format === 'tar.gz' ? archiveFileSize : entrySize,
          entrySize,
          totalBytes,
          entryCount,
          limits
        );
        totalBytes += entrySize;
      },
    });
    if (scannedEntries === 0 && archiveFileSize > 0) {
      throw new Error('Malformed or unreadable TAR archive: no valid entries found.');
    }

    const stageDir = path.join(
      destDir,
      `.zm_tar_stage_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    );
    await fsp.mkdir(stageDir, { recursive: true });

    try {
      throwIfAborted(options.signal);
      await tar.x({
        file: archiveFullPath,
        cwd: stageDir,
        strict: true,
        preservePaths: false,
        filter: selectedSet ? (entryPath) => matchesSelection(entryPath) : undefined,
      });

      return await commitStagedDirectory(stageDir, destDir, conflictPolicy, limits);
    } finally {
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (format === 'gz') {
    const innerName = deriveGzipInnerName(archiveFullPath);
    const stageDir = path.join(
      destDir,
      `.zm_gz_stage_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    );
    await fsp.mkdir(stageDir, { recursive: true });

    try {
      const stagedTarget = validateArchiveEntryPath(innerName, stageDir, limits.maxNestingDepth);
      let actualBytes = 0;
      const guard = createDecompressionGuardStream({
        compressedBytes: archiveFileSize,
        runningTotalBytes: 0,
        entryCount: 1,
        limits,
        signal: options.signal,
        onBytes: (b) => {
          actualBytes = b;
        },
      });

      await pipeline(
        fs.createReadStream(archiveFullPath),
        zlib.createGunzip(),
        guard,
        fs.createWriteStream(stagedTarget)
      );

      options.onProgress?.({
        processedEntries: 1,
        totalEntries: 1,
        extractedBytes: actualBytes,
      });

      return await commitStagedDirectory(stageDir, destDir, conflictPolicy, limits);
    } finally {
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  throw new Error(
    `Unsupported archive format for extraction: "${path.basename(archiveFullPath)}". Supported formats: ZIP, TAR, TAR.GZ, GZIP.`
  );
}

export async function testArchiveIntegrity(
  archiveFullPath: string,
  options: ArchiveOperationOptions = {}
): Promise<{
  ok: boolean;
  format: string;
  entryCount: number;
  totalBytes: number;
  issues: string[];
}> {
  const limits = options.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const format = detectArchiveFormat(archiveFullPath);
  const issues: string[] = [];
  let entryCount = 0;
  let totalBytes = 0;

  let archiveFileSize: number;
  try {
    archiveFileSize = await assertArchiveFileSizeWithinLimit(archiveFullPath, limits);
  } catch (err) {
    return {
      ok: false,
      format: format.toUpperCase(),
      entryCount: 0,
      totalBytes: 0,
      issues: [(err as Error).message],
    };
  }

  if (format === 'zip') {
    const buffer = await fsp.readFile(archiveFullPath);
    const zip = await JSZip.loadAsync(buffer);
    for (const [entryName, file] of Object.entries(zip.files)) {
      throwIfAborted(options.signal);
      const rawName =
        (file as unknown as { unsafeOriginalName?: string }).unsafeOriginalName || entryName;
      const cleaned = rawName.replace(/\/$/, '');
      if (!cleaned) continue;

      if (isZipSymlink(file)) {
        issues.push(`Symbolic link entry flagged: "${cleaned}"`);
      }

      try {
        validateArchiveEntryPath(cleaned, '/tmp/verify_dest', limits.maxNestingDepth);
      } catch (err) {
        issues.push((err as Error).message);
      }

      if (!file.dir) {
        const internalData = (
          file as unknown as { _data?: { compressedSize?: number } }
        )._data;
        const compressedBytes = Math.max(0, internalData?.compressedSize ?? 0);
        let entryBytes = 0;
        const guard = createDecompressionGuardStream({
          compressedBytes,
          runningTotalBytes: totalBytes,
          entryCount: entryCount + 1,
          limits,
          signal: options.signal,
          onBytes: (b) => {
            entryBytes = b;
          },
        });
        try {
          await pipeline(
            file.nodeStream('nodebuffer'),
            guard,
            new Transform({
              transform(_chunk, _enc, cb) {
                cb();
              },
            })
          );
          totalBytes += entryBytes;
        } catch (err) {
          issues.push((err as Error).message);
          break;
        }
      }
      entryCount++;
    }
    return { ok: issues.length === 0, format: 'ZIP', entryCount, totalBytes, issues };
  }

  if (format === 'tar' || format === 'tar.gz') {
    try {
      await tar.t({
        file: archiveFullPath,
        strict: true,
        onReadEntry: (entry) => {
          if (entry.type === 'SymbolicLink' || entry.type === 'Link') {
            issues.push(`Link entry flagged: ${entry.path}`);
          }
          try {
            const cleaned = entry.path.replace(/\/$/, '');
            if (cleaned) validateArchiveEntryPath(cleaned, '/tmp/verify_dest', limits.maxNestingDepth);
          } catch (err) {
            issues.push((err as Error).message);
          }
          entryCount++;
          const entrySize = entry.size ?? 0;
          try {
            checkDecompressionBomb(
              format === 'tar.gz' ? archiveFileSize : entrySize,
              entrySize,
              totalBytes,
              entryCount,
              limits
            );
          } catch (err) {
            issues.push((err as Error).message);
          }
          totalBytes += entrySize;
        },
      });
      if (entryCount === 0 && archiveFileSize > 0) {
        issues.push('Malformed or empty TAR archive: no valid entries found.');
      }
    } catch (err) {
      issues.push((err as Error).message);
    }
    return {
      ok: issues.length === 0,
      format: format === 'tar.gz' ? 'TAR.GZ' : 'TAR',
      entryCount,
      totalBytes,
      issues,
    };
  }

  if (format === 'gz') {
    let entryBytes = 0;
    const guard = createDecompressionGuardStream({
      compressedBytes: archiveFileSize,
      runningTotalBytes: 0,
      entryCount: 1,
      limits,
      signal: options.signal,
      onBytes: (b) => {
        entryBytes = b;
      },
    });
    try {
      await pipeline(
        fs.createReadStream(archiveFullPath),
        zlib.createGunzip(),
        guard,
        new Transform({
          transform(_chunk, _enc, cb) {
            cb();
          },
        })
      );
      return { ok: true, format: 'GZIP', entryCount: 1, totalBytes: entryBytes, issues: [] };
    } catch (err) {
      return {
        ok: false,
        format: 'GZIP',
        entryCount: 1,
        totalBytes: entryBytes,
        issues: [(err as Error).message],
      };
    }
  }

  return {
    ok: false,
    format: 'UNSUPPORTED',
    entryCount: 0,
    totalBytes: 0,
    issues: ['Format is not supported for integrity verification (supported: ZIP, TAR, TAR.GZ, GZIP).'],
  };
}

export async function modifyZipEntry(
  archiveFullPath: string,
  action: 'rename' | 'remove',
  entryPath: string,
  newName?: string,
  limits: ArchiveSecurityLimits = DEFAULT_ARCHIVE_LIMITS
): Promise<void> {
  if (detectArchiveFormat(archiveFullPath) !== 'zip') {
    throw new Error('In-place archive modification is supported for ZIP archives only.');
  }
  await assertArchiveFileSizeWithinLimit(archiveFullPath, limits);
  const buffer = await fsp.readFile(archiveFullPath);
  const zip = await JSZip.loadAsync(buffer);
  const target = zip.file(entryPath);

  if (action === 'remove') {
    if (!target && !zip.folder(entryPath)) {
      throw new Error(`Entry "${entryPath}" not found in ZIP archive.`);
    }
    zip.remove(entryPath);
  } else if (action === 'rename') {
    if (!target) throw new Error(`Entry "${entryPath}" not found in ZIP archive.`);
    const safeNewName = validateSingleName(newName || '');
    const dir = path.posix.dirname(entryPath);
    const nextPath = dir === '.' ? safeNewName : `${dir}/${safeNewName}`;
    if (nextPath === entryPath) {
      return;
    }
    if (zip.file(nextPath) || Object.keys(zip.files).some((k) => k === `${nextPath}/` || k.startsWith(`${nextPath}/`))) {
      throw new Error(`An entry named "${safeNewName}" already exists in this archive folder.`);
    }
    const content = await target.async('nodebuffer');
    zip.remove(entryPath);
    zip.file(nextPath, content);
  }

  const tempPath = `${archiveFullPath}.tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    await pipeline(
      zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE' }),
      fs.createWriteStream(tempPath)
    );
    await fsp.rename(tempPath, archiveFullPath);
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      await fsp.unlink(tempPath).catch(() => {});
    }
    throw err;
  }
}
