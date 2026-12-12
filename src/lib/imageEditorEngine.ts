export type ImageEditorMode = 'view' | 'edit' | 'svg_code';

export type EditToolId =
  | 'pan'
  | 'select'
  | 'lasso'
  | 'crop'
  | 'brush'
  | 'markup'
  | 'eraser'
  | 'text'
  | 'shape'
  | 'sticker';

export type EditWorkspaceTab = 'adjust' | 'filters' | 'effects' | 'enhance' | 'more';

export type FilterPresetId =
  | 'original'
  | 'natural'
  | 'vivid'
  | 'warm'
  | 'cool'
  | 'bw'
  | 'vintage'
  | 'dramatic'
  | 'document';

export type CropAspectPreset = 'free' | 'original' | '1:1' | '4:3' | '16:9' | '3:4' | '9:16';

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow';

export type StickerId =
  | 'check'
  | 'star'
  | 'heart'
  | 'arrow_badge'
  | 'warning'
  | 'sparkle'
  | 'approved'
  | 'pin';

export type ExportFormat = 'jpeg' | 'png' | 'webp';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SelectionRegion {
  shape: 'rect' | 'lasso';
  rect?: CropRect;
  polygon?: NormalizedPoint[];
}

export interface AdjustmentParams {
  brightness: number; // 20..200 (default 100)
  contrast: number; // 20..200 (default 100)
  saturation: number; // 0..220 (default 100)
  grayscale: number; // 0..100 (default 0)
  exposure: number; // -50..50 (default 0)
  highlights: number; // -50..50 (default 0)
  shadows: number; // -50..50 (default 0)
  temperature: number; // -50..50 (default 0)
  tint: number; // -50..50 (default 0)
  vibrance: number; // -50..50 (default 0)
  hue: number; // -180..180 (default 0)
  sharpness: number; // 0..100 (default 0)
  vignette: number; // 0..100 (default 0)
}

export interface EffectParams {
  blur: number; // 0..24 px
  vignette: number; // 0..100
  grain: number; // 0..100
  sharpen: number; // 0..100
  glow: number; // 0..100
  pixelate: number; // 0..40 px
  denoise: number; // 0..100
}

export interface BorderConfig {
  enabled: boolean;
  width: number; // 0..60 (relative to 1000px edge)
  color: string;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  opacity: number; // 0.1..1
  color: string;
  position: 'bottom-right' | 'bottom-left' | 'top-right' | 'center';
}

export type ImageOverlay =
  | {
      id: string;
      kind: 'stroke';
      mode: 'brush' | 'markup' | 'eraser';
      points: NormalizedPoint[];
      color: string;
      size: number;
      opacity: number;
    }
  | {
      id: string;
      kind: 'shape';
      shape: ShapeKind;
      start: NormalizedPoint;
      end: NormalizedPoint;
      color: string;
      strokeWidth: number;
      opacity: number;
      filled: boolean;
    }
  | {
      id: string;
      kind: 'text';
      text: string;
      x: number;
      y: number;
      color: string;
      bgColor: string | null;
      fontSize: number; // relative to 1000px edge
      bold: boolean;
      italic: boolean;
      align: 'left' | 'center' | 'right';
    }
  | {
      id: string;
      kind: 'sticker';
      stickerId: StickerId;
      x: number;
      y: number;
      scale: number;
      color: string;
    }
  | {
      id: string;
      kind: 'region_effect';
      effect: 'redact' | 'pixelate';
      shape: 'rect' | 'lasso';
      rect?: CropRect;
      polygon?: NormalizedPoint[];
      color: string;
      pixelSize: number;
    };

export interface ImageEditState {
  filter: FilterPresetId;
  adjustments: AdjustmentParams;
  effects: EffectParams;
  rotation: number; // 0 | 90 | 180 | 270
  straighten: number; // -45..45 degrees
  flipH: boolean;
  flipV: boolean;
  crop: CropRect | null;
  resize: { width: number; height: number } | null;
  backgroundColor: string | null;
  border: BorderConfig;
  watermark: WatermarkConfig;
  overlays: ImageOverlay[];
}

export interface EditHistoryStack {
  past: ImageEditState[];
  present: ImageEditState;
  future: ImageEditState[];
}

export interface ExportConfig {
  mode: 'copy' | 'replace';
  format: ExportFormat;
  quality: number; // 0.4..1
  fileName: string;
}

export interface FilterPresetDefinition {
  id: FilterPresetId;
  label: string;
  adjustments: Partial<AdjustmentParams>;
  sepia?: number;
  cssPreview: string;
}

export const DEFAULT_ADJUSTMENTS: AdjustmentParams = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  grayscale: 0,
  exposure: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  hue: 0,
  sharpness: 0,
  vignette: 0,
};

