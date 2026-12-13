import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Code2,
  Copy,
  Crop,
  Droplet,
  Edit3,
  Eraser,
  ExternalLink,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  Folder,
  Frame,
  Highlighter,
  Image as ImageIcon,
  Info,
  Lasso,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  MoreVertical,
  MousePointer2,
  Paintbrush,
  Palette,
  PenTool,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Scaling,
  Share2,
  Sliders,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Square,
  Type,
  Undo2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  loadFileAsBlobUrl,
  openItemWithExternalApp,
  resolveFileMediaSource,
  shareItemExternally,
} from '../lib/fileMediaLoader';
import {
  type AdjustmentParams,
  buildCopyFilePath,
  clamp,
  cloneEditState,
  computeAutoEnhanceFromStats,
  computeCropRectForAspect,
  computeOutputDimensions,
  createDefaultImageEditState,
  createEditHistory,
  type CropAspectPreset,
  type CropRect,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EFFECTS,
  type EditHistoryStack,
  type EditToolId,
  type EditWorkspaceTab,
  type EffectParams,
  type ExportConfig,
  FILTER_PRESETS,
  type FilterPresetId,
  hasUnsavedImageEdits,
  type ImageEditState,
  type ImageEditorMode,
  type ImageOverlay,
  measureImageLumaStats,
  pushEditHistory,
  redoEditHistory,
  renderImageEditStateToCanvas,
  type SelectionRegion,
  undoEditHistory,
  verifyDecodableImageDataUrl,
} from '../lib/imageEditorEngine';
import type { SmartSaveResult, StorageItem } from '../types/fileManager';
import { type ActiveToolOptions, ImageEditorCanvas } from './ImageEditorCanvas';
import {
  EditWorkspacePanel,
  ImageInfoModal,
  ResetConfirmDialog,
  ResizeImageModal,
  SaveExportModal,
  ToolSettingsBar,
  UnsavedConfirmDialog,
} from './ImageEditorPanels';
import { UniversalSmartSaveModal } from './UniversalSmartSaveModal';

export interface ImageStudioProps {
  item: StorageItem;
  fullScreen?: boolean;
  onToggleFullScreen?: () => void;
  onClose?: () => void;
  onOpenWith?: (item: StorageItem) => void;
  onSaved?: () => void;
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
  beforeCloseGuardRef?: React.MutableRefObject<(() => boolean) | null>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ImageStudioEditor: React.FC<ImageStudioProps> = ({
  item,
  fullScreen = false,
  onToggleFullScreen,
  onClose,
  onOpenWith,
  onSaved,
  onGoToFile,
  onOpenTrash,
  beforeCloseGuardRef,
  onNotify,
}) => {
  const ext = (item.extension || item.name.split('.').pop() || '').toLowerCase();
  const isSvg = ext === 'svg';

  const [mode, setMode] = useState<ImageEditorMode>('view');
  const [canvasFullscreen, setCanvasFullscreen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [triedBlobFallback, setTriedBlobFallback] = useState(false);

  // Non-destructive edit state + history stack (shared across View & Edit modes)
  const [history, setHistory] = useState<EditHistoryStack>(() => createEditHistory());
  const [liveState, setLiveState] = useState<ImageEditState>(() => createDefaultImageEditState());
  const [savedBaseline, setSavedBaseline] = useState<ImageEditState>(() =>
    createDefaultImageEditState()
  );

  // Viewport zoom & pan
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [compareOriginal, setCompareOriginal] = useState(false);

  // Edit tools & active workspace tab
  const [activeTool, setActiveTool] = useState<EditToolId>('pan');
  const [activeTab, setActiveTab] = useState<EditWorkspaceTab>('adjust');
  const [cropAspect, setCropAspect] = useState<CropAspectPreset>('free');
  const [draftCrop, setDraftCrop] = useState<CropRect | null>(null);
  const [selection, setSelection] = useState<SelectionRegion | null>(null);

  const [toolOptions, setToolOptions] = useState<ActiveToolOptions>({
    brushColor: '#ef4444',
    brushSize: 10,
    brushOpacity: 1,
    shapeKind: 'rect',
    shapeFilled: false,
    textDraft: '',
    textColor: '#ffffff',
    textBgColor: 'rgba(15,23,42,0.75)',
    textSize: 36,
    textBold: true,
    textItalic: false,
    textAlign: 'center',
    stickerId: 'check',
    stickerColor: '#22c55e',
    stickerScale: 1,
  });

  // Modals & bottom sheets
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveResult, setSaveResult] = useState<SmartSaveResult | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [svgSaveModalOpen, setSvgSaveModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [resizeModalOpen, setResizeModalOpen] = useState(false);
  const [infoModalOpen, setInfoModalOpen] = useState(false);
  const [overflowSheetOpen, setOverflowSheetOpen] = useState(false);
  const [unsavedConfirmOpen, setUnsavedConfirmOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState(item.name);

  // SVG Source Editor state (preserved for .svg files)
  const [svgCode, setSvgCode] = useState('');
  const [svgOriginal, setSvgOriginal] = useState('');

  const activeBlobRef = useRef<string | null>(null);
  const historyRef = useRef(history);
  historyRef.current = history;

  const isDirty = useMemo(() => {
    const imgDirty = hasUnsavedImageEdits(liveState, savedBaseline);
    const svgDirty = isSvg && svgCode !== svgOriginal;
    return imgDirty || svgDirty;
  }, [liveState, savedBaseline, isSvg, svgCode, svgOriginal]);

  useEffect(() => {
    if (!beforeCloseGuardRef) return;
    beforeCloseGuardRef.current = () => {
      if (isDirty) {
        setUnsavedConfirmOpen(true);
        return false;
      }
      return true;
    };
    return () => {
      beforeCloseGuardRef.current = null;
    };
  }, [beforeCloseGuardRef, isDirty]);

  const outputDims = useMemo(() => {
    if (!naturalDims) return { width: 0, height: 0 };
    return computeOutputDimensions(naturalDims.w, naturalDims.h, liveState, null);
  }, [naturalDims, liveState]);

  // Load media source on item change
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setSourceImg(null);
    setNaturalDims(null);
    setTriedBlobFallback(false);
    setMode('view');
    setActiveTool('pan');
    setDraftCrop(null);
    setSelection(null);
    setCompareOriginal(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRenameDraft(item.name);

    const fresh = createDefaultImageEditState();
    setLiveState(fresh);
    setSavedBaseline(cloneEditState(fresh));
    setHistory(createEditHistory(fresh));

    resolveFileMediaSource(item)
      .then((res) => {
        if (cancelled) {
          if (res.revokeOnCleanup) URL.revokeObjectURL(res.url);
          return;
        }
        if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = res.revokeOnCleanup ? res.url : null;
        setSourceUrl(res.url);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load image.');
          setLoading(false);
        }
      });

    if (isSvg) {
      api
        .readTextContent(item.storageProviderId, item.accountId, item.path)
        .then((res) => {
          if (!cancelled) {
            setSvgCode(res.content);
            setSvgOriginal(res.content);
          }
        })
        .catch(() => {
          // Non-fatal if SVG text read fails
        });
    }

    return () => {
      cancelled = true;
      if (activeBlobRef.current) {
        URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = null;
      }
    };
  }, [item, isSvg]);

  // Decode image element from resolved URL (with blob fallback)
  useEffect(() => {
    if (!sourceUrl) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      setSourceImg(img);
      setNaturalDims({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
      setLoadError(null);
      setLoading(false);
    };
    img.onerror = async () => {
      if (cancelled) return;
      if (!triedBlobFallback) {
        setTriedBlobFallback(true);
        try {
          const fallback = await loadFileAsBlobUrl(item);
          if (cancelled) {
            URL.revokeObjectURL(fallback.url);
            return;
          }
          if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
          activeBlobRef.current = fallback.url;
          setSourceUrl(fallback.url);
          return;
        } catch {
          // Fall through to clear error state
        }
      }
      setLoadError(
        'This image format could not be decoded natively in WebView. Use "Open with" to view in an external app.'
      );
      setLoading(false);
    };
    img.src = sourceUrl;

    return () => {
      cancelled = true;
    };
  }, [sourceUrl, item, triedBlobFallback]);

  const commitState = useCallback((next: ImageEditState) => {
    const cloned = cloneEditState(next);
    setLiveState(cloned);
    setHistory((prev) => pushEditHistory(prev, cloned));
  }, []);

  const commitCurrentLiveState = useCallback(() => {
    setHistory((prev) => pushEditHistory(prev, liveState));
  }, [liveState]);

  const handleUndo = useCallback(() => {
    const undone = undoEditHistory(historyRef.current);
    if (undone === historyRef.current) return;
    historyRef.current = undone;
    setHistory(undone);
    setLiveState(cloneEditState(undone.present));
  }, []);

  const handleRedo = useCallback(() => {
    const redone = redoEditHistory(historyRef.current);
    if (redone === historyRef.current) return;
    historyRef.current = redone;
    setHistory(redone);
    setLiveState(cloneEditState(redone.present));
  }, []);

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Escape') {
        if (saveModalOpen) setSaveModalOpen(false);
        else if (resizeModalOpen) setResizeModalOpen(false);
        else if (infoModalOpen) setInfoModalOpen(false);
        else if (overflowSheetOpen) setOverflowSheetOpen(false);
        else if (renameModalOpen) setRenameModalOpen(false);
        else if (unsavedConfirmOpen) setUnsavedConfirmOpen(false);
        else if (resetConfirmOpen) setResetConfirmOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    saveModalOpen,
    resizeModalOpen,
    infoModalOpen,
    overflowSheetOpen,
    renameModalOpen,
    unsavedConfirmOpen,
    resetConfirmOpen,
  ]);

