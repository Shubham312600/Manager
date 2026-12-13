import React, { useState } from 'react';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Crop,
  Eye,
  EyeOff,
  FileWarning,
  FolderOpen,
  Frame,
  Info,
  Italic,
  Lasso,
  Link2,
  Loader2,
  Minus,
  MoveUpRight,
  Palette,
  RotateCcw,
  Save,
  Scaling,
  ShieldAlert,
  Square,
  Stamp,
  Trash2,
  X,
} from 'lucide-react';
import {
  type AdjustmentParams,
  buildCopyFilePath,
  clamp,
  computeAspectLockedSize,
  type CropAspectPreset,
  type EditToolId,
  type EditWorkspaceTab,
  type EffectParams,
  type ExportConfig,
  type ExportFormat,
  FILTER_PRESETS,
  type FilterPresetId,
  type ImageEditState,
  type SelectionRegion,
  type ShapeKind,
  STICKER_CATALOG,
} from '../lib/imageEditorEngine';
import { formatBytes } from '../lib/format';
import type { SmartSaveResult, StorageItem } from '../types/fileManager';
import type { ActiveToolOptions } from './ImageEditorCanvas';

const SWATCH_COLORS = [
  '#ffffff',
  '#0f172a',
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#38bdf8',
  '#7c5cff',
  '#ec4899',
];

const BG_SWATCHES: Array<{ label: string; value: string | null }> = [
  { label: 'None', value: null },
  { label: 'White', value: '#ffffff' },
  { label: 'Black', value: '#000000' },
  { label: 'Slate', value: '#1e293b' },
  { label: 'Indigo', value: '#1e1b4b' },
  { label: 'Warm', value: '#fef3c7' },
];

/* ==================== Reusable Slider Row ==================== */

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (val: number) => void;
  onCommit: () => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '%',
  onChange,
  onCommit,
}) => {
  const pct = clamp(((value - min) / Math.max(1, max - min)) * 100, 0, 100);
  return (
    <div className="flex items-center gap-3 min-h-[30px]">
      <span className="w-[84px] text-xs font-medium text-slate-200 shrink-0">{label}</span>
      <div className="relative flex-1 flex items-center">
        <div className="w-full h-1.5 rounded-full bg-[#241f46] overflow-hidden pointer-events-none">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#6c47ff] to-[#8b6eff]"
            style={{ width: `${pct}%` }}
          />
        </div>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={onCommit}
          onKeyUp={onCommit}
          className="absolute inset-0 w-full h-7 opacity-0 cursor-pointer"
        />
        <div
          className="absolute w-3.5 h-3.5 rounded-full bg-white border-2 border-[#7c5cff] shadow pointer-events-none -translate-x-1/2"
          style={{ left: `${pct}%` }}
        />
      </div>
      <span className="w-12 text-right font-mono tabular-nums text-[11px] text-slate-300 shrink-0">
        {value}
        {unit}
      </span>
    </div>
  );
};

/* ==================== Contextual Tool Settings Bar ==================== */

interface ToolSettingsBarProps {
  activeTool: EditToolId;
  toolOptions: ActiveToolOptions;
  onUpdateToolOptions: (patch: Partial<ActiveToolOptions>) => void;
  cropAspect: CropAspectPreset;
  straighten: number;
  onSelectCropAspect: (aspect: CropAspectPreset) => void;
  onStraightenChange: (deg: number) => void;
  onApplyCrop: () => void;
  onCancelCrop: () => void;
  selection: SelectionRegion | null;
  onSelectionAction: (action: 'redact' | 'pixelate' | 'crop' | 'clear') => void;
}

