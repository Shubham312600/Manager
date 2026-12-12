import React, { useEffect, useRef, useState } from 'react';
import {
  clamp,
  type CropRect,
  type EditToolId,
  type ImageEditState,
  type ImageEditorMode,
  type ImageOverlay,
  mapClientPointToNormalizedImage,
  type NormalizedPoint,
  renderImageEditStateToCanvas,
  type SelectionRegion,
  type ShapeKind,
  type StickerId,
} from '../lib/imageEditorEngine';

export interface ActiveToolOptions {
  brushColor: string;
  brushSize: number;
  brushOpacity: number;
  shapeKind: ShapeKind;
  shapeFilled: boolean;
  textDraft: string;
  textColor: string;
  textBgColor: string | null;
  textSize: number;
  textBold: boolean;
  textItalic: boolean;
  textAlign: 'left' | 'center' | 'right';
  stickerId: StickerId;
  stickerColor: string;
  stickerScale: number;
}

interface ImageEditorCanvasProps {
  sourceImg: HTMLImageElement | null;
  editState: ImageEditState;
  mode: ImageEditorMode;
  activeTool: EditToolId;
  toolOptions: ActiveToolOptions;
  zoom: number;
  pan: { x: number; y: number };
  compareOriginal: boolean;
  draftCrop: CropRect | null;
  selection: SelectionRegion | null;
  onZoomChange: (nextZoom: number) => void;
  onPanChange: (nextPan: { x: number; y: number }) => void;
  onResetViewport: () => void;
  onDraftCropChange: (rect: CropRect) => void;
  onSelectionChange: (sel: SelectionRegion | null) => void;
  onCommitOverlay: (overlay: ImageOverlay) => void;
  onMoveOverlay: (overlayId: string, x: number, y: number) => void;
  onCommitCurrentState: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const PREVIEW_MAX_EDGE = 960;

export const ImageEditorCanvas: React.FC<ImageEditorCanvasProps> = ({
  sourceImg,
  editState,
  mode,
  activeTool,
  toolOptions,
  zoom,
  pan,
  compareOriginal,
  draftCrop,
  selection,
  onZoomChange,
  onPanChange,
  onResetViewport,
  onDraftCropChange,
  onSelectionChange,
  onCommitOverlay,
  onMoveOverlay,
  onCommitCurrentState,
  onNotify,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [draftOverlay, setDraftOverlay] = useState<ImageOverlay | null>(null);
  const draftOverlayRef = useRef<ImageOverlay | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [bitmapSize, setBitmapSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    distance: number;
    zoom: number;
    center: { x: number; y: number };
    pan: { x: number; y: number };
  } | null>(null);
  const panStartRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
  } | null>(null);
  const lastTapRef = useRef<number>(0);

  const cropDragRef = useRef<{
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    startPt: NormalizedPoint;
    startRect: CropRect;
  } | null>(null);
  const selectStartRef = useRef<NormalizedPoint | null>(null);
  const lassoPointsRef = useRef<NormalizedPoint[]>([]);
  const draggingOverlayRef = useRef<{ id: string } | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const updateSize = (width: number, height: number) => {
      const nextW = Math.floor(width);
      const nextH = Math.floor(height);
      setStageSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
      );
    };

    const rect = stage.getBoundingClientRect();
    updateSize(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceImg) return;
    const frameId = window.requestAnimationFrame(() => {
      renderImageEditStateToCanvas(canvas, sourceImg, editState, {
        maxPreviewDimension: PREVIEW_MAX_EDGE,
        showOriginalOnly: compareOriginal,
        draftOverlay,
      });
      if (canvas.width > 0 && canvas.height > 0) {
        const nextW = canvas.width;
        const nextH = canvas.height;
        setBitmapSize((prev) =>
          prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
        );
      }
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [sourceImg, editState, compareOriginal, draftOverlay]);

  const getNormalizedPoint = (clientX: number, clientY: number): NormalizedPoint => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    return mapClientPointToNormalizedImage(clientX, clientY, canvas.getBoundingClientRect());
  };

  const cancelActiveDrawing = () => {
    draftOverlayRef.current = null;
    setDraftOverlay(null);
    selectStartRef.current = null;
    lassoPointsRef.current = [];
    cropDragRef.current = null;
    draggingOverlayRef.current = null;
  };

