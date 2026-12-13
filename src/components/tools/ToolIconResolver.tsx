import React, { useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  ArrowLeftRight,
  ArrowUpWideNarrow,
  Award,
  Binary,
  Braces,
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  Code2,
  Columns2,
  CopyCheck,
  Cpu,
  Eraser,
  Eye,
  EyeOff,
  File,
  FileCode,
  FileCode2,
  FileImage,
  FileKey2,
  FilePlus2,
  FileSearch,
  FileText,
  Film,
  Folder,
  FolderKanban,
  FolderMinus,
  FolderOpen,
  FolderUp,
  Gauge,
  GitCompare,
  Globe,
  Grid2x2,
  Hammer,
  HardDrive,
  Hash,
  History,
  Image,
  ImageDown,
  Info,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  Maximize2,
  Music,
  Network,
  PackageSearch,
  Pencil,
  PieChart,
  RefreshCw,
  Regex,
  RotateCw,
  Scissors,
  Search,
  Server,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Table2,
  Terminal,
  Trash2,
  Type,
  Usb,
  Vault,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import type { StorageItem } from '../../types/fileManager';

const ICON_MAP: Record<string, LucideIcon> = {
  Activity,
  Archive,
  ArrowLeftRight,
  ArrowUpWideNarrow,
  Award,
  Binary,
  Braces,
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock,
  Cloud,
  Code2,
  Columns2,
  CopyCheck,
  Cpu,
  Eraser,
  Eye,
  EyeOff,
  FileCode,
  FileCode2,
  FileImage,
  FileKey2,
  FilePlus2,
  FileSearch,
  FileText,
  Film,
  Folder,
  FolderKanban,
  FolderMinus,
  FolderOpen,
  FolderUp,
  Gauge,
  GitCompare,
  Globe,
  Grid2x2,
  Hammer,
  HardDrive,
  Hash,
  History,
  Image,
  ImageDown,
  Info,
  Layers,
  LayoutGrid,
  Lock,
  Maximize2,
  Music,
  Network,
  PackageSearch,
  Pencil,
  PieChart,
  RefreshCw,
  Regex,
  RotateCw,
  Scissors,
  Search,
  Server,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Table2,
  Terminal,
  Trash2,
  Type,
  Usb,
  Vault,
};

export function ToolIcon({
  name,
  className = 'w-5 h-5',
}: {
  name: string;
  className?: string;
}) {
  const Comp = ICON_MAP[name] || Wrench;
  return <Comp className={className} />;
}

interface WorkspaceFilePickerProps {
  mode: 'file' | 'folder' | 'multi_file';
  selectedPaths?: string[];
  value?: string;
  onSelect: (paths: string[]) => void;
  extensionsFilter?: string[];
  label?: string;
}

const EMPTY_PATHS: string[] = [];

/**
 * Interactive local workspace file/folder picker shared across tool workspaces
 * so users never have to type paths manually.
 */
export function WorkspaceFilePicker({
  mode,
  selectedPaths = EMPTY_PATHS,
  value,
  onSelect,
  extensionsFilter,
  label = 'Browse Local Workspace',
}: WorkspaceFilePickerProps) {
  const [open, setOpen] = useState(false);
  const [currentDir, setCurrentDir] = useState('');
  const [items, setItems] = useState<StorageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [multiSelection, setMultiSelection] = useState<string[]>(selectedPaths);

  useEffect(() => {
    setMultiSelection((prev) => {
      if (
        prev.length === selectedPaths.length &&
        prev.every((val, idx) => val === selectedPaths[idx])
      ) {
        return prev;
      }
      return selectedPaths;
    });
  }, [selectedPaths]);

  const loadDir = async (dir: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDirectory('local_internal', null, dir, true);
      setItems(res.items || []);
      setCurrentDir(dir);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to browse workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadDir(currentDir);
    }
  }, [open]);

  const filteredItems = items.filter((item) => {
    if (item.isDirectory) return true;
    if (mode === 'folder') return false;
    if (!extensionsFilter || extensionsFilter.length === 0) return true;
    const lower = item.name.toLowerCase();
    return extensionsFilter.some((ext) => lower.endsWith(ext.toLowerCase()));
  });

  const parentDir = currentDir.includes('/')
    ? currentDir.slice(0, currentDir.lastIndexOf('/'))
    : '';

  const toggleMulti = (p: string) => {
    setMultiSelection((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-sky-300 border border-blue-200/80 dark:border-blue-500/30 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          {open ? 'Hide Picker' : label}
        </button>
        {value !== undefined && (
          <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate max-w-full">
            {value || '/ (Internal Storage Root)'}
          </span>
        )}
      </div>

      {open && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/70 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 text-xs font-mono text-slate-600 dark:text-slate-300 min-w-0 truncate">
              <button
                type="button"
                onClick={() => void loadDir('')}
                className="font-semibold text-blue-600 dark:text-sky-400 hover:underline"
              >
                Internal
              </button>
              {currentDir &&
                currentDir.split('/').map((seg, i, arr) => {
                  const segPath = arr.slice(0, i + 1).join('/');
                  return (
                    <React.Fragment key={segPath}>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <button
                        type="button"
                        onClick={() => void loadDir(segPath)}
                        className="hover:underline truncate"
                      >
                        {seg}
                      </button>
                    </React.Fragment>
                  );
                })}
            </div>
            <div className="flex items-center gap-1.5">
              {currentDir && (
                <button
                  type="button"
                  onClick={() => void loadDir(parentDir)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Up
                </button>
              )}
              {mode === 'folder' && (
                <button
                  type="button"
                  onClick={() => {
                    onSelect([currentDir]);
                    setOpen(false);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-blue-600 text-white hover:bg-blue-700"
                >
                  Use This Folder
                </button>
              )}
              {mode === 'multi_file' && (
                <button
                  type="button"
                  onClick={() => {
                    onSelect(multiSelection);
                    setOpen(false);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-blue-600 text-white hover:bg-blue-700"
                >
                  Apply ({multiSelection.length})
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 rounded-lg px-2.5 py-1.5">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center gap-2 py-4 justify-center text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading folder...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
              No matching {mode === 'folder' ? 'subfolders' : 'files'} in this folder.
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl bg-white dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
              {filteredItems.map((item) => {
                const isSelected = multiSelection.includes(item.path) || value === item.path;
                return (
                  <div
                    key={item.path}
                    className={`flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-900 ${
                      isSelected ? 'bg-blue-50/70 dark:bg-blue-950/30' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (item.isDirectory) {
                          void loadDir(item.path);
                        } else if (mode === 'file') {
                          onSelect([item.path]);
                          setOpen(false);
                        } else if (mode === 'multi_file') {
                          toggleMulti(item.path);
                        }
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      {item.isDirectory ? (
                        <Folder className="w-4 h-4 text-blue-500 shrink-0" />
                      ) : (
                        <File className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                        {item.name}
                      </span>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      {!item.isDirectory && (
                        <span className="text-[11px] text-slate-400">{formatBytes(item.size)}</span>
                      )}
                      {mode === 'folder' && item.isDirectory && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelect([item.path]);
                            setOpen(false);
                          }}
                          className="px-2 py-0.5 rounded-md bg-blue-600/10 text-blue-700 dark:text-sky-300 font-semibold hover:bg-blue-600 hover:text-white transition-colors"
                        >
                          Select
                        </button>
                      )}
                      {mode === 'multi_file' && !item.isDirectory && (
                        <input
                          type="checkbox"
                          checked={multiSelection.includes(item.path)}
                          onChange={() => toggleMulti(item.path)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
