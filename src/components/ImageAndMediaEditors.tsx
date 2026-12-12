import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Code2,
  ExternalLink,
  FlipHorizontal2,
  FlipVertical2,
  Loader2,
  Paintbrush,
  RotateCw,
  Save,
  Scissors,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  loadFileAsBlobUrl,
  loadFileAsUint8Array,
  openItemWithExternalApp,
  resolveFileMediaSource,
  saveFileBinaryBytes,
} from '../lib/fileMediaLoader';
import { encodePcmToWav } from '../lib/universalFormatParsers';
import type { StorageItem } from '../types/fileManager';
import { FileIcon } from './FileIcon';

interface ImageStudioProps {
  item: StorageItem;
  onSaved?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ImageStudioEditor: React.FC<ImageStudioProps> = ({ item, onSaved, onNotify }) => {
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const isSvg = ext === 'svg';

  const [mode, setMode] = useState<'view' | 'edit' | 'svg_code'>('view');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [triedBlobFallback, setTriedBlobFallback] = useState(false);

  // View state
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);

  // Canvas Edit state
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [grayscale, setGrayscale] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [drawEnabled, setDrawEnabled] = useState(false);
  const [brushColor, setBrushColor] = useState('#3b82f6');
  const [brushSize, setBrushSize] = useState(5);
  const [strokes, setStrokes] = useState<
    Array<{ color: string; size: number; points: Array<{ x: number; y: number }> }>
  >([]);

  // SVG Code state
  const [svgSource, setSvgSource] = useState('');

  const activeBlobRef = useRef<string | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMediaError(null);
    setTriedBlobFallback(false);
    setZoom(1);
    setRotation(0);

