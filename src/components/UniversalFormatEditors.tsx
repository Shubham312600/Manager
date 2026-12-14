import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Box,
  Calendar,
  Code2,
  Compass,
  Contact,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Loader2,
  Plus,
  Save,
  Settings2,
  Trash2,
  Type,
} from 'lucide-react';
import {
  isSensitiveConfigFile,
} from '../lib/fileCapabilityRegistry';
import {
  loadFileAsUint8Array,
  openItemWithExternalApp,
  uint8ArrayToBase64,
} from '../lib/fileMediaLoader';
import { MobileSafeTextarea } from './MobileSafeTextarea';
import {
  formatHexRows,
  getFormatDefinition,
  inspectBinaryFile,
  parseDxfEntities,
  parseICalendar,
  parseKeyValueConfig,
  parseObjMesh,
  parseStlMesh,
  parseVCard,
  serializeICalendar,
  serializeKeyValueConfig,
  serializeVCard,
  type ConfigEntry,
  type ICalEventData,
  type Mesh3D,
  type VCardData,
} from '../lib/universalFormatParsers';
import type { StorageItem } from '../types/fileManager';
import { type SmartSavePayload, UniversalSmartSaveModal } from './UniversalSmartSaveModal';

interface UniversalStudioProps {
  item: StorageItem;
  onSaved?: () => void;
  onGoToFile?: (savedPath: string) => void;
  onOpenTrash?: () => void;
  onDiscardClose?: () => void;
  beforeCloseGuardRef?: React.MutableRefObject<(() => boolean) | null>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const UniversalFormatStudio: React.FC<UniversalStudioProps> = ({
  item,
  onSaved,
  onGoToFile,
  onOpenTrash,
  onDiscardClose,
  beforeCloseGuardRef,
  onNotify,
}) => {
  const def = useMemo(() => getFormatDefinition(item.extension || item.name), [item]);
  const ext = def.ext;
  const isSensitiveEnv = ext === 'env' || isSensitiveConfigFile(item.name);

  const [loading, setLoading] = useState(true);
  const [bytes, setBytes] = useState<Uint8Array>(new Uint8Array());
  const [textSource, setTextSource] = useState('');
  const [originalTextSource, setOriginalTextSource] = useState('');
  const [activeTab, setActiveTab] = useState<'primary' | 'source' | 'hex'>('primary');
  const [revealSecrets, setRevealSecrets] = useState(false);
  const [unsavedPromptOpen, setUnsavedPromptOpen] = useState(false);

  // Smart Save pending request
  const [pendingSave, setPendingSave] = useState<{
    payload: SmartSavePayload;
    allowReplace: boolean;
    replaceDisabledReason?: string;
    defaultOutputExtension?: string;
    onApplied?: () => void;
  } | null>(null);

  // Config (.ini/.conf/.env)
  const [configRows, setConfigRows] = useState<ConfigEntry[]>([]);
  // vCard (.vcf)
  const [vcard, setVcard] = useState<VCardData>({
    fullName: '',
    org: '',
    title: '',
    phone: '',
    email: '',
    note: '',
  });
  // iCalendar (.ics)
  const [ical, setIcal] = useState<ICalEventData>({
    summary: '',
    dtstart: '',
    dtend: '',
    location: '',
    description: '',
  });

  // 3D Orbit state
  const [rotX, setRotX] = useState(0.5);
  const [rotY, setRotY] = useState(0.7);
  const [wireframe, setWireframe] = useState(false);
  const modelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });

  // Font specimen state
  const [fontFamilyName, setFontFamilyName] = useState<string | null>(null);
  const [fontSample, setFontSample] = useState('The quick brown fox jumps over 0123456789');

  // Sketch / ZIP JSON entries
  const [zipJsonEntries, setZipJsonEntries] = useState<string[]>([]);
  const [selectedZipEntry, setSelectedZipEntry] = useState<string>('');
  const [selectedZipText, setSelectedZipText] = useState<string>('');
  const [originalZipText, setOriginalZipText] = useState<string>('');
  const [originalStructuredJson, setOriginalStructuredJson] = useState<string>('');

  // Hex editor state
  const [hexPage, setHexPage] = useState(0);
  const [hexPatchOffset, setHexPatchOffset] = useState('0');
  const [hexPatchValue, setHexPatchValue] = useState('');

  useEffect(() => {
    let cancelled = false;
    let loadedFontFace: FontFace | null = null;
    setLoading(true);
    setActiveTab('primary');
    setFontFamilyName(null);
    setZipJsonEntries([]);
    setRevealSecrets(false);

    loadFileAsUint8Array(item)
      .then(async (raw) => {
        if (cancelled) return;
        setBytes(raw);
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(raw);
        setTextSource(decoded);
        setOriginalTextSource(decoded);

        if (['ini', 'conf', 'cfg', 'env'].includes(ext)) {
          const parsedCfg = parseKeyValueConfig(decoded);
          setConfigRows(parsedCfg);
          setOriginalStructuredJson(JSON.stringify(parsedCfg));
        } else if (ext === 'vcf') {
          const parsedVcard = parseVCard(decoded);
          setVcard(parsedVcard);
          setOriginalStructuredJson(JSON.stringify(parsedVcard));
        } else if (ext === 'ics') {
          const parsedIcal = parseICalendar(decoded);
          setIcal(parsedIcal);
          setOriginalStructuredJson(JSON.stringify(parsedIcal));
        } else if (['ttf', 'otf', 'woff', 'woff2'].includes(ext) && typeof FontFace !== 'undefined') {
          try {
            const fam = `ZManagerPreviewFont_${Date.now()}`;
            const copy = new ArrayBuffer(raw.byteLength);
            new Uint8Array(copy).set(raw);
            const face = new FontFace(fam, copy);
            await face.load();
            if (cancelled) return;
            loadedFontFace = face;
            document.fonts.add(face);
            setFontFamilyName(fam);
          } catch {
            // Fall back to binary metadata inspector
          }
        } else if (ext === 'sketch' && raw.byteLength > 4 && raw[0] === 0x50 && raw[1] === 0x4b) {
          try {
            const zip = await JSZip.loadAsync(raw);
            const jsonFiles = Object.keys(zip.files).filter(
              (k) => k.endsWith('.json') && !zip.files[k].dir
            );
            if (!cancelled && jsonFiles.length > 0) {
              setZipJsonEntries(jsonFiles);
              setSelectedZipEntry(jsonFiles[0]);
              const content = await zip.file(jsonFiles[0])!.async('string');
              if (!cancelled) {
                setSelectedZipText(content);
                setOriginalZipText(content);
              }
            }
          } catch {
            // Ignore
          }
        }
      })
      .catch((err) => {
        if (!cancelled) onNotify(err instanceof Error ? err.message : 'Unable to read file.', 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadedFontFace && typeof document !== 'undefined' && document.fonts) {
        try {
          document.fonts.delete(loadedFontFace);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [item, ext, onNotify]);

  const isDirty = useMemo(() => {
    if (loading) return false;
    if (textSource !== originalTextSource) return true;
    if (['ini', 'conf', 'cfg', 'env'].includes(ext) && originalStructuredJson) {
      if (JSON.stringify(configRows) !== originalStructuredJson) return true;
    } else if (ext === 'vcf' && originalStructuredJson) {
      if (JSON.stringify(vcard) !== originalStructuredJson) return true;
    } else if (ext === 'ics' && originalStructuredJson) {
      if (JSON.stringify(ical) !== originalStructuredJson) return true;
    }
    if (zipJsonEntries.length > 0 && selectedZipText !== originalZipText) return true;
    return false;
  }, [
    loading,
    textSource,
    originalTextSource,
    ext,
    originalStructuredJson,
    configRows,
    vcard,
    ical,
    zipJsonEntries.length,
    selectedZipText,
    originalZipText,
  ]);

  useEffect(() => {
    if (!beforeCloseGuardRef) return;
    beforeCloseGuardRef.current = () => {
      if (isDirty) {
        setUnsavedPromptOpen(true);
        return false;
      }
      return true;
    };
    return () => {
      beforeCloseGuardRef.current = null;
    };
  }, [beforeCloseGuardRef, isDirty]);

  // 3D Mesh parsed data
  const mesh3D: Mesh3D | null = useMemo(() => {
    if (ext === 'obj') return parseObjMesh(textSource);
    if (ext === 'stl') return parseStlMesh(bytes);
    return null;
  }, [ext, textSource, bytes]);

  // CAD DXF entities
  const dxfEntities = useMemo(() => (ext === 'dxf' ? parseDxfEntities(textSource) : []), [ext, textSource]);

  // Binary inspection report
  const inspection = useMemo(() => inspectBinaryFile(bytes, ext), [bytes, ext]);

  // Render 3D software-projected Canvas 2D mesh (60fps smooth, zero WebGL failures)
  useEffect(() => {
    if (activeTab !== 'primary' || !mesh3D || !modelCanvasRef.current) return;
    const canvas = modelCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, w, h);

    if (mesh3D.vertices.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '14px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('No 3D vertices found in this model file', w / 2, h / 2);
      return;
    }

    // Center & normalize bounding box
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, y, z] of mesh3D.vertices) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.001);
    const scale = (Math.min(w, h) * 0.62) / span;

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);

    const projected = mesh3D.vertices.map(([vx, vy, vz]) => {
      const x0 = vx - cx;
      const y0 = vy - cy;
      const z0 = vz - cz;
      const x1 = x0 * cosY - z0 * sinY;
      const z1 = x0 * sinY + z0 * cosY;
      const y2 = y0 * cosX - z1 * sinX;
      const z2 = y0 * sinX + z1 * cosX;
      return { x: w / 2 + x1 * scale, y: h / 2 - y2 * scale, z: z2 };
    });

    const sortedFaces = mesh3D.faces
      .slice(0, 12000)
      .map((f) => {
        const a = projected[f[0]];
        const b = projected[f[1]];
        const c = projected[f[2]];
        if (!a || !b || !c) return null;
        return { a, b, c, depth: (a.z + b.z + c.z) / 3 };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((u, v) => u.depth - v.depth);

    for (const tri of sortedFaces) {
      ctx.beginPath();
      ctx.moveTo(tri.a.x, tri.a.y);
      ctx.lineTo(tri.b.x, tri.b.y);
      ctx.lineTo(tri.c.x, tri.c.y);
      ctx.closePath();
      if (!wireframe) {
        const shade = Math.max(35, Math.min(220, Math.round(135 + (tri.depth / span) * 90)));
        ctx.fillStyle = `rgb(${Math.round(shade * 0.35)}, ${Math.round(shade * 0.65)}, ${shade})`;
        ctx.fill();
      }
      ctx.strokeStyle = wireframe ? '#38bdf8' : 'rgba(15, 23, 42, 0.45)';
      ctx.lineWidth = wireframe ? 1.1 : 0.7;
      ctx.stroke();
    }
  }, [activeTab, mesh3D, rotX, rotY, wireframe]);

  // Render DXF 2D CAD vector canvas
  useEffect(() => {
    if (activeTab !== 'primary' || ext !== 'dxf' || !cadCanvasRef.current) return;
    const canvas = cadCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, w, h);

    if (dxfEntities.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '14px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('No LINE or CIRCLE entities detected in this DXF file', w / 2, h / 2);
      return;
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const e of dxfEntities) {
      if (e.type === 'LINE') {
        minX = Math.min(minX, e.x1, e.x2);
        maxX = Math.max(maxX, e.x1, e.x2);
        minY = Math.min(minY, e.y1, e.y2);
        maxY = Math.max(maxY, e.y1, e.y2);
      } else {
        minX = Math.min(minX, e.cx - e.r);
        maxX = Math.max(maxX, e.cx + e.r);
        minY = Math.min(minY, e.cy - e.r);
        maxY = Math.max(maxY, e.cy + e.r);
      }
    }
    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    const scale = Math.min((w - 60) / spanX, (h - 60) / spanY);
    const tx = (x: number) => (w - spanX * scale) / 2 + (x - minX) * scale;
    const ty = (y: number) => h - ((h - spanY * scale) / 2 + (y - minY) * scale);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.6;
    for (const e of dxfEntities) {
      ctx.beginPath();
      if (e.type === 'LINE') {
        ctx.moveTo(tx(e.x1), ty(e.y1));
        ctx.lineTo(tx(e.x2), ty(e.y2));
      } else {
        ctx.arc(tx(e.cx), ty(e.cy), e.r * scale, 0, Math.PI * 2);
      }
      ctx.stroke();
    }
  }, [activeTab, ext, dxfEntities]);

  const openSmartSaveText = (nextText: string, formatLabel = def.label) => {
    setPendingSave({
      payload: { content: nextText, formatLabel },
      allowReplace: true,
      onApplied: () => {
        setTextSource(nextText);
        setOriginalTextSource(nextText);
        setBytes(new TextEncoder().encode(nextText));
        if (['ini', 'conf', 'cfg', 'env'].includes(ext)) {
          setOriginalStructuredJson(JSON.stringify(configRows));
        } else if (ext === 'vcf') {
          setOriginalStructuredJson(JSON.stringify(vcard));
        } else if (ext === 'ics') {
          setOriginalStructuredJson(JSON.stringify(ical));
        }
      },
    });
  };

  const handleSaveSketchJson = async () => {
    if (!selectedZipEntry) return;
    try {
      const zip = await JSZip.loadAsync(bytes);
      zip.file(selectedZipEntry, selectedZipText);
      const nextBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
      setPendingSave({
        payload: { base64: uint8ArrayToBase64(nextBytes), formatLabel: 'Sketch Archive' },
        allowReplace: true,
        onApplied: () => {
          setBytes(nextBytes);
          setOriginalZipText(selectedZipText);
        },
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to prepare Sketch JSON.', 'error');
    }
  };

  const handleApplyHexPatch = () => {
    const offset = parseInt(hexPatchOffset, 16);
    const cleanHex = hexPatchValue.replace(/[^0-9a-fA-F]/g, '');
    if (
      !Number.isFinite(offset) ||
      offset < 0 ||
      cleanHex.length === 0 ||
      cleanHex.length % 2 !== 0
    ) {
      onNotify('Enter a valid hex offset (e.g. 00) and even-length hex bytes (e.g. 4869).', 'error');
      return;
    }
    const patchLen = cleanHex.length / 2;
    const maxAllowedEnd = bytes.byteLength + 65536;
    if (offset + patchLen > maxAllowedEnd) {
      onNotify(
        `Hex patch offset 0x${offset.toString(16).toUpperCase()} exceeds safe append limit (max 64 KB beyond current file end).`,
        'error'
      );
      return;
    }
    const next = new Uint8Array(Math.max(bytes.byteLength, offset + patchLen));
    next.set(bytes);
    for (let i = 0; i < patchLen; i++) {
      next[offset + i] = parseInt(cleanHex.slice(i * 2, i * 2 + 2), 16);
    }
    setPendingSave({
      payload: { base64: uint8ArrayToBase64(next), formatLabel: 'Patched Binary' },
      allowReplace: true,
      onApplied: () => {
        setBytes(next);
        setHexPatchValue('');
      },
    });
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
        Opening {def.label}...
      </div>
    );
  }

  const supportsTextSource = ['ini', 'conf', 'cfg', 'env', 'ics', 'vcf', 'obj', 'gltf', 'dxf'].includes(ext);
  const hexRows = formatHexRows(bytes, hexPage * 512, 32);

  return (
    <div className="h-full flex flex-col bg-white dark:bg-[#0f1626]">
      {/* Studio Tabs Bar */}
      <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('primary')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeTab === 'primary'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            {def.category === 'model3d'
              ? '3D Preview'
              : def.category === 'cad'
              ? 'CAD Viewport'
              : def.category === 'font'
              ? 'Font Specimen'
              : def.category === 'database'
              ? 'Database Inspector'
              : def.editorMode === 'structured'
              ? 'Visual Editor'
              : 'Format Inspector'}
          </button>
          {supportsTextSource && (
            <button
              type="button"
              onClick={() => setActiveTab('source')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                activeTab === 'source'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Source Code
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('hex')}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeTab === 'hex'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Hex Editor
          </button>
        </div>

        <span className="text-xs text-slate-500 dark:text-slate-400">{def.label}</span>
      </div>

      {/* Tab Body */}
      <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6">
        {activeTab === 'source' && supportsTextSource && (
          <div className="h-full flex flex-col gap-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => openSmartSaveText(textSource)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Smart Save Source
              </button>
            </div>
            <MobileSafeTextarea
              key={`${item.storageProviderId}:${item.path}:source`}
              aria-label="Raw format source editor"
              value={textSource}
              onValueChange={setTextSource}
              spellCheck={false}
              className="flex-1 min-h-[380px] w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b101d] font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            />
          </div>
        )}

        {activeTab === 'hex' && (
          <div className="space-y-4 max-w-4xl mx-auto">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131b2e] p-3.5 flex flex-wrap items-end gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400">Hex Offset (e.g. 00)</span>
                <input
                  type="text"
                  value={hexPatchOffset}
                  onChange={(e) => setHexPatchOffset(e.target.value)}
                  className="block w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </label>
              <label className="flex-1 min-w-[180px] space-y-1">
                <span className="text-slate-500 dark:text-slate-400">New Hex Bytes (e.g. 48 65 6C 6C 6F)</span>
                <input
                  type="text"
                  value={hexPatchValue}
                  onChange={(e) => setHexPatchValue(e.target.value)}
                  placeholder="48 69"
                  className="block w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </label>
              <button
                type="button"
                onClick={handleApplyHexPatch}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> Patch &amp; Smart Save
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-4 font-mono text-xs overflow-x-auto">
              {hexRows.map((row) => (
                <div key={row.offsetHex} className="flex items-center gap-4 leading-6 whitespace-pre">
                  <span className="text-sky-400">{row.offsetHex}</span>
                  <span className="text-slate-200 flex-1">{row.hexBytes.join(' ')}</span>
                  <span className="text-emerald-400">{row.ascii}</span>
                </div>
              ))}
              {hexRows.length === 0 && <div className="text-slate-500">Empty binary file (0 bytes)</div>}
            </div>

            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>
                Showing bytes {hexPage * 512}–{Math.min(bytes.byteLength, (hexPage + 1) * 512)} of{' '}
                {bytes.byteLength}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={hexPage === 0}
                  onClick={() => setHexPage((p) => Math.max(0, p - 1))}
                  className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Prev 512B
                </button>
                <button
                  type="button"
                  disabled={(hexPage + 1) * 512 >= bytes.byteLength}
                  onClick={() => setHexPage((p) => p + 1)}
                  className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Next 512B
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'primary' && (
          <>
            {/* Config Editor (.ini, .conf, .cfg, .env) */}
            {['ini', 'conf', 'cfg', 'env'].includes(ext) && (
              <div className="max-w-3xl mx-auto space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Settings2 className="w-4 h-4 text-blue-500" />
                    Key-Value Configuration
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {isSensitiveEnv && (
                      <button
                        type="button"
                        onClick={() => setRevealSecrets((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-600 dark:text-amber-300 text-xs font-medium cursor-pointer"
                      >
                        {revealSecrets ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        {revealSecrets ? 'Mask Secrets' : 'Reveal Values'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setConfigRows((prev) => [...prev, { section: '', key: 'NEW_KEY', value: '' }])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Key
                    </button>
                    <button
                      type="button"
                      onClick={() => openSmartSaveText(serializeKeyValueConfig(configRows), 'Configuration File')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" /> Smart Save Config
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  {configRows.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        placeholder="Section"
                        value={row.section}
                        onChange={(e) =>
                          setConfigRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, section: e.target.value } : r))
                          )
                        }
                        className="col-span-3 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                      />
                      <input
                        type="text"
                        placeholder="KEY"
                        value={row.key}
                        onChange={(e) =>
                          setConfigRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                          )
                        }
                        className="col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono font-semibold"
                      />
                      <input
                        type={isSensitiveEnv && !revealSecrets ? 'password' : 'text'}
                        placeholder="Value"
                        value={row.value}
                        onChange={(e) =>
                          setConfigRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                          )
                        }
                        className="col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                      />
                      <button
                        type="button"
                        aria-label="Remove entry"
                        onClick={() => setConfigRows((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 flex justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* vCard Contact Editor (.vcf) */}
            {ext === 'vcf' && (
              <div className="max-w-xl mx-auto space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Contact className="w-4 h-4 text-blue-500" /> vCard Contact
                  </div>
                  <button
                    type="button"
                    onClick={() => openSmartSaveText(serializeVCard(vcard), 'vCard Contact')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> Smart Save .VCF
                  </button>
                </div>
                {(
                  [
                    ['fullName', 'Full Name'],
                    ['org', 'Organization'],
                    ['title', 'Job Title'],
                    ['phone', 'Phone Number'],
                    ['email', 'Email Address'],
                    ['note', 'Notes'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block space-y-1 text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">{label}</span>
                    <input
                      type="text"
                      value={vcard[key]}
                      onChange={(e) => setVcard((v) => ({ ...v, [key]: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                    />
                  </label>
                ))}
              </div>
            )}

            {/* iCalendar Event Editor (.ics) */}
            {ext === 'ics' && (
              <div className="max-w-xl mx-auto space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Calendar className="w-4 h-4 text-blue-500" /> iCalendar Event
                  </div>
                  <button
                    type="button"
                    onClick={() => openSmartSaveText(serializeICalendar(ical), 'iCalendar Event')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> Smart Save .ICS
                  </button>
                </div>
                {(
                  [
                    ['summary', 'Event Title'],
                    ['dtstart', 'Start (YYYYMMDDTHHMMSSZ)'],
                    ['dtend', 'End (YYYYMMDDTHHMMSSZ)'],
                    ['location', 'Location'],
                    ['description', 'Description'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block space-y-1 text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">{label}</span>
                    <input
                      type="text"
                      value={ical[key]}
                      onChange={(e) => setIcal((ev) => ({ ...ev, [key]: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                    />
                  </label>
                ))}
              </div>
            )}

            {/* 3D Model Viewer (.obj, .stl) */}
            {(ext === 'obj' || ext === 'stl') && mesh3D && (
              <div className="max-w-4xl mx-auto space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <Box className="w-4 h-4 text-sky-500" />
                    <span className="font-mono tabular-nums">
                      {mesh3D.vertices.length.toLocaleString()} vertices ·{' '}
                      {mesh3D.faces.length.toLocaleString()} faces
                    </span>
                    <span className="text-slate-400">· Drag to rotate</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWireframe((w) => !w)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    {wireframe ? 'Shaded Mode' : 'Wireframe Mode'}
                  </button>
                </div>
                <canvas
                  ref={modelCanvasRef}
                  width={760}
                  height={440}
                  aria-label="3D model interactive viewport"
                  onPointerDown={(e) => {
                    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
                  }}
                  onPointerMove={(e) => {
                    if (!dragRef.current.active) return;
                    const dx = e.clientX - dragRef.current.x;
                    const dy = e.clientY - dragRef.current.y;
                    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
                    setRotY((r) => r + dx * 0.01);
                    setRotX((r) => r + dy * 0.01);
                  }}
                  onPointerUp={() => {
                    dragRef.current.active = false;
                  }}
                  onPointerLeave={() => {
                    dragRef.current.active = false;
                  }}
                  className="w-full h-[380px] sm:h-[440px] rounded-2xl border border-slate-800 cursor-grab active:cursor-grabbing touch-none"
                />
              </div>
            )}

            {/* CAD DXF Viewer (.dxf) */}
            {ext === 'dxf' && (
              <div className="max-w-4xl mx-auto space-y-3">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <Compass className="w-4 h-4 text-sky-500" />
                  <span className="font-mono tabular-nums">{dxfEntities.length} vector entities</span>
                </div>
                <canvas
                  ref={cadCanvasRef}
                  width={760}
                  height={440}
                  aria-label="DXF CAD drawing canvas"
                  className="w-full h-[380px] sm:h-[440px] rounded-2xl border border-slate-800"
                />
              </div>
            )}

            {/* Font Specimen Studio (.ttf, .otf, .woff, .woff2) */}
            {['ttf', 'otf', 'woff', 'woff2'].includes(ext) && (
              <div className="max-w-3xl mx-auto space-y-5">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Type className="w-4 h-4 text-blue-500" />
                  {item.name} Specimen
                </div>
                <input
                  type="text"
                  aria-label="Custom font preview text"
                  value={fontSample}
                  onChange={(e) => setFontSample(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
                <div
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 bg-white dark:bg-[#131b2e]"
                  style={fontFamilyName ? { fontFamily: `"${fontFamilyName}", sans-serif` } : undefined}
                >
                  {[14, 20, 28, 40].map((size) => (
                    <div key={size} className="space-y-0.5">
                      <div className="text-[10px] font-mono text-slate-400">{size}px</div>
                      <div style={{ fontSize: `${size}px`, lineHeight: 1.25 }} className="break-words">
                        {fontSample}
                      </div>
                    </div>
                  ))}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-lg tracking-wider">
                    ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789
                  </div>
                </div>
              </div>
            )}

            {/* SQLite Database Inspector & Design/Binary Inspector */}
            {!['ini', 'conf', 'cfg', 'env', 'vcf', 'ics', 'obj', 'stl', 'dxf', 'ttf', 'otf', 'woff', 'woff2'].includes(
              ext
            ) && (
              <div className="max-w-4xl mx-auto space-y-5">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131b2e] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Database className="w-5 h-5 text-blue-500" />
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {inspection.detectedType}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {item.name} · Use Hex Editor tab to patch bytes or open externally
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await openItemWithExternalApp(item);
                        onNotify(res.message, res.ok ? 'info' : 'error');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Externally
                    </button>
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    {inspection.metadata.map((m) => (
                      <div
                        key={m.label}
                        className="rounded-xl bg-white dark:bg-[#0d1424] border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5"
                      >
                        <dt className="text-slate-500 dark:text-slate-400">{m.label}</dt>
                        <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-all">
                          {m.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>

                {/* Sketch ZIP JSON Editor */}
                {zipJsonEntries.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        aria-label="Sketch internal JSON entry"
                        value={selectedZipEntry}
                        onChange={async (e) => {
                          const entry = e.target.value;
                          setSelectedZipEntry(entry);
                          try {
                            const zip = await JSZip.loadAsync(bytes);
                            const txt = await zip.file(entry)?.async('string');
                            if (txt !== undefined) {
                              setSelectedZipText(txt);
                              setOriginalZipText(txt);
                            }
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : 'Failed to read Sketch JSON entry.',
                              'error'
                            );
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                      >
                        {zipJsonEntries.map((entry) => (
                          <option key={entry} value={entry}>
                            {entry}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleSaveSketchJson()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#6c47ff] to-[#5744f7] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" /> Smart Save Sketch
                      </button>
                    </div>
                    <MobileSafeTextarea
                      key={`${item.storageProviderId}:${item.path}:${selectedZipEntry}`}
                      aria-label="Sketch JSON source editor"
                      rows={10}
                      value={selectedZipText}
                      onValueChange={setSelectedZipText}
                      className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 text-slate-100 font-mono text-xs"
                    />
                  </div>
                )}

                {/* SQLite Extracted Tables */}
                {inspection.extractedTables && inspection.extractedTables.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold">Detected SQLite Table Schemas (View Only)</h3>
                      <button
                        type="button"
                        onClick={() => {
                          const sqlDump =
                            inspection.extractedTables!.map((t) => `${t.sql};`).join('\n\n') + '\n';
                          setPendingSave({
                            payload: {
                              content: sqlDump,
                              outputExtension: 'sql',
                              formatLabel: 'SQL Schema Export',
                            },
                            allowReplace: false,
                            defaultOutputExtension: 'sql',
                            replaceDisabledReason:
                              'Exporting SQLite schema always saves a new .SQL copy so your binary database remains untouched.',
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" /> Export .SQL Schema
                      </button>
                    </div>
                    <div className="space-y-2">
                      {inspection.extractedTables.map((t, i) => (
                        <div
                          key={i}
                          className="rounded-xl bg-slate-950 text-slate-100 p-3 font-mono text-xs overflow-x-auto"
                        >
                          <div className="text-sky-400 font-semibold mb-1">{t.name}</div>
                          <pre className="whitespace-pre-wrap text-slate-300">{t.sql}</pre>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Extracted Strings */}
                {inspection.extractedStrings.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Readable Embedded Metadata &amp; Strings
                    </h3>
                    <div className="max-h-48 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-300 space-y-1">
                      {inspection.extractedStrings.map((str, idx) => (
                        <div key={idx} className="truncate">
                          {str}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <UniversalSmartSaveModal
        open={pendingSave !== null}
        item={item}
        allowReplaceOriginal={pendingSave?.allowReplace ?? true}
        replaceDisabledReason={pendingSave?.replaceDisabledReason}
        defaultOutputExtension={pendingSave?.defaultOutputExtension}
        preparePayload={() => {
          if (!pendingSave) throw new Error('Nothing to save.');
          return pendingSave.payload;
        }}
        onClose={() => setPendingSave(null)}
        onGoToFile={onGoToFile}
        onOpenTrash={onOpenTrash}
        onSaved={(res) => {
          if (res.mode === 'replace_with_trash') {
            pendingSave?.onApplied?.();
          }
          onSaved?.();
          onNotify(
            res.mode === 'replace_with_trash'
              ? `Replaced "${item.name}" — original safely moved to Trash`
              : `Saved "${res.savedPath.split('/').pop()}"`,
            'success'
          );
        }}
      />

      {unsavedPromptOpen && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#13102b] border border-indigo-400/25 p-5 space-y-4 text-slate-100 shadow-2xl">
            <h3 className="text-base font-bold text-white">Unsaved Changes</h3>
            <p className="text-xs text-slate-300">
              You have unsaved edits in &ldquo;{item.name}&rdquo;. Stay to save via Smart Save, or
              discard your changes?
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnsavedPromptOpen(false)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1f1b42] text-xs font-semibold text-slate-200 cursor-pointer"
              >
                Keep Editing
              </button>
              {onDiscardClose && (
                <button
                  type="button"
                  onClick={() => {
                    setUnsavedPromptOpen(false);
                    onDiscardClose();
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-xs font-semibold text-white cursor-pointer"
                >
                  Discard &amp; Close
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