export const DEFAULT_EFFECTS: EffectParams = {
  blur: 0,
  vignette: 0,
  grain: 0,
  sharpen: 0,
  glow: 0,
  pixelate: 0,
  denoise: 0,
};

export const FILTER_PRESETS: FilterPresetDefinition[] = [
  {
    id: 'original',
    label: 'Original',
    adjustments: {},
    cssPreview: 'none',
  },
  {
    id: 'natural',
    label: 'Natural',
    adjustments: { brightness: 103, contrast: 108, saturation: 108, shadows: 6 },
    cssPreview: 'brightness(103%) contrast(108%) saturate(108%)',
  },
  {
    id: 'vivid',
    label: 'Vivid',
    adjustments: { brightness: 104, contrast: 118, saturation: 138, vibrance: 20, temperature: 8 },
    cssPreview: 'brightness(104%) contrast(118%) saturate(145%)',
  },
  {
    id: 'warm',
    label: 'Warm',
    adjustments: { brightness: 104, contrast: 106, saturation: 112, temperature: 26 },
    sepia: 16,
    cssPreview: 'brightness(104%) contrast(106%) saturate(112%) sepia(24%)',
  },
  {
    id: 'cool',
    label: 'Cool',
    adjustments: { brightness: 102, contrast: 108, saturation: 104, temperature: -26, tint: -8 },
    cssPreview: 'brightness(102%) contrast(108%) hue-rotate(-14deg) saturate(110%)',
  },
  {
    id: 'bw',
    label: 'B&W',
    adjustments: { grayscale: 100, contrast: 122, brightness: 102 },
    cssPreview: 'grayscale(100%) contrast(122%) brightness(102%)',
  },
  {
    id: 'vintage',
    label: 'Vintage',
    adjustments: { brightness: 105, contrast: 92, saturation: 78, temperature: 18, vignette: 35 },
    sepia: 38,
    cssPreview: 'sepia(45%) contrast(92%) brightness(105%) saturate(80%)',
  },
  {
    id: 'dramatic',
    label: 'Dramatic',
    adjustments: { brightness: 94, contrast: 138, saturation: 88, shadows: -14, vignette: 42 },
    cssPreview: 'brightness(94%) contrast(138%) saturate(88%)',
  },
  {
    id: 'document',
    label: 'Doc Scan',
    adjustments: { brightness: 112, contrast: 152, grayscale: 100, sharpness: 35 },
    cssPreview: 'grayscale(100%) contrast(155%) brightness(112%)',
  },
];

export const STICKER_CATALOG: Array<{ id: StickerId; label: string }> = [
  { id: 'check', label: 'Check' },
  { id: 'star', label: 'Star' },
  { id: 'heart', label: 'Heart' },
  { id: 'arrow_badge', label: 'Pointer' },
  { id: 'warning', label: 'Alert' },
  { id: 'sparkle', label: 'Sparkle' },
  { id: 'approved', label: 'Approved' },
  { id: 'pin', label: 'Pin' },
];

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function createDefaultImageEditState(): ImageEditState {
  return {
    filter: 'original',
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    effects: { ...DEFAULT_EFFECTS },
    rotation: 0,
    straighten: 0,
    flipH: false,
    flipV: false,
    crop: null,
    resize: null,
    backgroundColor: null,
    border: { enabled: false, width: 18, color: '#ffffff' },
    watermark: {
      enabled: false,
      text: '',
      opacity: 0.6,
      color: '#ffffff',
      position: 'bottom-right',
    },
    overlays: [],
  };
}

export function cloneEditState(state: ImageEditState): ImageEditState {
  return {
    filter: state.filter,
    adjustments: { ...state.adjustments },
    effects: { ...state.effects },
    rotation: state.rotation,
    straighten: state.straighten,
    flipH: state.flipH,
    flipV: state.flipV,
    crop: state.crop ? { ...state.crop } : null,
    resize: state.resize ? { ...state.resize } : null,
    backgroundColor: state.backgroundColor,
    border: { ...state.border },
    watermark: { ...state.watermark },
    overlays: state.overlays.map((o) => {
      if (o.kind === 'stroke') {
        return { ...o, points: o.points.map((p) => ({ ...p })) };
      }
      if (o.kind === 'shape') {
        return { ...o, start: { ...o.start }, end: { ...o.end } };
      }
      if (o.kind === 'region_effect') {
        return {
          ...o,
          rect: o.rect ? { ...o.rect } : undefined,
          polygon: o.polygon ? o.polygon.map((p) => ({ ...p })) : undefined,
        };
      }
      return { ...o };
    }),
  };
}

export function hasUnsavedImageEdits(
  current: ImageEditState,
  baseline: ImageEditState = createDefaultImageEditState()
): boolean {
  return JSON.stringify(current) !== JSON.stringify(baseline);
}

