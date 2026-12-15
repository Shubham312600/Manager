/**
 * Bounded-Memory Perceptual Image Similarity Engine (64-bit dHash).
 *
 * Computes a 64-bit difference hash (dHash) by comparing adjacent horizontal
 * luminance samples across a 9x8 downsampled grayscale grid (8 rows x 8 diffs = 64 bits).
 *
 * Design guarantees:
 * - Bounded memory: operates on a tiny 9x8 (72-pixel) luminance array per image.
 * - Deterministic & pure: works in both Node.js automated tests (from raw RGBA/grayscale pixels)
 *   and in browser/WebView via offscreen 9x8 Canvas downsampling.
 * - Never auto-deletes: produces manual-review similarity groups with exact Hamming distance,
 *   similarity percentage, and transparent grouping rationale.
 */

import type { SimilarImageGroup, SimilarImageItem } from '../types/fileManager';

export const DHASH_WIDTH = 9;
export const DHASH_HEIGHT = 8;
export const DHASH_BITS = 64;

/**
 * Downsample an RGBA pixel buffer (width x height x 4 bytes) using area-averaging
 * into a 9x8 grayscale luminance grid (72 floats in 0..255).
 */
export function downsampleRgbaToGrayscale9x8(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): Float64Array {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions for perceptual hashing.');
  }
  if (rgba.length < width * height * 4) {
    throw new Error('RGBA buffer is smaller than declared image dimensions.');
  }

  const grid = new Float64Array(DHASH_WIDTH * DHASH_HEIGHT);
  const cellW = width / DHASH_WIDTH;
  const cellH = height / DHASH_HEIGHT;

  for (let gy = 0; gy < DHASH_HEIGHT; gy++) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((gy + 1) * cellH)));
    for (let gx = 0; gx < DHASH_WIDTH; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((gx + 1) * cellW)));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const rowOffset = y * width * 4;
        for (let x = x0; x < x1; x++) {
          const idx = rowOffset + x * 4;
          // Rec. 709 luma
          const lum = 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
          sum += lum;
          count++;
        }
      }
      grid[gy * DHASH_WIDTH + gx] = count > 0 ? sum / count : 0;
    }
  }
  return grid;
}

/**
 * Compute 64-bit dHash as a 16-character lowercase hex string from a 9x8 grayscale grid.
 */