export const ToolSettingsBar: React.FC<ToolSettingsBarProps> = ({
  activeTool,
  toolOptions,
  onUpdateToolOptions,
  cropAspect,
  straighten,
  onSelectCropAspect,
  onStraightenChange,
  onApplyCrop,
  onCancelCrop,
  selection,
  onSelectionAction,
}) => {
  if (activeTool === 'pan') return null;

  if (activeTool === 'crop') {
    const presets: Array<{ id: CropAspectPreset; label: string }> = [
      { id: 'free', label: 'Free' },
      { id: 'original', label: 'Orig' },
      { id: '1:1', label: '1:1' },
      { id: '4:3', label: '4:3' },
      { id: '16:9', label: '16:9' },
      { id: '3:4', label: '3:4' },
      { id: '9:16', label: '9:16' },
    ];
    return (
      <div className="px-3 py-2 bg-[#14112c] border-y border-indigo-400/20 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1 overflow-x-auto">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectCropAspect(p.id)}
                className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer shrink-0 ${
                  cropAspect === p.id
                    ? 'bg-[#6d4aff] text-white'
                    : 'bg-[#1f1b42] text-slate-300 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onCancelCrop}
              className="px-2.5 py-1.5 rounded-lg bg-[#231f45] text-slate-300 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onApplyCrop}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#6d4aff] hover:bg-[#5c39f2] text-white font-semibold cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" /> Apply Crop
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-slate-400 shrink-0">Straighten</span>
          <input
            type="range"
            aria-label="Straighten degrees"
            min={-45}
            max={45}
            value={straighten}
            onChange={(e) => onStraightenChange(Number(e.target.value))}
            className="flex-1 accent-[#7c5cff]"
          />
          <span className="w-10 text-right font-mono text-[11px] text-slate-300">{straighten}°</span>
        </div>
      </div>
    );
  }

  if (activeTool === 'select' || activeTool === 'lasso') {
    return (
      <div className="px-3 py-2 bg-[#14112c] border-y border-indigo-400/20 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-slate-300">
          {selection
            ? activeTool === 'lasso'
              ? 'Lasso region selected — redact or pixelate permanently:'
              : 'Area selected — redact, pixelate, or crop:'
            : activeTool === 'lasso'
              ? 'Draw a closed freehand loop around the area you want to edit.'
              : 'Drag a rectangle over the image to select an area.'}
        </span>
        {selection && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSelectionAction('redact')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-600 text-white font-semibold cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" /> Redact
            </button>
            <button
              type="button"
              onClick={() => onSelectionAction('pixelate')}
              className="px-2.5 py-1.5 rounded-lg bg-[#6d4aff] text-white font-semibold cursor-pointer"
            >
              Pixelate
            </button>
            {selection.shape === 'rect' && (
              <button
                type="button"
                onClick={() => onSelectionAction('crop')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#25204d] text-slate-200 cursor-pointer"
              >
                <Crop className="w-3.5 h-3.5" /> Crop
              </button>
            )}
            <button
              type="button"
              onClick={() => onSelectionAction('clear')}
              aria-label="Clear selection"
              className="p-1.5 rounded-lg bg-[#231f45] text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  }

  if (activeTool === 'brush' || activeTool === 'markup' || activeTool === 'eraser') {
    return (
      <div className="px-3 py-2 bg-[#14112c] border-y border-indigo-400/20 flex flex-wrap items-center gap-3 text-xs">
        {activeTool !== 'eraser' && (
          <div className="flex items-center gap-1.5">
            {SWATCH_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                onClick={() => onUpdateToolOptions({ brushColor: c })}
                className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                  toolOptions.brushColor === c ? 'border-white scale-110' : 'border-white/25'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        )}
        <label className="flex items-center gap-2 text-slate-300">
          <span>Size</span>
          <input
            type="range"
            min={2}
            max={48}
            value={toolOptions.brushSize}
            onChange={(e) => onUpdateToolOptions({ brushSize: Number(e.target.value) })}
            className="w-24 accent-[#7c5cff]"
          />
          <span className="font-mono text-[11px] w-7">{toolOptions.brushSize}</span>
        </label>
        {activeTool !== 'eraser' && (
          <label className="flex items-center gap-2 text-slate-300">
            <span>Opacity</span>
            <input
              type="range"
              min={20}
              max={100}
              value={Math.round(toolOptions.brushOpacity * 100)}
              onChange={(e) => onUpdateToolOptions({ brushOpacity: Number(e.target.value) / 100 })}
              className="w-20 accent-[#7c5cff]"
            />
            <span className="font-mono text-[11px] w-9">{Math.round(toolOptions.brushOpacity * 100)}%</span>
          </label>
        )}
      </div>
    );
  }

  if (activeTool === 'shape') {
    const shapes: Array<{ id: ShapeKind; label: string; icon: React.ReactNode }> = [
      { id: 'rect', label: 'Rect', icon: <Square className="w-3.5 h-3.5" /> },
      { id: 'ellipse', label: 'Circle', icon: <Circle className="w-3.5 h-3.5" /> },
      { id: 'line', label: 'Line', icon: <Minus className="w-3.5 h-3.5" /> },
      { id: 'arrow', label: 'Arrow', icon: <MoveUpRight className="w-3.5 h-3.5" /> },
    ];
    return (
      <div className="px-3 py-2 bg-[#14112c] border-y border-indigo-400/20 flex flex-wrap items-center gap-2.5 text-xs">
        <div className="flex items-center gap-1">
          {shapes.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onUpdateToolOptions({ shapeKind: s.id })}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
                toolOptions.shapeKind === s.id
                  ? 'bg-[#6d4aff] text-white'
                  : 'bg-[#1f1b42] text-slate-300'
              }`}
            >
              {s.icon} {s.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {SWATCH_COLORS.slice(0, 6).map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Shape color ${c}`}
              onClick={() => onUpdateToolOptions({ brushColor: c })}
              className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                toolOptions.brushColor === c ? 'border-white scale-110' : 'border-white/25'
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => onUpdateToolOptions({ shapeFilled: !toolOptions.shapeFilled })}
          className={`px-2.5 py-1.5 rounded-lg cursor-pointer ${
            toolOptions.shapeFilled ? 'bg-[#6d4aff] text-white' : 'bg-[#1f1b42] text-slate-300'
          }`}
        >
          {toolOptions.shapeFilled ? 'Filled' : 'Outline'}
        </button>
      </div>
    );
  }

  if (activeTool === 'text') {
    return (
      <div className="px-3 py-2 bg-[#14112c] border-y border-indigo-400/20 space-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={toolOptions.textDraft}
            onChange={(e) => onUpdateToolOptions({ textDraft: e.target.value })}
            placeholder="Type text, then tap canvas to place..."
            className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-[#0d0b20] border border-indigo-400/25 text-white placeholder:text-slate-400"
          />
          <button
            type="button"
            aria-label="Bold text"
            onClick={() => onUpdateToolOptions({ textBold: !toolOptions.textBold })}
            className={`p-1.5 rounded-lg cursor-pointer ${
              toolOptions.textBold ? 'bg-[#6d4aff] text-white' : 'bg-[#1f1b42] text-slate-300'
            }`}
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Italic text"
            onClick={() => onUpdateToolOptions({ textItalic: !toolOptions.textItalic })}
            className={`p-1.5 rounded-lg cursor-pointer ${
              toolOptions.textItalic ? 'bg-[#6d4aff] text-white' : 'bg-[#1f1b42] text-slate-300'
            }`}
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateToolOptions({
                textBgColor: toolOptions.textBgColor ? null : 'rgba(15,23,42,0.75)',
              })
            }
            className={`px-2 py-1.5 rounded-lg cursor-pointer ${
              toolOptions.textBgColor ? 'bg-[#6d4aff] text-white' : 'bg-[#1f1b42] text-slate-300'
            }`}
          >
            Bg
          </button>
          <div className="flex items-center gap-0.5 bg-[#1f1b42] rounded-lg p-0.5">
            {(['left', 'center', 'right'] as const).map((al) => (
              <button
                key={al}
                type="button"
                aria-label={`Align ${al}`}
                onClick={() => onUpdateToolOptions({ textAlign: al })}
                className={`p-1 rounded cursor-pointer ${
                  toolOptions.textAlign === al ? 'bg-[#6d4aff] text-white' : 'text-slate-300'
                }`}
              >
                {al === 'left' ? (
                  <AlignLeft className="w-3.5 h-3.5" />
                ) : al === 'center' ? (
                  <AlignCenter className="w-3.5 h-3.5" />
                ) : (
                  <AlignRight className="w-3.5 h-3.5" />
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1">
            {SWATCH_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Text color ${c}`}
                onClick={() => onUpdateToolOptions({ textColor: c })}
                className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                  toolOptions.textColor === c ? 'border-white scale-110' : 'border-white/25'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-slate-300">
            <span>Size</span>
            <input
              type="range"
              min={18}
              max={96}
              value={toolOptions.textSize}
              onChange={(e) => onUpdateToolOptions({ textSize: Number(e.target.value) })}
              className="w-24 accent-[#7c5cff]"
            />
            <span className="font-mono text-[11px]">{toolOptions.textSize}</span>
          </label>
        </div>
      </div>
    );
  }

  if (activeTool === 'sticker') {
    return (
      <div className="px-3 py-2 bg-[#14112c] border-y border-indigo-400/20 flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center gap-1 overflow-x-auto">
          {STICKER_CATALOG.map((stk) => (
            <button
              key={stk.id}
              type="button"
              onClick={() => onUpdateToolOptions({ stickerId: stk.id })}
              className={`px-2.5 py-1.5 rounded-lg cursor-pointer shrink-0 ${
                toolOptions.stickerId === stk.id
                  ? 'bg-[#6d4aff] text-white font-semibold'
                  : 'bg-[#1f1b42] text-slate-300'
              }`}
            >
              {stk.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {SWATCH_COLORS.slice(0, 6).map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Sticker color ${c}`}
              onClick={() => onUpdateToolOptions({ stickerColor: c })}
              className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                toolOptions.stickerColor === c ? 'border-white scale-110' : 'border-white/25'
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
        <span className="text-[11px] text-slate-400">Tap image to place · drag to reposition</span>
      </div>
    );
  }

  return null;
};

/* ==================== Edit Workspace Panel (5 Tabs + Actions) ==================== */

interface EditWorkspacePanelProps {
  activeTab: EditWorkspaceTab;
  onSelectTab: (tab: EditWorkspaceTab) => void;
  editState: ImageEditState;
  previewImageUrl: string | null;
  compareOriginal: boolean;
  isDirty: boolean;
  onPatchAdjustments: (patch: Partial<AdjustmentParams>) => void;
  onSelectFilter: (filter: FilterPresetId) => void;
  onPatchEffects: (patch: Partial<EffectParams>) => void;
  onApplyEnhance: (kind: 'auto' | 'contrast' | 'doc_clarity' | 'sharpen' | 'denoise') => void;
  onSetBackground: (color: string | null) => void;
  onPatchBorder: (patch: Partial<ImageEditState['border']>) => void;
  onPatchWatermark: (patch: Partial<ImageEditState['watermark']>) => void;
  onOpenResize: () => void;
  onOpenInfo: () => void;
  onActivateTool: (tool: EditToolId) => void;
  onCommitCurrent: () => void;
  onResetCurrentPanel: () => void;
  onResetAll: () => void;
  onToggleCompareOriginal: () => void;
  onOpenSaveModal: () => void;
}

export const EditWorkspacePanel: React.FC<EditWorkspacePanelProps> = ({
  activeTab,
  onSelectTab,
  editState,
  previewImageUrl,
  compareOriginal,
  isDirty,
  onPatchAdjustments,
  onSelectFilter,
  onPatchEffects,
  onApplyEnhance,
  onSetBackground,
  onPatchBorder,
  onPatchWatermark,
  onOpenResize,
  onOpenInfo,
  onActivateTool,
  onCommitCurrent,
  onResetCurrentPanel,
  onResetAll,
  onToggleCompareOriginal,
  onOpenSaveModal,
}) => {
  const [showMoreAdjust, setShowMoreAdjust] = useState(false);

  const tabs: Array<{ id: EditWorkspaceTab; label: string }> = [
    { id: 'adjust', label: 'Adjust' },
    { id: 'filters', label: 'Filters' },
    { id: 'effects', label: 'Effects' },
    { id: 'enhance', label: 'Enhance' },
    { id: 'more', label: 'More' },
  ];

  return (
    <div className="bg-[#110f26] border-t border-indigo-400/20 rounded-t-2xl px-3 pt-2 pb-2.5 space-y-2.5 shrink-0">
      {/* 5-Tab Header */}
      <div className="grid grid-cols-5 border-b border-indigo-400/15">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`py-2 text-xs font-semibold relative transition-colors cursor-pointer ${
                active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
              {active && (
                <span className="absolute left-3 right-3 bottom-0 h-0.5 rounded-full bg-[#7c5cff]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="max-h-[26vh] overflow-y-auto pr-1 space-y-2">
        {activeTab === 'adjust' && (
          <>
            <SliderRow
              label="Brightness"
              value={editState.adjustments.brightness}
              min={20}
              max={200}
              onChange={(v) => onPatchAdjustments({ brightness: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Contrast"
              value={editState.adjustments.contrast}
              min={20}
              max={200}
              onChange={(v) => onPatchAdjustments({ contrast: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Saturation"
              value={editState.adjustments.saturation}
              min={0}
              max={220}
              onChange={(v) => onPatchAdjustments({ saturation: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Grayscale"
              value={editState.adjustments.grayscale}
              min={0}
              max={100}
              onChange={(v) => onPatchAdjustments({ grayscale: v })}
              onCommit={onCommitCurrent}
            />

            <button
              type="button"
              onClick={() => setShowMoreAdjust((v) => !v)}
              className="w-full py-1 text-[11px] font-medium text-indigo-300 hover:text-indigo-200 inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              {showMoreAdjust ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" /> Hide advanced tone &amp; color
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" /> Exposure, Highlights, Shadows, Temp, Hue...
                </>
              )}
            </button>

            {showMoreAdjust && (
              <div className="space-y-2 pt-1 border-t border-indigo-400/15">
                <SliderRow
                  label="Exposure"
                  value={editState.adjustments.exposure}
                  min={-50}
                  max={50}
                  unit=""
                  onChange={(v) => onPatchAdjustments({ exposure: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Highlights"
                  value={editState.adjustments.highlights}
                  min={-50}
                  max={50}
                  unit=""
                  onChange={(v) => onPatchAdjustments({ highlights: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Shadows"
                  value={editState.adjustments.shadows}
                  min={-50}
                  max={50}
                  unit=""
                  onChange={(v) => onPatchAdjustments({ shadows: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Temperature"
                  value={editState.adjustments.temperature}
                  min={-50}
                  max={50}
                  unit=""
                  onChange={(v) => onPatchAdjustments({ temperature: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Tint"
                  value={editState.adjustments.tint}
                  min={-50}
                  max={50}
                  unit=""
                  onChange={(v) => onPatchAdjustments({ tint: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Vibrance"
                  value={editState.adjustments.vibrance}
                  min={-50}
                  max={50}
                  unit=""
                  onChange={(v) => onPatchAdjustments({ vibrance: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Hue"
                  value={editState.adjustments.hue}
                  min={-180}
                  max={180}
                  unit="°"
                  onChange={(v) => onPatchAdjustments({ hue: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Sharpness"
                  value={editState.adjustments.sharpness}
                  min={0}
                  max={100}
                  onChange={(v) => onPatchAdjustments({ sharpness: v })}
                  onCommit={onCommitCurrent}
                />
                <SliderRow
                  label="Vignette"
                  value={editState.adjustments.vignette}
                  min={0}
                  max={100}
                  onChange={(v) => onPatchAdjustments({ vignette: v })}
                  onCommit={onCommitCurrent}
                />
              </div>
            )}
          </>
        )}

        {activeTab === 'filters' && (
          <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
            {FILTER_PRESETS.map((preset) => {
              const active = editState.filter === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectFilter(preset.id)}
                  className={`w-20 shrink-0 rounded-xl p-1.5 border text-center transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#2a225c] border-[#7c5cff] text-white'
                      : 'bg-[#191636] border-indigo-400/15 text-slate-300 hover:border-indigo-400/40'
                  }`}
                >
                  <div className="w-full h-14 rounded-lg overflow-hidden bg-[#0b0a1c] mb-1.5 flex items-center justify-center">
                    {previewImageUrl ? (
                      <img
                        src={previewImageUrl}
                        alt={preset.label}
                        referrerPolicy="no-referrer"
                        style={{ filter: preset.cssPreview }}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-indigo-950/60" />
                    )}
                  </div>
                  <div className="text-[11px] font-semibold truncate">{preset.label}</div>
                </button>
              );
            })}
          </div>
        )}

        {activeTab === 'effects' && (
          <div className="space-y-2.5">
            <SliderRow
              label="Blur"
              value={editState.effects.blur}
              min={0}
              max={24}
              unit="px"
              onChange={(v) => onPatchEffects({ blur: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Vignette"
              value={editState.effects.vignette}
              min={0}
              max={100}
              onChange={(v) => onPatchEffects({ vignette: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Grain"
              value={editState.effects.grain}
              min={0}
              max={100}
              onChange={(v) => onPatchEffects({ grain: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Sharpen"
              value={editState.effects.sharpen}
              min={0}
              max={100}
              onChange={(v) => onPatchEffects({ sharpen: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Soft Glow"
              value={editState.effects.glow}
              min={0}
              max={100}
              onChange={(v) => onPatchEffects({ glow: v })}
              onCommit={onCommitCurrent}
            />
            <SliderRow
              label="Pixelate"
              value={editState.effects.pixelate}
              min={0}
              max={40}
              unit="px"
              onChange={(v) => onPatchEffects({ pixelate: v })}
              onCommit={onCommitCurrent}
            />
          </div>
        )}

        {activeTab === 'enhance' && (
          <div className="space-y-2.5">
            <p className="text-[11px] text-slate-400">
              Standard local image enhancement (non-AI histogram &amp; filter processing on-device):
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <button
                type="button"
                onClick={() => onApplyEnhance('auto')}
                className="p-2.5 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] border border-indigo-400/20 text-left cursor-pointer"
              >
                <div className="text-xs font-semibold text-white">Auto Enhance</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Balance tone &amp; color</div>
              </button>
              <button
                type="button"
                onClick={() => onApplyEnhance('contrast')}
                className="p-2.5 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] border border-indigo-400/20 text-left cursor-pointer"
              >
                <div className="text-xs font-semibold text-white">Auto Contrast</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Deepen blacks &amp; whites</div>
              </button>
              <button
                type="button"
                onClick={() => onApplyEnhance('doc_clarity')}
                className="p-2.5 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] border border-indigo-400/20 text-left cursor-pointer"
              >
                <div className="text-xs font-semibold text-white">Doc Clarity</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Crisp scan contrast</div>
              </button>
              <button
                type="button"
                onClick={() => onApplyEnhance('sharpen')}
                className="p-2.5 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] border border-indigo-400/20 text-left cursor-pointer"
              >
                <div className="text-xs font-semibold text-white">Sharpen</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Edge clarity boost</div>
              </button>
              <button
                type="button"
                onClick={() => onApplyEnhance('denoise')}
                className="p-2.5 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] border border-indigo-400/20 text-left cursor-pointer"
              >
                <div className="text-xs font-semibold text-white">Denoise</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Gentle smoothing</div>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'more' && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
                <Palette className="w-3.5 h-3.5 text-indigo-300" /> Canvas Background
              </span>
              <div className="flex items-center gap-1.5">
                {BG_SWATCHES.map((bg) => (
                  <button
                    key={bg.label}
                    type="button"
                    onClick={() => onSetBackground(bg.value)}
                    className={`px-2 py-1 rounded-lg border text-[11px] cursor-pointer ${
                      editState.backgroundColor === bg.value
                        ? 'border-[#7c5cff] bg-[#2a225c] text-white'
                        : 'border-indigo-400/20 bg-[#1a1638] text-slate-300'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-[#181534] border border-indigo-400/15 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
                  <Frame className="w-3.5 h-3.5 text-indigo-300" /> Border / Frame
                </span>
                <button
                  type="button"
                  onClick={() => onPatchBorder({ enabled: !editState.border.enabled })}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    editState.border.enabled
                      ? 'bg-[#6d4aff] text-white'
                      : 'bg-[#25204d] text-slate-300'
                  }`}
                >
                  {editState.border.enabled ? 'On' : 'Off'}
                </button>
              </div>
              {editState.border.enabled && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-1">
                    {SWATCH_COLORS.slice(0, 6).map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Border color ${c}`}
                        onClick={() => onPatchBorder({ color: c })}
                        className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                          editState.border.color === c ? 'border-white scale-110' : 'border-white/25'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={60}
                    value={editState.border.width}
                    onChange={(e) => onPatchBorder({ width: Number(e.target.value) })}
                    className="flex-1 accent-[#7c5cff]"
                  />
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#181534] border border-indigo-400/15 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
                  <Stamp className="w-3.5 h-3.5 text-indigo-300" /> Watermark
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onPatchWatermark({
                      enabled: !editState.watermark.enabled,
                      text: editState.watermark.text || 'ZManager',
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    editState.watermark.enabled
                      ? 'bg-[#6d4aff] text-white'
                      : 'bg-[#25204d] text-slate-300'
                  }`}
                >
                  {editState.watermark.enabled ? 'On' : 'Off'}
                </button>
              </div>
              {editState.watermark.enabled && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={editState.watermark.text}
                    onChange={(e) => onPatchWatermark({ text: e.target.value })}
                    placeholder="Watermark text"
                    className="flex-1 min-w-[120px] px-2.5 py-1.5 rounded-lg bg-[#0e0c22] border border-indigo-400/20 text-white"
                  />
                  <select
                    value={editState.watermark.position}
                    onChange={(e) =>
                      onPatchWatermark({
                        position: e.target.value as ImageEditState['watermark']['position'],
                      })
                    }
                    className="px-2 py-1.5 rounded-lg bg-[#0e0c22] border border-indigo-400/20 text-slate-200"
                  >
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="top-right">Top Right</option>
                    <option value="center">Center</option>
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <button
                type="button"
                onClick={() => onActivateTool('select')}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] text-slate-200 cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400" /> Redact Area
              </button>
              <button
                type="button"
                onClick={() => onActivateTool('lasso')}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] text-slate-200 cursor-pointer"
              >
                <Lasso className="w-3.5 h-3.5 text-cyan-300" /> Lasso Blur
              </button>
              <button
                type="button"
                onClick={onOpenResize}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] text-slate-200 cursor-pointer"
              >
                <Scaling className="w-3.5 h-3.5 text-indigo-300" /> Resize
              </button>
              <button
                type="button"
                onClick={onOpenInfo}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#1d193d] hover:bg-[#2a2359] text-slate-200 cursor-pointer"
              >
                <Info className="w-3.5 h-3.5 text-sky-300" /> Image Info
              </button>
              <button
                type="button"
                onClick={onResetAll}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/30 text-rose-200 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Reset All
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Action Row: Reset | Before / After | Save Changes */}
      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-indigo-400/15">
        <button
          type="button"
          onClick={onResetCurrentPanel}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1e1a3d] hover:bg-[#2a2455] text-slate-200 text-xs font-medium cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset
        </button>

        <button
          type="button"
          onClick={onToggleCompareOriginal}
          className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
            compareOriginal
              ? 'bg-amber-500/20 border border-amber-400/50 text-amber-200'
              : 'bg-[#1e1a3d] hover:bg-[#2a2455] text-slate-200'
          }`}
        >
          {compareOriginal ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{compareOriginal ? 'Comparing Before' : 'Before / After'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSaveModal}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] hover:from-[#5d3af0] hover:to-[#4a37e5] text-white text-xs font-semibold shadow-lg shadow-indigo-950/60 cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{isDirty ? 'Save Changes' : 'Save / Export'}</span>
        </button>
      </div>
    </div>
  );
};

/* ==================== Safe Save / Export Modal ==================== */

interface SaveExportModalProps {
  item: StorageItem;
  outputWidth: number;
  outputHeight: number;
  saving: boolean;
  progressText: string | null;
  saveResult?: SmartSaveResult | null;
  errorMessage?: string | null;
  onResetResult?: () => void;
  onClose: () => void;
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
  onExport: (config: ExportConfig) => void;
}

export const SaveExportModal: React.FC<SaveExportModalProps> = ({
  item,
  outputWidth,
  outputHeight,
  saving,
  progressText,
  saveResult,
  errorMessage,
  onResetResult,
  onClose,
  onGoToFile,
  onOpenTrash,
  onExport,
}) => {
  const originalExt = (item.extension || item.name.split('.').pop() || 'jpg').toLowerCase();
  const initialFmt: ExportFormat =
    originalExt === 'png' ? 'png' : originalExt === 'webp' ? 'webp' : 'jpeg';
  const stem = item.name.replace(/\.[^.]+$/, '') || 'image';

  const [mode, setMode] = useState<'copy' | 'replace'>('copy');
  const [format, setFormat] = useState<ExportFormat>(initialFmt);
  const [quality, setQuality] = useState<number>(0.92);
  const [fileName, setFileName] = useState<string>(`${stem}_edited`);
  const [confirmReplaceTrash, setConfirmReplaceTrash] = useState<boolean>(false);

  const isGifSource = originalExt === 'gif';
  const isFormatExtensionMatch =
    (format === 'jpeg' && (originalExt === 'jpg' || originalExt === 'jpeg')) ||
    (format === 'png' && originalExt === 'png') ||
    (format === 'webp' && originalExt === 'webp');

  const previewPath =
    mode === 'replace' ? item.path : buildCopyFilePath(item.path, format, fileName);

  const canSubmit = !saving && (mode === 'copy' ? fileName.trim().length > 0 : confirmReplaceTrash);

  if (saveResult) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Image save result"
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-3"
      >
        <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 shadow-2xl p-5 space-y-4 text-slate-100">
          {saveResult.ok ? (
            <>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white">
                    {saveResult.mode === 'replace_with_trash'
                      ? 'Replaced Original (Original in Trash)'
                      : 'Saved Verified New Copy'}
                  </h3>
                  <p className="text-xs text-slate-300 mt-1 break-all font-mono">
                    /{saveResult.savedPath}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    {outputWidth} × {outputHeight} px · {formatBytes(saveResult.size)} verified
                  </p>
                </div>
              </div>
              {saveResult.trashEntry && (
                <div className="rounded-2xl bg-[#1b163a] border border-indigo-400/20 p-3 text-xs text-slate-300 space-y-1">
                  <div className="font-semibold text-indigo-200 flex items-center gap-1.5">
                    <Trash2 className="w-3.5 h-3.5 text-amber-400" />
                    Original Safely Moved to Trash
                  </div>
                  <p className="text-slate-400">
                    &ldquo;{saveResult.trashEntry.originalName}&rdquo; can be restored from
                    Recycle Bin at any time.
                  </p>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {saveResult.trashEntry && onOpenTrash && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTrash();
                    }}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1f1b42] hover:bg-[#2a2455] text-amber-200 text-xs font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> View Trash
                  </button>
                )}
                {onGoToFile && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onGoToFile(saveResult.savedPath);
                    }}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1f1b42] hover:bg-[#2a2455] text-indigo-200 text-xs font-semibold cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> Go to File
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-6 h-6 text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white">Save Did Not Complete</h3>
                  <p className="text-xs text-rose-200 mt-1">
                    {saveResult.recovery?.details || saveResult.message || 'Unable to verify saved file.'}
                  </p>
                  {saveResult.recovery && (
                    <p className="text-xs text-slate-300 mt-2">
                      {saveResult.recovery.autoRestoredOriginal
                        ? 'Original file was automatically restored intact.'
                        : 'Check Trash or recovery folder to inspect your files.'}
                      {saveResult.recovery.preservedTempPath && (
                        <span className="block font-mono text-[11px] text-indigo-300 mt-1">
                          Preserved copy: /{saveResult.recovery.preservedTempPath}
                        </span>
                      )}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                {onResetResult && (
                  <button
                    type="button"
                    onClick={onResetResult}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#1f1b42] hover:bg-[#2a2455] text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    Try Again
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Save and export image"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-3"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 shadow-2xl p-5 space-y-4 text-slate-100 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white">Smart Save &amp; Export Image</h3>
            <p className="text-xs text-slate-400 mt-0.5 font-mono">
              Output: {outputWidth} × {outputHeight} px
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close save dialog"
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#221d46] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isGifSource && (
          <div className="flex items-start gap-2 rounded-2xl bg-amber-950/40 border border-amber-500/30 p-3 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              Animated GIF frames cannot be re-encoded in-browser. Saving exports the current
              flattened frame as {format.toUpperCase()}. Save as New Copy to keep the original GIF.
            </span>
          </div>
        )}

        {/* Two-Method Smart Save */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setMode('copy');
              setConfirmReplaceTrash(false);
            }}
            className={`p-3 rounded-2xl border text-left cursor-pointer ${
              mode === 'copy'
                ? 'bg-[#2a2159] border-[#7c5cff] text-white'
                : 'bg-[#1a1638] border-indigo-400/15 text-slate-300'
            }`}
          >
            <div className="text-xs font-bold">Save as New Copy</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Keeps original untouched</div>
          </button>
          <button
            type="button"
            disabled={!isFormatExtensionMatch}
            onClick={() => setMode('replace')}
            className={`p-3 rounded-2xl border text-left cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              mode === 'replace'
                ? 'bg-amber-950/45 border-amber-500/60 text-white'
                : 'bg-[#1a1638] border-indigo-400/15 text-slate-300'
            }`}
          >
            <div className="text-xs font-bold">Replace Original</div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {isFormatExtensionMatch
                ? 'Moves original safely to Trash'
                : `Match .${originalExt.toUpperCase()} format to replace`}
            </div>
          </button>
        </div>

        {/* Format */}
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-300">Format</label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'jpeg', label: 'JPEG', note: 'Smallest photo' },
                { id: 'png', label: 'PNG', note: 'Lossless + alpha' },
                { id: 'webp', label: 'WebP', note: 'Modern compact' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFormat(f.id);
                  const stillMatches =
                    (f.id === 'jpeg' && (originalExt === 'jpg' || originalExt === 'jpeg')) ||
                    (f.id === 'png' && originalExt === 'png') ||
                    (f.id === 'webp' && originalExt === 'webp');
                  if (!stillMatches && mode === 'replace') {
                    setMode('copy');
                    setConfirmReplaceTrash(false);
                  }
                }}
                className={`p-2 rounded-xl border text-center cursor-pointer ${
                  format === f.id
                    ? 'bg-[#2a2159] border-[#7c5cff] text-white'
                    : 'bg-[#1a1638] border-indigo-400/15 text-slate-300'
                }`}
              >
                <div className="text-xs font-bold">{f.label}</div>
                <div className="text-[10px] text-slate-400">{f.note}</div>
              </button>
            ))}
          </div>
        </div>

        {format !== 'png' && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300 font-medium">Compression Quality</span>
              <span className="font-mono text-indigo-300">{Math.round(quality * 100)}%</span>
            </div>
            <input
              type="range"
              min={45}
              max={100}
              value={Math.round(quality * 100)}
              onChange={(e) => setQuality(Number(e.target.value) / 100)}
              className="w-full accent-[#7c5cff]"
            />
          </div>
        )}

        {mode === 'copy' ? (
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300" htmlFor="export-copy-name">
              New File Name
            </label>
            <input
              id="export-copy-name"
              type="text"
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#0c0a1f] border border-indigo-400/25 text-sm text-white"
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="rounded-2xl bg-amber-950/35 border border-amber-500/35 p-3 text-xs text-amber-100 space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-amber-300">
                <Trash2 className="w-3.5 h-3.5" />
                Verified Replace &amp; Trash Protection
              </div>
              <p className="text-amber-200/90">
                Target: <strong className="font-mono">/{item.path}</strong>
              </p>
              <p className="text-amber-200/80">
                The new image is written and verified first. Then your original file is safely moved
                to <strong>Trash (Recycle Bin)</strong> where it can be restored anytime.
              </p>
            </div>
            <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-[#1a1638] border border-indigo-400/25 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmReplaceTrash}
                onChange={(e) => setConfirmReplaceTrash(e.target.checked)}
                className="mt-0.5 accent-[#7c5cff]"
              />
              <span>
                Confirm replacing <strong>{item.name}</strong> and moving the original to Trash.
              </span>
            </label>
          </div>
        )}

        {errorMessage && (
          <div className="rounded-xl bg-rose-950/45 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
            {errorMessage}
          </div>
        )}

        <div className="rounded-xl bg-[#0c0a1f] border border-indigo-400/15 px-3 py-2 text-[11px] font-mono text-slate-400 truncate">
          Destination: /{previewPath}
        </div>

        {saving && progressText && (
          <div className="flex items-center gap-2 text-xs text-indigo-300">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{progressText}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#1f1b42] hover:bg-[#2a2455] text-slate-200 text-xs font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => onExport({ mode, format, quality, fileName })}
            className="min-h-[42px] inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-bold disabled:opacity-45 cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>{mode === 'replace' ? 'Replace & Move Original to Trash' : 'Save New Copy'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== Resize Modal ==================== */

interface ResizeImageModalProps {
  currentWidth: number;
  currentHeight: number;
  onClose: () => void;
  onApply: (width: number, height: number) => void;
}

export const ResizeImageModal: React.FC<ResizeImageModalProps> = ({
  currentWidth,
  currentHeight,
  onClose,
  onApply,
}) => {
  const [width, setWidth] = useState(currentWidth);
  const [height, setHeight] = useState(currentHeight);
  const [lockAspect, setLockAspect] = useState(true);

  const handleWidthChange = (val: number) => {
    if (lockAspect) {
      const next = computeAspectLockedSize(currentWidth, currentHeight, 'width', val);
      setWidth(next.width);
      setHeight(next.height);
    } else {
      setWidth(clamp(Math.round(val) || 16, 16, 8192));
    }
  };

  const handleHeightChange = (val: number) => {
    if (lockAspect) {
      const next = computeAspectLockedSize(currentWidth, currentHeight, 'height', val);
      setWidth(next.width);
      setHeight(next.height);
    } else {
      setHeight(clamp(Math.round(val) || 16, 16, 8192));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Resize image"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-sm rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">Resize Image</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close resize dialog"
            className="p-2 rounded-xl text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-slate-400">Width (px)</span>
            <input
              type="number"
              min={16}
              max={8192}
              value={width}
              onChange={(e) => handleWidthChange(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl bg-[#0c0a1f] border border-indigo-400/25 font-mono text-white"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-400">Height (px)</span>
            <input
              type="number"
              min={16}
              max={8192}
              value={height}
              onChange={(e) => handleHeightChange(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl bg-[#0c0a1f] border border-indigo-400/25 font-mono text-white"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={() => setLockAspect((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
            lockAspect ? 'bg-[#6d4aff]/25 border border-[#7c5cff] text-indigo-200' : 'bg-[#1f1b42] text-slate-400'
          }`}
        >
          <Link2 className="w-3.5 h-3.5" />
          {lockAspect ? 'Aspect ratio locked' : 'Free proportions'}
        </button>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#1f1b42] text-slate-200 text-xs font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onApply(width, height)}
            className="px-4 py-2 rounded-xl bg-[#6d4aff] hover:bg-[#5c39f2] text-white text-xs font-semibold cursor-pointer"
          >
            Apply Resize
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== Image Info Modal ==================== */

interface ImageInfoModalProps {
  item: StorageItem;
  naturalWidth: number;
  naturalHeight: number;
  outputWidth: number;
  outputHeight: number;
  rotation: number;
  onClose: () => void;
}

export const ImageInfoModal: React.FC<ImageInfoModalProps> = ({
  item,
  naturalWidth,
  naturalHeight,
  outputWidth,
  outputHeight,
  rotation,
  onClose,
}) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Image properties"
    className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
  >
    <div className="w-full max-w-sm rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100 shadow-2xl">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold text-white inline-flex items-center gap-2">
          <Info className="w-4 h-4 text-indigo-300" /> Image Info
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close image info"
          className="p-2 rounded-xl text-slate-400 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <dl className="space-y-2 text-xs">
        <div className="flex justify-between gap-2 py-1 border-b border-indigo-400/15">
          <dt className="text-slate-400">File Name</dt>
          <dd className="font-semibold text-white text-right break-all">{item.name}</dd>
        </div>
        <div className="flex justify-between gap-2 py-1 border-b border-indigo-400/15">
          <dt className="text-slate-400">Path</dt>
          <dd className="font-mono text-slate-200 text-right break-all">/{item.path}</dd>
        </div>
        <div className="flex justify-between gap-2 py-1 border-b border-indigo-400/15">
          <dt className="text-slate-400">Format / MIME</dt>
          <dd className="font-mono text-slate-200">{item.mimeType || item.extension || 'image'}</dd>
        </div>
        <div className="flex justify-between gap-2 py-1 border-b border-indigo-400/15">
          <dt className="text-slate-400">File Size</dt>
          <dd className="font-mono text-slate-200">{formatBytes(item.size || 0)}</dd>
        </div>
        <div className="flex justify-between gap-2 py-1 border-b border-indigo-400/15">
          <dt className="text-slate-400">Original Resolution</dt>
          <dd className="font-mono text-slate-200">
            {naturalWidth} × {naturalHeight} px
          </dd>
        </div>
        <div className="flex justify-between gap-2 py-1 border-b border-indigo-400/15">
          <dt className="text-slate-400">Current Output</dt>
          <dd className="font-mono text-indigo-300">
            {outputWidth} × {outputHeight} px ({rotation}°)
          </dd>
        </div>
        {item.modifiedAt && (
          <div className="flex justify-between gap-2 py-1">
            <dt className="text-slate-400">Modified</dt>
            <dd className="font-mono text-slate-300">{new Date(item.modifiedAt).toLocaleString()}</dd>
          </div>
        )}
      </dl>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-xl bg-[#6d4aff] text-white text-xs font-semibold cursor-pointer"
        >
          Done
        </button>
      </div>
    </div>
  </div>
);

export const UnsavedConfirmDialog: React.FC<{
  onKeepEditing: () => void;
  onDiscard: () => void;
  onSaveFirst: () => void;
}> = ({ onKeepEditing, onDiscard, onSaveFirst }) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Unsaved image edits"
    className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
  >
    <div className="w-full max-w-sm rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100 shadow-2xl">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-300 inline-flex items-center justify-center shrink-0">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div>
          <h3 className="text-base font-bold text-white">Unsaved Image Edits</h3>
          <p className="text-xs text-slate-400 mt-1">
            You have unexported changes. Save a copy first, keep editing, or discard your edits.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDiscard}
          className="px-3.5 py-2 rounded-xl bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/35 text-rose-200 text-xs font-semibold cursor-pointer"
        >
          Discard
        </button>
        <button
          type="button"
          onClick={onKeepEditing}
          className="px-3.5 py-2 rounded-xl bg-[#1f1b42] hover:bg-[#2a2455] text-slate-200 text-xs font-semibold cursor-pointer"
        >
          Keep Editing
        </button>
        <button
          type="button"
          onClick={onSaveFirst}
          className="px-4 py-2 rounded-xl bg-[#6d4aff] hover:bg-[#5c39f2] text-white text-xs font-semibold cursor-pointer"
        >
          Save Copy
        </button>
      </div>
    </div>
  </div>
);

export const ResetConfirmDialog: React.FC<{
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ onCancel, onConfirm }) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Reset all edits"
    className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
  >
    <div className="w-full max-w-sm rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100 shadow-2xl">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-rose-500/15 text-rose-300 inline-flex items-center justify-center shrink-0">
          <FileWarning className="w-5 h-5" />
        </div>
        <div>
          <h3 className="text-base font-bold text-white">Reset All Edits?</h3>
          <p className="text-xs text-slate-400 mt-1">
            This clears all adjustments, filters, crops, drawings, text, and effects back to the
            original image. You can still Undo right after resetting.
          </p>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3.5 py-2 rounded-xl bg-[#1f1b42] text-slate-200 text-xs font-semibold cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
        >
          Reset All
        </button>
      </div>
    </div>
  </div>
);