export function createEditHistory(initial?: ImageEditState): EditHistoryStack {
  return {
    past: [],
    present: cloneEditState(initial || createDefaultImageEditState()),
    future: [],
  };
}

export function pushEditHistory(
  history: EditHistoryStack,
  nextState: ImageEditState,
  maxSteps = 40
): EditHistoryStack {
  if (JSON.stringify(history.present) === JSON.stringify(nextState)) {
    return history;
  }
  const past = [...history.past, cloneEditState(history.present)];
  if (past.length > maxSteps) {
    past.splice(0, past.length - maxSteps);
  }
  return {
    past,
    present: cloneEditState(nextState),
    future: [],
  };
}

export function undoEditHistory(history: EditHistoryStack): EditHistoryStack {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: cloneEditState(previous),
    future: [cloneEditState(history.present), ...history.future],
  };
}

export function redoEditHistory(history: EditHistoryStack): EditHistoryStack {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    past: [...history.past, cloneEditState(history.present)],
    present: cloneEditState(next),
    future: history.future.slice(1),
  };
}

export function computeRotatedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  rotationDeg: number
): { width: number; height: number } {
  const norm = ((rotationDeg % 360) + 360) % 360;
  if (norm === 90 || norm === 270) {
    return { width: Math.max(1, naturalHeight), height: Math.max(1, naturalWidth) };
  }
  return { width: Math.max(1, naturalWidth), height: Math.max(1, naturalHeight) };
}

export function computeOutputDimensions(
  naturalWidth: number,
  naturalHeight: number,
  state: ImageEditState,
  maxPreviewDimension: number | null = null
): { width: number; height: number } {
  const rot = computeRotatedDimensions(naturalWidth, naturalHeight, state.rotation);
  let width = state.crop ? Math.max(1, Math.round(rot.width * state.crop.w)) : rot.width;
  let height = state.crop ? Math.max(1, Math.round(rot.height * state.crop.h)) : rot.height;

  if (state.resize && state.resize.width > 0 && state.resize.height > 0) {
    width = Math.max(1, Math.round(state.resize.width));
    height = Math.max(1, Math.round(state.resize.height));
  }

  if (maxPreviewDimension && maxPreviewDimension > 0) {
    const longest = Math.max(width, height);
    if (longest > maxPreviewDimension) {
      const ratio = maxPreviewDimension / longest;
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }
  }

  return { width, height };
}

export function computeAspectLockedSize(
  originalWidth: number,
  originalHeight: number,
  changedAxis: 'width' | 'height',
  value: number
): { width: number; height: number } {
  const safeVal = clamp(Math.round(value) || 1, 16, 8192);
  const ratio = Math.max(0.01, originalWidth / Math.max(1, originalHeight));
  if (changedAxis === 'width') {
    return {
      width: safeVal,
      height: clamp(Math.round(safeVal / ratio), 16, 8192),
    };
  }
  return {
    width: clamp(Math.round(safeVal * ratio), 16, 8192),
    height: safeVal,
  };
}

