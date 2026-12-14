import dns from 'node:dns';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export interface ArchiveSecurityLimits {
  maxArchiveBytes: number;
  maxEntryCount: number;
  maxSingleEntryBytes: number;
  maxTotalUncompressedBytes: number;
  maxCompressionRatio: number;
  maxNestingDepth: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveSecurityLimits = {
  maxArchiveBytes: 100 * 1024 * 1024, // 100 MB compressed archive limit
  maxEntryCount: 5000,
  maxSingleEntryBytes: 100 * 1024 * 1024, // 100 MB per entry
  maxTotalUncompressedBytes: 256 * 1024 * 1024, // 256 MB total expanded limit
  maxCompressionRatio: 100,
  maxNestingDepth: 16,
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
 * Verifies that an existing file/directory path does not escape `rootDir` via symlinks.
 * Rejects direct symbolic links by default and confirms `fs.realpath` stays inside `rootDir`.
 */
export async function assertRealPathWithinRoot(
  rootDir: string,
  targetFull: string,
  options: { rejectSymlink?: boolean } = {}
): Promise<string> {
  const rejectSymlink = options.rejectSymlink ?? true;
  const lst = await fsp.lstat(targetFull);
  if (rejectSymlink && lst.isSymbolicLink()) {
    throw new Error('Symbolic links are blocked for security.');
  }
  const [realRoot, realTarget] = await Promise.all([
    fsp.realpath(path.resolve(rootDir)),
    fsp.realpath(targetFull),
  ]);
  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Path escape via symbolic link blocked.');
  }
  return realTarget;
}

/**
 * Validates an archive entry path against ZIP Slip, absolute paths,
 * drive prefixes, null bytes, nesting depth, and traversal segments.
 */
export function validateArchiveEntryPath(
  entryName: string,
  destDir: string,
  maxNestingDepth: number = DEFAULT_ARCHIVE_LIMITS.maxNestingDepth
): string {
  if (!entryName || entryName.includes('\0')) {
    throw new Error('Unsafe archive entry rejected: invalid name.');
  }

  const normalized = entryName.replace(/\\/g, '/');

  // Reject absolute UNIX or Windows drive paths
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe archive entry rejected (absolute path): "${entryName}"`);
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length > maxNestingDepth) {
    throw new Error(
      `Unsafe archive entry rejected (directory depth ${segments.length} exceeds limit ${maxNestingDepth}): "${entryName}"`
    );
  }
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
 * Guards against decompression bombs.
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
  if (entryUncompressedBytes > limits.maxSingleEntryBytes) {
    throw new Error(
      `Archive entry size safeguard triggered: entry exceeds ${Math.round(
        limits.maxSingleEntryBytes / (1024 * 1024)
      )} MB limit.`
    );
  }
  if (runningTotalBytes + entryUncompressedBytes > limits.maxTotalUncompressedBytes) {
    throw new Error(
      `Decompression size safeguard triggered: expanded size exceeds ${Math.round(
        limits.maxTotalUncompressedBytes / (1024 * 1024)
      )} MB limit.`
    );
  }
  // Check ratio once expanded output exceeds 1 MB (prevents false positives on tiny text files)
  if (
    compressedBytes > 0 &&
    entryUncompressedBytes > 1024 * 1024 &&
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
  if (typeof name !== 'string') {
    throw new Error('Name must be a string.');
  }
  const trimmed = name.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new Error('Name cannot be empty or reserved ("." or "..").');
  }
  if (/[/\\:\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('Name cannot contain slashes, colons, or control characters.');
  }
  if (trimmed.length > 255) {
    throw new Error('Name exceeds maximum length of 255 characters.');
  }
  return trimmed;
}

export interface OutboundUrlPolicy {
  /**
   * Explicitly allows RFC1918 private LAN addresses (e.g. home Synology/Nextcloud NAS).
   * Loopback, cloud metadata (169.254.169.254 / fd00:ec2::254), and link-local addresses
   * remain strictly blocked even when allowLocalNetwork is true.
   */
  allowLocalNetwork?: boolean;
  maxRedirects?: number;
  timeoutMs?: number;
  dnsLookup?: (
    hostname: string,
    options: { all: true }
  ) => Promise<Array<{ address: string; family: number }>>;
  fetchImpl?: typeof fetch;
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function extractMappedIpv4FromIpv6(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice('::ffff:'.length);
    if (net.isIPv4(tail)) return tail;
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  return null;
}

/**
 * Classifies an IPv4 or IPv6 address against SSRF rules.
 */
export function isBlockedIpAddress(
  rawIp: string,
  allowLocalNetwork = false
): { blocked: boolean; reason?: string } {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];

  const mappedV4 = extractMappedIpv4FromIpv6(ip);
  if (mappedV4) {
    return isBlockedIpAddress(mappedV4, allowLocalNetwork);
  }

  if (net.isIPv4(ip)) {
    const octets = parseIpv4Octets(ip);
    if (!octets) return { blocked: true, reason: 'Invalid IPv4 address.' };
    const [a, b] = octets;

    // Always blocked: unspecified, loopback, link-local / cloud metadata, multicast, reserved
    if (a === 0) return { blocked: true, reason: 'Unspecified IPv4 range (0.0.0.0/8) is blocked.' };
    if (a === 127) return { blocked: true, reason: 'Loopback IPv4 range (127.0.0.0/8) is blocked.' };
    if (a === 169 && b === 254) {
      return { blocked: true, reason: 'Link-local / cloud metadata range (169.254.0.0/16) is blocked.' };
    }
    if (a >= 224) {
      return { blocked: true, reason: 'Multicast/reserved IPv4 range is blocked.' };
    }

    // Private LAN / CGNAT ranges (allowed only with explicit user opt-in)
    const isPrivateLan =
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127);

    if (isPrivateLan && !allowLocalNetwork) {
      return {
        blocked: true,
        reason:
          'Private local-network IPv4 address is blocked by default. Enable explicit Local Network (NAS) access if connecting to a trusted LAN server.',
      };
    }
    return { blocked: false };
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '0:0:0:0:0:0:0:0') {
      return { blocked: true, reason: 'Unspecified IPv6 address (::) is blocked.' };
    }
    if (ip === '::1' || ip === '0:0:0:0:0:0:0:1') {
      return { blocked: true, reason: 'Loopback IPv6 address (::1) is blocked.' };
    }
    if (/^fe[89ab][0-9a-f]:/i.test(ip) || /^fe80:/i.test(ip)) {
      return { blocked: true, reason: 'Link-local IPv6 range (fe80::/10) is blocked.' };
    }
    if (ip.startsWith('fd00:ec2::') || ip === 'fd00:ec2::254') {
      return { blocked: true, reason: 'Cloud metadata IPv6 address is blocked.' };
    }
    if (/^ff[0-9a-f]{2}:/i.test(ip)) {
      return { blocked: true, reason: 'Multicast IPv6 range (ff00::/8) is blocked.' };
    }
    if (/^f[cd][0-9a-f]{2}:/i.test(ip) && !allowLocalNetwork) {
      return {
        blocked: true,
        reason:
          'Private IPv6 unique-local address (fc00::/7) is blocked by default. Enable Local Network access explicitly for trusted LAN servers.',
      };
    }
    return { blocked: false };
  }

  return { blocked: true, reason: 'Unrecognized IP address format.' };
}

/**
 * Synchronous lexical validation of outbound HTTP/HTTPS URLs.
 * Use `validateAndResolveOutboundUrl` before making any actual network request.
 */
export function validateOutboundUrl(urlStr: string, policy: OutboundUrlPolicy = {}): URL {
  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not permitted. Provide username and password separately.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.endsWith('.internal')
  ) {
    throw new Error('Connections to loopback, metadata, or internal hostnames are blocked for security.');
  }
  if (host.endsWith('.local') && !policy.allowLocalNetwork) {
    throw new Error(
      'Connections to .local hosts require explicit Local Network (NAS) opt-in.'
    );
  }
  if (net.isIP(host)) {
    const check = isBlockedIpAddress(host, Boolean(policy.allowLocalNetwork));
    if (check.blocked) {
      throw new Error(check.reason || 'Blocked IP address.');
    }
  }
  return parsed;
}

/**
 * Full async SSRF validation with DNS resolution.
 * Resolves all A/AAAA records and rejects any address in blocked ranges (including IPv4-mapped IPv6).
 */
export async function validateAndResolveOutboundUrl(
  urlStr: string,
  policy: OutboundUrlPolicy = {}
): Promise<{ url: URL; resolvedAddresses: string[] }> {
  const url = validateOutboundUrl(urlStr, policy);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (net.isIP(host)) {
    return { url, resolvedAddresses: [host] };
  }

  const lookupFn = policy.dnsLookup ?? ((h, opts) => dns.promises.lookup(h, opts));
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(host, { all: true });
  } catch {
    throw new Error(`Unable to resolve hostname "${host}".`);
  }

  if (!records || records.length === 0) {
    throw new Error(`Hostname "${host}" did not resolve to any IP address.`);
  }

  const resolvedAddresses: string[] = [];
  for (const rec of records) {
    const check = isBlockedIpAddress(rec.address, Boolean(policy.allowLocalNetwork));
    if (check.blocked) {
      throw new Error(
        `SSRF protection blocked "${host}" (resolved to blocked IP): ${check.reason}`
      );
    }
    resolvedAddresses.push(rec.address);
  }

  return { url, resolvedAddresses };
}

/**
 * Performs an SSRF-hardened outbound HTTP/HTTPS request with DNS validation,
 * manual redirect validation (blocking redirects to private/metadata hosts),
 * cross-origin Authorization stripping, and strict timeouts.
 */
export async function safeOutboundFetch(
  urlStr: string,
  init: RequestInit = {},
  policy: OutboundUrlPolicy = {}
): Promise<Response> {
  const maxRedirects = policy.maxRedirects ?? 3;
  const timeoutMs = policy.timeoutMs ?? 10000;

  let currentUrl = urlStr;
  let currentHeaders = new Headers(init.headers);
  let initialOrigin: string | null = null;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url } = await validateAndResolveOutboundUrl(currentUrl, policy);
    if (initialOrigin === null) {
      initialOrigin = url.origin;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      const doFetch = policy.fetchImpl ?? fetch;
      res = await doFetch(url.toString(), {
        ...init,
        headers: currentHeaders,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return res;
      }
      if (hop === maxRedirects) {
        throw new Error(`Too many HTTP redirects (exceeded max ${maxRedirects}).`);
      }
      const nextUrl = new URL(location, url).toString();
      // Strip credentials if redirecting to a different origin
      if (new URL(nextUrl).origin !== initialOrigin) {
        currentHeaders = new Headers(currentHeaders);
        currentHeaders.delete('authorization');
        currentHeaders.delete('cookie');
      }
      currentUrl = nextUrl;
      continue;
    }

    return res;
  }

  throw new Error('Redirect limit exceeded.');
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
 * Redacts credentials embedded in URLs, Bearer/Basic headers, token query parameters, .env keys, or absolute server paths.
 */
export function redactSensitiveForLogs(input: string): string {
  return String(input || '')
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:@/\s]+):([^@/\s]+)@/g, '$1$2:[REDACTED]@')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/Basic\s+[A-Za-z0-9+/]+=*/gi, 'Basic [REDACTED]')
    .replace(/([?&](?:token|access_token|auth|key|password|secret)=)[^&#\s]+/gi, '$1[REDACTED]')
    .replace(
      /\b([A-Z0-9_]*(?:PASSWORD|PASSWD|TOKEN|SECRET|PRIVATE_KEY|ACCESS_KEY|API_KEY|APIKEY|AUTH|COOKIE)[A-Z0-9_]*)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[REDACTED]'
    )
    .replace(/\/(?:app|home|root|var|etc|tmp)\/[^\s'"]+/g, '[PATH]');
}
