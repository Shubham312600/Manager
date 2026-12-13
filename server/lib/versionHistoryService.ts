import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { INTERNAL_ROOT, STORAGE_BASE, normalizeRelPath } from './storageService';
import { assertRealPathWithinRoot, resolveSafeSubpath } from './security';

const VERSIONS_ROOT = path.join(STORAGE_BASE, 'file_versions');
const VERSIONS_INDEX_FILE = path.join(VERSIONS_ROOT, 'index.json');
const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024; // 25 MB per version snapshot
const MAX_VERSIONS_PER_FILE = 15;

export interface FileVersionEntry {
  id: string;
  relPath: string;
  fileName: string;
  createdAt: number;
  size: number;
  sha256: string;
  note: string;
  blobName: string;
}

interface VersionsIndex {
  versions: FileVersionEntry[];
}

async function ensureVersionsStore(): Promise<void> {
  await fsp.mkdir(VERSIONS_ROOT, { recursive: true });
}

async function readVersionsIndex(): Promise<VersionsIndex> {
  await ensureVersionsStore();
  try {
    const raw = await fsp.readFile(VERSIONS_INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<VersionsIndex>;
    if (Array.isArray(parsed.versions)) {
      return { versions: parsed.versions };
    }
  } catch {
    // fresh index
  }
  return { versions: [] };
}

async function writeVersionsIndex(index: VersionsIndex): Promise<void> {
  await ensureVersionsStore();
  const tmp = `${VERSIONS_INDEX_FILE}.tmp-${crypto.randomUUID()}`;
  await fsp.writeFile(tmp, JSON.stringify(index, null, 2), 'utf8');
  await fsp.rename(tmp, VERSIONS_INDEX_FILE);
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function createFileVersionSnapshot(
  relPath: string,
  note = 'Manual snapshot'
): Promise<{ version: FileVersionEntry; deduplicated: boolean }> {
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) {
    throw new Error('Specify a local file path to snapshot.');
  }
  const fullPath = resolveSafeSubpath(INTERNAL_ROOT, cleanRel);
  const realPath = await assertRealPathWithinRoot(INTERNAL_ROOT, fullPath);
  const st = await fsp.stat(realPath);
  if (!st.isFile()) {
    throw new Error('Version snapshots are supported for regular files only.');
  }
  if (st.size > MAX_SNAPSHOT_BYTES) {
    throw new Error('File exceeds the 25 MB per-version snapshot cap.');
  }

  const data = await fsp.readFile(realPath);
  const sha256 = sha256Buffer(data);
  const index = await readVersionsIndex();

  const existingForFile = index.versions
    .filter((v) => v.relPath === cleanRel)
    .sort((a, b) => b.createdAt - a.createdAt);

  if (existingForFile.length > 0 && existingForFile[0].sha256 === sha256) {
    return { version: existingForFile[0], deduplicated: true };
  }

  const id = `ver_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const blobName = `${id}.blob`;
  await ensureVersionsStore();
  await fsp.writeFile(path.join(VERSIONS_ROOT, blobName), data);

  const entry: FileVersionEntry = {
    id,
    relPath: cleanRel,
    fileName: path.basename(cleanRel),
    createdAt: Date.now(),
    size: data.byteLength,
    sha256,
    note: (note || 'Manual snapshot').trim().slice(0, 120),
    blobName,
  };

  index.versions.unshift(entry);

  // Enforce retention cap per file (oldest pruned cleanly)
  const forFile = index.versions
    .filter((v) => v.relPath === cleanRel)
    .sort((a, b) => b.createdAt - a.createdAt);
  if (forFile.length > MAX_VERSIONS_PER_FILE) {
    const toRemove = new Set(forFile.slice(MAX_VERSIONS_PER_FILE).map((v) => v.id));
    for (const old of forFile.slice(MAX_VERSIONS_PER_FILE)) {
      await fsp.unlink(path.join(VERSIONS_ROOT, old.blobName)).catch(() => {});
    }
    index.versions = index.versions.filter((v) => !toRemove.has(v.id));
  }

  await writeVersionsIndex(index);
  return { version: entry, deduplicated: false };
}

export async function listFileVersions(relPath?: string): Promise<{
  versions: FileVersionEntry[];
  totalBytes: number;
  scopeNote: string;
}> {
  const index = await readVersionsIndex();
  const cleanRel = relPath ? normalizeRelPath(relPath) : '';
  const filtered = cleanRel
    ? index.versions.filter((v) => v.relPath === cleanRel)
    : index.versions;
  const sorted = [...filtered].sort((a, b) => b.createdAt - a.createdAt);
  const totalBytes = sorted.reduce((acc, v) => acc + v.size, 0);
  return {
    versions: sorted,
    totalBytes,
    scopeNote:
      'App-managed local storage version history only (up to 15 snapshots per file, 25 MB/file cap). External cloud providers manage their own revision policies.',
  };
}

export async function restoreFileVersion(
  versionId: string,
  options?: { restoreAsCopy?: boolean }
): Promise<{
  restoredPath: string;
  size: number;
  preRestoreSnapshotId: string | null;
}> {
  if (!versionId || !/^ver_[a-zA-Z0-9_-]+$/.test(versionId)) {
    throw new Error('Invalid version ID.');
  }
  const index = await readVersionsIndex();
  const entry = index.versions.find((v) => v.id === versionId);
  if (!entry) {
    throw new Error('Requested file version snapshot was not found.');
  }

  const blobPath = resolveSafeSubpath(VERSIONS_ROOT, entry.blobName);
  const blobData = await fsp.readFile(blobPath);

  let targetRel = entry.relPath;
  let preRestoreSnapshotId: string | null = null;

  if (options?.restoreAsCopy) {
    const ext = path.extname(entry.relPath);
    const stem = ext ? entry.relPath.slice(0, -ext.length) : entry.relPath;
    targetRel = `${stem}_restored_${Date.now()}${ext}`;
  } else {
    // Non-destructive safety: snapshot the current file before overwriting it
    const existingTarget = resolveSafeSubpath(INTERNAL_ROOT, entry.relPath);
    const exists = await fsp
      .stat(existingTarget)
      .then((s) => s.isFile())
      .catch(() => false);
    if (exists) {
      const pre = await createFileVersionSnapshot(entry.relPath, 'Auto-snapshot before restore');
      preRestoreSnapshotId = pre.version.id;
    }
  }

  const destFull = resolveSafeSubpath(INTERNAL_ROOT, targetRel);
  await fsp.mkdir(path.dirname(destFull), { recursive: true });
  await assertRealPathWithinRoot(INTERNAL_ROOT, path.dirname(destFull));

  const tmpDest = `${destFull}.zrestore-${crypto.randomUUID()}`;
  await fsp.writeFile(tmpDest, blobData);
  await fsp.rename(tmpDest, destFull);

  return {
    restoredPath: targetRel,
    size: blobData.byteLength,
    preRestoreSnapshotId,
  };
}

export async function deleteFileVersion(versionId: string): Promise<{ ok: boolean; remaining: number }> {
  if (!versionId || !/^ver_[a-zA-Z0-9_-]+$/.test(versionId)) {
    throw new Error('Invalid version ID.');
  }
  const index = await readVersionsIndex();
  const target = index.versions.find((v) => v.id === versionId);
  if (!target) {
    throw new Error('Version snapshot not found.');
  }
  await fsp.unlink(resolveSafeSubpath(VERSIONS_ROOT, target.blobName)).catch(() => {});
  index.versions = index.versions.filter((v) => v.id !== versionId);
  await writeVersionsIndex(index);
  return { ok: true, remaining: index.versions.length };
}