export function computeCropRectForAspect(
  aspect: CropAspectPreset,
  imgWidth: number,
  imgHeight: number
): CropRect {
  if (aspect === 'free') {
    return { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
  }
  const safeW = Math.max(1, imgWidth);
  const safeH = Math.max(1, imgHeight);
  const imgRatio = safeW / safeH;

  let targetRatio = imgRatio;
  if (aspect === '1:1') targetRatio = 1;
  else if (aspect === '4:3') targetRatio = 4 / 3;
  else if (aspect === '16:9') targetRatio = 16 / 9;
  else if (aspect === '3:4') targetRatio = 3 / 4;
  else if (aspect === '9:16') targetRatio = 9 / 16;

  let w = 0.88;
  let h = (w * imgRatio) / targetRatio;
  if (h > 0.88) {
    h = 0.88;
    w = (h * targetRatio) / imgRatio;
  }
  w = clamp(w, 0.1, 1);
  h = clamp(h, 0.1, 1);
  return {
    x: Number(((1 - w) / 2).toFixed(4)),
    y: Number(((1 - h) / 2).toFixed(4)),
    w: Number(w.toFixed(4)),
    h: Number(h.toFixed(4)),
  };
}

export function buildCopyFilePath(
  originalPath: string,
  format: ExportFormat,
  customFileName?: string
): string {
  const ext = format === 'jpeg' ? 'jpg' : format;
  const normalized = originalPath.replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  const dir = slashIdx >= 0 ? normalized.slice(0, slashIdx) : '';
  const baseName = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
  const stem = baseName.replace(/\.[^.]+$/, '') || 'image';

  let targetName = (customFileName || '').trim().replace(/[\\/]/g, '');
  if (!targetName) {
    targetName = `${stem}_edited.${ext}`;
  } else {
    const hasExt = /\.(jpe?g|png|webp)$/i.test(targetName);
    if (!hasExt) {
      targetName = `${targetName}.${ext}`;
    }
  }

  return dir ? `${dir}/${targetName}` : targetName;
}

export function mapClientPointToNormalizedImage(
  clientX: number,
  clientY: number,
  canvasRect: { left: number; top: number; width: number; height: number }
): NormalizedPoint {
  if (canvasRect.width <= 0 || canvasRect.height <= 0) return { x: 0.5, y: 0.5 };
  return {
    x: clamp((clientX - canvasRect.left) / canvasRect.width, 0, 1),
    y: clamp((clientY - canvasRect.top) / canvasRect.height, 0, 1),
  };
}

export function computeAutoEnhanceFromStats(stats: {
  meanLuma: number;
  stdLuma: number;
  meanSaturation: number;
}): Partial<AdjustmentParams> {
  const targetLuma = 132;
  const lumaDiff = targetLuma - stats.meanLuma;
  const brightness = clamp(Math.round(100 + lumaDiff * 0.24), 85, 128);
  const contrastBoost = stats.stdLuma < 45 ? 122 : stats.stdLuma < 65 ? 112 : 106;
  const saturationBoost = stats.meanSaturation < 0.25 ? 116 : 108;
  return {
    brightness,
    contrast: contrastBoost,
    saturation: saturationBoost,
    sharpness: 18,
    shadows: stats.meanLuma < 105 ? 14 : 4,
  };
}

export function measureImageLumaStats(
  img: HTMLImageElement
): { meanLuma: number; stdLuma: number; meanSaturation: number } {
  try {
    const sampleCanvas = document.createElement('canvas');
    const w = Math.min(128, img.naturalWidth || 128);
    const h = Math.min(128, img.naturalHeight || 128);
    sampleCanvas.width = Math.max(1, w);
    sampleCanvas.height = Math.max(1, h);
    const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { meanLuma: 128, stdLuma: 50, meanSaturation: 0.35 };
    ctx.drawImage(img, 0, 0, sampleCanvas.width, sampleCanvas.height);
    const { data } = ctx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);

    let sumLuma = 0;
    let sumSat = 0;
    const count = data.length / 4;
    const lumas = new Float32Array(count);

    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      lumas[p] = luma;
      sumLuma += luma;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      sumSat += maxC > 0 ? (maxC - minC) / maxC : 0;
    }

    const meanLuma = sumLuma / Math.max(1, count);
    let variance = 0;
    for (let i = 0; i < count; i++) {
      const d = lumas[i] - meanLuma;
      variance += d * d;
    }
    return {
      meanLuma,
      stdLuma: Math.sqrt(variance / Math.max(1, count)),
      meanSaturation: sumSat / Math.max(1, count),
    };
  } catch {
    return { meanLuma: 118, stdLuma: 44, meanSaturation: 0.3 };
  }
}

function buildCssFilterString(state: ImageEditState, previewScale: number): string {
  const preset = FILTER_PRESETS.find((p) => p.id === state.filter);
  const adj = state.adjustments;
  const eff = state.effects;

  const brightness = clamp(adj.brightness + adj.exposure * 0.7, 20, 250);
  const contrast = clamp(adj.contrast, 20, 250);
  const saturation = clamp(adj.saturation + adj.vibrance * 0.6, 0, 260);
  const grayscale = clamp(adj.grayscale, 0, 100);
  const hue = clamp(adj.hue + adj.tint * 0.6, -180, 180);
  const sepia = clamp(
    (preset?.sepia || 0) + (adj.temperature > 0 ? adj.temperature * 0.5 : 0),
    0,
    100
  );
  const blurPx = clamp((eff.blur + eff.denoise * 0.03) * previewScale, 0, 30);

  const parts: string[] = [];
  if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
  if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
  if (saturation !== 100) parts.push(`saturate(${saturation}%)`);
  if (grayscale > 0) parts.push(`grayscale(${grayscale}%)`);
  if (sepia > 0) parts.push(`sepia(${sepia}%)`);
  if (hue !== 0) parts.push(`hue-rotate(${hue}deg)`);
  if (blurPx > 0.05) parts.push(`blur(${blurPx.toFixed(2)}px)`);

  return parts.length > 0 ? parts.join(' ') : 'none';
}

