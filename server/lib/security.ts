import path from 'node:path';

export interface ArchiveSecurityLimits {
  maxEntryCount: number;
  maxTotalUncompressedBytes: number;
  maxCompressionRatio: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveSecurityLimits = {
  maxEntryCount: 5000,
  maxTotalUncompressedBytes: 256 * 1024 * 1024, // 256 MB safeguard
  maxCompressionRatio: 100,
};

/**
 * Resolves a user-provided relative path safely within `rootDir`.
 * Rejects path traversal (`..`), null bytes, and root escapes.
 */
export function resolveSafeSubpath(rootDir: string, relPath: string): string {
  if (typeof relPath !== 'string' || relPath.includes('\0')) {
    throw new Error('Invalid path: null byte or non-string input rejected.');
  }

  const normalizedRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, normalizedRel);

  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Path traversal attempt blocked: destination escapes storage root.');
  }

  return resolvedTarget;
}

/**
 * Validates an archive entry path against ZIP Slip, absolute paths,
 * drive prefixes, null bytes, and traversal segments (Spec §10).
 */
export function validateArchiveEntryPath(entryName: string, destDir: string): string {
  if (!entryName || entryName.includes('\0')) {
    throw new Error(`Unsafe archive entry rejected: invalid name.`);
  }

  const normalized = entryName.replace(/\\/g, '/');

  // Reject absolute UNIX or Windows drive paths
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe archive entry rejected (absolute path): "${entryName}"`);
  }

  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new Error(`Unsafe archive entry rejected (path traversal): "${entryName}"`);
    }
  }

  const resolvedDest = path.resolve(destDir);
  const resolvedEntry = path.resolve(resolvedDest, segments.join('/'));
  const rel = path.relative(resolvedDest, resolvedEntry);

  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`ZIP Slip blocked: entry "${entryName}" escapes target directory.`);
  }

  return resolvedEntry;
}

/**
 * Guards against decompression bombs (Spec §10).
 */
export function checkDecompressionBomb(
  compressedBytes: number,
  entryUncompressedBytes: number,
  runningTotalBytes: number,
  entryCount: number,
  limits: ArchiveSecurityLimits = DEFAULT_ARCHIVE_LIMITS
): void {
  if (entryCount > limits.maxEntryCount) {
    throw new Error(
      `Archive entry limit exceeded (${entryCount} > ${limits.maxEntryCount}). Extraction aborted for safety.`
    );
  }
  if (runningTotalBytes + entryUncompressedBytes > limits.maxTotalUncompressedBytes) {
    throw new Error(
      `Decompression size safeguard triggered: expanded size exceeds ${Math.round(
        limits.maxTotalUncompressedBytes / (1024 * 1024)
      )} MB limit.`
    );
  }
  if (
    compressedBytes > 0 &&
    entryUncompressedBytes > 10 * 1024 * 1024 &&
    entryUncompressedBytes / compressedBytes > limits.maxCompressionRatio
  ) {
    throw new Error(
      `Potential decompression bomb detected (compression ratio > ${limits.maxCompressionRatio}x). Extraction aborted.`
    );
  }
}

/**
 * Validates a filename (single segment, no slashes or traversal).
 */
export function validateSingleName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new Error('Name cannot be empty or reserved ("." or "..").');
  }
  if (/[/\\:\0]/.test(trimmed)) {
    throw new Error('Name cannot contain slashes, colons, or null characters.');
  }
  return trimmed;
}

/**
 * Redacts credentials embedded in URLs or key-value log strings.
 */
export function redactSensitiveForLogs(input: string): string {
  return input
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:@/\s]+):([^@/\s]+)@/g, '$1$2:[REDACTED]@')
    .replace(/(password|token|secret|authorization|apikey)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
}
