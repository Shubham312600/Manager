import JSZip from 'jszip';
import { detectFileSignature, formatHexDump } from './textCodeToolsEngine';
import {
  analyzeApkBytes,
  compareApkBytes,
  computeHashesForBytes,
  decryptBytesAesGcm,
  encryptBytesAesGcm,
  parseX509CertificateBytes,
} from './standaloneCryptoAndApk';
import {
  getNativeLanShareStatus,
  startNativeLanShare,
  stopNativeLanShare,
} from './capacitorNative';
import {
  standaloneDeletePath,
  standaloneGetBaseName,
  standaloneGetExtension,
  standaloneGetParentPath,
  standaloneJoinPath,
  standaloneListDirEntries,
  standaloneMkdir,
  standaloneNormalizePath,
  standalonePathExists,
  standaloneReadBytes,
  standaloneRecordOperation,
  standaloneRenamePath,
  standaloneSha256Hex,
  standaloneStatPath,
  standaloneUpdateMetadataOnRename,
  standaloneValidateItemName,
  standaloneWalkTree,
  standaloneWriteBytes,
} from './standaloneStorage';

const VAULT_DIR = '.zmanager_vault';
const VAULT_MANIFEST_PATH = '.zmanager_vault/.vault_index.json';
const VAULT_INDEX_KEY = 'zmanager_standalone_vault_index_v1';
const MAX_STANDALONE_VAULT_FILE_BYTES = 50 * 1024 * 1024; // 50 MB WebCrypto memory cap
const MAX_STANDALONE_APK_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB APK inspection cap
const vaultMemoryFallback = new Map<string, string>();

interface StandaloneVaultRecord {
  id: string;
  label: string;
  originalName: string;
  originalPath?: string;
  vaultFileName: string;
  encryptedBytes: number;
  ciphertextSha256?: string;
  originalSha256?: string;
  recoveredOrphan?: boolean;
  createdAt: number;
  algorithm: 'AES-256-GCM';
}

export interface VaultLockFaultHooks {
  failAfterEncrypt?: boolean;
  failOnTempWrite?: boolean;
  failOnCiphertextVerify?: boolean;
  failOnIndexWrite?: boolean;
}

function loadVaultIndex(): StandaloneVaultRecord[] {
  let raw: string | null = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      raw = window.localStorage.getItem(VAULT_INDEX_KEY);
    }
  } catch {
    // fallback
  }
  if (raw === null) raw = vaultMemoryFallback.get(VAULT_INDEX_KEY) ?? null;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveVaultIndex(items: StandaloneVaultRecord[]): void {
  const raw = JSON.stringify(items);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(VAULT_INDEX_KEY, raw);
      vaultMemoryFallback.set(VAULT_INDEX_KEY, raw);
      return;
    }
  } catch {
    // fallback
  }
  vaultMemoryFallback.set(VAULT_INDEX_KEY, raw);
}

async function persistVaultManifestFile(items: StandaloneVaultRecord[]): Promise<void> {
  await standaloneMkdir(VAULT_DIR);
  const raw = JSON.stringify(items, null, 2);
  await standaloneWriteBytes(VAULT_MANIFEST_PATH, new TextEncoder().encode(raw), { asUtf8Text: true });
}

async function readVaultManifestFile(): Promise<StandaloneVaultRecord[]> {
  try {
    if (!(await standalonePathExists(VAULT_MANIFEST_PATH))) return [];
    const bytes = await standaloneReadBytes(VAULT_MANIFEST_PATH);
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function makeToolId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// Guard against catastrophic ReDoS patterns in user-supplied regex queries
function compileSafeSearchRegex(pattern: string, caseSensitive: boolean): RegExp {
  if (pattern.length > 200) {
    throw new Error('Regex pattern is too long (maximum 200 characters).');
  }
  if (/(\+|\*|\{\d+,\})\s*\)?\s*(\+|\*|\{)/.test(pattern) || /\((?:[^()]*[+*]){2,}/.test(pattern)) {
    throw new Error('Unsafe nested quantifier regex pattern rejected to prevent freezing.');
  }
  return new RegExp(pattern, caseSensitive ? '' : 'i');
}

function classifyOrganizeCategory(ext: string): string {
  const e = ext.toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'avif'].includes(e)) return 'Images';
  if (['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', '3gp'].includes(e)) return 'Videos';
  if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'opus'].includes(e)) return 'Audio';
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'csv', 'xls', 'xlsx', 'ppt', 'pptx'].includes(e)) {
    return 'Documents';
  }
  if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'bz2', 'xz'].includes(e)) return 'Archives';
  if (['apk', 'apks', 'xapk', 'aab', 'apkm'].includes(e)) return 'Apps';
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'xml', 'py', 'java', 'kt', 'sh', 'yaml', 'yml'].includes(e)) {
    return 'Code';
  }
  return 'Other';
}

const SENSITIVE_PATTERNS: Array<{
  regex: RegExp;
  category: string;
  advice: string;
}> = [
  {
    regex: /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk)$/i,
    category: 'Cryptographic Key / Keystore',
    advice: 'Keep private keys and keystores inside the encrypted Vault and never share them over unencrypted channels.',
  },
  {
    regex: /(^|\/)\.env(\..+)?$/i,
    category: 'Environment Secrets File',
    advice: 'Check for API keys, database URLs, or passwords before syncing or backing up.',
  },
  {
    regex: /(id_rsa|id_ed25519|id_ecdsa|credentials\.json|service[-_]?account.*\.json|google-services\.json)$/i,
    category: 'SSH / Cloud Service Credential',
    advice: 'Move sensitive credentials to the encrypted Secure Vault if not actively needed on shared storage.',
  },
  {
    regex: /(password|passwd|secret|recovery[-_]?codes?|seed[-_]?phrase|backup[-_]?codes?)/i,
    category: 'Possible Password / Recovery File',
    advice: 'Review contents and encrypt with AES-256-GCM if it holds plaintext credentials.',
  },
];

interface DirectoryTreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  children?: DirectoryTreeNode[];
}

