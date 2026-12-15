/**
 * Pure Checksum Validation & Integrity Manifest Engine (Part 5).
 * Supports SHA-256, SHA-512, and legacy MD5/SHA-1 with explicit weak-algorithm
 * warnings, strict expected-hash validation, and safe path-traversal-proof
 * SHA256SUMS + ZManager JSON manifest generation and parsing.
 */

export type ChecksumAlgorithm = 'md5' | 'sha1' | 'sha256' | 'sha512';

export const EXPECTED_HEX_LENGTH: Record<ChecksumAlgorithm, number> = {
  md5: 32,
  sha1: 40,
  sha256: 64,
  sha512: 128,
};

export const WEAK_HASH_ALGORITHMS = new Set<ChecksumAlgorithm>(['md5', 'sha1']);

export function getAlgorithmSecurityWarning(algorithm: ChecksumAlgorithm): string | null {
  if (algorithm === 'md5') {
    return 'MD5 is cryptographically broken and collision-prone. Use only for legacy compatibility; prefer SHA-256 or SHA-512.';
  }
  if (algorithm === 'sha1') {
    return 'SHA-1 is deprecated for collision resistance. Use only for legacy compatibility; prefer SHA-256 or SHA-512.';
  }
  return null;
}

export interface ExpectedHashValidation {
  valid: boolean;
  normalized: string;
  inferredAlgorithm: ChecksumAlgorithm | null;
  error: string | null;
}

export function validateExpectedHash(
  rawInput: string,
  expectedAlgorithm?: ChecksumAlgorithm
): ExpectedHashValidation {
  const cleaned = String(rawInput || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!cleaned) {
    return {
      valid: false,
      normalized: '',
      inferredAlgorithm: null,
      error: 'Expected checksum is empty.',
    };
  }
  if (!/^[a-f0-9]+$/.test(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      inferredAlgorithm: null,
      error: 'Expected checksum must contain hexadecimal characters (0-9, a-f) only.',
    };
  }

  let inferred: ChecksumAlgorithm | null = null;
  for (const [alg, len] of Object.entries(EXPECTED_HEX_LENGTH) as Array<[ChecksumAlgorithm, number]>) {
    if (cleaned.length === len) {
      inferred = alg;
      break;
    }
  }

  if (expectedAlgorithm) {
    const reqLen = EXPECTED_HEX_LENGTH[expectedAlgorithm];
    if (cleaned.length !== reqLen) {
      return {
        valid: false,
        normalized: cleaned,
        inferredAlgorithm: inferred,
        error: `${expectedAlgorithm.toUpperCase()} digest must be exactly ${reqLen} hex characters (got ${cleaned.length}).`,
      };
    }
    return {
      valid: true,
      normalized: cleaned,
      inferredAlgorithm: expectedAlgorithm,
      error: null,
    };
  }

  if (!inferred) {
    return {
      valid: false,
      normalized: cleaned,
      inferredAlgorithm: null,
      error: `Unrecognized digest length (${cleaned.length} hex chars). Expected 32 (MD5), 40 (SHA-1), 64 (SHA-256), or 128 (SHA-512).`,
    };
  }

  return {
    valid: true,
    normalized: cleaned,
    inferredAlgorithm: inferred,
    error: null,
  };
}

export function compareExpectedHash(
  actualHex: string,
  expectedInput: string,
  algorithm: ChecksumAlgorithm
): { status: 'match' | 'mismatch' | 'invalid_format'; error?: string } {
  const validation = validateExpectedHash(expectedInput, algorithm);
  if (!validation.valid) {
    return { status: 'invalid_format', error: validation.error || 'Invalid expected hash format.' };
  }
  const actualClean = String(actualHex || '').trim().toLowerCase();
  if (actualClean.length !== EXPECTED_HEX_LENGTH[algorithm]) {
    return { status: 'mismatch', error: 'Computed digest length mismatch.' };
  }
  return actualClean === validation.normalized
    ? { status: 'match' }
    : { status: 'mismatch' };
}

export function sanitizeManifestRelativePath(rawPath: string): { safePath: string | null; reason?: string } {
  if (typeof rawPath !== 'string') {
    return { safePath: null, reason: 'Path must be a string.' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { safePath: null, reason: 'Empty file path in manifest entry.' };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { safePath: null, reason: 'Path contains control or NUL characters.' };
  }
  if (trimmed.includes('\\')) {
    return { safePath: null, reason: 'Backslash path separators are rejected for cross-platform safety.' };
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) {
    return { safePath: null, reason: 'Absolute paths are rejected in integrity manifests.' };
  }
  const segments = trimmed.split('/').filter((s) => s.length > 0);
  if (segments.length === 0) {
    return { safePath: null, reason: 'Manifest entry path resolves to empty.' };
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      return { safePath: null, reason: 'Path traversal segment ("." or "..") rejected.' };
    }
  }
  return { safePath: segments.join('/') };
}

export interface IntegrityManifestItem {
  path: string;
  hash: string;
  size?: number;
}

export function formatSha256SumsManifest(
  entries: IntegrityManifestItem[],
  algorithm: ChecksumAlgorithm = 'sha256'
): string {
  const header = [
    `# ZManager Integrity Manifest (${algorithm.toUpperCase()})`,
    `# Generated: ${new Date().toISOString()}`,
    `# Format: <hex_digest>  <relative_path>`,
  ];
  const warning = getAlgorithmSecurityWarning(algorithm);
  if (warning) {
    header.push(`# WARNING: ${warning}`);
  }
  const lines = entries.map((e) => `${e.hash.toLowerCase()}  ${e.path}`);
  return [...header, ...lines].join('\n') + '\n';
}

