/**
 * Server-side File Safety Check Service (Part 5).
 * Reads bounded file bytes and ZIP central-directory headers strictly locally
 * without executing or extracting untrusted files.
 */

import fsp from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { INTERNAL_ROOT, hashFileSha256, normalizeRelPath } from './storageService';
import { assertRealPathWithinRoot, resolveSafeSubpath } from './security';
import {
  analyzeFileSafetyBuffer,
  type ArchiveSafetyAuditSummary,
} from '../../src/lib/fileSafetyEngine';
import type { FileSafetyReport } from '../../src/types/fileManager';

const MAX_HEAD_READ_BYTES = 64 * 1024; // 64 KB bounded header read
const MAX_ARCHIVE_INSPECT_BYTES = 80 * 1024 * 1024; // 80 MB cap for ZIP central directory inspection
const NESTED_ARCHIVE_RE = /\.(zip|rar|7z|tar|gz|tgz|apk|xapk|apks|jar)$/i;

function isUnsafeArchiveEntryName(rawName: string): boolean {
  if (!rawName || rawName.includes('\0')) return true;
  if (rawName.startsWith('/') || rawName.startsWith('\\') || /^[a-zA-Z]:/.test(rawName)) {
    return true;
  }
  const segments = rawName.replace(/\\/g, '/').split('/');
  return segments.some((seg) => seg === '..');
}

async function auditZipStructureWithoutExtracting(
  fullPath: string,
  fileSize: number
): Promise<ArchiveSafetyAuditSummary> {
  if (fileSize > MAX_ARCHIVE_INSPECT_BYTES) {
    return {
      isArchive: true,
      entryCount: 0,
      totalCompressedBytes: fileSize,
      totalUncompressedBytes: 0,
      expansionRatio: 0,
      pathTraversalEntries: [],
      nestedArchiveEntries: [],
      parseError: `Archive exceeds ${Math.round(MAX_ARCHIVE_INSPECT_BYTES / (1024 * 1024))} MB static inspection cap.`,
    };
  }

  try {
    const buf = await fsp.readFile(fullPath);
    const zip = await JSZip.loadAsync(buf);
    const entries = Object.values(zip.files);
    const pathTraversalEntries: string[] = [];
    const nestedArchiveEntries: string[] = [];
    let totalCompressedBytes = 0;
    let totalUncompressedBytes = 0;

    for (const entry of entries) {
      if (isUnsafeArchiveEntryName(entry.name)) {
        if (pathTraversalEntries.length < 25) pathTraversalEntries.push(entry.name);
      }
      if (!entry.dir && NESTED_ARCHIVE_RE.test(entry.name)) {
        if (nestedArchiveEntries.length < 25) nestedArchiveEntries.push(entry.name);
      }
      const meta = (entry as unknown as {
        _data?: { compressedSize?: number; uncompressedSize?: number };
      })._data;
      totalCompressedBytes += Math.max(0, Number(meta?.compressedSize || 0));
      totalUncompressedBytes += Math.max(0, Number(meta?.uncompressedSize || 0));
    }

    const denom = Math.max(1, totalCompressedBytes || fileSize);
    const expansionRatio = totalUncompressedBytes / denom;

    return {
      isArchive: true,
      entryCount: entries.length,
      totalCompressedBytes,
      totalUncompressedBytes,
      expansionRatio,
      pathTraversalEntries,
      nestedArchiveEntries,
    };
  } catch (err) {
    return {
      isArchive: true,
      entryCount: 0,
      totalCompressedBytes: fileSize,
      totalUncompressedBytes: 0,
      expansionRatio: 0,
      pathTraversalEntries: [],
      nestedArchiveEntries: [],
      parseError: err instanceof Error ? err.message : 'Unable to parse ZIP central directory.',
    };
  }
}

export async function runFileSafetyCheck(relPath: string): Promise<FileSafetyReport> {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) {
    throw new Error('Select a regular file to run the File Safety Check.');
  }
  const fullPath = resolveSafeSubpath(INTERNAL_ROOT, normalized);
  await assertRealPathWithinRoot(INTERNAL_ROOT, fullPath);
  const stat = await fsp.lstat(fullPath);
  if (!stat.isFile()) {
    throw new Error('File Safety Check requires a regular file.');
  }

  const readLen = Math.min(stat.size, MAX_HEAD_READ_BYTES);
  const headBuf = Buffer.alloc(readLen);
  if (readLen > 0) {
    const fh = await fsp.open(fullPath, 'r');
    try {
      await fh.read(headBuf, 0, readLen, 0);
    } finally {
      await fh.close();
    }
  }

  const isZipMagic =
    headBuf.length >= 4 &&
    headBuf[0] === 0x50 &&
    headBuf[1] === 0x4b &&
    (headBuf[2] === 0x03 || headBuf[2] === 0x05 || headBuf[2] === 0x07);

  let archiveAudit: ArchiveSafetyAuditSummary | null = null;
  if (isZipMagic) {
    archiveAudit = await auditZipStructureWithoutExtracting(fullPath, stat.size);
  }

  const sha256 = await hashFileSha256(fullPath).catch(() => '');

  return analyzeFileSafetyBuffer({
    path: normalized,
    name: path.basename(fullPath),
    size: stat.size,
    headBytes: new Uint8Array(headBuf),
    sha256,
    archiveAudit,
  });
}