  const isPanMode = mode === 'view' || activeTool === 'pan';

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.cropHandle) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger pinch-to-zoom + pan takes priority and cancels drawing immediately
    if (pointersRef.current.size === 2) {
      cancelActiveDrawing();
      panStartRef.current = null;
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartRef.current = {
        distance: Math.max(10, dist),
        zoom,
        center: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
        pan: { ...pan },
      };
      return;
    }

    if (pointersRef.current.size > 2) return;

    if (isPanMode) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        if (zoom > 1.05) {
          onResetViewport();
        } else {
          onZoomChange(2.2);
        }
        return;
      }
      lastTapRef.current = now;
      panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      return;
    }

    if (!canvasRef.current || compareOriginal) return;

    const pt = getNormalizedPoint(e.clientX, e.clientY);

    // Drag existing text/sticker overlays when in text/sticker tool
    if (activeTool === 'text' || activeTool === 'sticker') {
      const hit = [...editState.overlays]
        .reverse()
        .find((o) => {
          if (o.kind !== 'text' && o.kind !== 'sticker') return false;
          return Math.hypot(o.x - pt.x, o.y - pt.y) < 0.08;
        });
      if (hit) {
        draggingOverlayRef.current = { id: hit.id };
        return;
      }
    }

    if (activeTool === 'brush' || activeTool === 'markup' || activeTool === 'eraser') {
      const overlay: ImageOverlay = {
        id: `str_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'stroke',
        mode: activeTool,
        points: [pt],
        color: toolOptions.brushColor,
        size: toolOptions.brushSize,
        opacity: activeTool === 'markup' ? Math.min(toolOptions.brushOpacity, 0.45) : toolOptions.brushOpacity,
      };
      draftOverlayRef.current = overlay;
      setDraftOverlay(overlay);
      return;
    }

    if (activeTool === 'shape') {
      const overlay: ImageOverlay = {
        id: `shp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'shape',
        shape: toolOptions.shapeKind,
        start: pt,
        end: pt,
        color: toolOptions.brushColor,
        strokeWidth: Math.max(3, Math.round(toolOptions.brushSize * 0.6)),
        opacity: toolOptions.brushOpacity,
        filled: toolOptions.shapeFilled,
      };
      draftOverlayRef.current = overlay;
      setDraftOverlay(overlay);
      return;
    }

    if (activeTool === 'text') {
      const txt = toolOptions.textDraft.trim();
      if (!txt) {
        onNotify('Type your label in the Text bar above, then tap the image to place it.', 'info');
        return;
      }
      onCommitOverlay({
        id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'text',
        text: txt,
        x: pt.x,
        y: pt.y,
        color: toolOptions.textColor,
        bgColor: toolOptions.textBgColor,
        fontSize: toolOptions.textSize,
        bold: toolOptions.textBold,
        italic: toolOptions.textItalic,
        align: toolOptions.textAlign,
      });
      return;
    }

    if (activeTool === 'sticker') {
      onCommitOverlay({
        id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'sticker',
        stickerId: toolOptions.stickerId,
        x: pt.x,
        y: pt.y,
        scale: toolOptions.stickerScale,
        color: toolOptions.stickerColor,
      });
      return;
    }

    if (activeTool === 'select') {
      selectStartRef.current = pt;
      onSelectionChange({ shape: 'rect', rect: { x: pt.x, y: pt.y, w: 0.01, h: 0.01 } });
      return;
    }

    if (activeTool === 'lasso') {
      lassoPointsRef.current = [pt];
      onSelectionChange({ shape: 'lasso', polygon: [pt] });
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const scaleRatio = dist / pinchStartRef.current.distance;
      const nextZoom = clamp(Number((pinchStartRef.current.zoom * scaleRatio).toFixed(2)), 0.5, 5);
      const center = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const dx = center.x - pinchStartRef.current.center.x;
      const dy = center.y - pinchStartRef.current.center.y;
      onZoomChange(nextZoom);
      onPanChange({ x: pinchStartRef.current.pan.x + dx, y: pinchStartRef.current.pan.y + dy });
      return;
    }

    if (cropDragRef.current && draftCrop) {
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      const { handle, startPt, startRect } = cropDragRef.current;
      const dx = pt.x - startPt.x;
      const dy = pt.y - startPt.y;
      let { x, y, w, h } = startRect;
      const minSize = 0.08;

      if (handle === 'move') {
        x = clamp(startRect.x + dx, 0, 1 - startRect.w);
        y = clamp(startRect.y + dy, 0, 1 - startRect.h);
      } else if (handle === 'nw') {
        const right = startRect.x + startRect.w;
        const bottom = startRect.y + startRect.h;
        x = clamp(startRect.x + dx, 0, right - minSize);
        y = clamp(startRect.y + dy, 0, bottom - minSize);
        w = right - x;
        h = bottom - y;
      } else if (handle === 'ne') {
        const bottom = startRect.y + startRect.h;
        y = clamp(startRect.y + dy, 0, bottom - minSize);
        w = clamp(startRect.w + dx, minSize, 1 - startRect.x);
        h = bottom - y;
      } else if (handle === 'sw') {
        const right = startRect.x + startRect.w;
        x = clamp(startRect.x + dx, 0, right - minSize);
        w = right - x;
        h = clamp(startRect.h + dy, minSize, 1 - startRect.y);
      } else if (handle === 'se') {
        w = clamp(startRect.w + dx, minSize, 1 - startRect.x);
        h = clamp(startRect.h + dy, minSize, 1 - startRect.y);
      }
      onDraftCropChange({ x, y, w, h });
      return;
    }

    if (panStartRef.current && isPanMode) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      onPanChange({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
      return;
    }

    if (draggingOverlayRef.current) {
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      onMoveOverlay(draggingOverlayRef.current.id, pt.x, pt.y);
      return;
    }

    if (draftOverlayRef.current) {
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      const cur = draftOverlayRef.current;
      if (cur.kind === 'stroke') {
        const last = cur.points[cur.points.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.0025) {
          const updated: ImageOverlay = { ...cur, points: [...cur.points, pt] };
          draftOverlayRef.current = updated;
          setDraftOverlay(updated);
        }
      } else if (cur.kind === 'shape') {
        const updated: ImageOverlay = { ...cur, end: pt };
        draftOverlayRef.current = updated;
        setDraftOverlay(updated);
      }
      return;
    }

    if (selectStartRef.current && activeTool === 'select') {
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      const s = selectStartRef.current;
      onSelectionChange({
        shape: 'rect',
        rect: {
          x: Math.min(s.x, pt.x),
          y: Math.min(s.y, pt.y),
          w: Math.max(0.01, Math.abs(pt.x - s.x)),
          h: Math.max(0.01, Math.abs(pt.y - s.y)),
        },
      });
      return;
    }

    if (lassoPointsRef.current.length > 0 && activeTool === 'lasso') {
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      const last = lassoPointsRef.current[lassoPointsRef.current.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.008) {
        lassoPointsRef.current = [...lassoPointsRef.current, pt];
        onSelectionChange({ shape: 'lasso', polygon: lassoPointsRef.current });
      }
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    panStartRef.current = null;
    cropDragRef.current = null;

    if (draggingOverlayRef.current) {
      draggingOverlayRef.current = null;
      onCommitCurrentState();
    }

    if (draftOverlayRef.current) {
      const finished = draftOverlayRef.current;
      draftOverlayRef.current = null;
      setDraftOverlay(null);
      if (finished.kind === 'shape') {
        const dist = Math.hypot(finished.end.x - finished.start.x, finished.end.y - finished.start.y);
        if (dist > 0.008) onCommitOverlay(finished);
      } else {
        onCommitOverlay(finished);
      }
    }

    selectStartRef.current = null;
    if (lassoPointsRef.current.length > 0 && lassoPointsRef.current.length < 3) {
      onSelectionChange(null);
    }
    lassoPointsRef.current = [];
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.15 : -0.15;
      onZoomChange(clamp(Number((zoom + step).toFixed(2)), 0.5, 5));
    }
  };

  const startCropHandleDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    if (!draftCrop) return;
    e.stopPropagation();
    stageRef.current?.setPointerCapture(e.pointerId);
    cropDragRef.current = {
      handle,
      startPt: getNormalizedPoint(e.clientX, e.clientY),
      startRect: { ...draftCrop },
    };
  };

  const cursorClass = isPanMode
    ? zoom > 1
      ? 'cursor-grab active:cursor-grabbing'
      : 'cursor-default'
    : activeTool === 'crop'
      ? 'cursor-move'
      : 'cursor-crosshair';

  let fittedFrameStyle: React.CSSProperties | undefined;
  if (stageSize.width > 0 && stageSize.height > 0 && bitmapSize.width > 0 && bitmapSize.height > 0) {
    const availW = Math.max(40, stageSize.width - 24);
    const availH = Math.max(40, stageSize.height - 20);
    const scale = Math.min(availW / bitmapSize.width, availH / bitmapSize.height);
    fittedFrameStyle = {
      width: `${Math.max(1, Math.floor(bitmapSize.width * scale))}px`,
      height: `${Math.max(1, Math.floor(bitmapSize.height * scale))}px`,
    };
  }

  return (
    <div
      ref={stageRef}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onWheel={handleWheel}
      style={{ touchAction: 'none' }}
      className={`relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden select-none bg-[#060512] ${cursorClass}`}
    >
      <div
        className="relative w-full h-full flex items-center justify-center will-change-transform"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transition: pinchStartRef.current || panStartRef.current ? 'none' : 'transform 120ms ease-out',
        }}
      >
        <div
          className="relative shrink-0 inline-flex items-center justify-center rounded-lg overflow-hidden shadow-2xl ring-1 ring-white/10"
          style={{
            ...fittedFrameStyle,
            backgroundImage:
              'linear-gradient(45deg, #17162a 25%, transparent 25%), linear-gradient(-45deg, #17162a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #17162a 75%), linear-gradient(-45deg, transparent 75%, #17162a 75%)',
            backgroundSize: '18px 18px',
            backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0px',
            backgroundColor: '#0e0d1d',
          }}
        >
          <canvas
            ref={canvasRef}
            data-testid="image-editor-canvas"
            className={fittedFrameStyle ? 'block w-full h-full' : 'block max-w-full max-h-full w-auto h-auto'}
          />

          {/* Interactive Crop Overlay */}
          {mode === 'edit' && activeTool === 'crop' && draftCrop && !compareOriginal && (
            <div className="absolute inset-0 pointer-events-none">
              <div
                className="absolute border-2 border-white shadow-[0_0_0_9999px_rgba(4,4,14,0.62)] pointer-events-auto"
                style={{
                  left: `${draftCrop.x * 100}%`,
                  top: `${draftCrop.y * 100}%`,
                  width: `${draftCrop.w * 100}%`,
                  height: `${draftCrop.h * 100}%`,
                }}
              >
                <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/25" />
                  ))}
                </div>

                <button
                  type="button"
                  data-crop-handle="move"
                  aria-label="Move crop frame"
                  onPointerDown={(e) => startCropHandleDrag(e, 'move')}
                  className="absolute inset-3 cursor-move bg-transparent"
                />

                {(
                  [
                    { id: 'nw', cls: '-top-2.5 -left-2.5', label: 'Resize top-left crop corner' },
                    { id: 'ne', cls: '-top-2.5 -right-2.5', label: 'Resize top-right crop corner' },
                    { id: 'sw', cls: '-bottom-2.5 -left-2.5', label: 'Resize bottom-left crop corner' },
                    { id: 'se', cls: '-bottom-2.5 -right-2.5', label: 'Resize bottom-right crop corner' },
                  ] as const
                ).map((corner) => (
                  <button
                    key={corner.id}
                    type="button"
                    data-crop-handle={corner.id}
                    aria-label={corner.label}
                    onPointerDown={(e) => startCropHandleDrag(e, corner.id)}
                    className={`absolute ${corner.cls} w-6 h-6 rounded-full bg-[#6d4aff] border-2 border-white shadow-lg cursor-nwse-resize`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Active Rectangle Selection Overlay */}
          {mode === 'edit' && selection?.shape === 'rect' && selection.rect && !compareOriginal && (
            <div
              className="absolute border-2 border-dashed border-cyan-300 bg-cyan-400/15 pointer-events-none"
              style={{
                left: `${selection.rect.x * 100}%`,
                top: `${selection.rect.y * 100}%`,
                width: `${selection.rect.w * 100}%`,
                height: `${selection.rect.h * 100}%`,
              }}
            />
          )}

          {/* Active Lasso Polygon Overlay */}
          {mode === 'edit' &&
            selection?.shape === 'lasso' &&
            selection.polygon &&
            selection.polygon.length >= 2 &&
            !compareOriginal && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                <polygon
                  points={selection.polygon.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                  fill="rgba(34, 211, 238, 0.18)"
                  stroke="#67e8f9"
                  strokeWidth="0.7"
                  strokeDasharray="2 1.2"
                />
              </svg>
            )}
        </div>
      </div>

      {compareOriginal && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-amber-500/90 text-slate-950 text-[11px] font-bold tracking-wide shadow-lg pointer-events-none">
          Original (Before)
        </div>
      )}
    </div>
  );
};