export function formatJsonIntegrityManifest(
  entries: IntegrityManifestItem[],
  algorithm: ChecksumAlgorithm = 'sha256'
): string {
  return JSON.stringify(
    {
      schema: 'zmanager.integrity-manifest.v1',
      algorithm,
      generatedAt: new Date().toISOString(),
      securityNote:
        getAlgorithmSecurityWarning(algorithm) ||
        'Cryptographic integrity manifest generated locally.',
      entries: entries.map((e) => ({
        path: e.path,
        hash: e.hash.toLowerCase(),
        ...(typeof e.size === 'number' ? { size: e.size } : {}),
      })),
    },
    null,
    2
  );
}

export interface ParsedManifestRow {
  lineNumber: number;
  rawPath: string;
  safePath: string | null;
  expectedHash: string;
  algorithm: ChecksumAlgorithm;
  malformedReason?: string;
}

export interface ParsedIntegrityManifest {
  format: 'sha256sums' | 'zmanager_json';
  algorithm: ChecksumAlgorithm;
  rows: ParsedManifestRow[];
}

export function parseIntegrityManifest(
  rawText: string,
  defaultAlgorithm: ChecksumAlgorithm = 'sha256'
): ParsedIntegrityManifest {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return {
      format: 'sha256sums',
      algorithm: defaultAlgorithm,
      rows: [
        {
          lineNumber: 1,
          rawPath: '',
          safePath: null,
          expectedHash: '',
          algorithm: defaultAlgorithm,
          malformedReason: 'Manifest input is empty.',
        },
      ],
    };
  }

  // Try ZManager JSON manifest format if it begins with '{'
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        schema?: string;
        algorithm?: string;
        entries?: Array<{ path?: unknown; hash?: unknown }>;
      };
      const algCandidate = String(parsed.algorithm || defaultAlgorithm).toLowerCase() as ChecksumAlgorithm;
      const alg: ChecksumAlgorithm = algCandidate in EXPECTED_HEX_LENGTH ? algCandidate : defaultAlgorithm;
      if (!Array.isArray(parsed.entries)) {
        return {
          format: 'zmanager_json',
          algorithm: alg,
          rows: [
            {
              lineNumber: 1,
              rawPath: '',
              safePath: null,
              expectedHash: '',
              algorithm: alg,
              malformedReason: 'JSON manifest is missing an "entries" array.',
            },
          ],
        };
      }
      const rows: ParsedManifestRow[] = parsed.entries.map((entry, idx) => {
        const rawPath = typeof entry?.path === 'string' ? entry.path : '';
        const rawHash = typeof entry?.hash === 'string' ? entry.hash : '';
        const pathCheck = sanitizeManifestRelativePath(rawPath);
        const hashCheck = validateExpectedHash(rawHash, alg);
        const reasons: string[] = [];
        if (!pathCheck.safePath) reasons.push(pathCheck.reason || 'Invalid path');
        if (!hashCheck.valid) reasons.push(hashCheck.error || 'Invalid digest');
        return {
          lineNumber: idx + 1,
          rawPath,
          safePath: pathCheck.safePath,
          expectedHash: hashCheck.normalized,
          algorithm: alg,
          malformedReason: reasons.length > 0 ? reasons.join(' ') : undefined,
        };
      });
      return { format: 'zmanager_json', algorithm: alg, rows };
    } catch (err) {
      return {
        format: 'zmanager_json',
        algorithm: defaultAlgorithm,
        rows: [
          {
            lineNumber: 1,
            rawPath: '',
            safePath: null,
            expectedHash: '',
            algorithm: defaultAlgorithm,
            malformedReason: `Malformed JSON manifest: ${err instanceof Error ? err.message : 'parse error'}`,
          },
        ],
      };
    }
  }

  // Standard SHA256SUMS / checksum lines: "<hex>  <path>" or "<hex> *<path>"
  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  const rows: ParsedManifestRow[] = [];
  let detectedAlgorithm: ChecksumAlgorithm = defaultAlgorithm;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const stripped = rawLine.trim();
    if (!stripped || stripped.startsWith('#')) continue;

    // Match standard "<hex><spaces or space+*><filepath>"
    const match = rawLine.match(/^\s*([a-fA-F0-9]+)\s+\*?(.+?)\s*$/);
    if (!match) {
      rows.push({
        lineNumber: i + 1,
        rawPath: stripped.slice(0, 120),
        safePath: null,
        expectedHash: '',
        algorithm: detectedAlgorithm,
        malformedReason: 'Line does not match "<hex_digest>  <relative_path>" format.',
      });
      continue;
    }

    const [, hexPart, pathPart] = match;
    const hashCheck = validateExpectedHash(hexPart);
    const alg = hashCheck.inferredAlgorithm || detectedAlgorithm;
    if (hashCheck.inferredAlgorithm && rows.length === 0) {
      detectedAlgorithm = hashCheck.inferredAlgorithm;
    }
    const pathCheck = sanitizeManifestRelativePath(pathPart);
    const reasons: string[] = [];
    if (!hashCheck.valid) reasons.push(hashCheck.error || 'Invalid hash format');
    if (!pathCheck.safePath) reasons.push(pathCheck.reason || 'Invalid path');

    rows.push({
      lineNumber: i + 1,
      rawPath: pathPart,
      safePath: pathCheck.safePath,
      expectedHash: hashCheck.normalized,
      algorithm: alg,
      malformedReason: reasons.length > 0 ? reasons.join(' ') : undefined,
    });
  }

  return {
    format: 'sha256sums',
    algorithm: detectedAlgorithm,
    rows,
  };
}