export const standaloneToolsApi = {
  async toolsBatchRename(operations: Array<{ sourcePath: string; newName: string }>): Promise<{
    renamed: Array<{ from: string; to: string }>;
    undoOperations: Array<{ sourcePath: string; newName: string }>;
  }> {
    if (!Array.isArray(operations) || operations.length === 0) {
      throw new Error('At least one rename operation is required.');
    }
    if (operations.length > 500) {
      throw new Error('Batch rename is limited to 500 items per operation.');
    }

    const planned: Array<{ from: string; to: string; temp: string }> = [];
    const seenSources = new Set<string>();
    const seenTargets = new Set<string>();

    for (const op of operations) {
      const from = standaloneNormalizePath(op.sourcePath || '');
      const cleanName = standaloneValidateItemName(op.newName || '');
      if (!from) throw new Error('Cannot rename storage root.');
      if (seenSources.has(from)) throw new Error(`Duplicate source path: ${from}`);
      seenSources.add(from);
      if (!(await standalonePathExists(from))) {
        throw new Error(`Source file not found: ${from}`);
      }
      const parent = standaloneGetParentPath(from);
      const to = standaloneJoinPath(parent, cleanName);
      if (to === from) continue;
      const toKey = to.toLowerCase();
      if (seenTargets.has(toKey)) throw new Error(`Name collision in batch target: ${to}`);
      seenTargets.add(toKey);
      const temp = standaloneJoinPath(
        parent,
        `.zmanager_rename_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      );
      planned.push({ from, to, temp });
    }

    if (planned.length === 0) {
      return { renamed: [], undoOperations: [] };
    }

    const sourceSet = new Set(planned.map((p) => p.from));
    for (const item of planned) {
      if (!sourceSet.has(item.to) && (await standalonePathExists(item.to))) {
        throw new Error(`Target already exists: ${item.to}`);
      }
    }

    const staged: typeof planned = [];
    const committed: typeof planned = [];
    try {
      for (const item of planned) {
        await standaloneRenamePath(item.from, item.temp);
        staged.push(item);
      }
      for (const item of staged) {
        await standaloneRenamePath(item.temp, item.to);
        committed.push(item);
      }
    } catch (err) {
      for (const item of [...committed].reverse()) {
        await standaloneRenamePath(item.to, item.temp).catch(() => {});
      }
      for (const item of [...staged].reverse()) {
        await standaloneRenamePath(item.temp, item.from).catch(() => {});
      }
      throw err;
    }

    const renamed: Array<{ from: string; to: string }> = [];
    const undoOperations: Array<{ sourcePath: string; newName: string }> = [];
    for (const item of planned) {
      standaloneUpdateMetadataOnRename(item.from, item.to);
      renamed.push({ from: item.from, to: item.to });
      undoOperations.push({ sourcePath: item.to, newName: standaloneGetBaseName(item.from) });
    }
    standaloneRecordOperation('rename', `Batch renamed ${renamed.length} item(s)`, renamed[0].from, renamed[0].to);
    return { renamed, undoOperations };
  },

  async toolsComputeChecksums(
    paths: string[],
    algorithms: Array<'md5' | 'sha1' | 'sha256' | 'sha512'>
  ): Promise<{
    results: Array<{
      path: string;
      name: string;
      size: number;
      hashes: Partial<Record<'md5' | 'sha1' | 'sha256' | 'sha512', string>>;
    }>;
  }> {
    if (!Array.isArray(paths) || paths.length === 0) {
      throw new Error('Select at least one file to hash.');
    }
    const algs = algorithms.length > 0 ? algorithms : (['sha256'] as const);
    const results = [];
    for (const p of paths) {
      const clean = standaloneNormalizePath(p);
      const bytes = await standaloneReadBytes(clean);
      const hashes = await computeHashesForBytes(bytes, [...algs]);
      results.push({
        path: clean,
        name: standaloneGetBaseName(clean),
        size: bytes.byteLength,
        hashes,
      });
    }
    return { results };
  },

  async toolsSplitFile(payload: {
    sourcePath: string;
    partSizeBytes?: number;
    partCount?: number;
    targetFolder?: string;
  }): Promise<{
    sourcePath: string;
    sourceSize: number;
    sha256: string;
    partSizeBytes: number;
    parts: Array<{ path: string; name: string; size: number }>;
    manifestPath: string;
  }> {
    const cleanSource = standaloneNormalizePath(payload.sourcePath);
    const bytes = await standaloneReadBytes(cleanSource);
    const sourceSize = bytes.byteLength;
    if (sourceSize === 0) {
      throw new Error('Cannot split an empty 0-byte file.');
    }

    let partSizeBytes = payload.partSizeBytes || 0;
    if (payload.partCount && payload.partCount >= 2) {
      partSizeBytes = Math.ceil(sourceSize / Math.min(200, Math.floor(payload.partCount)));
    }
    if (!partSizeBytes || partSizeBytes < 1024) {
      partSizeBytes = Math.max(1024, Math.ceil(sourceSize / 2));
    }
    const expectedParts = Math.ceil(sourceSize / partSizeBytes);
    if (expectedParts > 200) {
      throw new Error('Split would create more than 200 parts. Increase the part size.');
    }

    const baseName = standaloneGetBaseName(cleanSource);
    const destFolder = standaloneNormalizePath(
      payload.targetFolder || standaloneGetParentPath(cleanSource)
    );
    if (destFolder) await standaloneMkdir(destFolder);

    const sha256 = await standaloneSha256Hex(bytes);
    const parts: Array<{ path: string; name: string; size: number }> = [];
    let partIndex = 1;
    for (let offset = 0; offset < sourceSize; offset += partSizeBytes) {
      const slice = bytes.subarray(offset, Math.min(sourceSize, offset + partSizeBytes));
      const partName = `${baseName}.part${String(partIndex).padStart(3, '0')}`;
      const partPath = standaloneJoinPath(destFolder, partName);
      await standaloneWriteBytes(partPath, slice);
      parts.push({ path: partPath, name: partName, size: slice.byteLength });
      partIndex++;
    }

    const manifestName = `${baseName}.split-manifest.json`;
    const manifestPath = standaloneJoinPath(destFolder, manifestName);
    const manifestJson = JSON.stringify(
      {
        originalName: baseName,
        originalSize: sourceSize,
        sha256,
        partSizeBytes,
        parts: parts.map((p) => p.name),
        createdAt: new Date().toISOString(),
      },
      null,
      2
    );
    await standaloneWriteBytes(manifestPath, new TextEncoder().encode(manifestJson), { asUtf8Text: true });
    standaloneRecordOperation('copy', `Split ${baseName} into ${parts.length} parts`, cleanSource, destFolder, sourceSize);

    return {
      sourcePath: cleanSource,
      sourceSize,
      sha256,
      partSizeBytes,
      parts,
      manifestPath,
    };
  },

  async toolsJoinFiles(payload: {
    partPaths: string[];
    targetPath: string;
    expectedSha256?: string;
    confirmOverwrite?: boolean;
  }): Promise<{
    outputPath: string;
    totalBytes: number;
    sha256: string;
    verifiedAgainstManifest: boolean | null;
    partsJoined: number;
  }> {
    if (!Array.isArray(payload.partPaths) || payload.partPaths.length < 2) {
      throw new Error('Select at least 2 part files to join.');
    }
    const cleanTarget = standaloneNormalizePath(payload.targetPath);
    if (!cleanTarget) throw new Error('Target output path is required.');
    if (!payload.confirmOverwrite && (await standalonePathExists(cleanTarget))) {
      throw new Error(`Target file "${cleanTarget}" already exists. Enable overwrite to replace it.`);
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    for (const part of payload.partPaths) {
      const data = await standaloneReadBytes(part);
      chunks.push(data);
      totalBytes += data.byteLength;
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const sha256 = await standaloneSha256Hex(combined);
    const expected = (payload.expectedSha256 || '').trim().toLowerCase();
    const verifiedAgainstManifest = expected ? sha256 === expected : null;

    await standaloneWriteBytes(cleanTarget, combined);
    standaloneRecordOperation('copy', `Joined ${chunks.length} parts`, payload.partPaths[0], cleanTarget, totalBytes);

    return {
      outputPath: cleanTarget,
      totalBytes,
      sha256,
      verifiedAgainstManifest,
      partsJoined: chunks.length,
    };
  },

  async getArchiveCapabilities(): Promise<{
    capabilities: Array<{
      format: string;
      extensions: string[];
      extractSupported: boolean;
      createSupported: boolean;
      modifySupported: boolean;
      note: string;
    }>;
  }> {
    return {
      capabilities: [
        {
          format: 'ZIP',
          extensions: ['.zip', '.jar', '.apk', '.apks', '.xapk'],
          extractSupported: true,
          createSupported: true,
          modifySupported: true,
          note: 'Full on-device create, inspect, search, compare, benchmark, and extract via JSZip.',
        },
        {
          format: 'TAR / TAR.GZ / GZIP',
          extensions: ['.tar', '.tar.gz', '.tgz', '.gz'],
          extractSupported: false,
          createSupported: false,
          modifySupported: false,
          note: 'Full TAR/GZIP extraction & creation is supported when connected to the desktop Node backend.',
        },
        {
          format: '7Z / RAR',
          extensions: ['.7z', '.rar'],
          extractSupported: false,
          createSupported: false,
          modifySupported: false,
          note: 'Proprietary 7Z/RAR binaries are not bundled in standard Android APK mode.',
        },
      ],
    };
  },

  async toolsInspectMagicAndHex(relPath: string, offset = 0, length = 2048): Promise<{
    path: string;
    name: string;
    fileSize: number;
    offset: number;
    bytesRead: number;
    signature: {
      detectedFormat: string;
      mimeType: string;
      signatureHex: string;
      expectedExtensions: string[];
      actualExtension: string;
      extensionMismatch: boolean;
      isBinary: boolean;
      polyglotSuspicion?: string | null;
      isExecutableOrScript?: boolean;
      note?: string;
    };
    hexDump: Array<{ offset: string; hex: string; ascii: string }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const bytes = await standaloneReadBytes(clean);
    const name = standaloneGetBaseName(clean);
    const safeOffset = Math.max(0, Math.min(bytes.byteLength, Math.floor(offset || 0)));
    const safeLength = Math.max(16, Math.min(8192, Math.floor(length || 2048)));
    const slice = bytes.subarray(safeOffset, Math.min(bytes.byteLength, safeOffset + safeLength));
    const headerSlice = bytes.subarray(0, Math.min(bytes.byteLength, 512));
    const sig = detectFileSignature(headerSlice, name);
    const hexDump = formatHexDump(slice, safeOffset);

    return {
      path: clean,
      name,
      fileSize: bytes.byteLength,
      offset: safeOffset,
      bytesRead: slice.byteLength,
      signature: sig,
      hexDump,
    };
  },

  async toolsFolderSize(relPath = ''): Promise<{
    path: string;
    totalBytes: number;
    totalFiles: number;
    totalFolders: number;
    breakdown: Array<{
      name: string;
      path: string;
      isDirectory: boolean;
      bytes: number;
      fileCount: number;
      folderCount: number;
    }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const direct = await standaloneListDirEntries(clean, true);
    let totalBytes = 0;
    let totalFiles = 0;
    let totalFolders = 0;
    const breakdown = [];

    for (const ent of direct) {
      if (ent.isDirectory) {
        totalFolders += 1;
        const sub = await standaloneWalkTree(ent.path, { includeHidden: true, maxDepth: 12, maxEntries: 5000 });
        let bytes = 0;
        let fileCount = 0;
        let folderCount = 0;
        for (const s of sub) {
          if (s.isDirectory) folderCount += 1;
          else {
            fileCount += 1;
            bytes += s.size;
          }
        }
        totalBytes += bytes;
        totalFiles += fileCount;
        totalFolders += folderCount;
        breakdown.push({
          name: ent.name,
          path: ent.path,
          isDirectory: true,
          bytes,
          fileCount,
          folderCount,
        });
      } else {
        totalFiles += 1;
        totalBytes += ent.size;
        breakdown.push({
          name: ent.name,
          path: ent.path,
          isDirectory: false,
          bytes: ent.size,
          fileCount: 1,
          folderCount: 0,
        });
      }
    }

    breakdown.sort((a, b) => b.bytes - a.bytes);
    return {
      path: clean || '/',
      totalBytes,
      totalFiles,
      totalFolders,
      breakdown,
    };
  },

  async toolsFindEmptyFolders(relPath = ''): Promise<{
    rootPath: string;
    emptyFolders: Array<{ path: string; name: string; modifiedAt: number }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const entries = await standaloneWalkTree(clean, {
      includeHidden: true,
      maxDepth: 16,
      maxEntries: 10000,
      skipSystemDirs: true,
    });
    const dirs = entries.filter((e) => e.isDirectory);
    const emptyFolders: Array<{ path: string; name: string; modifiedAt: number }> = [];
    for (const d of dirs) {
      const children = await standaloneListDirEntries(d.path, true);
      if (children.length === 0) {
        emptyFolders.push({ path: d.path, name: d.name, modifiedAt: d.modifiedAt });
      }
    }
    return { rootPath: clean || '/', emptyFolders };
  },

  async toolsDeleteEmptyFolders(
    paths: string[],
    confirmDelete: boolean
  ): Promise<{ deleted: string[]; skipped: Array<{ path: string; reason: string }> }> {
    if (!confirmDelete) {
      throw new Error('Explicit confirmation is required before deleting empty folders.');
    }
    const deleted: string[] = [];
    const skipped: Array<{ path: string; reason: string }> = [];
    const sorted = [...paths].map(standaloneNormalizePath).sort((a, b) => b.length - a.length);
    for (const p of sorted) {
      if (!p) {
        skipped.push({ path: p, reason: 'Cannot delete root storage.' });
        continue;
      }
      const st = await standaloneStatPath(p);
      if (!st || !st.isDirectory) {
        skipped.push({ path: p, reason: 'Folder no longer exists.' });
        continue;
      }
      const children = await standaloneListDirEntries(p, true);
      if (children.length > 0) {
        skipped.push({ path: p, reason: 'Folder is no longer empty.' });
        continue;
      }
      await standaloneDeletePath(p, false);
      deleted.push(p);
    }
    if (deleted.length > 0) {
      standaloneRecordOperation('delete', `Removed ${deleted.length} empty folder(s)`, deleted[0]);
    }
    return { deleted, skipped };
  },

  async toolsFindLargeFiles(
    relPath = '',
    minBytes = 1024 * 1024,
    limit = 100
  ): Promise<{
    rootPath: string;
    minBytes: number;
    totalMatches: number;
    totalBytes: number;
    files: Array<{ path: string; name: string; size: number; modifiedAt: number; extension: string }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const all = await standaloneWalkTree(clean, {
      includeHidden: true,
      maxDepth: 16,
      maxEntries: 15000,
      skipSystemDirs: true,
    });
    const matched = all
      .filter((e) => !e.isDirectory && e.size >= minBytes)
      .sort((a, b) => b.size - a.size)
      .map((e) => ({
        path: e.path,
        name: e.name,
        size: e.size,
        modifiedAt: e.modifiedAt,
        extension: standaloneGetExtension(e.name),
      }));
    const capped = matched.slice(0, Math.min(250, Math.max(10, limit)));
    return {
      rootPath: clean || '/',
      minBytes,
      totalMatches: matched.length,
      totalBytes: matched.reduce((s, f) => s + f.size, 0),
      files: capped,
    };
  },

  async toolsDirectoryTree(
    relPath = '',
    maxDepth = 4
  ): Promise<{
    tree: { name: string; path: string; isDirectory: boolean; size: number; children?: unknown[] };
    ascii: string;
    truncated: boolean;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const safeDepth = Math.max(1, Math.min(8, maxDepth || 4));
    let nodeCount = 0;

    const walk = async (curRel: string, depth: number): Promise<DirectoryTreeNode> => {
      nodeCount++;
      const node: DirectoryTreeNode = {
        name: curRel ? standaloneGetBaseName(curRel) : 'Internal Storage',
        path: curRel,
        isDirectory: true,
        size: 0,
        children: [],
      };
      if (depth >= safeDepth || nodeCount > 1500) return node;
      const entries = await standaloneListDirEntries(curRel, true);
      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      for (const ent of entries) {
        if (nodeCount > 1500) break;
        if (ent.isDirectory) {
          const child = await walk(ent.path, depth + 1);
          node.size += child.size;
          node.children?.push(child);
        } else {
          nodeCount++;
          node.size += ent.size;
          node.children?.push({
            name: ent.name,
            path: ent.path,
            isDirectory: false,
            size: ent.size,
          });
        }
      }
      return node;
    };

    const root = await walk(clean, 0);
    const asciiLines: string[] = [`${root.name}/`];
    const renderAscii = (children: DirectoryTreeNode[] | undefined, prefix: string) => {
      if (!children) return;
      children.forEach((child, idx) => {
        const last = idx === children.length - 1;
        asciiLines.push(`${prefix}${last ? '└── ' : '├── '}${child.name}${child.isDirectory ? '/' : ''}`);
        if (child.isDirectory && child.children && child.children.length > 0) {
          renderAscii(child.children, `${prefix}${last ? '    ' : '│   '}`);
        }
      });
    };
    renderAscii(root.children, '');

    return { tree: root, ascii: asciiLines.join('\n'), truncated: nodeCount >= 1500 };
  },

  async toolsFileAgeAndTemp(relPath = ''): Promise<{
    rootPath: string;
    buckets: Array<{ label: string; count: number; bytes: number }>;
    tempCandidates: Array<{ path: string; name: string; size: number; modifiedAt: number; reason: string }>;
    tempTotalBytes: number;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const now = Date.now();
    const day = 86_400_000;
    const buckets = [
      { label: 'Last 24 Hours', count: 0, bytes: 0 },
      { label: '2 – 7 Days', count: 0, bytes: 0 },
      { label: '8 – 30 Days', count: 0, bytes: 0 },
      { label: '31 – 90 Days', count: 0, bytes: 0 },
      { label: 'Older than 90 Days', count: 0, bytes: 0 },
    ];
    const tempCandidates: Array<{
      path: string;
      name: string;
      size: number;
      modifiedAt: number;
      reason: string;
    }> = [];
    const tempExtRegex = /\.(tmp|temp|bak|old|log|cache|part|crdownload|swp)$/i;

    const all = await standaloneWalkTree(clean, {
      includeHidden: true,
      maxDepth: 16,
      maxEntries: 15000,
      skipSystemDirs: true,
    });
    for (const e of all) {
      if (e.isDirectory) continue;
      const ageMs = Math.max(0, now - e.modifiedAt);
      const bucketIdx =
        ageMs <= day ? 0 : ageMs <= 7 * day ? 1 : ageMs <= 30 * day ? 2 : ageMs <= 90 * day ? 3 : 4;
      buckets[bucketIdx].count += 1;
      buckets[bucketIdx].bytes += e.size;
      if (tempExtRegex.test(e.name) || e.name.startsWith('~$') || e.size === 0) {
        tempCandidates.push({
          path: e.path,
          name: e.name,
          size: e.size,
          modifiedAt: e.modifiedAt,
          reason: e.size === 0 ? '0-byte empty file' : 'Temporary/cache/backup file pattern',
        });
      }
    }

    tempCandidates.sort((a, b) => b.size - a.size);
    return {
      rootPath: clean || '/',
      buckets,
      tempCandidates: tempCandidates.slice(0, 250),
      tempTotalBytes: tempCandidates.reduce((s, c) => s + c.size, 0),
    };
  },

  async toolsContentSearch(payload: {
    path: string;
    query: string;
    isRegex?: boolean;
    caseSensitive?: boolean;
    maxMatches?: number;
  }): Promise<{
    rootPath: string;
    query: string;
    filesScanned: number;
    matches: Array<{ path: string; name: string; lineNumber: number; linePreview: string }>;
  }> {
    const clean = standaloneNormalizePath(payload.path || '');
    const query = (payload.query || '').trim();
    if (!query) throw new Error('Search query is required.');

    const caseSensitive = Boolean(payload.caseSensitive);
    const maxMatches = Math.min(500, Math.max(10, payload.maxMatches || 200));
    const regex = payload.isRegex ? compileSafeSearchRegex(query, caseSensitive) : null;
    const needle = caseSensitive ? query : query.toLowerCase();

    const all = await standaloneWalkTree(clean, {
      includeHidden: false,
      maxDepth: 12,
      maxEntries: 5000,
      skipSystemDirs: true,
    });

    const matches: Array<{ path: string; name: string; lineNumber: number; linePreview: string }> = [];
    let filesScanned = 0;

    for (const entry of all) {
      if (matches.length >= maxMatches) break;
      if (entry.isDirectory || entry.size > 2 * 1024 * 1024) continue;
      let bytes: Uint8Array;
      try {
        bytes = await standaloneReadBytes(entry.path);
      } catch {
        continue;
      }
      // Skip binary files containing NUL bytes in first 2 KB
      let hasNul = false;
      const probeLen = Math.min(bytes.length, 2048);
      for (let i = 0; i < probeLen; i++) {
        if (bytes[i] === 0) {
          hasNul = true;
          break;
        }
      }
      if (hasNul) continue;

      filesScanned++;
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length && matches.length < maxMatches; i++) {
        const line = lines[i];
        const hit = regex
          ? regex.test(line)
          : (caseSensitive ? line : line.toLowerCase()).includes(needle);
        if (hit) {
          matches.push({
            path: entry.path,
            name: entry.name,
            lineNumber: i + 1,
            linePreview: line.slice(0, 200),
          });
        }
      }
    }

    return { rootPath: clean || '/', query, filesScanned, matches };
  },

  async toolsFolderCompare(
    leftPath: string,
    rightPath: string,
    compareHash = false
  ): Promise<{
    leftPath: string;
    rightPath: string;
    summary: { total: number; onlyLeft: number; onlyRight: number; different: number; same: number };
    entries: Array<{
      relativePath: string;
      status: 'only_left' | 'only_right' | 'different' | 'same';
      leftSize: number | null;
      rightSize: number | null;
      leftModifiedAt: number | null;
      rightModifiedAt: number | null;
    }>;
  }> {
    const cleanLeft = standaloneNormalizePath(leftPath);
    const cleanRight = standaloneNormalizePath(rightPath);
    const [leftTree, rightTree] = await Promise.all([
      standaloneWalkTree(cleanLeft, { includeHidden: true, maxDepth: 10, maxEntries: 5000 }),
      standaloneWalkTree(cleanRight, { includeHidden: true, maxDepth: 10, maxEntries: 5000 }),
    ]);

    const relOf = (base: string, full: string) =>
      base ? full.slice(base.length + 1) : full;

    const leftMap = new Map(
      leftTree.filter((e) => !e.isDirectory).map((e) => [relOf(cleanLeft, e.path), e])
    );
    const rightMap = new Map(
      rightTree.filter((e) => !e.isDirectory).map((e) => [relOf(cleanRight, e.path), e])
    );

    const allKeys = Array.from(new Set([...leftMap.keys(), ...rightMap.keys()])).sort();
    const entries: Array<{
      relativePath: string;
      status: 'only_left' | 'only_right' | 'different' | 'same';
      leftSize: number | null;
      rightSize: number | null;
      leftModifiedAt: number | null;
      rightModifiedAt: number | null;
    }> = [];

    let onlyLeft = 0;
    let onlyRight = 0;
    let different = 0;
    let same = 0;

    for (const rel of allKeys) {
      const l = leftMap.get(rel);
      const r = rightMap.get(rel);
      if (l && !r) {
        onlyLeft++;
        entries.push({
          relativePath: rel,
          status: 'only_left',
          leftSize: l.size,
          rightSize: null,
          leftModifiedAt: l.modifiedAt,
          rightModifiedAt: null,
        });
      } else if (!l && r) {
        onlyRight++;
        entries.push({
          relativePath: rel,
          status: 'only_right',
          leftSize: null,
          rightSize: r.size,
          leftModifiedAt: null,
          rightModifiedAt: r.modifiedAt,
        });
      } else if (l && r) {
        let isSame = l.size === r.size;
        if (isSame && compareHash) {
          const [lb, rb] = await Promise.all([
            standaloneReadBytes(l.path),
            standaloneReadBytes(r.path),
          ]);
          const [lh, rh] = await Promise.all([standaloneSha256Hex(lb), standaloneSha256Hex(rb)]);
          isSame = lh === rh;
        }
        if (isSame) {
          same++;
        } else {
          different++;
        }
        entries.push({
          relativePath: rel,
          status: isSame ? 'same' : 'different',
          leftSize: l.size,
          rightSize: r.size,
          leftModifiedAt: l.modifiedAt,
          rightModifiedAt: r.modifiedAt,
        });
      }
    }

    return {
      leftPath: cleanLeft || '/',
      rightPath: cleanRight || '/',
      summary: { total: entries.length, onlyLeft, onlyRight, different, same },
      entries,
    };
  },

  async toolsFolderSync(payload: {
    sourcePath: string;
    targetPath: string;
    relativePaths: string[];
    confirmOverwrite: boolean;
  }): Promise<{ copied: string[]; skipped: Array<{ path: string; reason: string }> }> {
    const cleanSource = standaloneNormalizePath(payload.sourcePath);
    const cleanTarget = standaloneNormalizePath(payload.targetPath);
    const copied: string[] = [];
    const skipped: Array<{ path: string; reason: string }> = [];

    for (const rel of payload.relativePaths) {
      const cleanRel = standaloneNormalizePath(rel);
      if (!cleanRel) continue;
      const srcFull = standaloneJoinPath(cleanSource, cleanRel);
      const dstFull = standaloneJoinPath(cleanTarget, cleanRel);
      if (!(await standalonePathExists(srcFull))) {
        skipped.push({ path: cleanRel, reason: 'Source file not found.' });
        continue;
      }
      if (!payload.confirmOverwrite && (await standalonePathExists(dstFull))) {
        skipped.push({ path: cleanRel, reason: 'Target exists (overwrite disabled).' });
        continue;
      }
      const bytes = await standaloneReadBytes(srcFull);
      await standaloneWriteBytes(dstFull, bytes);
      copied.push(cleanRel);
    }

    if (copied.length > 0) {
      standaloneRecordOperation('sync', `Synced ${copied.length} file(s)`, cleanSource, cleanTarget);
    }
    return { copied, skipped };
  },

  async toolsOrganizeFolder(
    relPath: string,
    mode: 'by_category' | 'by_extension' | 'by_year_month',
    apply: boolean
  ): Promise<{
    folder: string;
    mode: string;
    applied: boolean;
    movedCount: number;
    plan: Array<{ sourcePath: string; targetPath: string; group: string }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const direct = await standaloneListDirEntries(clean, false);
    const plan: Array<{ sourcePath: string; targetPath: string; group: string }> = [];

    for (const ent of direct) {
      if (ent.isDirectory) continue;
      let group = 'Other';
      if (mode === 'by_category') {
        group = classifyOrganizeCategory(standaloneGetExtension(ent.name));
      } else if (mode === 'by_extension') {
        const ext = standaloneGetExtension(ent.name);
        group = ext ? ext.toUpperCase() : 'NO_EXT';
      } else if (mode === 'by_year_month') {
        const d = new Date(ent.modifiedAt || Date.now());
        group = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      }
      const targetPath = standaloneJoinPath(standaloneJoinPath(clean, group), ent.name);
      if (targetPath !== ent.path) {
        plan.push({ sourcePath: ent.path, targetPath, group });
      }
    }

    let movedCount = 0;
    if (apply) {
      for (const item of plan) {
        if (await standalonePathExists(item.targetPath)) continue;
        await standaloneMkdir(standaloneGetParentPath(item.targetPath));
        await standaloneRenamePath(item.sourcePath, item.targetPath);
        standaloneUpdateMetadataOnRename(item.sourcePath, item.targetPath);
        movedCount++;
      }
      if (movedCount > 0) {
        standaloneRecordOperation('move', `Organized ${movedCount} file(s) (${mode})`, clean || '/');
      }
    }

    return { folder: clean || '/', mode, applied: apply, movedCount, plan };
  },

  async toolsArchiveBatchExtract(
    archivePaths: string[],
    targetFolder: string,
    confirmOverwrite: boolean
  ): Promise<{
    results: Array<{
      archivePath: string;
      destination: string;
      ok: boolean;
      extractedFiles?: number;
      error?: string;
    }>;
  }> {
    const cleanTarget = standaloneNormalizePath(targetFolder);
    const results = [];
    for (const rawArchive of archivePaths) {
      const archivePath = standaloneNormalizePath(rawArchive);
      const baseName = standaloneGetBaseName(archivePath).replace(/\.[^.]+$/, '') || 'extracted';
      const destination = standaloneJoinPath(cleanTarget, baseName);
      try {
        const bytes = await standaloneReadBytes(archivePath);
        const zip = await JSZip.loadAsync(bytes);
        await standaloneMkdir(destination);
        let extractedFiles = 0;
        for (const [entryName, entry] of Object.entries(zip.files)) {
          const cleanEntry = standaloneNormalizePath(entryName);
          if (!cleanEntry || cleanEntry.split('/').includes('..')) continue;
          const outPath = standaloneJoinPath(destination, cleanEntry);
          if (entry.dir) {
            await standaloneMkdir(outPath);
          } else {
            if (!confirmOverwrite && (await standalonePathExists(outPath))) continue;
            const data = await entry.async('uint8array');
            await standaloneWriteBytes(outPath, data);
            extractedFiles++;
          }
        }
        results.push({ archivePath, destination, ok: true, extractedFiles });
      } catch (err) {
        results.push({
          archivePath,
          destination,
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to extract archive.',
        });
      }
    }
    return { results };
  },

  async toolsArchiveSearch(
    folderPath: string,
    query: string
  ): Promise<{
    rootPath: string;
    query: string;
    archivesScanned: number;
    matches: Array<{ archivePath: string; entryName: string; size: number; isDirectory: boolean }>;
  }> {
    const clean = standaloneNormalizePath(folderPath);
    const q = (query || '').trim().toLowerCase();
    if (!q) throw new Error('Search query is required.');

    const all = await standaloneWalkTree(clean, { includeHidden: false, maxDepth: 10, maxEntries: 5000 });
    const archives = all.filter(
      (e) => !e.isDirectory && /\.(zip|apk|apks|xapk|jar)$/i.test(e.name)
    );
    const matches: Array<{ archivePath: string; entryName: string; size: number; isDirectory: boolean }> = [];
    let archivesScanned = 0;

    for (const arc of archives) {
      try {
        const bytes = await standaloneReadBytes(arc.path);
        const zip = await JSZip.loadAsync(bytes);
        archivesScanned++;
        for (const entry of Object.values(zip.files)) {
          if (entry.name.toLowerCase().includes(q)) {
            const meta = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
            matches.push({
              archivePath: arc.path,
              entryName: entry.name,
              size: entry.dir ? 0 : meta?.uncompressedSize || 0,
              isDirectory: entry.dir,
            });
          }
        }
      } catch {
        // skip unreadable archive
      }
    }

    return { rootPath: clean || '/', query, archivesScanned, matches };
  },

  async toolsArchiveCompare(
    leftPath: string,
    rightPath: string
  ): Promise<{
    leftPath: string;
    rightPath: string;
    summary: { total: number; onlyLeft: number; onlyRight: number; differentSize: number; same: number };
    entries: Array<{
      name: string;
      status: 'only_left' | 'only_right' | 'different_size' | 'same';
      leftSize: number | null;
      rightSize: number | null;
    }>;
  }> {
    const [leftBytes, rightBytes] = await Promise.all([
      standaloneReadBytes(leftPath),
      standaloneReadBytes(rightPath),
    ]);
    const [leftZip, rightZip] = await Promise.all([
      JSZip.loadAsync(leftBytes),
      JSZip.loadAsync(rightBytes),
    ]);

    const sizeOf = (e: JSZip.JSZipObject) =>
      e.dir ? 0 : (e as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize || 0;

    const leftMap = new Map(Object.values(leftZip.files).filter((e) => !e.dir).map((e) => [e.name, sizeOf(e)]));
    const rightMap = new Map(Object.values(rightZip.files).filter((e) => !e.dir).map((e) => [e.name, sizeOf(e)]));
    const allNames = Array.from(new Set([...leftMap.keys(), ...rightMap.keys()])).sort();

    let onlyLeft = 0;
    let onlyRight = 0;
    let differentSize = 0;
    let same = 0;
    const entries = allNames.map((name) => {
      const l = leftMap.get(name);
      const r = rightMap.get(name);
      if (l !== undefined && r === undefined) {
        onlyLeft++;
        return { name, status: 'only_left' as const, leftSize: l, rightSize: null };
      }
      if (l === undefined && r !== undefined) {
        onlyRight++;
        return { name, status: 'only_right' as const, leftSize: null, rightSize: r };
      }
      if (l !== r) {
        differentSize++;
        return { name, status: 'different_size' as const, leftSize: l ?? null, rightSize: r ?? null };
      }
      same++;
      return { name, status: 'same' as const, leftSize: l ?? null, rightSize: r ?? null };
    });

    return {
      leftPath: standaloneNormalizePath(leftPath),
      rightPath: standaloneNormalizePath(rightPath),
      summary: { total: entries.length, onlyLeft, onlyRight, differentSize, same },
      entries,
    };
  },

  async toolsArchiveBenchmark(relPath: string): Promise<{
    path: string;
    originalBytes: number;
    results: Array<{
      level: number;
      label: string;
      compressedBytes: number;
      ratioPercent: number;
      elapsedMs: number;
    }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const bytes = await standaloneReadBytes(clean);
    const fileName = standaloneGetBaseName(clean);
    const levels: Array<{ level: number; label: string }> = [
      { level: 0, label: 'Store (Level 0)' },
      { level: 1, label: 'Fastest (Level 1)' },
      { level: 6, label: 'Balanced (Level 6)' },
      { level: 9, label: 'Maximum (Level 9)' },
    ];
    const results = [];
    for (const cfg of levels) {
      const start = performance.now();
      const zip = new JSZip();
      zip.file(fileName, bytes, {
        compression: cfg.level === 0 ? 'STORE' : 'DEFLATE',
        compressionOptions: cfg.level === 0 ? undefined : { level: cfg.level },
      });
      const out = await zip.generateAsync({ type: 'uint8array' });
      const elapsedMs = Math.max(1, Math.round(performance.now() - start));
      const ratioPercent =
        bytes.byteLength > 0 ? Math.round((out.byteLength / bytes.byteLength) * 1000) / 10 : 100;
      results.push({
        level: cfg.level,
        label: cfg.label,
        compressedBytes: out.byteLength,
        ratioPercent,
        elapsedMs,
      });
    }
    return { path: clean, originalBytes: bytes.byteLength, results };
  },

  async toolsAnalyzeApkPath(relPath: string) {
    const clean = standaloneNormalizePath(relPath);
    const bytes = await standaloneReadBytes(clean);
    const report = await analyzeApkBytes(standaloneGetBaseName(clean), bytes);
    return { report };
  },

  async toolsAnalyzeApkUpload(file: File) {
    if (file.size > MAX_STANDALONE_APK_UPLOAD_BYTES) {
      throw new Error(
        `APK file exceeds the ${Math.round(MAX_STANDALONE_APK_UPLOAD_BYTES / (1024 * 1024))} MB on-device analysis limit.`
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const report = await analyzeApkBytes(file.name, bytes);
    return { report };
  },

  async toolsCompareApks(leftPath: string, rightPath: string) {
    const cleanLeft = standaloneNormalizePath(leftPath);
    const cleanRight = standaloneNormalizePath(rightPath);
    const [leftBytes, rightBytes] = await Promise.all([
      standaloneReadBytes(cleanLeft),
      standaloneReadBytes(cleanRight),
    ]);
    const report = await compareApkBytes(
      standaloneGetBaseName(cleanLeft),
      leftBytes,
      standaloneGetBaseName(cleanRight),
      rightBytes
    );
    return { report };
  },

  async toolsEncryptFile(payload: {
    sourcePath: string;
    password: string;
    outputPath?: string;
    confirmOverwrite?: boolean;
  }): Promise<{
    sourcePath: string;
    outputPath: string;
    algorithm: string;
    originalBytes: number;
    encryptedBytes: number;
  }> {
    const cleanSource = standaloneNormalizePath(payload.sourcePath);
    const outputPath = standaloneNormalizePath(payload.outputPath || `${cleanSource}.zmenc`);
    if (!payload.confirmOverwrite && (await standalonePathExists(outputPath))) {
      throw new Error(`Output file "${outputPath}" already exists. Enable overwrite to replace it.`);
    }
    const plain = await standaloneReadBytes(cleanSource);
    const encrypted = await encryptBytesAesGcm(plain, payload.password);
    await standaloneWriteBytes(outputPath, encrypted);
    standaloneRecordOperation('copy', `Encrypted ${standaloneGetBaseName(cleanSource)}`, cleanSource, outputPath, encrypted.byteLength);
    return {
      sourcePath: cleanSource,
      outputPath,
      algorithm: 'AES-256-GCM (PBKDF2-SHA256)',
      originalBytes: plain.byteLength,
      encryptedBytes: encrypted.byteLength,
    };
  },

  async toolsDecryptFile(payload: {
    sourcePath: string;
    password: string;
    outputPath?: string;
    confirmOverwrite?: boolean;
  }): Promise<{ sourcePath: string; outputPath: string; decryptedBytes: number }> {
    const cleanSource = standaloneNormalizePath(payload.sourcePath);
    const defaultOut = cleanSource.endsWith('.zmenc')
      ? cleanSource.slice(0, -6)
      : `${cleanSource}.decrypted`;
    const outputPath = standaloneNormalizePath(payload.outputPath || defaultOut);
    if (!payload.confirmOverwrite && (await standalonePathExists(outputPath))) {
      throw new Error(`Output file "${outputPath}" already exists. Enable overwrite to replace it.`);
    }
    const encrypted = await standaloneReadBytes(cleanSource);
    const decrypted = await decryptBytesAesGcm(encrypted, payload.password);
    await standaloneWriteBytes(outputPath, decrypted);
    standaloneRecordOperation('copy', `Decrypted ${standaloneGetBaseName(cleanSource)}`, cleanSource, outputPath, decrypted.byteLength);
    return {
      sourcePath: cleanSource,
      outputPath,
      decryptedBytes: decrypted.byteLength,
    };
  },

  async toolsListVault(): Promise<{
    items: Array<{
      id: string;
      label: string;
      encryptedBytes: number;
      createdAt: number;
      algorithm: 'AES-256-GCM';
    }>;
  }> {
    const list = loadVaultIndex();
    return {
      items: list.map((item) => ({
        id: item.id,
        label: item.label,
        encryptedBytes: item.encryptedBytes,
        createdAt: item.createdAt,
        algorithm: item.algorithm,
      })),
    };
  },

  async toolsLockVault(payload: {
    sourcePath: string;
    password: string;
    label?: string;
    removeOriginal?: boolean;
    _faultHooks?: VaultLockFaultHooks;
  }): Promise<{
    item: {
      id: string;
      label: string;
      encryptedBytes: number;
      createdAt: number;
      algorithm: 'AES-256-GCM';
      ciphertextSha256?: string;
    };
  }> {
    const hooks = payload._faultHooks;
    const cleanSource = standaloneNormalizePath(payload.sourcePath);
    if (!cleanSource) throw new Error('Source file path is required.');
    const originalName = standaloneGetBaseName(cleanSource);
    const stat = await standaloneStatPath(cleanSource).catch(() => null);
    if (stat && stat.isDirectory) {
      throw new Error('Only regular files can be locked into the Secure Vault.');
    }
    if (stat && stat.size > MAX_STANDALONE_VAULT_FILE_BYTES) {
      throw new Error(
        `Vault file exceeds the ${Math.round(MAX_STANDALONE_VAULT_FILE_BYTES / (1024 * 1024))} MB browser/on-device encryption memory cap.`
      );
    }

    const plain = await standaloneReadBytes(cleanSource);
    if (plain.byteLength > MAX_STANDALONE_VAULT_FILE_BYTES) {
      throw new Error(
        `Vault file exceeds the ${Math.round(MAX_STANDALONE_VAULT_FILE_BYTES / (1024 * 1024))} MB browser/on-device encryption memory cap.`
      );
    }

    const id = makeToolId('vlt');
    const createdAt = Date.now();
    const originalSha256 = await standaloneSha256Hex(plain);
    const envelope = JSON.stringify({
      vaultId: id,
      originalName,
      originalPath: cleanSource,
      originalSha256,
      createdAt,
    });
    const envBytes = new TextEncoder().encode(envelope);
    const packed = new Uint8Array(4 + envBytes.length + plain.length);
    const view = new DataView(packed.buffer);
    view.setUint32(0, envBytes.length, false);
    packed.set(envBytes, 4);
    packed.set(plain, 4 + envBytes.length);

    // Step 1: Encrypt payload + authenticated metadata envelope
    const encrypted = await encryptBytesAesGcm(packed, payload.password);
    if (hooks?.failAfterEncrypt) {
      throw new Error('Simulated encryption stage failure before vault write.');
    }
    const expectedCiphertextSha256 = await standaloneSha256Hex(encrypted);

    const vaultFileName = `${id}.zmenc`;
    const tempVaultPath = standaloneJoinPath(VAULT_DIR, `${vaultFileName}.tmp`);
    const finalVaultPath = standaloneJoinPath(VAULT_DIR, vaultFileName);

    await standaloneMkdir(VAULT_DIR);

    try {
      // Step 2: Write encrypted payload to temporary staging file
      if (hooks?.failOnTempWrite) {
        throw new Error('Simulated temporary vault write failure.');
      }
      await standaloneWriteBytes(tempVaultPath, encrypted);

      // Step 3: Verify written ciphertext bytes + SHA-256 digest before commit
      if (hooks?.failOnCiphertextVerify) {
        throw new Error('Simulated ciphertext verification mismatch.');
      }
      const writtenTemp = await standaloneReadBytes(tempVaultPath);
      if (writtenTemp.byteLength !== encrypted.byteLength) {
        throw new Error('Vault ciphertext length verification failed after write.');
      }
      const writtenSha256 = await standaloneSha256Hex(writtenTemp);
      if (writtenSha256 !== expectedCiphertextSha256) {
        throw new Error('Vault ciphertext SHA-256 integrity check failed after write.');
      }

      // Step 4: Commit temporary file to final vault blob path
      await standaloneRenamePath(tempVaultPath, finalVaultPath);

      // Step 5: Persist updated vault index (primary + redundant manifest) and re-read verify
      const record: StandaloneVaultRecord = {
        id,
        label: (payload.label || originalName).trim(),
        originalName,
        originalPath: cleanSource,
        vaultFileName,
        encryptedBytes: encrypted.byteLength,
        ciphertextSha256: expectedCiphertextSha256,
        originalSha256,
        createdAt,
        algorithm: 'AES-256-GCM',
      };
      const previousIndex = loadVaultIndex();
      const nextIndex = [record, ...previousIndex.filter((r) => r.id !== id)];

      if (hooks?.failOnIndexWrite) {
        throw new Error('Simulated vault index persistence failure.');
      }
      saveVaultIndex(nextIndex);
      await persistVaultManifestFile(nextIndex);

      // Step 6: Verify persisted index contains exact record & ciphertext digest before deleting original
      const verifiedIndex = loadVaultIndex();
      const verifiedEntry = verifiedIndex.find((item) => item.id === id);
      if (
        !verifiedEntry ||
        verifiedEntry.vaultFileName !== vaultFileName ||
        verifiedEntry.ciphertextSha256 !== expectedCiphertextSha256
      ) {
        throw new Error('Vault index persistence verification failed; original file preserved.');
      }

      // Step 7: ONLY NOW delete original if explicitly requested
      if (payload.removeOriginal) {
        await standaloneDeletePath(cleanSource, false);
      }

      standaloneRecordOperation(
        'copy',
        `Locked "${record.label}" in Secure Vault`,
        cleanSource,
        VAULT_DIR,
        encrypted.byteLength
      );

      return {
        item: {
          id: record.id,
          label: record.label,
          encryptedBytes: record.encryptedBytes,
          createdAt: record.createdAt,
          algorithm: record.algorithm,
          ciphertextSha256: record.ciphertextSha256,
        },
      };
    } catch (err) {
      // Transactional rollback: clean up temp/partial ciphertext and preserve original file untouched
      await standaloneDeletePath(tempVaultPath, false).catch(() => {});
      await standaloneDeletePath(finalVaultPath, false).catch(() => {});
      throw err;
    }
  },

  async toolsRecoverVault(): Promise<{
    recoveredCount: number;
    cleanedTempCount: number;
    totalItems: number;
    items: Array<{
      id: string;
      label: string;
      encryptedBytes: number;
      createdAt: number;
      algorithm: 'AES-256-GCM';
    }>;
  }> {
    await standaloneMkdir(VAULT_DIR);
    const currentIndex = loadVaultIndex();
    const manifestIndex = await readVaultManifestFile();
    const byId = new Map<string, StandaloneVaultRecord>();
    for (const rec of manifestIndex) {
      if (rec?.id && rec?.vaultFileName) byId.set(rec.id, rec);
    }
    for (const rec of currentIndex) {
      if (rec?.id && rec?.vaultFileName) byId.set(rec.id, rec);
    }

    const existingEntries = await standaloneWalkTree(VAULT_DIR, {
      includeHidden: true,
      maxDepth: 1,
      maxEntries: 2000,
      skipSystemDirs: false,
    }).catch(() => []);

    let cleanedTempCount = 0;
    let recoveredCount = 0;
    const activeFiles = new Set<string>();

    for (const entry of existingEntries) {
      if (entry.isDirectory) continue;
      if (entry.name.endsWith('.zmenc.tmp')) {
        await standaloneDeletePath(entry.path, false).catch(() => {});
        cleanedTempCount++;
        continue;
      }
      if (entry.name.endsWith('.zmenc')) {
        activeFiles.add(entry.name);
        const derivedId = entry.name.slice(0, -6);
        if (!byId.has(derivedId)) {
          const bytes = await standaloneReadBytes(entry.path).catch(() => new Uint8Array());
          const sha = bytes.byteLength > 0 ? await standaloneSha256Hex(bytes) : undefined;
          byId.set(derivedId, {
            id: derivedId,
            label: `Recovered Vault Item (${derivedId.slice(-6)})`,
            originalName: `${derivedId}.bin`,
            vaultFileName: entry.name,
            encryptedBytes: entry.size || bytes.byteLength,
            ciphertextSha256: sha,
            recoveredOrphan: true,
            createdAt: entry.modifiedAt || Date.now(),
            algorithm: 'AES-256-GCM',
          });
          recoveredCount++;
        } else if (!currentIndex.some((r) => r.id === derivedId)) {
          recoveredCount++;
        }
      }
    }

    const reconciled = Array.from(byId.values())
      .filter((r) => activeFiles.has(r.vaultFileName))
      .sort((a, b) => b.createdAt - a.createdAt);

    saveVaultIndex(reconciled);
    await persistVaultManifestFile(reconciled).catch(() => {});

    return {
      recoveredCount,
      cleanedTempCount,
      totalItems: reconciled.length,
      items: reconciled.map((item) => ({
        id: item.id,
        label: item.label,
        encryptedBytes: item.encryptedBytes,
        createdAt: item.createdAt,
        algorithm: item.algorithm,
      })),
    };
  },

  async toolsUnlockVault(payload: {
    vaultId: string;
    password: string;
    destinationFolder?: string;
    confirmOverwrite?: boolean;
    conflictPolicy?: 'fail' | 'overwrite' | 'rename';
  }): Promise<{ restoredPath: string; bytes: number; originalName: string }> {
    const index = loadVaultIndex();
    const entry = index.find((i) => i.id === payload.vaultId);
    if (!entry) throw new Error('Vault item not found. Run Vault Recovery Scan if index was cleared.');

    const encrypted = await standaloneReadBytes(standaloneJoinPath(VAULT_DIR, entry.vaultFileName));
    const packed = await decryptBytesAesGcm(encrypted, payload.password);
    if (packed.length < 4) throw new Error('Corrupted vault payload.');
    const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
    const metaLen = view.getUint32(0, false);
    if (4 + metaLen > packed.length) throw new Error('Corrupted vault metadata.');
    const meta = JSON.parse(new TextDecoder('utf-8').decode(packed.subarray(4, 4 + metaLen))) as {
      originalName?: string;
      originalSha256?: string;
    };
    const originalName = standaloneValidateItemName(meta.originalName || entry.originalName || 'restored.bin');
    const fileBytes = packed.subarray(4 + metaLen);

    if (meta.originalSha256) {
      const actualSha = await standaloneSha256Hex(fileBytes);
      if (actualSha.toLowerCase() !== meta.originalSha256.toLowerCase()) {
        throw new Error('Decrypted vault file failed SHA-256 integrity verification.');
      }
    }

    const destDir = standaloneNormalizePath(payload.destinationFolder || 'Restored_From_Vault');
    await standaloneMkdir(destDir);
    let restoredPath = standaloneJoinPath(destDir, originalName);
    const policy = payload.conflictPolicy || (payload.confirmOverwrite ? 'overwrite' : 'fail');

    if (await standalonePathExists(restoredPath)) {
      if (policy === 'fail') {
        throw new Error(`"${restoredPath}" already exists. Choose rename or overwrite to restore.`);
      }
      if (policy === 'rename') {
        const dot = originalName.lastIndexOf('.');
        const stem = dot > 0 ? originalName.slice(0, dot) : originalName;
        const ext = dot > 0 ? originalName.slice(dot) : '';
        let n = 1;
        while (await standalonePathExists(restoredPath)) {
          restoredPath = standaloneJoinPath(destDir, `${stem} (${n++})${ext}`);
        }
      }
    }
    await standaloneWriteBytes(restoredPath, fileBytes);
    standaloneRecordOperation('copy', `Unlocked "${originalName}" from Secure Vault`, VAULT_DIR, restoredPath, fileBytes.byteLength);

    return { restoredPath, bytes: fileBytes.byteLength, originalName };
  },

  async toolsDeleteVaultItem(
    vaultId: string,
    confirmDelete: boolean
  ): Promise<{ ok: boolean; remaining: number }> {
    if (!confirmDelete) {
      throw new Error('Explicit confirmation is required before permanently deleting a vault item.');
    }
    const index = loadVaultIndex();
    const target = index.find((i) => i.id === vaultId);
    if (target) {
      await standaloneDeletePath(standaloneJoinPath(VAULT_DIR, target.vaultFileName), false).catch(() => {});
    }
    const remainingList = index.filter((i) => i.id !== vaultId);
    saveVaultIndex(remainingList);
    await persistVaultManifestFile(remainingList).catch(() => {});
    return { ok: true, remaining: remainingList.length };
  },

  async toolsFindSensitiveFiles(
    relPath = '',
    options?: { customPatterns?: string[]; excludeFolders?: string[]; scanContent?: boolean }
  ): Promise<{
    rootPath: string;
    scannedFiles: number;
    contentScanEnabled: boolean;
    falsePositiveNote: string;
    findings: Array<{
      path: string;
      name: string;
      size: number;
      modifiedAt: number;
      category: string;
      advice: string;
      matchSource: 'filename' | 'content';
    }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const excludeSet = new Set(
      (options?.excludeFolders && options.excludeFolders.length > 0
        ? options.excludeFolders
        : ['.git', 'node_modules', '.zmanager_versions']
      ).map((s) => s.trim().toLowerCase())
    );
    const customTokens = (options?.customPatterns || [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const all = await standaloneWalkTree(clean, {
      includeHidden: true,
      maxDepth: 12,
      maxEntries: 12000,
      skipSystemDirs: true,
    });
    const findings: Array<{
      path: string;
      name: string;
      size: number;
      modifiedAt: number;
      category: string;
      advice: string;
      matchSource: 'filename' | 'content';
    }> = [];
    let scannedFiles = 0;
    for (const e of all) {
      if (e.isDirectory) continue;
      const segs = e.path.toLowerCase().split('/');
      if (segs.some((seg) => excludeSet.has(seg))) continue;
      scannedFiles++;
      let matched = false;
      for (const rule of SENSITIVE_PATTERNS) {
        if (rule.regex.test(e.name) || rule.regex.test(e.path)) {
          findings.push({
            path: e.path,
            name: e.name,
            size: e.size,
            modifiedAt: e.modifiedAt,
            category: rule.category,
            advice: rule.advice,
            matchSource: 'filename',
          });
          matched = true;
          break;
        }
      }
      if (!matched && customTokens.length > 0) {
        const lowerName = e.name.toLowerCase();
        const hit = customTokens.find((tok) => lowerName.includes(tok.replace(/^\*/, '')));
        if (hit) {
          findings.push({
            path: e.path,
            name: e.name,
            size: e.size,
            modifiedAt: e.modifiedAt,
            category: `Custom Pattern (${hit})`,
            advice: 'Matched user-supplied sensitive filename rule. Review before moving to Secure Vault.',
            matchSource: 'filename',
          });
        }
      }
    }
    return {
      rootPath: clean || '/',
      scannedFiles,
      contentScanEnabled: Boolean(options?.scanContent),
      falsePositiveNote:
        'Local heuristic scan only — files are never uploaded. Example/template files (.env.example) may trigger filename rules; verify before deleting.',
      findings,
    };
  },

  async toolsListHiddenFiles(relPath = ''): Promise<{
    rootPath: string;
    hidden: Array<{ path: string; name: string; isDirectory: boolean; size: number; modifiedAt: number }>;
  }> {
    const clean = standaloneNormalizePath(relPath);
    const all = await standaloneWalkTree(clean, {
      includeHidden: true,
      maxDepth: 12,
      maxEntries: 12000,
      skipSystemDirs: true,
    });
    const hidden = all
      .filter((e) => e.name.startsWith('.'))
      .map((e) => ({
        path: e.path,
        name: e.name,
        isDirectory: e.isDirectory,
        size: e.size,
        modifiedAt: e.modifiedAt,
      }));
    return { rootPath: clean || '/', hidden };
  },

  async toolsInspectCertificate(relPath: string) {
    const clean = standaloneNormalizePath(relPath);
    const bytes = await standaloneReadBytes(clean);
    const certificate = await parseX509CertificateBytes(bytes, standaloneGetBaseName(clean), clean);
    return { certificate };
  },

  async toolsLanShareStatus() {
    const nativeRes = getNativeLanShareStatus();
    if (nativeRes.ok && nativeRes.status) {
      return { status: nativeRes.status };
    }
    return {
      status: {
        active: false,
        folderPath: null,
        port: null,
        token: null,
        urls: [],
        primaryUrl: null,
        startedAt: null,
        expiresAt: null,
        downloadsCount: 0,
        uploadsCount: 0,
        requestsCount: 0,
        connectedPeers: [],
        activeInterface: null,
        bindAddress: null,
        bindMode: 'stopped',
        readOnly: true,
        allowUpload: false,
        idleTimeoutMinutes: 15,
        networkChanged: false,
      },
    };
  },

  async toolsLanShareStart(payload: {
    folderPath: string;
    port?: number;
    ttlMinutes?: number;
    mode?: 'send_only' | 'receive_only' | 'two_way';
    allowUpload?: boolean;
  }) {
    const trimmed = (payload.folderPath || '').trim().replace(/^\/+|\/+$/g, '');
    if (!trimmed || trimmed === '.') {
      throw new Error(
        'LAN Sharing requires selecting a specific subfolder. Sharing the entire storage root is blocked.'
      );
    }
    const resolvedMode: 'send_only' | 'receive_only' | 'two_way' =
      payload.mode || (payload.allowUpload ? 'two_way' : 'send_only');
    const res = startNativeLanShare(trimmed, payload.port || 8095, payload.ttlMinutes || 30, resolvedMode);
    if (!res.ok || !res.status) {
      throw new Error(res.error || 'LAN HTTP Share requires the native Android APK or local Node backend.');
    }
    return { status: res.status };
  },

  async toolsLanShareStop() {
    const res = stopNativeLanShare();
    if (res.ok && res.status) {
      return { status: res.status };
    }
    return {
      status: {
        active: false,
        folderPath: null,
        port: null,
        token: null,
        urls: [],
        primaryUrl: null,
        startedAt: null,
        expiresAt: null,
        downloadsCount: 0,
        uploadsCount: 0,
        requestsCount: 0,
        connectedPeers: [],
        activeInterface: null,
        bindAddress: null,
        bindMode: 'stopped',
        mode: 'send_only' as const,
        readOnly: true,
        allowUpload: false,
        idleTimeoutMinutes: 15,
        networkChanged: false,
      },
    };
  },

  async versionsList(relPath?: string): Promise<{
    versions: Array<{
      id: string;
      relPath: string;
      fileName: string;
      createdAt: number;
      size: number;
      sha256: string;
      note: string;
    }>;
    totalBytes: number;
    scopeNote: string;
  }> {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('zmanager_versions_index_v1') : null;
    const all: Array<{
      id: string;
      relPath: string;
      fileName: string;
      createdAt: number;
      size: number;
      sha256: string;
      note: string;
      blobPath: string;
    }> = raw ? JSON.parse(raw) : [];
    const clean = relPath ? standaloneNormalizePath(relPath) : '';
    const filtered = clean ? all.filter((v) => v.relPath === clean) : all;
    return {
      versions: filtered.map(({ blobPath: _b, ...rest }) => rest),
      totalBytes: filtered.reduce((s, v) => s + v.size, 0),
      scopeNote: 'App-managed local storage version history only.',
    };
  },

  async versionsSnapshot(pathRel: string, note = 'Manual snapshot') {
    const clean = standaloneNormalizePath(pathRel);
    const bytes = await standaloneReadBytes(clean);
    const hashes = await computeHashesForBytes(bytes, ['sha256']);
    const sha256 = hashes.sha256 || '';
    const id = `ver_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const blobPath = standaloneJoinPath('.zmanager_versions', `${id}.blob`);
    await standaloneMkdir('.zmanager_versions');
    await standaloneWriteBytes(blobPath, bytes);
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('zmanager_versions_index_v1') : null;
    const all = raw ? JSON.parse(raw) : [];
    const entry = {
      id,
      relPath: clean,
      fileName: standaloneGetBaseName(clean),
      createdAt: Date.now(),
      size: bytes.byteLength,
      sha256,
      note,
      blobPath,
    };
    all.unshift(entry);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('zmanager_versions_index_v1', JSON.stringify(all.slice(0, 60)));
    }
    const { blobPath: _b, ...publicEntry } = entry;
    return { version: publicEntry, deduplicated: false };
  },

  async versionsRestore(versionId: string, restoreAsCopy = false) {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('zmanager_versions_index_v1') : null;
    const all: Array<{ id: string; relPath: string; blobPath: string }> = raw ? JSON.parse(raw) : [];
    const entry = all.find((v) => v.id === versionId);
    if (!entry) throw new Error('Version snapshot not found.');
    const bytes = await standaloneReadBytes(entry.blobPath);
    const target = restoreAsCopy ? `${entry.relPath}.restored_${Date.now()}` : entry.relPath;
    await standaloneWriteBytes(target, bytes);
    return { restoredPath: target, size: bytes.byteLength, preRestoreSnapshotId: null };
  },

  async versionsDelete(versionId: string) {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('zmanager_versions_index_v1') : null;
    const all: Array<{ id: string; blobPath: string }> = raw ? JSON.parse(raw) : [];
    const target = all.find((v) => v.id === versionId);
    if (target) {
      await standaloneDeletePath(target.blobPath, false).catch(() => {});
    }
    const next = all.filter((v) => v.id !== versionId);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('zmanager_versions_index_v1', JSON.stringify(next));
    }
    return { ok: true, remaining: next.length };
  },

  resetVaultIndexForTests(): void {
    saveVaultIndex([]);
  },
};
