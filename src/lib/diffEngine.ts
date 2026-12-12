import type { DiffLine } from '../types/fileManager';

export interface TextDiffSummary {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  truncated: boolean;
}

const MAX_LCS_LINES = 1500;

/**
 * Computes a deterministic line-level diff between two text contents using
 * Longest Common Subsequence (LCS) for standard files, falling back to linear
 * comparison for very large files to preserve bounded memory & latency.
 */
export function computeLineDiff(leftText: string, rightText: string): TextDiffSummary {
  const leftLines = leftText.length === 0 ? [] : leftText.split(/\r?\n/);
  const rightLines = rightText.length === 0 ? [] : rightText.split(/\r?\n/);

  const truncated = leftLines.length > MAX_LCS_LINES || rightLines.length > MAX_LCS_LINES;
  const a = leftLines.slice(0, MAX_LCS_LINES);
  const b = rightLines.slice(0, MAX_LCS_LINES);

  const m = a.length;
  const n = b.length;

  // DP table for LCS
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
