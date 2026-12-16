import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import * as tar from 'tar';
import SevenZip from '7z-wasm';
import type { ArchiveEntry } from '../../src/types/fileManager';
import {
  checkDecompressionBomb,
  DEFAULT_ARCHIVE_LIMITS,
  validateArchiveEntryPath,
  validateSingleName,
  type ArchiveSecurityLimits,
} from './security';

export type SupportedArchiveFormat =
  | 'zip'
  | '7z'
  | 'tar'
  | 'tar.gz'
  | 'tar.bz2'
  | 'tar.xz'
  | 'gz'
  | 'bz2'
  | 'xz';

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
    format: '7Z',
    extensions: ['.7z'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'Real 7-Zip WASM codec supporting listing, creation, password-protected extraction, integrity checks, and Zip-Slip/symlink/bomb guards.',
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
    format: 'TAR.BZ2',
    extensions: ['.tar.bz2', '.tbz2'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'BZIP2-compressed TAR archives via 7-Zip WASM + strict TAR staged verification.',
  },
  {
    format: 'TAR.XZ',
    extensions: ['.tar.xz', '.txz'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'XZ-compressed TAR archives via 7-Zip WASM + strict TAR staged verification.',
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
    format: 'BZIP2',
    extensions: ['.bz2'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'Single-file BZIP2 compression, listing, extraction, and integrity verification via 7-Zip WASM.',
  },
  {
    format: 'XZ',
    extensions: ['.xz'],
    extractSupported: true,
    createSupported: true,
    modifySupported: false,
    note: 'Single-file XZ compression, listing, extraction, and integrity verification via 7-Zip WASM.',
  },
  {
    format: 'RAR',
    extensions: ['.rar'],
    extractSupported: false,
    createSupported: false,
    modifySupported: false,
    note: 'Unsupported due to licensing: RAR/RAR5 uses RARLAB proprietary UnRAR license restrictions (non-OSI, forbids deriving compression, incompatible with clean open-source redistribution) and is not bundled in open-source 7-Zip WASM. RAR4/RAR5 magic bytes are detected safely and rejected without modifying the archive.',
  },
];

export interface ArchiveOperationOptions {
  limits?: ArchiveSecurityLimits;
  signal?: AbortSignal;
  password?: string;
  onProgress?: (progress: {
    processedEntries: number;
    totalEntries: number;
    extractedBytes: number;
  }) => void;
}

/**
 * Detects proprietary RAR4 (Rar!\x1a\x07\x00) or RAR5 (Rar!\x1a\x07\x01\x00) magic headers
 * even if an archive has been renamed with another extension.
 */
export function detectRarMagicSignature(header: Buffer): 'rar5' | 'rar4' | null {
  if (header.length >= 8 &&
      header[0] === 0x52 && header[1] === 0x61 && header[2] === 0x72 && header[3] === 0x21 &&
      header[4] === 0x1a && header[5] === 0x07 && header[6] === 0x01 && header[7] === 0x00) {
    return 'rar5';
  }
  if (header.length >= 7 &&
      header[0] === 0x52 && header[1] === 0x61 && header[2] === 0x72 && header[3] === 0x21 &&
      header[4] === 0x1a && header[5] === 0x07 && header[6] === 0x00) {
    return 'rar4';
  }
  return null;
}

export function detectArchiveFormat(filename: string): SupportedArchiveFormat | 'unsupported' {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.zip')) return 'zip';
  if (lower.endsWith('.7z')) return '7z';
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
  if (lower.endsWith('.tar.bz2') || lower.endsWith('.tbz2') || lower.endsWith('.tbz')) return 'tar.bz2';
  if (lower.endsWith('.tar.xz') || lower.endsWith('.txz')) return 'tar.xz';
  if (lower.endsWith('.tar')) return 'tar';
  if (lower.endsWith('.gz')) return 'gz';
  if (lower.endsWith('.bz2')) return 'bz2';
  if (lower.endsWith('.xz')) return 'xz';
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

function deriveSingleCompressedInnerName(archiveFullPath: string, extRegex: RegExp): string {
  const base = path.basename(archiveFullPath);
  const stripped = base.replace(extRegex, '');
  return validateSingleName(stripped && stripped !== base ? stripped : `${base}.out`);
}

/* ==================== Sandboxed 7-Zip WASM Runner ==================== */

interface SevenZipMount {
  mountPoint: string;
  hostDir: string;
}

interface SevenZipRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  caughtWasmException?: boolean;
}

interface ParsedSevenZipEntry extends ArchiveEntry {
  isSymlink: boolean;
}

async function runSevenZip(
  args: string[],
  mounts: SevenZipMount[],
  cwdMount?: string
): Promise<SevenZipRunResult> {
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  const prevExitCode = process.exitCode;
  let quitStatus: number | null = null;

  const sz = await SevenZip({
    print: (line: string) => stdoutLines.push(String(line)),
    printErr: (line: string) => stderrLines.push(String(line)),
    noExitRuntime: true,
    quit: (status: number) => {
      quitStatus = status;
    },
  });

  const mountedPoints: string[] = [];
  try {
    for (const m of mounts) {
      sz.FS.mkdir(m.mountPoint);
      sz.FS.mount(sz.NODEFS, { root: m.hostDir }, m.mountPoint);
      mountedPoints.push(m.mountPoint);
    }
    if (cwdMount) {
      sz.FS.chdir(cwdMount);
    }

    let exitCode = 0;
    let caughtWasmException = false;
    try {
      const ret = sz.callMain(args) as unknown;
      if (typeof ret === 'number') {
        exitCode = ret;
      } else if (quitStatus !== null) {
        exitCode = quitStatus;
      }
    } catch (err) {
      const maybeStatus = (err as { status?: number })?.status;
      if (typeof maybeStatus === 'number') {
        exitCode = maybeStatus;
      } else if (quitStatus !== null) {
        exitCode = quitStatus;
      } else if (typeof err === 'number') {
        // Emscripten C++ exception pointer (e.g. wrong password on encrypted 7Z headers);
        // 7-Zip already wrote diagnostic text to stdout/stderr.
        exitCode = 2;
        caughtWasmException = true;
      } else {
        throw err;
      }
    }

    return {
      exitCode,
      stdout: stdoutLines.join('\n'),
      stderr: stderrLines.join('\n'),
      caughtWasmException,
    };
  } finally {
    process.exitCode = prevExitCode;
    for (const mp of mountedPoints.reverse()) {
      try {
        sz.FS.unmount(mp);
      } catch {
        // best-effort unmount
      }
    }
  }
}

export function parseSevenZipSltOutput(stdout: string): ParsedSevenZipEntry[] {
  const sepIdx = stdout.indexOf('----------');
  if (sepIdx === -1) return [];
  const body = stdout.slice(sepIdx + 10);
  const rawBlocks = body.split(/\r?\n\r?\n+/);
  const entries: ParsedSevenZipEntry[] = [];

  for (const block of rawBlocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const fields = new Map<string, string>();
    for (const line of trimmed.split(/\r?\n/)) {
      const eq = line.indexOf(' = ');
      if (eq > 0) {
        fields.set(line.slice(0, eq).trim(), line.slice(eq + 3).trim());
      } else if (line.endsWith(' =')) {
        fields.set(line.slice(0, -2).trim(), '');
      }
    }

    const rawPath = fields.get('Path');
    if (!rawPath) continue;
    const normalizedPath = rawPath.replace(/\\/g, '/').replace(/\/$/, '');
    if (!normalizedPath) continue;

    const attrs = fields.get('Attributes') || '';
    const folderFlag = fields.get('Folder');
    const isDirectory =
      folderFlag === '+' || attrs.startsWith('D') || attrs.includes(' d');
    const isSymlink =
      fields.has('Symbolic Link') ||
      /\bl[rwx-]{9}\b/.test(attrs) ||
      attrs.includes('L_') ||
      /^L\b/.test(attrs);
    const isEncrypted = fields.get('Encrypted') === '+';
    const size = isDirectory ? 0 : Math.max(0, Number(fields.get('Size') || 0) || 0);
    const packed = isDirectory ? 0 : Math.max(0, Number(fields.get('Packed Size') || 0) || 0);
    const modRaw = fields.get('Modified');
    const parsedTime = modRaw ? Date.parse(modRaw.replace(' ', 'T') + 'Z') : NaN;

    entries.push({
      name: path.posix.basename(normalizedPath),
      path: normalizedPath,
      isDirectory,
      size,
      compressedSize: packed,
      modifiedAt: Number.isFinite(parsedTime) ? parsedTime : Date.now(),
      isEncrypted,
      isSymlink,
    });
  }

  return entries;
}

/**
 * Walks an extracted staging directory to guarantee no symlinks escaped
 * and actual disk sizes/counts respect decompression bomb limits.
 */
async function auditStagedExtraction(
  stageDir: string,
  compressedArchiveBytes: number,
  limits: ArchiveSecurityLimits,
  signal?: AbortSignal
): Promise<{ totalFiles: number; totalBytes: number }> {
  let totalFiles = 0;
  let totalBytes = 0;

  async function walk(cur: string, depth: number): Promise<void> {
    throwIfAborted(signal);
    if (depth > limits.maxNestingDepth) {
      throw new Error(`Archive nesting depth exceeded limit (${limits.maxNestingDepth}).`);
    }
    const items = await fsp.readdir(cur, { withFileTypes: true });
    for (const item of items) {
      throwIfAborted(signal);
      const full = path.join(cur, item.name);
      const st = await fsp.lstat(full);
      if (st.isSymbolicLink()) {
        throw new Error(`Unsafe archive entry rejected (symbolic link created): "${item.name}"`);
      }
      if (st.isDirectory()) {
        await walk(full, depth + 1);
      } else if (st.isFile()) {
        totalFiles++;
        checkDecompressionBomb(
          compressedArchiveBytes,
          st.size,
          totalBytes,
          totalFiles,
          limits
        );
        totalBytes += st.size;
      }
    }
  }

  await walk(stageDir, 0);
  return { totalFiles, totalBytes };
}

/**
 * Decompresses an outer .bz2 or .xz container into an isolated temporary file via 7z-wasm,
 * enforcing actual expanded size and compression ratio limits.
 */
async function decompressSingleLayerWithSevenZip(
  archiveFullPath: string,
  archiveFileSize: number,
  limits: ArchiveSecurityLimits,
  signal?: AbortSignal
): Promise<{ workDir: string; decompressedFilePath: string; decompressedBytes: number }> {
  throwIfAborted(signal);
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_7z_layer_'));
  const inDir = path.join(workDir, 'in');
  const outDir = path.join(workDir, 'out');
  await fsp.mkdir(inDir, { recursive: true });
  await fsp.mkdir(outDir, { recursive: true });

  const archiveName = path.basename(archiveFullPath);
  await fsp.copyFile(archiveFullPath, path.join(inDir, archiveName));

  try {
    const res = await runSevenZip(
      ['e', `-o/out`, '-y', `/in/${archiveName}`],
      [
        { mountPoint: '/in', hostDir: inDir },
        { mountPoint: '/out', hostDir: outDir },
      ]
    );
    if (res.exitCode !== 0) {
      throw new Error(
        `Decompression failed (7z exit ${res.exitCode}): ${
          (res.stderr || res.stdout).trim().slice(0, 240) || 'corrupted or invalid archive'
        }`
      );
    }

    const outItems = await fsp.readdir(outDir, { withFileTypes: true });
    const fileItem = outItems.find((e) => e.isFile());
    if (!fileItem) {
      throw new Error('Malformed compressed stream: no output payload produced.');
    }
    const decompressedFilePath = path.join(outDir, fileItem.name);
    const st = await fsp.lstat(decompressedFilePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('Unsafe decompressed payload rejected.');
    }
    checkDecompressionBomb(archiveFileSize, st.size, 0, 1, limits);
    return { workDir, decompressedFilePath, decompressedBytes: st.size };
  } catch (err) {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function copySourceIntoStageForSevenZip(
  sourceFullPaths: string[],
  stageDir: string,
  limits: ArchiveSecurityLimits
): Promise<{ entryCount: number; totalBytes: number }> {
  let entryCount = 0;
  let totalBytes = 0;

  async function copyRec(src: string, dst: string, depth: number): Promise<void> {
    if (depth > limits.maxNestingDepth) {
      throw new Error(`Archive nesting depth exceeded limit (${limits.maxNestingDepth}).`);
    }
    const st = await fsp.lstat(src);
    if (st.isSymbolicLink()) {
      throw new Error(`Symbolic links cannot be archived: "${path.basename(src)}"`);
    }
    if (st.isDirectory()) {
      await fsp.mkdir(dst, { recursive: true });
      const items = await fsp.readdir(src, { withFileTypes: true });
      for (const item of items) {
        if (item.isSymbolicLink()) continue;
        await copyRec(path.join(src, item.name), path.join(dst, item.name), depth + 1);
      }
    } else if (st.isFile()) {
      entryCount++;
      totalBytes += st.size;
      if (entryCount > limits.maxEntryCount) {
        throw new Error(`Archive entry count exceeded limit (${limits.maxEntryCount}).`);
      }
      if (totalBytes > limits.maxTotalUncompressedBytes) {
        throw new Error(
          `Archive source size exceeded limit (${Math.round(limits.maxTotalUncompressedBytes / (1024 * 1024))} MB).`
        );
      }
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.copyFile(src, dst);
    }
  }

  for (const src of sourceFullPaths) {
    const safeName = validateSingleName(path.basename(src));
    await copyRec(src, path.join(stageDir, safeName), 0);
  }
  return { entryCount, totalBytes };
}

/* ==================== Listing ==================== */

export async function listArchiveEntries(
  archiveFullPath: string,
  limits: ArchiveSecurityLimits = DEFAULT_ARCHIVE_LIMITS,
  password?: string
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

  if (format === '7z') {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_7z_list_'));
    try {
      const archiveName = path.basename(archiveFullPath);
      await fsp.copyFile(archiveFullPath, path.join(workDir, archiveName));
      const res = await runSevenZip(
        ['l', '-slt', `-p${password || '__zm_no_password__'}`, `/in/${archiveName}`],
        [{ mountPoint: '/in', hostDir: workDir }]
      );
      if (res.exitCode !== 0) {
        const msg = `${res.stderr}\n${res.stdout}`.trim();
        if (
          /wrong password|can not open encrypted|encrypted/i.test(msg) ||
          (res.caughtWasmException && /Listing archive:/i.test(res.stdout))
        ) {
          throw new Error('Archive headers are encrypted or password is incorrect. Provide the archive password to inspect entries.');
        }
        throw new Error(`Failed to read 7Z archive: ${msg.slice(-240) || 'corrupted archive'}`);
      }
      const parsed = parseSevenZipSltOutput(res.stdout);
      const entries: ArchiveEntry[] = parsed.map(({ isSymlink: _s, ...entry }) => entry);
      const totalUncompressedBytes = entries.reduce((sum, e) => sum + e.size, 0);
      return {
        format: '7Z',
        entries,
        totalUncompressedBytes,
        supportsModification: false,
      };
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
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

  if (format === 'tar.bz2' || format === 'tar.xz') {
    const layer = await decompressSingleLayerWithSevenZip(archiveFullPath, archiveSize, limits);
    try {
      let tarPath = layer.decompressedFilePath;
      if (!tarPath.toLowerCase().endsWith('.tar')) {
        const renamed = `${tarPath}.tar`;
        await fsp.rename(tarPath, renamed);
        tarPath = renamed;
      }
      const inner = await listArchiveEntries(tarPath, limits);
      return {
        format: format === 'tar.bz2' ? 'TAR.BZ2' : 'TAR.XZ',
        entries: inner.entries,
        totalUncompressedBytes: inner.totalUncompressedBytes,
        supportsModification: false,
      };
    } finally {
      await fsp.rm(layer.workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (format === 'gz') {
    const stat = await fsp.stat(archiveFullPath);
    const innerName = deriveSingleCompressedInnerName(archiveFullPath, /\.gz$/i);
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

  if (format === 'bz2' || format === 'xz') {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_7z_single_list_'));
    try {
      const archiveName = path.basename(archiveFullPath);
      await fsp.copyFile(archiveFullPath, path.join(workDir, archiveName));
      const res = await runSevenZip(
        ['l', '-slt', `/in/${archiveName}`],
        [{ mountPoint: '/in', hostDir: workDir }]
      );
      if (res.exitCode !== 0) {
        throw new Error(
          `Failed to inspect ${format.toUpperCase()} file: ${(res.stderr || res.stdout).trim().slice(0, 200) || 'corrupted archive'}`
        );
      }
      const parsed = parseSevenZipSltOutput(res.stdout);
      const fallbackName = deriveSingleCompressedInnerName(
        archiveFullPath,
        format === 'bz2' ? /\.bz2$/i : /\.xz$/i
      );
      const stat = await fsp.stat(archiveFullPath);
      const entries: ArchiveEntry[] =
        parsed.length > 0
          ? parsed.map(({ isSymlink: _s, ...e }) => ({
              ...e,
              name: e.name || fallbackName,
              path: e.path || fallbackName,
              compressedSize: e.compressedSize || archiveSize,
            }))
          : [
              {
                name: fallbackName,
                path: fallbackName,
                isDirectory: false,
                size: archiveSize,
                compressedSize: archiveSize,
                modifiedAt: Math.round(stat.mtimeMs),
              },
            ];
      const totalUncompressedBytes = entries.reduce((sum, e) => sum + e.size, 0);
      return {
        format: format === 'bz2' ? 'BZIP2' : 'XZ',
        entries,
        totalUncompressedBytes,
        supportsModification: false,
      };
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  throw new Error(
    `Archive format for "${path.basename(archiveFullPath)}" is not supported by this runtime. Supported formats: ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, XZ. Proprietary RAR/RAR5 codecs are not bundled.`
  );
}

/* ==================== Creation ==================== */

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
    if (entry.isSymbolicLink()) continue;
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
      zip.file(rel, fs.createReadStream(full));
    }
  }
}

export async function createArchive(
  sourceFullPaths: string[],
  destArchiveFullPath: string,
  format: SupportedArchiveFormat,
  options: { password?: string; limits?: ArchiveSecurityLimits } = {}
): Promise<{ sizeBytes: number; entryCount: number }> {
  if (sourceFullPaths.length === 0) {
    throw new Error('Select at least one file or folder to compress.');
  }

  const limits = options.limits ?? DEFAULT_ARCHIVE_LIMITS;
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
          await addDirectoryToZip(zip, src, base, state, limits, 0);
        } else {
          state.entryCount++;
          state.totalBytes += stat.size;
          if (state.totalBytes > limits.maxTotalUncompressedBytes) {
            throw new Error(
              `Archive source size exceeded limit (${Math.round(limits.maxTotalUncompressedBytes / (1024 * 1024))} MB).`
            );
          }
          zip.file(base, fs.createReadStream(src));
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

    if (format === '7z') {
      const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_7z_create_'));
      const srcDir = path.join(workDir, 'src');
      const outDir = path.join(workDir, 'out');
      await fsp.mkdir(srcDir, { recursive: true });
      await fsp.mkdir(outDir, { recursive: true });
      try {
        const staged = await copySourceIntoStageForSevenZip(sourceFullPaths, srcDir, limits);
        const topNames = await fsp.readdir(srcDir);
        const args = ['a', '-t7z', '-mx=5'];
        if (options.password) {
          args.push(`-p${options.password}`, '-mhe=on');
        }
        args.push('/out/archive.7z', ...topNames);
        const res = await runSevenZip(
          args,
          [
            { mountPoint: '/src', hostDir: srcDir },
            { mountPoint: '/out', hostDir: outDir },
          ],
          '/src'
        );
        if (res.exitCode !== 0) {
          throw new Error(
            `7Z compression failed (exit ${res.exitCode}): ${(res.stderr || res.stdout).trim().slice(0, 220)}`
          );
        }
        await fsp.copyFile(path.join(outDir, 'archive.7z'), tempPath);
        await fsp.rename(tempPath, destArchiveFullPath);
        const outStat = await fsp.stat(destArchiveFullPath);
        return { sizeBytes: outStat.size, entryCount: Math.max(staged.entryCount, topNames.length) };
      } finally {
        await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    if (format === 'tar' || format === 'tar.gz' || format === 'tar.bz2' || format === 'tar.xz') {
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

      if (format === 'tar' || format === 'tar.gz') {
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

      // TAR.BZ2 or TAR.XZ: create clean TAR in temp dir, then compress with 7z-wasm
      const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_tar7z_create_'));
      const inDir = path.join(workDir, 'in');
      const outDir = path.join(workDir, 'out');
      await fsp.mkdir(inDir, { recursive: true });
      await fsp.mkdir(outDir, { recursive: true });
      try {
        const tarPath = path.join(inDir, 'payload.tar');
        await tar.c(
          {
            gzip: false,
            file: tarPath,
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
        const codecFlag = format === 'tar.bz2' ? '-tbzip2' : '-txz';
        const outName = format === 'tar.bz2' ? 'archive.tar.bz2' : 'archive.tar.xz';
        const res = await runSevenZip(
          ['a', codecFlag, `/out/${outName}`, '/in/payload.tar'],
          [
            { mountPoint: '/in', hostDir: inDir },
            { mountPoint: '/out', hostDir: outDir },
          ]
        );
        if (res.exitCode !== 0) {
          throw new Error(
            `${format.toUpperCase()} compression failed (exit ${res.exitCode}): ${(res.stderr || res.stdout).trim().slice(0, 200)}`
          );
        }
        await fsp.copyFile(path.join(outDir, outName), tempPath);
        await fsp.rename(tempPath, destArchiveFullPath);
        const stat = await fsp.stat(destArchiveFullPath);
        return { sizeBytes: stat.size, entryCount: relFiles.length };
      } finally {
        await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    if (format === 'gz' || format === 'bz2' || format === 'xz') {
      if (sourceFullPaths.length !== 1) {
        throw new Error(
          `${format.toUpperCase()} compresses a single file. Use ZIP, 7Z, TAR.GZ, TAR.BZ2, or TAR.XZ for multiple items or folders.`
        );
      }
      const stat = await fsp.lstat(sourceFullPaths[0]);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error(`${format.toUpperCase()} only supports compressing a single regular file.`);
      }

      if (format === 'gz') {
        await pipeline(
          fs.createReadStream(sourceFullPaths[0]),
          zlib.createGzip({ level: 6 }),
          fs.createWriteStream(tempPath)
        );
        await fsp.rename(tempPath, destArchiveFullPath);
        const outStat = await fsp.stat(destArchiveFullPath);
        return { sizeBytes: outStat.size, entryCount: 1 };
      }

      const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_single7z_create_'));
      const inDir = path.join(workDir, 'in');
      const outDir = path.join(workDir, 'out');
      await fsp.mkdir(inDir, { recursive: true });
      await fsp.mkdir(outDir, { recursive: true });
      try {
        const srcBase = validateSingleName(path.basename(sourceFullPaths[0]));
        await fsp.copyFile(sourceFullPaths[0], path.join(inDir, srcBase));
        const codecFlag = format === 'bz2' ? '-tbzip2' : '-txz';
        const outName = `${srcBase}.${format}`;
        const res = await runSevenZip(
          ['a', codecFlag, `/out/${outName}`, `/in/${srcBase}`],
          [
            { mountPoint: '/in', hostDir: inDir },
            { mountPoint: '/out', hostDir: outDir },
          ]
        );
        if (res.exitCode !== 0) {
          throw new Error(
            `${format.toUpperCase()} compression failed (exit ${res.exitCode}): ${(res.stderr || res.stdout).trim().slice(0, 200)}`
          );
        }
        await fsp.copyFile(path.join(outDir, outName), tempPath);
        await fsp.rename(tempPath, destArchiveFullPath);
        const outStat = await fsp.stat(destArchiveFullPath);
        return { sizeBytes: outStat.size, entryCount: 1 };
      } finally {
        await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    throw new Error(`Unsupported archive creation format: ${format}`);
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      await fsp.unlink(tempPath).catch(() => {});
    }
    throw err;
  }
}

/* ==================== Staged Extraction Commit ==================== */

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
        try {
          await fsp.rename(src, finalDst);
        } catch {
          await fsp.copyFile(src, finalDst);
          await fsp.unlink(src).catch(() => {});
        }
        extractedCount++;
        extractedBytes += st.size;
      }
    }
  };

  await moveStaged(stageDir, '');
  return { extractedCount, extractedBytes, skippedCount };
}

/* ==================== Extraction ==================== */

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

      return await commitStagedDirectory(stageDir, destDir, conflictPolicy, limits);
    } finally {
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (format === '7z') {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_7z_ext_'));
    const inDir = path.join(workDir, 'in');
    const stageDir = path.join(workDir, 'stage');
    await fsp.mkdir(inDir, { recursive: true });
    await fsp.mkdir(stageDir, { recursive: true });

    try {
      const archiveName = path.basename(archiveFullPath);
      await fsp.copyFile(archiveFullPath, path.join(inDir, archiveName));

      // Phase 1: Pre-scan headers with `l -slt`
      throwIfAborted(options.signal);
      const listRes = await runSevenZip(
        ['l', '-slt', `-p${options.password || '__zm_no_password__'}`, `/in/${archiveName}`],
        [{ mountPoint: '/in', hostDir: inDir }]
      );
      if (listRes.exitCode !== 0) {
        const msg = `${listRes.stderr}\n${listRes.stdout}`.trim();
        if (
          /wrong password|can not open encrypted|encrypted/i.test(msg) ||
          (listRes.caughtWasmException && /Listing archive:/i.test(listRes.stdout))
        ) {
          throw new Error('Archive is password-protected or password is incorrect.');
        }
        throw new Error(`Failed to inspect 7Z archive: ${msg.slice(-240) || 'corrupted archive'}`);
      }

      const parsedEntries = parseSevenZipSltOutput(listRes.stdout);
      let declaredRunningBytes = 0;
      let matchedCount = 0;
      const targetsToExtract: string[] = [];

      for (const entry of parsedEntries) {
        throwIfAborted(options.signal);
        if (entry.isSymlink) {
          throw new Error(`Unsafe archive entry rejected (symbolic link): "${entry.path}"`);
        }
        if (entry.isEncrypted && !options.password) {
          throw new Error(
            `Archive entry "${entry.path}" is encrypted. Provide the archive password to extract.`
          );
        }
        if (selectedSet) {
          const matches =
            selectedSet.has(entry.path) ||
            Array.from(selectedSet).some((sel) => entry.path.startsWith(`${sel}/`));
          if (!matches) continue;
          targetsToExtract.push(entry.path);
        }
        validateArchiveEntryPath(entry.path, destDir, limits.maxNestingDepth);
        matchedCount++;
        if (!entry.isDirectory) {
          checkDecompressionBomb(
            Math.max(entry.compressedSize, archiveFileSize),
            entry.size,
            declaredRunningBytes,
            matchedCount,
            limits
          );
          declaredRunningBytes += entry.size;
        }
      }

      // Phase 2: Extract into isolated stageDir
      throwIfAborted(options.signal);
      const extArgs = ['x', `-o/stage`, '-y', `-p${options.password || '__zm_no_password__'}`, `/in/${archiveName}`];
      if (selectedSet && targetsToExtract.length > 0) {
        extArgs.push(...targetsToExtract);
      }
      const extRes = await runSevenZip(extArgs, [
        { mountPoint: '/in', hostDir: inDir },
        { mountPoint: '/stage', hostDir: stageDir },
      ]);
      if (extRes.exitCode !== 0) {
        const msg = `${extRes.stderr}\n${extRes.stdout}`.trim();
        if (/wrong password|data error in encrypted|encrypted/i.test(msg) || extRes.caughtWasmException) {
          throw new Error('Incorrect archive password.');
        }
        throw new Error(`7Z extraction failed (exit ${extRes.exitCode}): ${msg.slice(-240)}`);
      }

      // Phase 3: Post-extraction audit (real disk sizes, no symlinks, bomb limits)
      const audited = await auditStagedExtraction(stageDir, archiveFileSize, limits, options.signal);
      options.onProgress?.({
        processedEntries: audited.totalFiles,
        totalEntries: audited.totalFiles,
        extractedBytes: audited.totalBytes,
      });

      // Phase 4: Commit to destDir
      return await commitStagedDirectory(stageDir, destDir, conflictPolicy, limits);
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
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

  if (format === 'tar.bz2' || format === 'tar.xz') {
    const layer = await decompressSingleLayerWithSevenZip(
      archiveFullPath,
      archiveFileSize,
      limits,
      options.signal
    );
    try {
      // Ensure decompressed temp file ends with .tar so extractArchive detects TAR
      let tarPath = layer.decompressedFilePath;
      if (!tarPath.toLowerCase().endsWith('.tar')) {
        const renamed = `${tarPath}.tar`;
        await fsp.rename(tarPath, renamed);
        tarPath = renamed;
      }
      return await extractArchive(tarPath, destDir, selectedEntryPaths, conflictPolicy, options);
    } finally {
      await fsp.rm(layer.workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (format === 'gz') {
    const innerName = deriveSingleCompressedInnerName(archiveFullPath, /\.gz$/i);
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

  if (format === 'bz2' || format === 'xz') {
    const innerName = deriveSingleCompressedInnerName(
      archiveFullPath,
      format === 'bz2' ? /\.bz2$/i : /\.xz$/i
    );
    const layer = await decompressSingleLayerWithSevenZip(
      archiveFullPath,
      archiveFileSize,
      limits,
      options.signal
    );
    const stageDir = path.join(
      destDir,
      `.zm_${format}_stage_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    );
    await fsp.mkdir(stageDir, { recursive: true });

    try {
      const stagedTarget = validateArchiveEntryPath(innerName, stageDir, limits.maxNestingDepth);
      await fsp.copyFile(layer.decompressedFilePath, stagedTarget);
      options.onProgress?.({
        processedEntries: 1,
        totalEntries: 1,
        extractedBytes: layer.decompressedBytes,
      });
      return await commitStagedDirectory(stageDir, destDir, conflictPolicy, limits);
    } finally {
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
      await fsp.rm(layer.workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  throw new Error(
    `Unsupported archive format for extraction: "${path.basename(archiveFullPath)}". Supported formats: ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, XZ.`
  );
}

/* ==================== Integrity Verification ==================== */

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

  if (format === '7z' || format === 'bz2' || format === 'xz') {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zm_7z_test_'));
    try {
      const archiveName = path.basename(archiveFullPath);
      await fsp.copyFile(archiveFullPath, path.join(workDir, archiveName));

      const listRes = await runSevenZip(
        ['l', '-slt', `-p${options.password || '__zm_no_password__'}`, `/in/${archiveName}`],
        [{ mountPoint: '/in', hostDir: workDir }]
      );
      if (listRes.exitCode !== 0) {
        issues.push(
          `Archive inspection failed: ${`${listRes.stderr}\n${listRes.stdout}`.trim().slice(-220) || 'corrupted archive'}`
        );
      } else {
        const parsed = parseSevenZipSltOutput(listRes.stdout);
        for (const entry of parsed) {
          entryCount++;
          if (entry.isSymlink) {
            issues.push(`Symbolic link entry flagged: "${entry.path}"`);
          }
          try {
            validateArchiveEntryPath(entry.path, '/tmp/verify_dest', limits.maxNestingDepth);
          } catch (err) {
            issues.push((err as Error).message);
          }
          if (!entry.isDirectory) {
            try {
              checkDecompressionBomb(
                Math.max(entry.compressedSize, archiveFileSize),
                entry.size,
                totalBytes,
                entryCount,
                limits
              );
            } catch (err) {
              issues.push((err as Error).message);
            }
            totalBytes += entry.size;
          }
        }
      }

      const testRes = await runSevenZip(
        ['t', `-p${options.password || '__zm_no_password__'}`, `/in/${archiveName}`],
        [{ mountPoint: '/in', hostDir: workDir }]
      );
      if (testRes.exitCode !== 0) {
        issues.push(
          `CRC/integrity test failed (exit ${testRes.exitCode}): ${`${testRes.stderr}\n${testRes.stdout}`.trim().slice(-220)}`
        );
      }

      return {
        ok: issues.length === 0,
        format: format === '7z' ? '7Z' : format === 'bz2' ? 'BZIP2' : 'XZ',
        entryCount: Math.max(entryCount, format === '7z' ? 0 : 1),
        totalBytes,
        issues,
      };
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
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

  if (format === 'tar.bz2' || format === 'tar.xz') {
    try {
      const layer = await decompressSingleLayerWithSevenZip(
        archiveFullPath,
        archiveFileSize,
        limits,
        options.signal
      );
      try {
        let tarPath = layer.decompressedFilePath;
        if (!tarPath.toLowerCase().endsWith('.tar')) {
          const renamed = `${tarPath}.tar`;
          await fsp.rename(tarPath, renamed);
          tarPath = renamed;
        }
        const inner = await testArchiveIntegrity(tarPath, options);
        return {
          ...inner,
          format: format === 'tar.bz2' ? 'TAR.BZ2' : 'TAR.XZ',
        };
      } finally {
        await fsp.rm(layer.workDir, { recursive: true, force: true }).catch(() => {});
      }
    } catch (err) {
      return {
        ok: false,
        format: format === 'tar.bz2' ? 'TAR.BZ2' : 'TAR.XZ',
        entryCount: 0,
        totalBytes: 0,
        issues: [(err as Error).message],
      };
    }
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
    issues: [
      'Format is not supported for integrity verification (supported: ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, XZ; RAR/RAR5 is unsupported).',
    ],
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