export function computeDHashFromGrayscale9x8(grid: Float64Array | number[]): string {
  if (grid.length !== DHASH_WIDTH * DHASH_HEIGHT) {
    throw new Error(`Expected ${DHASH_WIDTH * DHASH_HEIGHT} grayscale samples for 9x8 dHash.`);
  }
  let bits = 0n;
  for (let y = 0; y < DHASH_HEIGHT; y++) {
    const rowStart = y * DHASH_WIDTH;
    for (let x = 0; x < DHASH_WIDTH - 1; x++) {
      const left = grid[rowStart + x];
      const right = grid[rowStart + x + 1];
      bits = (bits << 1n) | (left > right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

/**
 * Compute 64-bit dHash directly from RGBA pixels.
 */
export function computeDHashFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): string {
  const grid = downsampleRgbaToGrayscale9x8(rgba, width, height);
  return computeDHashFromGrayscale9x8(grid);
}

/**
 * Compute Hamming distance (0..64) between two 16-char hex 64-bit dHash strings.
 */
export function dHashHammingDistance(hexA: string, hexB: string): number {
  const cleanA = hexA.trim().toLowerCase();
  const cleanB = hexB.trim().toLowerCase();
  if (!/^[0-9a-f]{16}$/.test(cleanA) || !/^[0-9a-f]{16}$/.test(cleanB)) {
    throw new Error('Invalid 64-bit dHash hex string.');
  }
  let xor = BigInt(`0x${cleanA}`) ^ BigInt(`0x${cleanB}`);
  let dist = 0;
  while (xor > 0n) {
    dist += Number(xor & 1n);
    xor >>= 1n;
  }
  return dist;
}

export function dHashSimilarityPercent(distanceBits: number): number {
  const clamped = Math.max(0, Math.min(DHASH_BITS, distanceBits));
  return Math.round(((DHASH_BITS - clamped) / DHASH_BITS) * 1000) / 10;
}

export interface PerceptualImageCandidate {
  path: string;
  name: string;
  parentPath: string;
  size: number;
  modifiedAt: number;
  width: number;
  height: number;
  dHashHex: string;
}

/**
 * Deterministically cluster images within `thresholdBits` Hamming distance (default 10 bits ≈ >=84% similar).
 * Uses anchor-based clustering sorted by highest pixel resolution then size so the clearest image is
 * shown first for manual review. Never auto-selects files for deletion.
 */
export function clusterSimilarImagesByDHash(
  candidates: PerceptualImageCandidate[],
  thresholdBits = 10
): SimilarImageGroup[] {
  const safeThreshold = Math.max(0, Math.min(24, Math.floor(thresholdBits)));
  const ordered = [...candidates].sort(
    (a, b) =>
      b.width * b.height - a.width * a.height ||
      b.size - a.size ||
      a.path.localeCompare(b.path)
  );

  const visited = new Set<string>();
  const groups: SimilarImageGroup[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const anchor = ordered[i];
    if (visited.has(anchor.path)) continue;

    const members: SimilarImageItem[] = [
      {
        ...anchor,
        distanceFromAnchor: 0,
        similarityPercent: 100,
      },
    ];
    let maxDist = 0;

    for (let j = i + 1; j < ordered.length; j++) {
      const other = ordered[j];
      if (visited.has(other.path)) continue;
      const dist = dHashHammingDistance(anchor.dHashHex, other.dHashHex);
      if (dist <= safeThreshold) {
        visited.add(other.path);
        if (dist > maxDist) maxDist = dist;
        members.push({
          ...other,
          distanceFromAnchor: dist,
          similarityPercent: dHashSimilarityPercent(dist),
        });
      }
    }

    if (members.length > 1) {
      visited.add(anchor.path);
      const minSim = dHashSimilarityPercent(maxDist);
      groups.push({
        groupId: `sim_${anchor.dHashHex}_${groups.length + 1}`,
        anchorPath: anchor.path,
        maxHammingDistance: maxDist,
        rationale:
          maxDist === 0
            ? 'Identical 64-bit perceptual dHash (visual match; may differ in resolution or compression).'
            : `64-bit dHash Hamming distance ≤ ${maxDist} bits (≥ ${minSim}% structural luminance similarity). Manual review required before deleting.`,
        items: members,
      });
    }
  }

  return groups;
}

/**
 * Browser/WebView helper: compute a 64-bit dHash directly from an image Blob/File
 * using an offscreen 9x8 Canvas so peak memory stays tiny even for large photos.
 */
export async function computeDHashFromBrowserBlob(
  blob: Blob
): Promise<{ dHashHex: string; width: number; height: number }> {
  if (typeof document === 'undefined') {
    throw new Error('Browser Canvas API is unavailable in this environment.');
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image for perceptual hashing.'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) {
      throw new Error('Decoded image has invalid zero dimensions.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = DHASH_WIDTH;
    canvas.height = DHASH_HEIGHT;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Unable to acquire 2D canvas context.');
    ctx.drawImage(img, 0, 0, DHASH_WIDTH, DHASH_HEIGHT);
    const pixels = ctx.getImageData(0, 0, DHASH_WIDTH, DHASH_HEIGHT).data;
    canvas.width = 0;
    canvas.height = 0;

    const grid = new Float64Array(DHASH_WIDTH * DHASH_HEIGHT);
    for (let i = 0; i < grid.length; i++) {
      const idx = i * 4;
      grid[i] = 0.2126 * pixels[idx] + 0.7152 * pixels[idx + 1] + 0.0722 * pixels[idx + 2];
    }
    return {
      dHashHex: computeDHashFromGrayscale9x8(grid),
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
