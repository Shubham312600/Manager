import type { DiffLine, LineEndingStyle } from '../types/fileManager';

export interface TextDiffSummary {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  truncated: boolean;
}

export interface TextEncodingAndEolInfo {
  hasUtf8Bom: boolean;
  encoding: string;
  lineEnding: LineEndingStyle;
  crlfCount: number;
  lfCount: number;
  crCount: number;
  decodedText: string;
}

const MAX_LCS_LINES = 1500;

/**
 * Inspects raw bytes for UTF-8 BOM and exact line-ending style (LF, CRLF, CR, Mixed, None)
 * without silently erasing BOM or EOL differences during file comparison.
 */
export function inspectTextBytes(bytes: Uint8Array): TextEncodingAndEolInfo {
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const payload = hasUtf8Bom ? bytes.subarray(3) : bytes;

  let crlfCount = 0;
  let lfCount = 0;
  let crCount = 0;
  for (let i = 0; i < payload.length; i++) {
    const b = payload[i];
    if (b === 0x0d) {
      if (i + 1 < payload.length && payload[i + 1] === 0x0a) {
        crlfCount++;
        i++;
      } else {
        crCount++;
      }
    } else if (b === 0x0a) {
      lfCount++;
    }
  }

  const presentKinds =
    (crlfCount > 0 ? 1 : 0) + (lfCount > 0 ? 1 : 0) + (crCount > 0 ? 1 : 0);
  let lineEnding: LineEndingStyle = 'None';
  if (presentKinds > 1) {
    lineEnding = 'Mixed';
  } else if (crlfCount > 0) {
    lineEnding = 'CRLF';
  } else if (lfCount > 0) {
    lineEnding = 'LF';
  } else if (crCount > 0) {
    lineEnding = 'CR';
  }

  let encoding = hasUtf8Bom ? 'UTF-8 (with BOM)' : 'UTF-8';
  let decodedText: string;
  try {
    decodedText = new TextDecoder('utf-8', { fatal: true }).decode(payload);
  } catch {
    encoding = hasUtf8Bom ? 'UTF-8 (BOM, lossy decode)' : 'Non-UTF-8 / Lossy UTF-8';
    decodedText = new TextDecoder('utf-8', { fatal: false }).decode(payload);
  }

  return {
    hasUtf8Bom,
    encoding,
    lineEnding,
    crlfCount,
    lfCount,
    crCount,
    decodedText,
  };
}

/**
 * Computes a deterministic line-level diff between two text contents using
 * Longest Common Subsequence (LCS) for standard files, falling back to bounded
 * truncation for very large files to preserve bounded memory & latency.
 */
export function computeLineDiff(leftText: string, rightText: string): TextDiffSummary {
  const leftLines = leftText.length === 0 ? [] : leftText.split(/\r\n|\n|\r/);
  const rightLines = rightText.length === 0 ? [] : rightText.split(/\r\n|\n|\r/);

  const truncated = leftLines.length > MAX_LCS_LINES || rightLines.length > MAX_LCS_LINES;
  const a = leftLines.slice(0, MAX_LCS_LINES);
  const b = rightLines.slice(0, MAX_LCS_LINES);

  const m = a.length;
  const n = b.length;

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({
        type: 'unchanged',
        leftLine: i + 1,
        rightLine: j + 1,
        content: a[i],
      });
      unchangedCount++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({
        type: 'removed',
        leftLine: i + 1,
        rightLine: null,
        content: a[i],
      });
      removedCount++;
      i++;
    } else {
      lines.push({
        type: 'added',
        leftLine: null,
        rightLine: j + 1,
        content: b[j],
      });
      addedCount++;
      j++;
    }
  }

  while (i < m) {
    lines.push({
      type: 'removed',
      leftLine: i + 1,
      rightLine: null,
      content: a[i],
    });
    removedCount++;
    i++;
  }

  while (j < n) {
    lines.push({
      type: 'added',
      leftLine: null,
      rightLine: j + 1,
      content: b[j],
    });
    addedCount++;
    j++;
  }

  return {
    lines,
    addedCount,
    removedCount,
    unchangedCount,
    truncated,
  };
}