function applyPixelPass(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: ImageEditState
): void {
  const { temperature, tint, highlights, shadows } = state.adjustments;
  const sharpenAmt = Math.max(state.adjustments.sharpness, state.effects.sharpen);
  const grainAmt = state.effects.grain;

  const needsColorPass =
    temperature !== 0 || tint !== 0 || highlights !== 0 || shadows !== 0 || grainAmt > 0;
  const needsSharpen = sharpenAmt > 0;

  if (!needsColorPass && !needsSharpen) return;

  try {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    if (needsColorPass) {
      const tempShift = temperature * 0.65;
      const tintShift = tint * 0.45;
      const hiShift = highlights * 0.55;
      const shShift = shadows * 0.55;
      const grainScale = grainAmt * 0.6;
      let seed = 1337;

      for (let i = 0; i < data.length; i += 4) {
        let r = data[i];
        let g = data[i + 1];
        let b = data[i + 2];

        if (tempShift !== 0) {
          r += tempShift;
          b -= tempShift;
        }
        if (tintShift !== 0) {
          g += tintShift;
        }
        if (hiShift !== 0 || shShift !== 0) {
          const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          if (hiShift !== 0 && luma > 0.5) {
            const factor = (luma - 0.5) * 2 * hiShift;
            r += factor;
            g += factor;
            b += factor;
          }
          if (shShift !== 0 && luma < 0.5) {
            const factor = (0.5 - luma) * 2 * shShift;
            r += factor;
            g += factor;
            b += factor;
          }
        }
        if (grainScale > 0) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          const n = ((seed & 0xff) / 127.5 - 1) * grainScale;
          r += n;
          g += n;
          b += n;
        }

        data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
        data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
        data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      }
    }

    if (needsSharpen && w >= 3 && h >= 3) {
      const k = (sharpenAmt / 100) * 1.85;
      const src = new Uint8ClampedArray(data);
      const rowStride = w * 4;
      for (let y = 1; y < h - 1; y++) {
        let idx = y * rowStride + 4;
        for (let x = 1; x < w - 1; x++, idx += 4) {
          for (let c = 0; c < 3; c++) {
            const p = idx + c;
            const center = src[p];
            const neighbors =
              (src[p - 4] + src[p + 4] + src[p - rowStride] + src[p + rowStride]) * 0.25;
            const v = center + (center - neighbors) * k;
            data[p] = v < 0 ? 0 : v > 255 ? 255 : v;
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Graceful no-op if canvas is tainted
  }
}

function drawPixelatedArea(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  blockSize: number
): void {
  const rx = Math.max(0, Math.floor(x));
  const ry = Math.max(0, Math.floor(y));
  const rw = Math.min(ctx.canvas.width - rx, Math.ceil(w));
  const rh = Math.min(ctx.canvas.height - ry, Math.ceil(h));
  if (rw <= 1 || rh <= 1) return;

  const step = Math.max(4, Math.round(blockSize));
  const tmp = document.createElement('canvas');
  tmp.width = Math.max(1, Math.round(rw / step));
  tmp.height = Math.max(1, Math.round(rh / step));
  const tctx = tmp.getContext('2d');
  if (!tctx) return;

  tctx.imageSmoothingEnabled = false;
  tctx.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, tmp.width, tmp.height);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, tmp.width, tmp.height, rx, ry, rw, rh);
  ctx.restore();
}

function drawStickerOnCanvas(
  ctx: CanvasRenderingContext2D,
  sticker: Extract<ImageOverlay, { kind: 'sticker' }>,
  w: number,
  h: number
): void {
  const cx = sticker.x * w;
  const cy = sticker.y * h;
  const baseSize = Math.max(24, Math.min(w, h) * 0.1 * sticker.scale);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = sticker.color;
  ctx.fillStyle = sticker.color;
  ctx.lineWidth = Math.max(3, baseSize * 0.1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (sticker.stickerId) {
    case 'check': {
      ctx.beginPath();
      ctx.arc(0, 0, baseSize * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-baseSize * 0.24, 0);
      ctx.lineTo(-baseSize * 0.06, baseSize * 0.2);
      ctx.lineTo(baseSize * 0.28, -baseSize * 0.2);
      ctx.stroke();
      break;
    }
    case 'star': {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? baseSize * 0.52 : baseSize * 0.24;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'heart': {
      const s = baseSize * 0.48;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.75);
      ctx.bezierCurveTo(-s * 1.1, s * 0.1, -s * 0.9, -s * 0.9, 0, -s * 0.28);
      ctx.bezierCurveTo(s * 0.9, -s * 0.9, s * 1.1, s * 0.1, 0, s * 0.75);
      ctx.fill();
      break;
    }
    case 'arrow_badge': {
      ctx.beginPath();
      ctx.moveTo(-baseSize * 0.48, 0);
      ctx.lineTo(baseSize * 0.35, 0);
      ctx.moveTo(baseSize * 0.08, -baseSize * 0.28);
      ctx.lineTo(baseSize * 0.38, 0);
      ctx.lineTo(baseSize * 0.08, baseSize * 0.28);
      ctx.stroke();
      break;
    }
    case 'warning': {
      const s = baseSize * 0.52;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.95, s * 0.78);
      ctx.lineTo(-s * 0.95, s * 0.78);
      ctx.closePath();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.35);
      ctx.lineTo(0, s * 0.25);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, s * 0.48, baseSize * 0.06, 0, Math.PI * 2);
      ctx.fillStyle = sticker.color;
      ctx.fill();
      break;
    }
    case 'sparkle': {
      const s = baseSize * 0.54;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.quadraticCurveTo(0, 0, s, 0);
      ctx.quadraticCurveTo(0, 0, 0, s);
      ctx.quadraticCurveTo(0, 0, -s, 0);
      ctx.quadraticCurveTo(0, 0, 0, -s);
      ctx.fill();
      break;
    }
    case 'approved': {
      const bw = baseSize * 1.65;
      const bh = baseSize * 0.62;
      ctx.rotate(-0.14);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.beginPath();
      ctx.roundRect(-bw / 2, -bh / 2, bw, bh, baseSize * 0.14);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = sticker.color;
      ctx.font = `800 ${Math.round(baseSize * 0.26)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('APPROVED', 0, 1);
      break;
    }
    case 'pin': {
      const s = baseSize * 0.48;
      ctx.beginPath();
      ctx.arc(0, -s * 0.25, s * 0.55, Math.PI, 0, false);
      ctx.lineTo(0, s * 0.92);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, -s * 0.25, s * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      break;
    }
  }
  ctx.restore();
}

function drawOverlayItem(
  ctx: CanvasRenderingContext2D,
  overlay: ImageOverlay,
  w: number,
  h: number
): void {
  const scaleFactor = Math.max(w, h) / 1000;

  if (overlay.kind === 'region_effect') {
    ctx.save();
    if (overlay.shape === 'lasso' && overlay.polygon && overlay.polygon.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(overlay.polygon[0].x * w, overlay.polygon[0].y * h);
      for (let i = 1; i < overlay.polygon.length; i++) {
        ctx.lineTo(overlay.polygon[i].x * w, overlay.polygon[i].y * h);
      }
      ctx.closePath();
      if (overlay.effect === 'redact') {
        ctx.fillStyle = overlay.color;
        ctx.fill();
      } else {
        ctx.clip();
        let minX = w;
        let minY = h;
        let maxX = 0;
        let maxY = 0;
        for (const pt of overlay.polygon) {
          minX = Math.min(minX, pt.x * w);
          minY = Math.min(minY, pt.y * h);
          maxX = Math.max(maxX, pt.x * w);
          maxY = Math.max(maxY, pt.y * h);
        }
        drawPixelatedArea(ctx, minX, minY, maxX - minX, maxY - minY, overlay.pixelSize * scaleFactor);
      }
    } else if (overlay.rect) {
      const rx = overlay.rect.x * w;
      const ry = overlay.rect.y * h;
      const rw = overlay.rect.w * w;
      const rh = overlay.rect.h * h;
      if (overlay.effect === 'redact') {
        ctx.fillStyle = overlay.color;
        ctx.fillRect(rx, ry, rw, rh);
      } else {
        drawPixelatedArea(ctx, rx, ry, rw, rh, overlay.pixelSize * scaleFactor);
      }
    }
    ctx.restore();
    return;
  }

  if (overlay.kind === 'stroke') {
    if (overlay.points.length === 0) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, overlay.size * scaleFactor);
    ctx.strokeStyle = overlay.color;
    ctx.globalAlpha = overlay.mode === 'markup' ? Math.min(overlay.opacity, 0.45) : overlay.opacity;
    ctx.beginPath();
    ctx.moveTo(overlay.points[0].x * w, overlay.points[0].y * h);
    if (overlay.points.length === 1) {
      ctx.lineTo(overlay.points[0].x * w + 0.1, overlay.points[0].y * h + 0.1);
    } else {
      for (let i = 1; i < overlay.points.length; i++) {
        ctx.lineTo(overlay.points[i].x * w, overlay.points[i].y * h);
      }
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (overlay.kind === 'shape') {
    const x1 = overlay.start.x * w;
    const y1 = overlay.start.y * h;
    const x2 = overlay.end.x * w;
    const y2 = overlay.end.y * h;
    ctx.save();
    ctx.globalAlpha = overlay.opacity;
    ctx.strokeStyle = overlay.color;
    ctx.fillStyle = overlay.color;
    ctx.lineWidth = Math.max(2, overlay.strokeWidth * scaleFactor);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (overlay.shape === 'rect') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1);
      const rh = Math.abs(y2 - y1);
      if (overlay.filled) {
        ctx.save();
        ctx.globalAlpha = overlay.opacity * 0.25;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.restore();
      }
      ctx.strokeRect(rx, ry, rw, rh);
    } else if (overlay.shape === 'ellipse') {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const radX = Math.max(1, Math.abs(x2 - x1) / 2);
      const radY = Math.max(1, Math.abs(y2 - y1) / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, radX, radY, 0, 0, Math.PI * 2);
      if (overlay.filled) {
        ctx.save();
        ctx.globalAlpha = overlay.opacity * 0.25;
        ctx.fill();
        ctx.restore();
      }
      ctx.stroke();
    } else if (overlay.shape === 'line' || overlay.shape === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (overlay.shape === 'arrow') {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = Math.max(12, overlay.strokeWidth * scaleFactor * 3.4);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - headLen * Math.cos(angle - Math.PI / 6),
          y2 - headLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - headLen * Math.cos(angle + Math.PI / 6),
          y2 - headLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (overlay.kind === 'text') {
    const px = overlay.x * w;
    const py = overlay.y * h;
    const size = Math.max(14, Math.round(overlay.fontSize * scaleFactor));
    ctx.save();
    ctx.font = `${overlay.italic ? 'italic ' : ''}${overlay.bold ? '700 ' : '500 '}${size}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = overlay.align;
    ctx.textBaseline = 'top';
    const lines = overlay.text.split('\n');
    const lineHeight = size * 1.25;

    if (overlay.bgColor) {
      let maxW = 0;
      for (const line of lines) {
        maxW = Math.max(maxW, ctx.measureText(line).width);
      }
      const padX = size * 0.35;
      const padY = size * 0.2;
      const boxH = lines.length * lineHeight + padY * 2;
      const boxX =
        overlay.align === 'center'
          ? px - maxW / 2 - padX
          : overlay.align === 'right'
            ? px - maxW - padX
            : px - padX;
      ctx.fillStyle = overlay.bgColor;
      ctx.beginPath();
      ctx.roundRect(boxX, py - padY, maxW + padX * 2, boxH, size * 0.22);
      ctx.fill();
    }

    ctx.fillStyle = overlay.color;
    lines.forEach((line, i) => {
      ctx.fillText(line, px, py + i * lineHeight);
    });
    ctx.restore();
    return;
  }

  if (overlay.kind === 'sticker') {
    drawStickerOnCanvas(ctx, overlay, w, h);
  }
}