    resolveFileMediaSource(item)
      .then((res) => {
        if (cancelled) {
          if (res.revokeOnCleanup) URL.revokeObjectURL(res.url);
          return;
        }
        if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = res.revokeOnCleanup ? res.url : null;
        setMediaUrl(res.url);
      })
      .catch((err) => {
        if (!cancelled) setMediaError(err instanceof Error ? err.message : 'Unable to load image.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    if (isSvg) {
      api
        .readTextContent(item.storageProviderId, item.accountId, item.path)
        .then((res) => {
          if (!cancelled) setSvgSource(res.content);
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      if (activeBlobRef.current) {
        URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = null;
      }
    };
  }, [item, isSvg]);

  const triggerBlobFallback = async (msg: string) => {
    if (triedBlobFallback) {
      setMediaError(msg);
      return;
    }
    setTriedBlobFallback(true);
    try {
      const res = await loadFileAsBlobUrl(item);
      if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
      activeBlobRef.current = res.url;
      setMediaUrl(res.url);
      setMediaError(null);
    } catch {
      setMediaError(msg);
    }
  };

  // Render Canvas whenever filters/transforms/strokes update
  useEffect(() => {
    if (mode !== 'edit' || !mediaUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImageRef.current = img;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rotated = rotation % 180 !== 0;
      canvas.width = rotated ? img.naturalHeight : img.naturalWidth;
      canvas.height = rotated ? img.naturalWidth : img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
      ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%) grayscale(${grayscale}%)`;
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      ctx.restore();

      // Overlay freehand strokes
      for (const stroke of strokes) {
        if (stroke.points.length < 2) continue;
        ctx.save();
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.size;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
        }
        ctx.stroke();
        ctx.restore();
      }
    };
    img.src = mediaUrl;
  }, [mode, mediaUrl, brightness, contrast, saturation, grayscale, rotation, flipH, flipV, strokes]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleSaveCanvas = async (format: 'png' | 'jpeg' | 'webp' = 'png') => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSaving(true);
    try {
      const mimeType =
        format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
      const dataUrl = canvas.toDataURL(mimeType, 0.92);
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const keepOriginal =
        (format === 'png' && ext === 'png') ||
        (format === 'jpeg' && (ext === 'jpg' || ext === 'jpeg')) ||
        (format === 'webp' && ext === 'webp');
      const targetPath = keepOriginal
        ? item.path
        : `${item.path.replace(/\.[^.]+$/, '')}_edited.${format === 'jpeg' ? 'jpg' : format}`;

      await api.saveBinaryContent(item.storageProviderId, item.accountId, targetPath, base64);
      onNotify(`Saved image "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save image.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSvg = async () => {
    setSaving(true);
    try {
      await api.saveTextContent(item.storageProviderId, item.accountId, item.path, svgSource);
      const blob = new Blob([svgSource], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
      activeBlobRef.current = url;
      setMediaUrl(url);
      onNotify(`Saved SVG "${item.name}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save SVG.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-slate-950">
      {/* Sub-toolbar */}
      <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMode('view')}
            className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer ${
              mode === 'view' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            View
          </button>
          {!isSvg && (
            <button
              type="button"
              onClick={() => setMode('edit')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                mode === 'edit' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Edit &amp; Draw
            </button>
          )}
          {isSvg && (
            <button
              type="button"
              onClick={() => setMode('svg_code')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                mode === 'svg_code' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Edit SVG Code
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {mode === 'view' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="font-mono tabular-nums w-11 text-center">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                aria-label="Rotate 90 degrees"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            </>
          )}

          {mode === 'edit' && (
            <>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                aria-label="Rotate image"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setFlipH((v) => !v)}
                aria-label="Flip horizontal"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setFlipV((v) => !v)}
                aria-label="Flip vertical"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDrawEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                  drawEnabled ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 hover:bg-slate-700'
                }`}
              >
                <Paintbrush className="w-3.5 h-3.5" /> Draw
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  void handleSaveCanvas(
                    ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : ext === 'webp' ? 'webp' : 'png'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Image'}
              </button>
            </>
          )}

          {mode === 'svg_code' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveSvg()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save SVG'}
            </button>
          )}
        </div>
      </div>

      {/* Main Content */}
      {mode === 'svg_code' ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 bg-white dark:bg-[#0f1626]">
          <textarea
            aria-label="SVG vector source editor"
            value={svgSource}
            onChange={(e) => setSvgSource(e.target.value)}
            spellCheck={false}
            className="w-full h-full min-h-[260px] p-4 font-mono text-xs bg-slate-950 text-slate-100 border-b md:border-b-0 md:border-r border-slate-800 focus:outline-none"
          />
          <div className="p-6 flex items-center justify-center bg-slate-100 dark:bg-slate-900 overflow-auto">
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgSource)}`}
              alt={item.name}
              className="max-w-full max-h-full object-contain"
            />
          </div>
        </div>
      ) : mode === 'edit' ? (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-4 bg-slate-950">
            <canvas
              ref={canvasRef}
              aria-label="Editable image canvas"
              onPointerDown={(e) => {
                if (!drawEnabled) return;
                drawingRef.current = true;
                const pt = getCanvasPoint(e);
                setStrokes((prev) => [...prev, { color: brushColor, size: brushSize, points: [pt] }]);
              }}
              onPointerMove={(e) => {
                if (!drawEnabled || !drawingRef.current) return;
                const pt = getCanvasPoint(e);
                setStrokes((prev) => {
                  const copy = [...prev];
                  const last = copy[copy.length - 1];
                  if (last) last.points = [...last.points, pt];
                  return copy;
                });
              }}
              onPointerUp={() => {
                drawingRef.current = false;
              }}
              className={`max-w-full max-h-full object-contain rounded-lg shadow-xl border border-slate-800 ${
                drawEnabled ? 'cursor-crosshair touch-none' : ''
              }`}
            />
          </div>
          <aside className="lg:w-64 border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-900 p-4 space-y-3.5 text-xs text-slate-200 overflow-auto">
            <div>
              <div className="flex justify-between mb-1">
                <span>Brightness</span>
                <span className="font-mono tabular-nums">{brightness}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={200}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="w-full accent-blue-500"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span>Contrast</span>
                <span className="font-mono tabular-nums">{contrast}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={200}
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
                className="w-full accent-blue-500"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span>Saturation</span>
                <span className="font-mono tabular-nums">{saturation}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={200}
                value={saturation}
                onChange={(e) => setSaturation(Number(e.target.value))}
                className="w-full accent-blue-500"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span>Grayscale</span>
                <span className="font-mono tabular-nums">{grayscale}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={grayscale}
                onChange={(e) => setGrayscale(Number(e.target.value))}
                className="w-full accent-blue-500"
              />
            </div>
            {drawEnabled && (
              <div className="pt-2 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span>Brush Color</span>
                  <input
                    type="color"
                    value={brushColor}
                    onChange={(e) => setBrushColor(e.target.value)}
                    className="w-8 h-6 rounded cursor-pointer"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Brush Size ({brushSize}px)</span>
                  <input
                    type="range"
                    min={1}
                    max={28}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="w-24 accent-amber-500"
                  />
                </div>
              </div>
            )}
            <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setBrightness(100);
                  setContrast(100);
                  setSaturation(100);
                  setGrayscale(0);
                  setFlipH(false);
                  setFlipV(false);
                  setRotation(0);
                  setStrokes([]);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => void handleSaveCanvas('webp')}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                Save WebP
              </button>
            </div>
          </aside>
        </div>
      ) : (
        <div className="flex-1 min-h-[360px] flex items-center justify-center bg-slate-950 overflow-auto p-4 sm:p-6">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-slate-300 text-sm">
              <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
              Loading image...
            </div>
          ) : mediaError || !mediaUrl ? (
            <div className="max-w-sm text-center space-y-3 bg-slate-900 border border-slate-800 rounded-2xl p-5">
              <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
              <div className="text-sm font-semibold text-white">Unable to decode image inline</div>
              <p className="text-xs text-slate-400">{mediaError}</p>
              <button
                type="button"
                onClick={async () => {
                  const res = await openItemWithExternalApp(item);
                  onNotify(res.message, res.ok ? 'info' : 'error');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                Open with Installed App
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3">
              <img
                src={mediaUrl}
                alt={item.name}
                referrerPolicy="no-referrer"
                onLoad={(e) =>
                  setImgDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
                }
                onError={() =>
                  void triggerBlobFallback(
                    'This image codec is not supported by the browser engine. Use Open with Installed App.'
                  )
                }
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 180ms ease-out',
                }}
                className="max-w-full max-h-[65vh] object-contain rounded-lg shadow-lg"
              />
              {imgDims && (
                <div className="text-xs font-mono tabular-nums text-slate-400">
                  {imgDims.w} × {imgDims.h} px · {rotation}°
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ==================== Audio & Video Studio Player + Trim / Frame Capture ==================== */

export const MediaStudioPlayer: React.FC<ImageStudioProps> = ({ item, onSaved, onNotify }) => {
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const isAudio = [
    'mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'aiff', 'wma', 'mid', 'midi',
  ].includes(ext);

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [triedBlobFallback, setTriedBlobFallback] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Audio Trim state
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(5);
  const [trimming, setTrimming] = useState(false);

  const activeBlobRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMediaError(null);
    setTriedBlobFallback(false);

    resolveFileMediaSource(item)
      .then((res) => {
        if (cancelled) {
          if (res.revokeOnCleanup) URL.revokeObjectURL(res.url);
          return;
        }
        if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = res.revokeOnCleanup ? res.url : null;
        setMediaUrl(res.url);
      })
      .catch((err) => {
        if (!cancelled) setMediaError(err instanceof Error ? err.message : 'Unable to load media.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (activeBlobRef.current) {
        URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = null;
      }
    };
  }, [item]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  const triggerBlobFallback = async (msg: string) => {
    if (triedBlobFallback) {
      setMediaError(msg);
      return;
    }
    setTriedBlobFallback(true);
    try {
      const res = await loadFileAsBlobUrl(item);
      if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
      activeBlobRef.current = res.url;
      setMediaUrl(res.url);
      setMediaError(null);
    } catch {
      setMediaError(msg);
    }
  };

  const handleCaptureVideoFrame = async () => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth) {
      onNotify('Play or load a frame before capturing.', 'error');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = vid.videoWidth;
      canvas.height = vid.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(vid, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const targetPath = `${item.path.replace(/\.[^.]+$/, '')}_frame_${Math.round(vid.currentTime)}s.png`;
      await api.saveBinaryContent(item.storageProviderId, item.accountId, targetPath, base64);
      onNotify(`Saved snapshot "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to capture video frame.', 'error');
    }
  };

  const handleTrimAudioToWav = async () => {
    if (trimEnd <= trimStart) {
      onNotify('End time must be greater than start time.', 'error');
      return;
    }
    setTrimming(true);
    try {
      const rawBytes = await loadFileAsUint8Array(item);
      const copyBuf = new ArrayBuffer(rawBytes.byteLength);
      new Uint8Array(copyBuf).set(rawBytes);
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(copyBuf);
      const sr = decoded.sampleRate;
      const startSample = Math.max(0, Math.floor(trimStart * sr));
      const endSample = Math.min(decoded.length, Math.floor(trimEnd * sr));
      if (endSample <= startSample) {
        await ctx.close();
        throw new Error('Selected trim range is outside the audio duration.');
      }
      const channels: Float32Array[] = [];
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        channels.push(decoded.getChannelData(c).slice(startSample, endSample));
      }
      await ctx.close();
      const wavBytes = encodePcmToWav(channels, sr);
      const targetPath = `${item.path.replace(/\.[^.]+$/, '')}_trimmed.wav`;
      await saveFileBinaryBytes(item, wavBytes, targetPath);
      onNotify(`Saved trimmed audio "${targetPath.split('/').pop()}"`, 'success');
      onSaved?.();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'This audio format cannot be decoded for trimming.',
        'error'
      );
    } finally {
      setTrimming(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-slate-950">
      <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">Speed:</span>
          {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
            <button
              key={rate}
              type="button"
              onClick={() => setPlaybackRate(rate)}
              className={`px-2 py-1 rounded-md font-mono tabular-nums cursor-pointer ${
                playbackRate === rate ? 'bg-blue-600 text-white' : 'bg-slate-800 hover:bg-slate-700'
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>

        {!isAudio && (
          <button
            type="button"
            onClick={() => void handleCaptureVideoFrame()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" /> Save Frame PNG
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 overflow-auto">
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-slate-300 text-sm">
            <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
            Loading media...
          </div>
        ) : mediaError || !mediaUrl ? (
          <div className="text-center space-y-3 max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-sm text-rose-300">{mediaError || 'Unable to play media.'}</p>
            <button
              type="button"
              onClick={async () => {
                const res = await openItemWithExternalApp(item);
                onNotify(res.message, res.ok ? 'info' : 'error');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              Open with External Player
            </button>
          </div>
        ) : isAudio ? (
          <div className="w-full max-w-xl space-y-5">
            <div className="text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-blue-500/15 text-blue-400 mx-auto inline-flex items-center justify-center">
                <FileIcon isDirectory={false} extension={item.extension} mimeType={item.mimeType} size="lg" />
              </div>
              <div className="text-sm font-semibold text-white truncate">{item.name}</div>
              <audio
                ref={audioRef}
                controls
                src={mediaUrl}
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration;
                  if (Number.isFinite(dur) && dur > 0) setTrimEnd(Number(dur.toFixed(1)));
                }}
                onError={() =>
                  void triggerBlobFallback(
                    'This audio codec is not natively playable in WebView. Open with an external audio app.'
                  )
                }
                className="w-full"
              />
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3 text-xs text-slate-200">
              <div className="font-semibold flex items-center gap-1.5">
                <Scissors className="w-4 h-4 text-emerald-400" />
                Trim &amp; Export WAV Clip
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-400">Start (sec)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={trimStart}
                    onChange={(e) => setTrimStart(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">End (sec)</span>
                  <input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={trimEnd}
                    onChange={(e) => setTrimEnd(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 font-mono"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={trimming}
                onClick={() => void handleTrimAudioToWav()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {trimming ? 'Encoding WAV...' : 'Save Trimmed .WAV'}
              </button>
            </div>
          </div>
        ) : (
          <video
            ref={videoRef}
            controls
            playsInline
            src={mediaUrl}
            onError={() =>
              void triggerBlobFallback(
                'This video codec is not supported by the built-in player. Open with an external video app.'
              )
            }
            className="max-w-full max-h-[70vh] rounded-xl"
          />
        )}
      </div>
    </div>
  );
};
