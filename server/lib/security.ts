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
 * Validates outbound HTTP/HTTPS URLs (e.g. WebDAV) against SSRF attacks targeting
 * loopback, private RFC1918, link-local cloud metadata, and non-HTTP schemes.
 */
export function validateOutboundUrl(urlStr: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^fc00:|^fd[0-9a-f]{2}:|^fe80:/i.test(host)
  ) {
    throw new Error('Connections to loopback, link-local, or private internal network hosts are blocked for security.');
  }
  return parsed;
}

/**
 * Sanitizes a filename for Content-Disposition headers (prevents CRLF injection)
 * and builds an RFC 5987 UTF-8 header value.
 */
export function buildContentDisposition(disposition: 'inline' | 'attachment', filename: string): string {
  const cleaned = filename.replace(/[\r\n\0]/g, '_');
  const asciiFallback = cleaned.replace(/["\\]/g, '_').replace(/[^\x20-\x7E]/g, '_');
  const encodedUtf8 = encodeURIComponent(cleaned).replace(/'/g, '%27');
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

/**
 * Redacts credentials embedded in URLs, Bearer headers, .env keys, or absolute server paths.
 */
export function redactSensitiveForLogs(input: string): string {
  return input
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:@/\s]+):([^@/\s]+)@/g, '$1$2:[REDACTED]@')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /\b([A-Z0-9_]*(?:PASSWORD|PASSWD|TOKEN|SECRET|PRIVATE_KEY|ACCESS_KEY|API_KEY|APIKEY|AUTH|COOKIE)[A-Z0-9_]*)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[REDACTED]'
    )
    .replace(/\/(?:app|home|root|var|etc|tmp)\/[^\s'"]+/g, '[PATH]');
}