export function renderImageEditStateToCanvas(
  canvas: HTMLCanvasElement,
  sourceImg: HTMLImageElement,
  state: ImageEditState,
  options: {
    maxPreviewDimension?: number | null;
    showOriginalOnly?: boolean;
    draftOverlay?: ImageOverlay | null;
  } = {}
): { width: number; height: number } {
  const natW = sourceImg.naturalWidth || 1;
  const natH = sourceImg.naturalHeight || 1;

  const effectiveState = options.showOriginalOnly ? createDefaultImageEditState() : state;
  const { width, height } = computeOutputDimensions(
    natW,
    natH,
    effectiveState,
    options.maxPreviewDimension ?? null
  );

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { width, height };

  ctx.clearRect(0, 0, width, height);

  if (effectiveState.backgroundColor) {
    ctx.fillStyle = effectiveState.backgroundColor;
    ctx.fillRect(0, 0, width, height);
  }

  // Step 1: Rotate/flip/straighten + CSS filters onto intermediate canvas
  const rotDims = computeRotatedDimensions(natW, natH, effectiveState.rotation);
  const fullScale = width / (effectiveState.crop ? rotDims.width * effectiveState.crop.w : rotDims.width);
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = Math.max(1, Math.round(rotDims.width * fullScale));
  baseCanvas.height = Math.max(1, Math.round(rotDims.height * fullScale));
  const bctx = baseCanvas.getContext('2d');
  if (!bctx) return { width, height };

  bctx.save();
  bctx.translate(baseCanvas.width / 2, baseCanvas.height / 2);
  bctx.rotate(((effectiveState.rotation + effectiveState.straighten) * Math.PI) / 180);
  bctx.scale(effectiveState.flipH ? -1 : 1, effectiveState.flipV ? -1 : 1);
  bctx.filter = buildCssFilterString(effectiveState, Math.min(1, fullScale));
  bctx.drawImage(
    sourceImg,
    (-natW * fullScale) / 2,
    (-natH * fullScale) / 2,
    natW * fullScale,
    natH * fullScale
  );
  bctx.restore();

  // Step 2: Crop & project onto main canvas
  if (effectiveState.crop) {
    const sx = effectiveState.crop.x * baseCanvas.width;
    const sy = effectiveState.crop.y * baseCanvas.height;
    const sw = effectiveState.crop.w * baseCanvas.width;
    const sh = effectiveState.crop.h * baseCanvas.height;
    ctx.drawImage(baseCanvas, sx, sy, sw, sh, 0, 0, width, height);
  } else {
    ctx.drawImage(baseCanvas, 0, 0, width, height);
  }

  if (options.showOriginalOnly) {
    return { width, height };
  }

  // Step 3: Global pixelate effect
  if (effectiveState.effects.pixelate > 0) {
    const block = Math.max(4, Math.round((effectiveState.effects.pixelate * Math.max(width, height)) / 800));
    drawPixelatedArea(ctx, 0, 0, width, height, block);
  }

  // Step 4: Pixel-level adjustments
  applyPixelPass(ctx, width, height, effectiveState);

  // Step 5: Soft Glow
  if (effectiveState.effects.glow > 0) {
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = width;
    glowCanvas.height = height;
    const gctx = glowCanvas.getContext('2d');
    if (gctx) {
      gctx.filter = `blur(${Math.max(4, (effectiveState.effects.glow / 100) * 18 * Math.min(1, fullScale))}px) brightness(120%)`;
      gctx.drawImage(canvas, 0, 0);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = (effectiveState.effects.glow / 100) * 0.45;
      ctx.drawImage(glowCanvas, 0, 0);
      ctx.restore();
    }
  }

  // Step 6: Vignette
  const vignetteStrength = Math.max(effectiveState.adjustments.vignette, effectiveState.effects.vignette);
  if (vignetteStrength > 0) {
    const grad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.25,
      width / 2,
      height / 2,
      Math.hypot(width, height) * 0.56
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${clamp((vignetteStrength / 100) * 0.82, 0, 0.85)})`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Step 7: Overlays (with isolated eraser layer so photo pixels stay intact)
  const allOverlays = options.draftOverlay
    ? [...effectiveState.overlays, options.draftOverlay]
    : effectiveState.overlays;

  const hasEraser = allOverlays.some((o) => o.kind === 'stroke' && o.mode === 'eraser');
  const overlayLayer = hasEraser ? document.createElement('canvas') : null;
  if (overlayLayer) {
    overlayLayer.width = width;
    overlayLayer.height = height;
  }
  const octx = overlayLayer ? overlayLayer.getContext('2d') : null;

  for (const overlay of allOverlays) {
    if (overlay.kind === 'region_effect') {
      drawOverlayItem(ctx, overlay, width, height);
    } else if (overlay.kind === 'stroke' && overlay.mode === 'eraser') {
      if (octx && overlay.points.length >= 2) {
        octx.save();
        octx.globalCompositeOperation = 'destination-out';
        octx.lineCap = 'round';
        octx.lineJoin = 'round';
        octx.lineWidth = Math.max(2, overlay.size * (Math.max(width, height) / 1000));
        octx.beginPath();
        octx.moveTo(overlay.points[0].x * width, overlay.points[0].y * height);
        for (let i = 1; i < overlay.points.length; i++) {
          octx.lineTo(overlay.points[i].x * width, overlay.points[i].y * height);
        }
        octx.stroke();
        octx.restore();
      }
    } else {
      drawOverlayItem(octx || ctx, overlay, width, height);
    }
  }

  if (overlayLayer) {
    ctx.drawImage(overlayLayer, 0, 0);
  }

  // Step 8: Border / Frame
  if (effectiveState.border.enabled && effectiveState.border.width > 0) {
    const bw = Math.max(2, Math.round((effectiveState.border.width * Math.max(width, height)) / 1000));
    ctx.save();
    ctx.strokeStyle = effectiveState.border.color;
    ctx.lineWidth = bw * 2;
    ctx.strokeRect(0, 0, width, height);
    ctx.restore();
  }

  // Step 9: Watermark
  if (effectiveState.watermark.enabled && effectiveState.watermark.text.trim()) {
    const wmSize = Math.max(14, Math.round(Math.min(width, height) * 0.042));
    const pad = Math.max(12, Math.round(wmSize * 0.9));
    ctx.save();
    ctx.globalAlpha = clamp(effectiveState.watermark.opacity, 0.1, 1);
    ctx.font = `600 ${wmSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = effectiveState.watermark.color;
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 6;

    const pos = effectiveState.watermark.position;
    if (pos === 'center') {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(effectiveState.watermark.text, width / 2, height / 2);
    } else if (pos === 'top-right') {
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(effectiveState.watermark.text, width - pad, pad);
    } else if (pos === 'bottom-left') {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(effectiveState.watermark.text, pad, height - pad);
    } else {
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(effectiveState.watermark.text, width - pad, height - pad);
    }
    ctx.restore();
  }

  return { width, height };
}

export function verifyDecodableImageDataUrl(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      reject(new Error('Encoded output is not a valid image data URL.'));
      return;
    }
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        resolve({ width: probe.naturalWidth, height: probe.naturalHeight });
      } else {
        reject(new Error('Encoded image failed dimension verification.'));
      }
    };
    probe.onerror = () => reject(new Error('Encoded image could not be decoded.'));
    probe.src = dataUrl;
  });
}