  const resetViewport = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setZoomMenuOpen(false);
  };

  const handleRequestClose = () => {
    if (isDirty) {
      setUnsavedConfirmOpen(true);
    } else {
      onClose?.();
    }
  };

  const handleRotate90 = () => {
    commitState({
      ...liveState,
      rotation: (liveState.rotation + 90) % 360,
    });
  };

  const handleFlip = (axis: 'h' | 'v') => {
    commitState({
      ...liveState,
      flipH: axis === 'h' ? !liveState.flipH : liveState.flipH,
      flipV: axis === 'v' ? !liveState.flipV : liveState.flipV,
    });
  };

  const handlePatchAdjustments = (patch: Partial<AdjustmentParams>) => {
    setLiveState((prev) => ({
      ...prev,
      adjustments: { ...prev.adjustments, ...patch },
    }));
  };

  const handleSelectFilter = (filterId: FilterPresetId) => {
    const preset = FILTER_PRESETS.find((p) => p.id === filterId);
    commitState({
      ...liveState,
      filter: filterId,
      adjustments: {
        ...DEFAULT_ADJUSTMENTS,
        ...(preset?.adjustments || {}),
      },
    });
  };

  const handlePatchEffects = (patch: Partial<EffectParams>) => {
    setLiveState((prev) => ({
      ...prev,
      effects: { ...prev.effects, ...patch },
    }));
  };

  const handleApplyEnhance = (kind: 'auto' | 'contrast' | 'doc_clarity' | 'sharpen' | 'denoise') => {
    if (kind === 'auto') {
      const stats = sourceImg
        ? measureImageLumaStats(sourceImg)
        : { meanLuma: 118, stdLuma: 42, meanSaturation: 0.28 };
      const patch = computeAutoEnhanceFromStats(stats);
      commitState({
        ...liveState,
        adjustments: { ...liveState.adjustments, ...patch },
      });
      onNotify('Applied standard local Auto Enhance', 'info');
    } else if (kind === 'contrast') {
      commitState({
        ...liveState,
        adjustments: {
          ...liveState.adjustments,
          contrast: clamp(liveState.adjustments.contrast + 18, 30, 200),
          shadows: clamp(liveState.adjustments.shadows + 8, -50, 50),
        },
      });
      onNotify('Applied Auto Contrast', 'info');
    } else if (kind === 'doc_clarity') {
      commitState({
        ...liveState,
        filter: 'document',
        adjustments: {
          ...liveState.adjustments,
          brightness: 110,
          contrast: 148,
          grayscale: 100,
          sharpness: 38,
        },
      });
      onNotify('Applied Document Clarity enhancement', 'info');
    } else if (kind === 'sharpen') {
      commitState({
        ...liveState,
        effects: {
          ...liveState.effects,
          sharpen: clamp(liveState.effects.sharpen + 35, 0, 100),
        },
      });
      onNotify('Applied Sharpen boost', 'info');
    } else if (kind === 'denoise') {
      commitState({
        ...liveState,
        effects: {
          ...liveState.effects,
          denoise: clamp(liveState.effects.denoise + 30, 0, 100),
        },
      });
      onNotify('Applied Denoise smoothing', 'info');
    }
  };

  const handleApplyCrop = () => {
    if (!draftCrop) return;
    const prev = liveState.crop;
    const composed: CropRect = prev
      ? {
          x: prev.x + draftCrop.x * prev.w,
          y: prev.y + draftCrop.y * prev.h,
          w: Math.max(0.05, draftCrop.w * prev.w),
          h: Math.max(0.05, draftCrop.h * prev.h),
        }
      : { ...draftCrop };
    commitState({ ...liveState, crop: composed });
    setDraftCrop(null);
    setActiveTool('pan');
    onNotify('Applied crop', 'info');
  };

  const handleSelectionAction = (action: 'redact' | 'pixelate' | 'crop' | 'clear') => {
    if (action === 'clear' || !selection) {
      setSelection(null);
      return;
    }
    if (action === 'crop' && selection.shape === 'rect' && selection.rect) {
      const prev = liveState.crop;
      const r = selection.rect;
      const composed: CropRect = prev
        ? {
            x: prev.x + r.x * prev.w,
            y: prev.y + r.y * prev.h,
            w: Math.max(0.05, r.w * prev.w),
            h: Math.max(0.05, r.h * prev.h),
          }
        : { ...r };
      commitState({ ...liveState, crop: composed });
      setSelection(null);
      onNotify('Cropped to selection', 'info');
      return;
    }

    const overlay: ImageOverlay = {
      id: `reg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'region_effect',
      effect: action === 'redact' ? 'redact' : 'pixelate',
      shape: selection.shape,
      rect: selection.rect ? { ...selection.rect } : undefined,
      polygon: selection.polygon ? selection.polygon.map((p) => ({ ...p })) : undefined,
      color: '#000000',
      pixelSize: 18,
    };
    commitState({
      ...liveState,
      overlays: [...liveState.overlays, overlay],
    });
    setSelection(null);
    onNotify(
      action === 'redact'
        ? 'Redacted selected region (permanently burned on export)'
        : 'Pixelated selected region',
      'info'
    );
  };

  const handleCommitOverlay = (overlay: ImageOverlay) => {
    commitState({
      ...liveState,
      overlays: [...liveState.overlays, overlay],
    });
  };

  const handleMoveOverlay = (overlayId: string, nextX: number, nextY: number) => {
    setLiveState((prev) => ({
      ...prev,
      overlays: prev.overlays.map((o) =>
        o.id === overlayId && (o.kind === 'text' || o.kind === 'sticker')
          ? { ...o, x: nextX, y: nextY }
          : o
      ),
    }));
  };

  const handleResetCurrentPanel = () => {
    if (activeTab === 'adjust') {
      commitState({ ...liveState, adjustments: { ...DEFAULT_ADJUSTMENTS } });
    } else if (activeTab === 'filters') {
      commitState({ ...liveState, filter: 'original', adjustments: { ...DEFAULT_ADJUSTMENTS } });
    } else if (activeTab === 'effects') {
      commitState({ ...liveState, effects: { ...DEFAULT_EFFECTS } });
    } else if (activeTab === 'enhance') {
      commitState({
        ...liveState,
        adjustments: { ...DEFAULT_ADJUSTMENTS },
        effects: { ...liveState.effects, sharpen: 0, denoise: 0 },
      });
    } else {
      setResetConfirmOpen(true);
    }
  };

  const handleExportImage = async (config: ExportConfig) => {
    if (!sourceImg) return;
    setSaving(true);
    setSaveError(null);
    setSaveResult(null);
    setExportProgress('Rendering full-resolution output...');

    try {
      await new Promise((r) => window.setTimeout(r, 24));

      const exportCanvas = document.createElement('canvas');
      const renderedDims = renderImageEditStateToCanvas(exportCanvas, sourceImg, liveState, {
        maxPreviewDimension: null,
        showOriginalOnly: false,
      });

      setExportProgress(
        `Encoding ${config.format.toUpperCase()} (${renderedDims.width}×${renderedDims.height})...`
      );
      await new Promise((r) => window.setTimeout(r, 16));

      const mimeType =
        config.format === 'png'
          ? 'image/png'
          : config.format === 'webp'
            ? 'image/webp'
            : 'image/jpeg';
      const dataUrl = exportCanvas.toDataURL(mimeType, config.quality);

      setExportProgress('Verifying encoded image...');
      await verifyDecodableImageDataUrl(dataUrl);

      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const targetPath =
        config.mode === 'replace'
          ? item.path
          : buildCopyFilePath(item.path, config.format, config.fileName);

      setExportProgress(
        config.mode === 'replace'
          ? 'Writing verified output and moving original to Trash...'
          : 'Writing verified copy to storage...'
      );

      const res = await api.smartSave({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        originalPath: item.path,
        mode: config.mode === 'replace' ? 'replace_with_trash' : 'copy',
        targetPath,
        base64,
        overwriteCopy: false,
      });

      exportCanvas.width = 0;
      exportCanvas.height = 0;

      setSaveResult(res);
      if (res.ok) {
        setSavedBaseline(cloneEditState(liveState));
        onSaved?.();
        onNotify(
          res.mode === 'replace_with_trash'
            ? `Replaced "${item.name}" — original safely moved to Trash`
            : `Saved copy "${res.savedPath.split('/').pop()}" (${renderedDims.width}×${renderedDims.height})`,
          'success'
        );
      } else {
        onNotify(res.message || 'Save did not complete. Original file preserved.', 'error');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to export image. Original file was not modified.';
      setSaveError(msg);
      onNotify(`Export failed: ${msg}`, 'error');
    } finally {
      setSaving(false);
      setExportProgress(null);
    }
  };

  const handleSaveSvgCode = () => {
    setSvgSaveModalOpen(true);
  };

  const handleShare = async () => {
    const res = await shareItemExternally(item);
    onNotify(res.message, res.ok ? 'info' : 'error');
  };

  const handleOpenExternal = async () => {
    if (onOpenWith) {
      onOpenWith(item);
      return;
    }
    const res = await openItemWithExternalApp(item);
    onNotify(res.message, res.ok ? 'info' : 'error');
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = renameDraft.trim();
    if (!cleaned || cleaned === item.name) {
      setRenameModalOpen(false);
      return;
    }
    try {
      await api.renameItem(item.storageProviderId, item.accountId, item.path, cleaned);
      setRenameModalOpen(false);
      onSaved?.();
      onNotify(`Renamed to "${cleaned}"`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rename failed.', 'error');
    }
  };

  const openEditWithTarget = (tool: EditToolId, tab: EditWorkspaceTab) => {
    setMode('edit');
    setCanvasFullscreen(false);
    setActiveTab(tab);
    setActiveTool(tool);
    if (tool === 'crop') {
      setCropAspect('free');
      setDraftCrop(
        computeCropRectForAspect(
          'free',
          outputDims.width || naturalDims?.w || 1000,
          outputDims.height || naturalDims?.h || 1000
        )
      );
    } else {
      setDraftCrop(null);
    }
  };

  const viewLauncherTiles: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [
    {
      id: 'crop_rotate',
      label: 'Crop & Rotate',
      icon: <Crop className="w-5 h-5" />,
      onClick: () => openEditWithTarget('crop', 'adjust'),
    },
    {
      id: 'filter',
      label: 'Filter',
      icon: <Sliders className="w-5 h-5" />,
      onClick: () => openEditWithTarget('pan', 'filters'),
    },
    {
      id: 'adjust',
      label: 'Adjust',
      icon: <SlidersHorizontal className="w-5 h-5" />,
      onClick: () => openEditWithTarget('pan', 'adjust'),
    },
    {
      id: 'effects',
      label: 'Effects',
      icon: <Sparkles className="w-5 h-5" />,
      onClick: () => openEditWithTarget('pan', 'effects'),
    },
    {
      id: 'enhance',
      label: 'Enhance',
      icon: <Wand2 className="w-5 h-5" />,
      onClick: () => openEditWithTarget('pan', 'enhance'),
    },
    {
      id: 'blur',
      label: 'Blur',
      icon: <Droplet className="w-5 h-5" />,
      onClick: () => openEditWithTarget('pan', 'effects'),
    },
    {
      id: 'text',
      label: 'Text',
      icon: <Type className="w-5 h-5" />,
      onClick: () => openEditWithTarget('text', 'adjust'),
    },
    {
      id: 'markup',
      label: 'Markup',
      icon: <Highlighter className="w-5 h-5" />,
      onClick: () => openEditWithTarget('markup', 'adjust'),
    },
    {
      id: 'sticker',
      label: 'Sticker',
      icon: <Smile className="w-5 h-5" />,
      onClick: () => openEditWithTarget('sticker', 'adjust'),
    },
    {
      id: 'frame',
      label: 'Frame',
      icon: <Frame className="w-5 h-5" />,
      onClick: () => {
        openEditWithTarget('pan', 'more');
        if (!liveState.border.enabled) {
          commitState({
            ...liveState,
            border: { ...liveState.border, enabled: true },
          });
        }
      },
    },
    {
      id: 'draw',
      label: 'Draw',
      icon: <PenTool className="w-5 h-5" />,
      onClick: () => openEditWithTarget('brush', 'adjust'),
    },
    {
      id: 'more',
      label: 'More',
      icon: <MoreHorizontal className="w-5 h-5" />,
      onClick: () => openEditWithTarget('pan', 'more'),
    },
  ];

  const editToolbarTools: Array<{
    id: EditToolId | 'more_tab';
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'select', label: 'Select', icon: <MousePointer2 className="w-4 h-4" /> },
    { id: 'lasso', label: 'Lasso', icon: <Lasso className="w-4 h-4" /> },
    { id: 'crop', label: 'Crop', icon: <Crop className="w-4 h-4" /> },
    { id: 'brush', label: 'Brush', icon: <Paintbrush className="w-4 h-4" /> },
    { id: 'markup', label: 'Markup', icon: <Highlighter className="w-4 h-4" /> },
    { id: 'eraser', label: 'Eraser', icon: <Eraser className="w-4 h-4" /> },
    { id: 'text', label: 'Text', icon: <Type className="w-4 h-4" /> },
    { id: 'shape', label: 'Shape', icon: <Square className="w-4 h-4" /> },
    { id: 'sticker', label: 'Sticker', icon: <Smile className="w-4 h-4" /> },
    { id: 'more_tab', label: 'More', icon: <MoreHorizontal className="w-4 h-4" /> },
  ];

  return (
    <div
      data-testid="image-studio-editor"
      data-mode={mode}
      data-dirty={isDirty ? 'true' : 'false'}
      className="h-full w-full flex flex-col bg-[#070614] text-slate-100 select-none overflow-hidden"
    >
      {/* ==================== HEADER ==================== */}
      {mode === 'view' ? (
        <header className="px-3 py-2.5 bg-[#121028] border-b border-indigo-400/20 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex items-center gap-2.5">
            {onClose && (
              <button
                type="button"
                onClick={handleRequestClose}
                aria-label="Close image viewer"
                className="min-w-[40px] min-h-[40px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div className="hidden sm:inline-flex w-9 h-9 rounded-xl bg-[#251f52] border border-indigo-400/25 items-center justify-center text-indigo-300 shrink-0">
              <ImageIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-bold text-white truncate">{item.name}</h2>
                {isDirty && (
                  <span className="text-[11px] font-semibold text-amber-300 shrink-0">
                    · Edited
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                {naturalDims
                  ? `${outputDims.width || naturalDims.w} × ${outputDims.height || naturalDims.h} · ${liveState.rotation}°`
                  : item.mimeType || 'Image'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setZoom((z) => clamp(Number((z + 0.25).toFixed(2)), 0.5, 5))}
              aria-label="Zoom in"
              className="min-w-[34px] min-h-[38px] sm:min-w-[38px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => clamp(Number((z - 0.25).toFixed(2)), 0.5, 5))}
              aria-label="Zoom out"
              className="min-w-[34px] min-h-[38px] sm:min-w-[38px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            {onToggleFullScreen && (
              <button
                type="button"
                onClick={onToggleFullScreen}
                aria-label={fullScreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="min-w-[34px] min-h-[38px] sm:min-w-[38px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer"
              >
                {fullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOverflowSheetOpen(true)}
              aria-label="More options"
              className="min-w-[34px] min-h-[38px] sm:min-w-[38px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          </div>
        </header>
      ) : (
        <div className="bg-[#121028] border-b border-indigo-400/20 shrink-0">
          {/* Edit & Draw Top Bar */}
          <header className="px-2.5 py-2 flex items-center justify-between gap-2 border-b border-indigo-400/15">
            <div className="min-w-0 flex items-center gap-2">
              {onClose && (
                <button
                  type="button"
                  onClick={handleRequestClose}
                  aria-label="Back to file browser"
                  className="min-w-[36px] min-h-[36px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-bold text-white truncate">{item.name}</h2>
                  {isDirty && (
                    <span className="text-[11px] font-semibold text-amber-300 shrink-0">
                      · Edited
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void handleOpenExternal()}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#1e1a3d] hover:bg-[#2a2455] text-slate-200 text-xs font-medium cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open with
              </button>
              <button
                type="button"
                onClick={() => void handleShare()}
                aria-label="Share image"
                className="min-w-[36px] min-h-[36px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
              </button>
              {onToggleFullScreen && (
                <button
                  type="button"
                  onClick={onToggleFullScreen}
                  aria-label={fullScreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  className="min-w-[36px] min-h-[36px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer"
                >
                  {fullScreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
              )}
              {onClose && (
                <button
                  type="button"
                  onClick={handleRequestClose}
                  aria-label="Close editor"
                  className="min-w-[36px] min-h-[36px] rounded-xl inline-flex items-center justify-center text-slate-200 hover:bg-[#1e1a3d] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </header>

          {/* Mode Switch + Zoom Controls Row */}
          <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-b border-indigo-400/15">
            <div className="inline-flex items-center rounded-xl bg-[#0b0a1c] p-0.5 border border-indigo-400/20">
              <button
                type="button"
                onClick={() => {
                  setMode('view');
                  setActiveTool('pan');
                  setDraftCrop(null);
                  setSelection(null);
                  setCompareOriginal(false);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" /> View
              </button>
              <button
                type="button"
                onClick={() => setMode('edit')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  mode === 'edit' ? 'bg-[#6d4aff] text-white shadow' : 'text-slate-300 hover:text-white'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" /> Edit &amp; Draw
              </button>
              {isSvg && (
                <button
                  type="button"
                  onClick={() => setMode('svg_code')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    mode === 'svg_code'
                      ? 'bg-[#6d4aff] text-white shadow'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" /> Edit SVG Code
                </button>
              )}
            </div>

            {mode === 'edit' && (
              <div className="flex items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={() => setZoom((z) => clamp(Number((z - 0.25).toFixed(2)), 0.5, 5))}
                  aria-label="Zoom out"
                  className="p-1.5 rounded-lg text-slate-300 hover:bg-[#1e1a3d] cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="font-mono tabular-nums text-slate-200 min-w-[40px] text-center">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => clamp(Number((z + 0.25).toFixed(2)), 0.5, 5))}
                  aria-label="Zoom in"
                  className="p-1.5 rounded-lg text-slate-300 hover:bg-[#1e1a3d] cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={resetViewport}
                  aria-label="Reset zoom and pan"
                  className="p-1.5 rounded-lg text-slate-300 hover:bg-[#1e1a3d] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Horizontally Scrollable Editing Toolbar (10 working tools — no fake Auto Select) */}
          {mode === 'edit' && !canvasFullscreen && (
            <div className="px-2 py-1.5 flex items-center gap-1 overflow-x-auto bg-[#0f0d22]">
              {editToolbarTools.map((tool) => {
                const isSelected =
                  tool.id === 'more_tab'
                    ? activeTab === 'more' && activeTool === 'pan'
                    : activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => {
                      if (tool.id === 'more_tab') {
                        setActiveTab('more');
                        setActiveTool('pan');
                      } else if (tool.id === 'crop') {
                        if (activeTool === 'crop') {
                          setActiveTool('pan');
                          setDraftCrop(null);
                        } else {
                          setActiveTool('crop');
                          setCropAspect('free');
                          setDraftCrop(
                            computeCropRectForAspect(
                              'free',
                              outputDims.width || naturalDims?.w || 1000,
                              outputDims.height || naturalDims?.h || 1000
                            )
                          );
                        }
                      } else {
                        const nextTool: EditToolId = tool.id;
                        setActiveTool((cur) => (cur === nextTool ? 'pan' : nextTool));
                        if (nextTool !== 'select' && nextTool !== 'lasso') setSelection(null);
                      }
                    }}
                    className={`min-w-[56px] min-h-[46px] px-2 py-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-medium shrink-0 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#6d4aff] text-white shadow-md shadow-indigo-950/60'
                        : 'text-slate-300 hover:bg-[#1c183c] hover:text-white'
                    }`}
                  >
                    {tool.icon}
                    <span>{tool.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== CONTEXTUAL TOOL SETTINGS ==================== */}
      {mode === 'edit' && !canvasFullscreen && (
        <ToolSettingsBar
          activeTool={activeTool}
          toolOptions={toolOptions}
          onUpdateToolOptions={(patch) => setToolOptions((prev) => ({ ...prev, ...patch }))}
          cropAspect={cropAspect}
          straighten={liveState.straighten}
          onSelectCropAspect={(aspect) => {
            setCropAspect(aspect);
            setDraftCrop(
              computeCropRectForAspect(
                aspect,
                outputDims.width || naturalDims?.w || 1000,
                outputDims.height || naturalDims?.h || 1000
              )
            );
          }}
          onStraightenChange={(deg) => setLiveState((prev) => ({ ...prev, straighten: deg }))}
          onApplyCrop={handleApplyCrop}
          onCancelCrop={() => {
            setDraftCrop(null);
            setActiveTool('pan');
          }}
          selection={selection}
          onSelectionAction={handleSelectionAction}
        />
      )}

      {/* ==================== MAIN CANVAS OR SVG CODE STAGE ==================== */}
      {mode === 'svg_code' && isSvg ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 bg-[#0b0a1c]">
          <div className="flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-indigo-400/20">
            <div className="px-3 py-2 bg-[#14112c] border-b border-indigo-400/15 flex items-center justify-between text-xs">
              <span className="font-mono text-slate-300">SVG Vector XML Source</span>
              <button
                type="button"
                onClick={() => void handleSaveSvgCode()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6d4aff] hover:bg-[#5c39f2] text-white font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save SVG
              </button>
            </div>
            <textarea
              value={svgCode}
              onChange={(e) => setSvgCode(e.target.value)}
              spellCheck={false}
              className="flex-1 w-full p-4 bg-[#070614] text-emerald-300 font-mono text-xs leading-relaxed resize-none focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-center p-6 bg-[#110f26] overflow-auto">
            {svgCode.trim() ? (
              <img
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgCode)}`}
                alt="Live SVG preview"
                className="max-w-full max-h-[60vh] object-contain rounded-xl bg-white/5 p-3"
              />
            ) : (
              <span className="text-xs text-slate-400">Empty SVG source</span>
            )}
          </div>
        </div>
      ) : (
        <div className="relative flex-1 min-h-0 flex flex-col">
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-slate-300 text-sm">
              <Loader2 className="w-7 h-7 animate-spin text-[#7c5cff]" />
              <span>Loading image...</span>
            </div>
          ) : loadError || !sourceImg ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-3xl bg-[#13102b] border border-indigo-400/25 p-6 text-center space-y-4">
                <AlertTriangle className="w-9 h-9 text-amber-400 mx-auto" />
                <p className="text-sm text-rose-200">{loadError || 'Unable to display image.'}</p>
                <button
                  type="button"
                  onClick={() => void handleOpenExternal()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6d4aff] hover:bg-[#5c39f2] text-white text-xs font-semibold cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4" /> Open with External App
                </button>
              </div>
            </div>
          ) : (
            <ImageEditorCanvas
              sourceImg={sourceImg}
              editState={liveState}
              mode={mode}
              activeTool={activeTool}
              toolOptions={toolOptions}
              zoom={zoom}
              pan={pan}
              compareOriginal={compareOriginal}
              draftCrop={draftCrop}
              selection={selection}
              onZoomChange={setZoom}
              onPanChange={setPan}
              onResetViewport={resetViewport}
              onDraftCropChange={setDraftCrop}
              onSelectionChange={setSelection}
              onCommitOverlay={handleCommitOverlay}
              onMoveOverlay={handleMoveOverlay}
              onCommitCurrentState={commitCurrentLiveState}
              onNotify={onNotify}
            />
          )}

          {/* View Mode Floating Left Zoom Pill */}
          {mode === 'view' && sourceImg && (
            <button
              type="button"
              onClick={resetViewport}
              aria-label={`Current zoom ${Math.round(zoom * 100)}%, tap to reset`}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 px-2.5 py-2 rounded-2xl bg-[#161333]/90 border border-indigo-400/25 text-center shadow-lg cursor-pointer"
            >
              <ZoomIn className="w-4 h-4 mx-auto text-indigo-300 mb-0.5" />
              <span className="block text-[11px] font-mono tabular-nums font-semibold text-white">
                {Math.round(zoom * 100)}%
              </span>
            </button>
          )}

          {/* Edit Mode Floating Left Undo / Redo */}
          {mode === 'edit' && sourceImg && (
            <div className="absolute left-2.5 top-1/2 -translate-y-1/2 flex flex-col gap-2">
              <button
                type="button"
                disabled={history.past.length === 0}
                onClick={handleUndo}
                aria-label="Undo edit"
                className="w-10 h-10 rounded-full bg-[#181536]/90 hover:bg-[#262152] border border-indigo-400/25 inline-flex items-center justify-center text-white disabled:opacity-35 shadow-lg cursor-pointer"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={history.future.length === 0}
                onClick={handleRedo}
                aria-label="Redo edit"
                className="w-10 h-10 rounded-full bg-[#181536]/90 hover:bg-[#262152] border border-indigo-400/25 inline-flex items-center justify-center text-white disabled:opacity-35 shadow-lg cursor-pointer"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Edit Mode Floating Right Canvas Fullscreen / Crop */}
          {mode === 'edit' && sourceImg && (
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setCanvasFullscreen((v) => !v)}
                aria-label={canvasFullscreen ? 'Show editor panels' : 'Fullscreen canvas'}
                className={`w-10 h-10 rounded-full border inline-flex items-center justify-center shadow-lg cursor-pointer ${
                  canvasFullscreen
                    ? 'bg-[#6d4aff] border-[#8b6eff] text-white'
                    : 'bg-[#181536]/90 hover:bg-[#262152] border-indigo-400/25 text-white'
                }`}
              >
                {canvasFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeTool === 'crop') {
                    setActiveTool('pan');
                    setDraftCrop(null);
                  } else {
                    setCanvasFullscreen(false);
                    setActiveTool('crop');
                    setCropAspect('free');
                    setDraftCrop(
                      computeCropRectForAspect(
                        'free',
                        outputDims.width || naturalDims?.w || 1000,
                        outputDims.height || naturalDims?.h || 1000
                      )
                    );
                  }
                }}
                aria-label="Toggle crop tool"
                className={`w-10 h-10 rounded-full border inline-flex items-center justify-center shadow-lg cursor-pointer ${
                  activeTool === 'crop'
                    ? 'bg-[#6d4aff] border-[#8b6eff] text-white'
                    : 'bg-[#181536]/90 hover:bg-[#262152] border-indigo-400/25 text-white'
                }`}
              >
                <Crop className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ==================== BOTTOM DECKS ==================== */}
      {mode === 'view' ? (
        <div className="bg-[#0b0a1c] px-3 pt-2 pb-3 space-y-2.5 shrink-0 border-t border-indigo-400/15">
          {/* Quick Viewing Strip */}
          <div className="relative rounded-full bg-[#151230] border border-indigo-400/20 p-1 grid grid-cols-4 gap-1 text-xs">
            <button
              type="button"
              onClick={() => setZoomMenuOpen((v) => !v)}
              className="min-h-[38px] inline-flex items-center justify-center gap-1 px-2 rounded-full bg-gradient-to-r from-[#6c47ff] to-[#5643f5] text-white font-semibold cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Zoom</span>
              <ChevronDown className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={resetViewport}
              className="min-h-[38px] inline-flex items-center justify-center gap-1 px-2 rounded-full text-slate-200 hover:bg-[#221d48] font-medium cursor-pointer"
            >
              <span>Fit</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
                setZoomMenuOpen(false);
              }}
              className="min-h-[38px] inline-flex items-center justify-center gap-1 px-2 rounded-full text-slate-200 hover:bg-[#221d48] font-medium cursor-pointer"
            >
              <span className="truncate">1:1 Actual</span>
            </button>
            <button
              type="button"
              onClick={handleRotate90}
              className="min-h-[38px] inline-flex items-center justify-center gap-1 px-2 rounded-full text-slate-200 hover:bg-[#221d48] font-medium cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Rotate</span>
            </button>

            {zoomMenuOpen && (
              <div className="absolute left-1 bottom-12 z-30 rounded-2xl bg-[#19153a] border border-indigo-400/30 p-1.5 shadow-2xl flex items-center gap-1">
                {[0.5, 1, 1.5, 2, 3].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setZoom(preset);
                      if (preset === 1) setPan({ x: 0, y: 0 });
                      setZoomMenuOpen(false);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl font-mono text-xs cursor-pointer ${
                      Math.abs(zoom - preset) < 0.05
                        ? 'bg-[#6d4aff] text-white font-semibold'
                        : 'text-slate-300 hover:bg-[#262052]'
                    }`}
                  >
                    {Math.round(preset * 100)}%
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 12-Tile Editing Tool Launcher (Screen A) */}
          <div className="rounded-2xl bg-[#13102a] border border-indigo-400/20 p-2 grid grid-cols-6 gap-1.5">
            {viewLauncherTiles.map((tile) => (
              <button
                key={tile.id}
                type="button"
                onClick={tile.onClick}
                className="min-h-[58px] px-0.5 py-1.5 rounded-xl bg-[#1a1638] hover:bg-[#272154] border border-indigo-400/10 flex flex-col items-center justify-center gap-1 text-slate-200 hover:text-white transition-colors cursor-pointer"
              >
                <span className="text-indigo-200">{tile.icon}</span>
                <span className="text-[9.5px] sm:text-[10px] leading-[1.15] font-medium text-center">
                  {tile.label}
                </span>
              </button>
            ))}
          </div>

          {/* Primary Bottom Actions: Share | Save | More Options */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => void handleShare()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#181536] hover:bg-[#241f4e] border border-indigo-400/20 text-slate-100 text-xs font-semibold cursor-pointer"
            >
              <Share2 className="w-4 h-4 text-indigo-300" />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={() => setSaveModalOpen(true)}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6c47ff] to-[#5643f5] hover:from-[#5d3af0] hover:to-[#4a37e5] text-white text-xs font-bold shadow-lg shadow-indigo-950/70 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save</span>
            </button>
            <button
              type="button"
              onClick={() => setOverflowSheetOpen(true)}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#181536] hover:bg-[#241f4e] border border-indigo-400/20 text-slate-100 text-xs font-semibold cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4 text-indigo-300" />
              <span>More Options</span>
            </button>
          </div>
        </div>
      ) : (
        mode === 'edit' &&
        !canvasFullscreen && (
          <div className="shrink-0 bg-[#0b0a1c]">
            <EditWorkspacePanel
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              editState={liveState}
              previewImageUrl={sourceUrl}
              compareOriginal={compareOriginal}
              isDirty={isDirty}
              onPatchAdjustments={handlePatchAdjustments}
              onSelectFilter={handleSelectFilter}
              onPatchEffects={handlePatchEffects}
              onApplyEnhance={handleApplyEnhance}
              onSetBackground={(color) => commitState({ ...liveState, backgroundColor: color })}
              onPatchBorder={(patch) =>
                commitState({ ...liveState, border: { ...liveState.border, ...patch } })
              }
              onPatchWatermark={(patch) =>
                commitState({ ...liveState, watermark: { ...liveState.watermark, ...patch } })
              }
              onOpenResize={() => setResizeModalOpen(true)}
              onOpenInfo={() => setInfoModalOpen(true)}
              onActivateTool={(t) => setActiveTool(t)}
              onCommitCurrent={commitCurrentLiveState}
              onResetCurrentPanel={handleResetCurrentPanel}
              onResetAll={() => setResetConfirmOpen(true)}
              onToggleCompareOriginal={() => setCompareOriginal((v) => !v)}
              onOpenSaveModal={() => setSaveModalOpen(true)}
            />

            {/* Bottom Quick Transform Strip */}
            <div className="px-2 py-1.5 bg-[#0e0c21] border-t border-indigo-400/15 grid grid-cols-6 gap-1 text-[10px] font-medium text-slate-300">
              <button
                type="button"
                onClick={handleRotate90}
                className="min-h-[42px] rounded-xl hover:bg-[#1e1a3d] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <RotateCw className="w-4 h-4 text-indigo-300" />
                <span>Rotate</span>
              </button>
              <button
                type="button"
                onClick={() => handleFlip('h')}
                className="min-h-[42px] rounded-xl hover:bg-[#1e1a3d] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <FlipHorizontal2 className="w-4 h-4 text-indigo-300" />
                <span>Flip H</span>
              </button>
              <button
                type="button"
                onClick={() => handleFlip('v')}
                className="min-h-[42px] rounded-xl hover:bg-[#1e1a3d] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <FlipVertical2 className="w-4 h-4 text-indigo-300" />
                <span>Flip V</span>
              </button>
              <button
                type="button"
                onClick={() => setResizeModalOpen(true)}
                className="min-h-[42px] rounded-xl hover:bg-[#1e1a3d] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <Scaling className="w-4 h-4 text-indigo-300" />
                <span>Resize</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('more')}
                className="min-h-[42px] rounded-xl hover:bg-[#1e1a3d] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <Palette className="w-4 h-4 text-indigo-300" />
                <span>Background</span>
              </button>
              <button
                type="button"
                onClick={() => setOverflowSheetOpen(true)}
                className="min-h-[42px] rounded-xl hover:bg-[#1e1a3d] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4 text-indigo-300" />
                <span>More</span>
              </button>
            </div>

            {/* Dynamic Real File Path Footer */}
            <div className="px-3 py-1.5 bg-[#080716] border-t border-indigo-400/10 flex items-center gap-2 text-[11px] font-mono text-slate-400">
              <Folder className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="truncate">Path: /{item.path}</span>
            </div>
          </div>
        )
      )}

      {/* ==================== MODALS & BOTTOM SHEETS ==================== */}
      {saveModalOpen && (
        <SaveExportModal
          item={item}
          outputWidth={outputDims.width || naturalDims?.w || 0}
          outputHeight={outputDims.height || naturalDims?.h || 0}
          saving={saving}
          progressText={exportProgress}
          saveResult={saveResult}
          errorMessage={saveError}
          onResetResult={() => {
            setSaveResult(null);
            setSaveError(null);
          }}
          onClose={() => {
            setSaveModalOpen(false);
            setSaveResult(null);
            setSaveError(null);
          }}
          onGoToFile={onGoToFile}
          onOpenTrash={onOpenTrash}
          onExport={(cfg) => void handleExportImage(cfg)}
        />
      )}

      <UniversalSmartSaveModal
        open={svgSaveModalOpen}
        item={item}
        preparePayload={() => ({ content: svgCode, formatLabel: 'SVG Vector XML' })}
        onClose={() => setSvgSaveModalOpen(false)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          if (res.mode === 'replace_with_trash') {
            setSvgOriginal(svgCode);
            const blob = new Blob([svgCode], { type: 'image/svg+xml' });
            const nextUrl = URL.createObjectURL(blob);
            if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current);
            activeBlobRef.current = nextUrl;
            setSourceUrl(nextUrl);
          }
          onSaved?.();
          onNotify(
            res.mode === 'replace_with_trash'
              ? `Replaced SVG "${item.name}" — original moved to Trash`
              : `Saved SVG copy "${res.savedPath.split('/').pop()}"`,
            'success'
          );
        }}
      />

      {resizeModalOpen && (
        <ResizeImageModal
          currentWidth={outputDims.width || naturalDims?.w || 1000}
          currentHeight={outputDims.height || naturalDims?.h || 1000}
          onClose={() => setResizeModalOpen(false)}
          onApply={(width, height) => {
            commitState({ ...liveState, resize: { width, height } });
            setResizeModalOpen(false);
            onNotify(`Resized output to ${width} × ${height} px`, 'info');
          }}
        />
      )}

      {infoModalOpen && (
        <ImageInfoModal
          item={item}
          naturalWidth={naturalDims?.w || 0}
          naturalHeight={naturalDims?.h || 0}
          outputWidth={outputDims.width || naturalDims?.w || 0}
          outputHeight={outputDims.height || naturalDims?.h || 0}
          rotation={liveState.rotation}
          onClose={() => setInfoModalOpen(false)}
        />
      )}

      {unsavedConfirmOpen && (
        <UnsavedConfirmDialog
          onKeepEditing={() => setUnsavedConfirmOpen(false)}
          onDiscard={() => {
            setUnsavedConfirmOpen(false);
            onClose?.();
          }}
          onSaveFirst={() => {
            setUnsavedConfirmOpen(false);
            setSaveModalOpen(true);
          }}
        />
      )}

      {resetConfirmOpen && (
        <ResetConfirmDialog
          onCancel={() => setResetConfirmOpen(false)}
          onConfirm={() => {
            commitState(createDefaultImageEditState());
            setDraftCrop(null);
            setSelection(null);
            setCompareOriginal(false);
            setResetConfirmOpen(false);
            onNotify('Reset all image edits', 'info');
          }}
        />
      )}

      {overflowSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More image options"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-3"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#13102b] border border-indigo-400/25 p-4 space-y-2 text-slate-100 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-indigo-400/15">
              <span className="text-sm font-bold text-white truncate">{item.name}</span>
              <button
                type="button"
                onClick={() => setOverflowSheetOpen(false)}
                aria-label="Close options menu"
                className="p-1.5 rounded-xl text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setOverflowSheetOpen(false);
                setInfoModalOpen(true);
              }}
              className="w-full min-h-[44px] px-3 rounded-xl hover:bg-[#221c4a] flex items-center gap-3 text-xs font-medium cursor-pointer"
            >
              <Info className="w-4 h-4 text-sky-300" /> Image Info &amp; Resolution
            </button>
            <button
              type="button"
              onClick={() => {
                setOverflowSheetOpen(false);
                setSaveModalOpen(true);
              }}
              className="w-full min-h-[44px] px-3 rounded-xl hover:bg-[#221c4a] flex items-center gap-3 text-xs font-medium cursor-pointer"
            >
              <Copy className="w-4 h-4 text-indigo-300" /> Save as Copy / Export Format
            </button>
            <button
              type="button"
              onClick={() => {
                setOverflowSheetOpen(false);
                setRenameDraft(item.name);
                setRenameModalOpen(true);
              }}
              className="w-full min-h-[44px] px-3 rounded-xl hover:bg-[#221c4a] flex items-center gap-3 text-xs font-medium cursor-pointer"
            >
              <Edit3 className="w-4 h-4 text-emerald-300" /> Rename File
            </button>
            <button
              type="button"
              onClick={() => {
                setOverflowSheetOpen(false);
                void handleOpenExternal();
              }}
              className="w-full min-h-[44px] px-3 rounded-xl hover:bg-[#221c4a] flex items-center gap-3 text-xs font-medium cursor-pointer"
            >
              <ExternalLink className="w-4 h-4 text-amber-300" /> Open with External App
            </button>
            <button
              type="button"
              onClick={() => {
                setOverflowSheetOpen(false);
                setMode(mode === 'view' ? 'edit' : 'view');
              }}
              className="w-full min-h-[44px] px-3 rounded-xl hover:bg-[#221c4a] flex items-center gap-3 text-xs font-medium cursor-pointer"
            >
              <PenTool className="w-4 h-4 text-violet-300" />
              {mode === 'view' ? 'Switch to Edit & Draw Mode' : 'Switch to View Mode'}
            </button>
          </div>
        </div>
      )}

      {renameModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rename image"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleRenameSubmit(e)}
            className="w-full max-w-sm rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">Rename Image</h3>
            <input
              type="text"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              autoFocus
              className="w-full px-3 py-2 rounded-xl bg-[#0c0a1f] border border-indigo-400/25 text-sm text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#1f1b42] text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#6d4aff] text-white text-xs font-semibold cursor-pointer"
              >
                Rename
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
