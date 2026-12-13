import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import * as tar from 'tar';
import type { ArchiveEntry } from '../../src/types/fileManager';
import {
  checkDecompressionBomb,
  DEFAULT_ARCHIVE_LIMITS,
  validateArchiveEntryPath,
  validateSingleName,
} from './security';

export type SupportedArchiveFormat = 'zip' | 'tar' | 'tar.gz';

export function detectArchiveFormat(filename: string): SupportedArchiveFormat | 'unsupported' {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.zip')) return 'zip';
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
  if (lower.endsWith('.tar')) return 'tar';
  return 'unsupported';
}

export async function listArchiveEntries(archiveFullPath: string): Promise<{
  format: string;
  entries: ArchiveEntry[];
  totalUncompressedBytes: number;
  supportsModification: boolean;
}> {
  const format = detectArchiveFormat(archiveFullPath);
  if (format === 'zip') {
    const buffer = await fsp.readFile(archiveFullPath);
    const zip = await JSZip.loadAsync(buffer);
    const entries: ArchiveEntry[] = [];
    let totalUncompressedBytes = 0;

    zip.forEach((relPath, file) => {
      const cleaned = relPath.replace(/\/$/, '');
      if (!cleaned) return;
      const internalData = (file as unknown as { _data?: { uncompressedSize?: number; compressedSize?: number } })._data;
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

    return {
      format: format === 'tar.gz' ? 'TAR.GZ' : 'TAR',
      entries,
      totalUncompressedBytes,
      supportsModification: false,
    };
  }

  throw new Error(
    `Archive format for "${path.basename(archiveFullPath)}" is not natively supported by this server runtime (ZIP, TAR, and TAR.GZ are supported). 7z/RAR require native codec binaries.`
  );
}

async function addDirectoryToZip(zip: JSZip, diskDir: string, zipPrefix: string): Promise<void> {
  const entries = await fsp.readdir(diskDir, { withFileTypes: true });
  if (entries.length === 0) {
    zip.folder(zipPrefix);
    return;
  }
  for (const entry of entries) {
    const full = path.join(diskDir, entry.name);
    const rel = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await addDirectoryToZip(zip, full, rel);
    } else if (entry.isFile()) {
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
  const tempPath = `${destArchiveFullPath}.tmp_${Date.now()}`;

  try {
    if (format === 'zip') {
      const zip = new JSZip();
      for (const src of sourceFullPaths) {
        const stat = await fsp.stat(src);
        const base = path.basename(src);
        if (stat.isDirectory()) {
          await addDirectoryToZip(zip, src, base);
        } else {
          const data = await fsp.readFile(src);
          zip.file(base, data);
        }
      }
      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
      await fsp.writeFile(tempPath, buffer);
      await fsp.rename(tempPath, destArchiveFullPath);
      const entryCount = Object.keys(zip.files).length;
      return { sizeBytes: buffer.length, entryCount };
    }

    if (format === 'tar' || format === 'tar.gz') {
      // Compute true common ancestor directory across all sources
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
          filter: (entryPath) => {
            const full = path.resolve(commonDir, entryPath);
            return full !== resolvedDest && full !== path.resolve(tempPath);
          },
        },
        relFiles
      );
      await fsp.rename(tempPath, destArchiveFullPath);
      const stat = await fsp.stat(destArchiveFullPath);
      return { sizeBytes: stat.size, entryCount: relFiles.length };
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
  const ext = path.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(dir, `${stem} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not find a non-conflicting filename for "${base}".`);
}

export async function extractArchive(
  archiveFullPath: string,
  destDir: string,
  selectedEntryPaths?: string[],
  conflictPolicy: 'rename' | 'skip' | 'overwrite' | 'fail' = 'rename'
): Promise<{ extractedCount: number; extractedBytes: number; skippedCount: number }> {
  const format = detectArchiveFormat(archiveFullPath);
  await fsp.mkdir(destDir, { recursive: true });

  const selectedSet =
    selectedEntryPaths && selectedEntryPaths.length > 0
      ? new Set(selectedEntryPaths.map((p) => p.replace(/\/$/, '')))
      : null;

  if (format === 'zip') {
    const buffer = await fsp.readFile(archiveFullPath);
    const zip = await JSZip.loadAsync(buffer);
    let extractedCount = 0;
    let skippedCount = 0;
    let totalExtractedBytes = 0;

    const entries = Object.entries(zip.files);
    for (const [entryName, file] of entries) {
      const rawName =
        (file as unknown as { unsafeOriginalName?: string }).unsafeOriginalName || entryName;
      const normalized = rawName.replace(/\/$/, '');
      if (!normalized) continue;

      if (selectedSet) {
        const cleanSel = entryName.replace(/\/$/, '');
        const matches =
          selectedSet.has(cleanSel) ||
          Array.from(selectedSet).some((sel) => cleanSel.startsWith(`${sel}/`));
        if (!matches) continue;
      }

      // Strict ZIP Slip & traversal validation against raw archive header name
      const targetFullPath = validateArchiveEntryPath(normalized, destDir);

      if (file.dir) {
        await fsp.mkdir(targetFullPath, { recursive: true });
        continue;
      }

      let finalTarget = targetFullPath;
      if (fs.existsSync(targetFullPath)) {
        if (conflictPolicy === 'skip') {
          skippedCount++;
          continue;
        }
        if (conflictPolicy === 'fail') {
          throw new Error(`Destination file already exists: "${normalized}".`);
        }
        if (conflictPolicy === 'rename') {
          finalTarget = resolveNonOverwritingPath(targetFullPath);
        }
      }

      const content = await file.async('nodebuffer');
      const internalData = (file as unknown as { _data?: { compressedSize?: number } })._data;
      const compressedBytes = internalData?.compressedSize ?? 0;

      checkDecompressionBomb(
        compressedBytes,
        content.length,
        totalExtractedBytes,
        extractedCount + 1,
        DEFAULT_ARCHIVE_LIMITS
      );

      await fsp.mkdir(path.dirname(finalTarget), { recursive: true });
      await fsp.writeFile(finalTarget, content);
      totalExtractedBytes += content.length;
      extractedCount++;
    }

    return { extractedCount, extractedBytes: totalExtractedBytes, skippedCount };
  }

  if (format === 'tar' || format === 'tar.gz') {
    // Pre-scan entries for path traversal and symlink attacks before extracting
    let entryCount = 0;
    let totalBytes = 0;
    let skippedCount = 0;
    const matchesSelection = (entryPath: string) => {
      if (!selectedSet) return true;
      const norm = entryPath.replace(/\/$/, '');
      return (
        selectedSet.has(norm) ||
        Array.from(selectedSet).some((sel) => norm.startsWith(`${sel}/`))
      );
    };

    await tar.t({
      file: archiveFullPath,
      onReadEntry: (entry) => {
        if (entry.type === 'SymbolicLink' || entry.type === 'Link') {
          throw new Error(`Unsafe archive entry rejected (symbolic/hard link): "${entry.path}"`);
        }
        const cleaned = entry.path.replace(/\/$/, '');
        if (!cleaned) return;
        validateArchiveEntryPath(cleaned, destDir);
        if (!matchesSelection(cleaned)) return;
        entryCount++;
        totalBytes += entry.size ?? 0;
        checkDecompressionBomb(0, entry.size ?? 0, totalBytes, entryCount, DEFAULT_ARCHIVE_LIMITS);
      },
    });

    // Extract to an isolated staging directory first so we never silently overwrite destination files
    const stageDir = path.join(destDir, `.zm_tar_stage_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    await fsp.mkdir(stageDir, { recursive: true });
    let extractedCount = 0;
    let extractedBytes = 0;

    try {
      await tar.x({
        file: archiveFullPath,
        cwd: stageDir,
        preservePaths: false,
        filter: selectedSet ? (entryPath) => matchesSelection(entryPath) : undefined,
      });

      const moveStaged = async (curStage: string, relPrefix: string) => {
        const items = await fsp.readdir(curStage, { withFileTypes: true });
        for (const it of items) {
          const src = path.join(curStage, it.name);
          const rel = relPrefix ? `${relPrefix}/${it.name}` : it.name;
          const dst = validateArchiveEntryPath(rel, destDir);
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
              if (conflictPolicy === 'fail') {
                throw new Error(`Destination file already exists: "${rel}".`);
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
    } finally {
      await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  throw new Error('Unsupported archive format for extraction.');
}

export async function testArchiveIntegrity(archiveFullPath: string): Promise<{
  ok: boolean;
  format: string;
  entryCount: number;
  totalBytes: number;
  issues: string[];
}> {
  const format = detectArchiveFormat(archiveFullPath);
  const issues: string[] = [];
  let entryCount = 0;
  let totalBytes = 0;

  if (format === 'zip') {
    const buffer = await fsp.readFile(archiveFullPath);
    const zip = await JSZip.loadAsync(buffer);
    for (const [entryName, file] of Object.entries(zip.files)) {
      const rawName =
        (file as unknown as { unsafeOriginalName?: string }).unsafeOriginalName || entryName;
      const cleaned = rawName.replace(/\/$/, '');
      if (!cleaned) continue;
      try {
        validateArchiveEntryPath(cleaned, '/tmp/verify_dest');
      } catch (err) {
        issues.push((err as Error).message);
      }
      if (!file.dir) {
        const content = await file.async('nodebuffer');
        totalBytes += content.length;
      }
      entryCount++;
    }
    return { ok: issues.length === 0, format: 'ZIP', entryCount, totalBytes, issues };
  }

  if (format === 'tar' || format === 'tar.gz') {
    await tar.t({
      file: archiveFullPath,
      onReadEntry: (entry) => {
        if (entry.type === 'SymbolicLink' || entry.type === 'Link') {
          issues.push(`Link entry flagged: ${entry.path}`);
        }
        try {
          const cleaned = entry.path.replace(/\/$/, '');
          if (cleaned) validateArchiveEntryPath(cleaned, '/tmp/verify_dest');
        } catch (err) {
          issues.push((err as Error).message);
        }
        entryCount++;
        totalBytes += entry.size ?? 0;
      },
    });
    return {
      ok: issues.length === 0,
      format: format === 'tar.gz' ? 'TAR.GZ' : 'TAR',
      entryCount,
      totalBytes,
      issues,
    };
  }

  return {
    ok: false,
    format: 'UNSUPPORTED',
    entryCount: 0,
    totalBytes: 0,
    issues: ['Format is not supported for integrity verification.'],
  };
}

export async function modifyZipEntry(
  archiveFullPath: string,
  action: 'rename' | 'remove',
  entryPath: string,
  newName?: string
): Promise<void> {
  if (detectArchiveFormat(archiveFullPath) !== 'zip') {
    throw new Error('In-place archive modification is supported for ZIP archives only.');
  }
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
    const content = await target.async('nodebuffer');
    zip.remove(entryPath);
    zip.file(nextPath, content);
  }

  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const tempPath = `${archiveFullPath}.tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    await fsp.writeFile(tempPath, out);
    await fsp.rename(tempPath, archiveFullPath);
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      await fsp.unlink(tempPath).catch(() => {});
    }
    throw err;
  }
}
