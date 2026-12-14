import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BookmarkPlus,
  CheckSquare,
  Copy,
  Eye,
  EyeOff,
  FilePlus,
  Filter,
  Folder,
  FolderPlus,
  GitCompare,
  GripVertical,
  Home,
  Info,
  Menu,
  MoreVertical,
  MoveRight,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, type DirectoryResponse, type OverviewResponse } from '../lib/api';
import {
  hasNativeAllFilesAccess,
  hasNativeMediaStoreBridge,
  isNativeAndroid,
  onNativeMediaPermissionsUpdated,
  queryNativeMediaStoreCategory,
  requestNativeMediaPermissions,
  type MediaPermissionState,
  type MediaStoreCategory,
  type NativeMediaStoreItem,
} from '../lib/capacitorNative';
import { mediaStoreItemToStorageItem, toMediaStoreCategory } from '../lib/androidNativeHelpers';
import { shareItemExternally } from '../lib/fileMediaLoader';
import { formatBytes } from '../lib/format';
import { applyManualOrder, reorderItemIds } from '../lib/manualOrdering';
import type {
  FolderViewConfig,
  ManualOrderRecord,
  StorageItem,
  StorageProviderId,
} from '../types/fileManager';
import { FileIcon } from './FileIcon';
import { MtContextMenuModal } from './MtContextMenuModal';

type SortField = 'manual' | 'name' | 'modified' | 'size' | 'type';

interface DualPaneMTViewProps {
  initialPath?: string;
  initialCategoryFilter?: string;
  defaultShowHidden?: boolean;
  overview: OverviewResponse | null;
  refreshSignal?: number;
  onOpenDrawer: () => void;
  onOpenGlobalSearch: () => void;
  onOpenSettings: () => void;
  onOpenFile: (item: StorageItem) => void;
  onOpenWithFile: (item: StorageItem) => void;
  onInspectArchive: (item: StorageItem) => void;
  onOpenCompressModal: (
    providerId: StorageProviderId,
    accountId: string | null,
    destDir: string,
    sourcePaths: string[]
  ) => void;
  onOpenProperties: (item: StorageItem) => void;
  onCompareFiles: (left: StorageItem, right: StorageItem) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onStorageMutated: () => void;
}

type PaneSide = 'left' | 'right';

interface PaneState {
  path: string;
  history: string[];
  historyIndex: number;
  listing: DirectoryResponse | null;
  loading: boolean;
  error: string | null;
}

const HOME_PATH_STORAGE_KEY = 'nexus_mt_home_path';

function readSavedHomePath(): string {
  try {
    return localStorage.getItem(HOME_PATH_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function formatCompactDate(ms: number): string {
  if (!ms || Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yy}-${mm}-${dd} ${hh}:${min}`;
}

function getParentPath(p: string): string {
  const clean = p.replace(/^\/+|\/+$/g, '');
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

const RECURSIVE_CATEGORY_FILTERS = new Set([
  'images',
  'videos',
  'audio',
  'documents',
  'archives',
  'apps',
  'downloads',
]);

const CATEGORY_LABELS: Record<string, string> = {
  images: 'Images',
  videos: 'Videos',
  audio: 'Music & Audio',
  documents: 'Documents',
  archives: 'Archives',
  apps: 'Apps & APKs',
  downloads: 'Downloads',
  folders: 'Folders',
  files: 'Files',
};

function isRecursiveCategoryFilter(category: string): boolean {
  return RECURSIVE_CATEGORY_FILTERS.has((category || '').trim().toLowerCase());
}

function mapNativeMediaItemsForDualPane(
  existing: StorageItem[],
  incoming: NativeMediaStoreItem[],
  preferRelativeFsPaths: boolean
): StorageItem[] {
  const seen = new Set<string>();
  const out: StorageItem[] = [];
  for (const item of existing) {
    const key = item.path || item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  for (const raw of incoming) {
    const base = mediaStoreItemToStorageItem(raw);
    const cleanRel = (raw.relativePath || '').replace(/^\/+|\/+$/g, '');
    const resolvedPath =
      preferRelativeFsPaths && raw.name
        ? cleanRel
          ? `${cleanRel}/${raw.name}`
          : raw.name
        : base.path;
    const mapped: StorageItem =
      resolvedPath !== base.path
        ? { ...base, id: resolvedPath, path: resolvedPath, parentId: cleanRel }
        : base;
    const key = mapped.path || mapped.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(mapped);
  }
  return out;
}

function matchesQuickFilter(item: StorageItem, category: string, query: string): boolean {
  if (query.trim()) {
    const q = query.trim().toLowerCase();
    if (!item.name.toLowerCase().includes(q) && !item.path.toLowerCase().includes(q)) return false;
  }
  if (!category || category === 'all') return true;
  if (category === 'folders') return item.isDirectory;
  if (category === 'files') return !item.isDirectory;
  if (item.isDirectory) return false;
  const ext = (item.extension || '').toLowerCase();
  const mime = (item.mimeType || '').toLowerCase();
  if (category === 'images') {
    return (
      mime.startsWith('image/') ||
      ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif', 'avif', 'tif', 'tiff', 'ico'].includes(
        ext
      )
    );
  }
  if (category === 'videos') {
    return (
      mime.startsWith('video/') ||
      ['mp4', 'mkv', 'mov', 'avi', 'webm', '3gp', 'm4v', 'wmv', 'flv'].includes(ext)
    );
  }
  if (category === 'audio') {
    return (
      mime.startsWith('audio/') ||
      ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'amr', 'mid'].includes(ext)
    );
  }
  if (category === 'documents') {
    return [
      'pdf',
      'doc',
      'docx',
      'odt',
      'txt',
      'md',
      'markdown',
      'csv',
      'tsv',
      'xls',
      'xlsx',
      'ods',
      'ppt',
      'pptx',
      'odp',
      'rtf',
      'epub',
      'json',
      'xml',
    ].includes(ext);
  }
  if (category === 'archives') {
    return ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso'].includes(ext);
  }
  if (category === 'apps') {
    return ['apk', 'aab', 'xapk', 'apkm'].includes(ext);
  }
  if (category === 'downloads') {
    const lowerPath = (item.path || '').toLowerCase();
    const lowerParent = (item.parentId || '').toLowerCase();
    return (
      lowerPath.startsWith('download/') ||
      lowerPath.startsWith('downloads/') ||
      lowerParent === 'download' ||
      lowerParent.startsWith('download/') ||
      lowerParent === 'downloads' ||
      lowerParent.startsWith('downloads/')
    );
  }
  return true;
}

export const DualPaneMTView: React.FC<DualPaneMTViewProps> = ({
  initialPath,
  initialCategoryFilter = '',
  defaultShowHidden = false,
  overview,
  refreshSignal = 0,
  onOpenDrawer,
  onOpenGlobalSearch,
  onOpenSettings,
  onOpenFile,
  onOpenWithFile,
  onInspectArchive,
  onOpenCompressModal,
  onOpenProperties,
  onCompareFiles,
  onNotify,
  onStorageMutated,
}) => {
  const startPath = initialCategoryFilter
    ? initialPath || ''
    : initialPath !== undefined && initialPath !== ''
      ? initialPath
      : readSavedHomePath();

  const [activeSide, setActiveSide] = useState<PaneSide>('left');
  const [showHidden, setShowHidden] = useState(defaultShowHidden);
  const [sortBy, setSortBy] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [reorderMode, setReorderMode] = useState(false);

  // Unified touch + mouse pointer drag-and-drop state for rearranging files & folders
  const [dragState, setDragState] = useState<{
    side: PaneSide;
    draggedId: string;
    overId: string | null;
  } | null>(null);

  const [filterBarOpen, setFilterBarOpen] = useState(Boolean(initialCategoryFilter));
  const [filterCategory, setFilterCategory] = useState(initialCategoryFilter || 'all');
  const [filterQuery, setFilterQuery] = useState('');
  const [categoryResults, setCategoryResults] = useState<{
    left: StorageItem[] | null;
    right: StorageItem[] | null;
  }>({ left: null, right: null });
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [mediaStoreMeta, setMediaStoreMeta] = useState<{
    category: MediaStoreCategory;
    permissionState: MediaPermissionState;
    totalCount: number;
    offset: number;
    hasMore: boolean;
  } | null>(null);
  const [mediaPermissionTick, setMediaPermissionTick] = useState(0);

  const [overflowOpen, setOverflowOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createDialog, setCreateDialog] = useState<'folder' | 'file' | null>(null);
  const [createName, setCreateName] = useState('');

  const [renameTarget, setRenameTarget] = useState<StorageItem | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [singleWindowOp, setSingleWindowOp] = useState<{
    action: 'copy' | 'move';
    item: StorageItem;
    destPath: string;
  } | null>(null);

  const [contextItem, setContextItem] = useState<{ item: StorageItem; side: PaneSide } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [panes, setPanes] = useState<Record<PaneSide, PaneState>>({
    left: {
      path: startPath,
      history: [startPath],
      historyIndex: 0,
      listing: null,
      loading: true,
      error: null,
    },
    right: {
      path: startPath,
      history: [startPath],
      historyIndex: 0,
      listing: null,
      loading: true,
      error: null,
    },
  });

  const fileUploadRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastTouchLongPressAtRef = useRef<number>(0);
  const lastInitialPathRef = useRef<string | undefined>(initialPath);
  const leftListRef = useRef<HTMLDivElement | null>(null);
  const rightListRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ side: PaneSide; draggedId: string; overId: string | null } | null>(
    null
  );
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const paneLoadSeqRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const panesRef = useRef(panes);
  panesRef.current = panes;

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    setShowHidden(defaultShowHidden);
  }, [defaultShowHidden]);

  useEffect(() => {
    if (!isNativeAndroid()) return;
    return onNativeMediaPermissionsUpdated(() => {
      setMediaPermissionTick((t) => t + 1);
    });
  }, []);

  const loadPane = useCallback(
    async (side: PaneSide, targetPath: string) => {
      const reqId = ++paneLoadSeqRef.current[side];
      setPanes((prev) => ({
        ...prev,
        [side]: { ...prev[side], loading: true, error: null },
      }));
      try {
        const res = await api.listDirectory('local_internal', null, targetPath, showHidden);
        if (paneLoadSeqRef.current[side] !== reqId) return;
        setPanes((prev) => ({
          ...prev,
          [side]: { ...prev[side], path: targetPath, listing: res, loading: false, error: null },
        }));
      } catch (err) {
        if (paneLoadSeqRef.current[side] !== reqId) return;
        setPanes((prev) => ({
          ...prev,
          [side]: {
            ...prev[side],
            loading: false,
            error: err instanceof Error ? err.message : 'Unable to read directory.',
          },
        }));
      }
    },
    [showHidden]
  );

  // Sync external initialCategoryFilter when navigating from Home categories
  useEffect(() => {
    if (initialCategoryFilter) {
      setFilterCategory(initialCategoryFilter);
      setFilterBarOpen(true);
    } else {
      setFilterCategory('all');
      setFilterQuery('');
      setFilterBarOpen(false);
    }
  }, [initialCategoryFilter]);

  // Sync external initialPath when navigating from Bookmarks, Favorites, or Storage Analyzer
  useEffect(() => {
    if (initialPath !== undefined && initialPath !== lastInitialPathRef.current) {
      lastInitialPathRef.current = initialPath;
      setPanes((prev) => {
        const cur = prev[activeSide];
        const nextHistory = cur.history.slice(0, cur.historyIndex + 1);
        if (nextHistory[nextHistory.length - 1] !== initialPath) {
          nextHistory.push(initialPath);
        }
        return {
          ...prev,
          [activeSide]: {
            ...cur,
            path: initialPath,
            history: nextHistory,
            historyIndex: nextHistory.length - 1,
          },
        };
      });
      void loadPane(activeSide, initialPath);
    }
  }, [initialPath, activeSide, loadPane]);

  useEffect(() => {
    void loadPane('left', panesRef.current.left.path);
    void loadPane('right', panesRef.current.right.path);
  }, [showHidden, refreshSignal, loadPane]);

  const isCategoryMode = isRecursiveCategoryFilter(filterCategory);

  // Recursive category & native Android MediaStore search when viewing a file category
  // (e.g. tapping Images, Videos, Documents, Music, Apps, Downloads from Home or Filter bar)
  useEffect(() => {
    if (!isCategoryMode) {
      setCategoryResults({ left: null, right: null });
      setCategoryLoading(false);
      setMediaStoreMeta(null);
      return;
    }

    let cancelled = false;
    setCategoryLoading(true);

    const queryText = filterQuery.trim();
    const leftPath = panes.left.path;
    const rightPath = panes.right.path;
    const preferRelFs = hasNativeAllFilesAccess();

    const fetchForPath = async (
      basePath: string,
      updateMeta: boolean
    ): Promise<StorageItem[]> => {
      const nativeMediaCat =
        basePath === '' && isNativeAndroid() && hasNativeMediaStoreBridge()
          ? toMediaStoreCategory(filterCategory)
          : null;

      let mediaItems: StorageItem[] = [];
      if (nativeMediaCat) {
        const res = queryNativeMediaStoreCategory(nativeMediaCat, 150, 0, queryText);
        if (updateMeta && !cancelled) {
          setMediaStoreMeta({
            category: nativeMediaCat,
            permissionState: res.permissionState,
            totalCount: res.totalCount,
            offset: res.items.length,
            hasMore: res.hasMore,
          });
        }
        mediaItems = mapNativeMediaItemsForDualPane([], res.items, preferRelFs);
        if (mediaItems.length > 0) {
          return mediaItems;
        }
      } else if (updateMeta && !cancelled) {
        setMediaStoreMeta(null);
      }

      try {
        const res = await api.search({
          providerId: 'local_internal',
          accountId: null,
          basePath,
          q: queryText,
          category: filterCategory,
          showHidden,
        });
        return res.results || [];
      } catch (err) {
        if (!cancelled) {
          onNotify(err instanceof Error ? err.message : 'Unable to scan category files.', 'error');
        }
        return mediaItems;
      }
    };

    const timer = window.setTimeout(async () => {
      if (leftPath === rightPath) {
        const shared = await fetchForPath(leftPath, true);
        if (!cancelled) {
          setCategoryResults({ left: shared, right: shared });
          setCategoryLoading(false);
        }
      } else {
        const [leftRes, rightRes] = await Promise.all([
          fetchForPath(leftPath, activeSide === 'left'),
          fetchForPath(rightPath, activeSide === 'right'),
        ]);
        if (!cancelled) {
          setCategoryResults({ left: leftRes, right: rightRes });
          setCategoryLoading(false);
        }
      }
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    isCategoryMode,
    filterCategory,
    filterQuery,
    panes.left.path,
    panes.right.path,
    activeSide,
    showHidden,
    refreshSignal,
    mediaPermissionTick,
    onNotify,
  ]);

  const handleLoadMoreMediaStore = useCallback(() => {
    if (!mediaStoreMeta || !mediaStoreMeta.hasMore) return;
    const next = queryNativeMediaStoreCategory(
      mediaStoreMeta.category,
      150,
      mediaStoreMeta.offset,
      filterQuery.trim()
    );
    if (!next.ok) {
      onNotify(next.error || 'Unable to load additional files.', 'error');
      return;
    }
    const preferRelFs = hasNativeAllFilesAccess();
    setCategoryResults((prev) => ({
      left:
        panesRef.current.left.path === ''
          ? mapNativeMediaItemsForDualPane(prev.left || [], next.items, preferRelFs)
          : prev.left,
      right:
        panesRef.current.right.path === ''
          ? mapNativeMediaItemsForDualPane(prev.right || [], next.items, preferRelFs)
          : prev.right,
    }));
    setMediaStoreMeta((prev) =>
      prev
        ? {
            ...prev,
            permissionState: next.permissionState,
            totalCount: next.totalCount,
            offset: prev.offset + next.items.length,
            hasMore: next.hasMore,
          }
        : null
    );
  }, [mediaStoreMeta, filterQuery, onNotify]);

  const navigatePane = useCallback(
    (side: PaneSide, nextPath: string) => {
      setActiveSide(side);
      setSelectedIds(new Set());
      setPanes((prev) => {
        const cur = prev[side];
        const nextHistory = cur.history.slice(0, cur.historyIndex + 1);
        if (nextHistory[nextHistory.length - 1] !== nextPath) {
          nextHistory.push(nextPath);
        }
        return {
          ...prev,
          [side]: {
            ...cur,
            path: nextPath,
            history: nextHistory,
            historyIndex: nextHistory.length - 1,
          },
        };
      });
      void loadPane(side, nextPath);
    },
    [loadPane]
  );

  const refreshBoth = useCallback(() => {
    void loadPane('left', panes.left.path);
    void loadPane('right', panes.right.path);
  }, [loadPane, panes.left.path, panes.right.path]);

  const activePane = panes[activeSide];
  const oppositeSide: PaneSide = activeSide === 'left' ? 'right' : 'left';
  const oppositePane = panes[oppositeSide];

  const orderItemsForPane = useCallback(
    (items: StorageItem[], listing: DirectoryResponse | null) => {
      const savedManualOrder = listing?.manualOrder || [];
      const savedMode = listing?.viewConfig?.orderingMode;
      const shouldUseManual =
        sortBy === 'manual' ||
        (savedMode === 'manual' && savedManualOrder.length > 0);

      if (shouldUseManual) {
        if (savedManualOrder.length > 0) {
          return applyManualOrder(items, savedManualOrder);
        }
        return [...items].sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        });
      }

      const sorted = [...items].sort((a, b) => {
        // Keep folders grouped before files in Auto Sort
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        let cmp = 0;
        if (sortBy === 'name') {
          cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        } else if (sortBy === 'modified') {
          cmp = (a.modifiedAt || 0) - (b.modifiedAt || 0);
        } else if (sortBy === 'size') {
          cmp = (a.size || 0) - (b.size || 0);
        } else if (sortBy === 'type') {
          cmp = (a.extension || '').localeCompare(b.extension || '');
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
      return sorted;
    },
    [sortBy, sortDir]
  );

  const leftItems = useMemo(() => {
    if (isCategoryMode) {
      const catItems = categoryResults.left || [];
      return orderItemsForPane(catItems, null);
    }
    const raw = panes.left.listing?.items || [];
    const filtered = raw.filter((item) => matchesQuickFilter(item, filterCategory, filterQuery));
    return orderItemsForPane(filtered, panes.left.listing);
  }, [isCategoryMode, categoryResults.left, panes.left.listing, filterCategory, filterQuery, orderItemsForPane]);

  const rightItems = useMemo(() => {
    if (isCategoryMode) {
      const catItems = categoryResults.right || [];
      return orderItemsForPane(catItems, null);
    }
    const raw = panes.right.listing?.items || [];
    const filtered = raw.filter((item) => matchesQuickFilter(item, filterCategory, filterQuery));
    return orderItemsForPane(filtered, panes.right.listing);
  }, [isCategoryMode, categoryResults.right, panes.right.listing, filterCategory, filterQuery, orderItemsForPane]);

  const commitManualReorder = useCallback(
    async (side: PaneSide, draggedId: string, targetId: string) => {
      if (!draggedId || !targetId || draggedId === targetId) return;
      const pane = panes[side];
      const listing = pane.listing;
      if (!listing) return;

      const currentFullOrdered = orderItemsForPane(listing.items, listing);
      const currentIds = currentFullOrdered.map((i) => i.id);
      const fromIndex = currentIds.indexOf(draggedId);
      const toIndex = currentIds.indexOf(targetId);
      if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return;

      const reordered = reorderItemIds(currentIds, fromIndex, toIndex);
      const existingGroupMap = new Map(
        (listing.manualOrder || []).map((r) => [r.childItemId, r.groupId ?? null])
      );
      const now = Date.now();
      const nextOrder: ManualOrderRecord[] = reordered.map((entry) => ({
        id: `local_internal:${pane.path}:${entry.childItemId}`,
        storageProviderId: 'local_internal',
        accountId: null,
        parentFolderId: pane.path,
        childItemId: entry.childItemId,
        orderIndex: entry.orderIndex,
        groupId: existingGroupMap.get(entry.childItemId) ?? null,
        createdAt: now,
        updatedAt: now,
      }));
      const nextConfig: FolderViewConfig = {
        ...(listing.viewConfig || {
          orderingMode: 'manual',
          autoSortField: 'name',
          autoSortDirection: 'asc',
          foldersFirstInAuto: true,
          viewMode: 'list',
          gridColumns: 4,
        }),
        orderingMode: 'manual',
      };

      setSortBy('manual');
      setPanes((prev) => {
        const updated = { ...prev };
        for (const s of ['left', 'right'] as PaneSide[]) {
          if (prev[s].path === pane.path && prev[s].listing) {
            updated[s] = {
              ...prev[s],
              listing: {
                ...prev[s].listing!,
                manualOrder: nextOrder,
                viewConfig: nextConfig,
              },
            };
          }
        }
        return updated;
      });

      try {
        await Promise.all([
          api.saveManualOrder(
            'local_internal',
            null,
            pane.path,
            nextOrder.map((o) => ({
              childItemId: o.childItemId,
              orderIndex: o.orderIndex,
              groupId: o.groupId ?? null,
            }))
          ),
          api.saveFolderConfig('local_internal', null, pane.path, nextConfig),
        ]);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to save custom order.', 'error');
        void loadPane(side, pane.path);
      }
    },
    [panes, orderItemsForPane, onNotify, loadPane]
  );

  const handleApplySortOption = useCallback(
    async (optId: SortField) => {
      let nextDir = sortDir;
      if (optId === 'manual') {
        setSortBy('manual');
        setReorderMode(true);
      } else if (sortBy === optId) {
        nextDir = sortDir === 'asc' ? 'desc' : 'asc';
        setSortDir(nextDir);
        setReorderMode(false);
      } else {
        nextDir = optId === 'modified' || optId === 'size' ? 'desc' : 'asc';
        setSortBy(optId);
        setSortDir(nextDir);
        setReorderMode(false);
      }

      const pane = panes[activeSide];
      const listing = pane.listing;
      if (listing) {
        const nextConfig: FolderViewConfig = {
          ...(listing.viewConfig || {
            orderingMode: 'auto',
            autoSortField: 'name',
            autoSortDirection: 'asc',
            foldersFirstInAuto: true,
            viewMode: 'list',
            gridColumns: 4,
          }),
          orderingMode: optId === 'manual' ? 'manual' : 'auto',
          autoSortField:
            optId === 'manual'
              ? listing.viewConfig?.autoSortField || 'name'
              : optId === 'modified'
                ? 'modifiedAt'
                : optId,
          autoSortDirection: nextDir,
        };
        setPanes((prev) => {
          const updated = { ...prev };
          for (const s of ['left', 'right'] as PaneSide[]) {
            if (prev[s].path === pane.path && prev[s].listing) {
              updated[s] = {
                ...prev[s],
                listing: { ...prev[s].listing!, viewConfig: nextConfig },
              };
            }
          }
          return updated;
        });
        void api.saveFolderConfig('local_internal', null, pane.path, nextConfig).catch(() => {});
      }
      setSortMenuOpen(false);
    },
    [sortBy, sortDir, panes, activeSide]
  );

  const startPointerDrag = useCallback(
    (side: PaneSide, itemId: string, e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      setActiveSide(side);
      const initial = { side, draggedId: itemId, overId: itemId };
      dragStateRef.current = initial;
      setDragState(initial);

      const scrollEl = side === 'left' ? leftListRef.current : rightListRef.current;

      const onMove = (moveEvt: PointerEvent) => {
        if (!dragStateRef.current) return;
        moveEvt.preventDefault();

        if (scrollEl) {
          const rect = scrollEl.getBoundingClientRect();
          if (moveEvt.clientY < rect.top + 44) {
            scrollEl.scrollTop -= 12;
          } else if (moveEvt.clientY > rect.bottom - 44) {
            scrollEl.scrollTop += 12;
          }
        }

        const hit = document.elementFromPoint(moveEvt.clientX, moveEvt.clientY) as HTMLElement | null;
        const rowEl = hit?.closest(`[data-pane-side="${side}"][data-item-id]`) as HTMLElement | null;
        const overId = rowEl?.getAttribute('data-item-id') || null;
        if (overId && overId !== dragStateRef.current.overId) {
          const next = { ...dragStateRef.current, overId };
          dragStateRef.current = next;
          setDragState(next);
        }
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (dragCleanupRef.current === cleanup) {
          dragCleanupRef.current = null;
        }
      };

      const finish = (commit: boolean) => {
        cleanup();
        const finalState = dragStateRef.current;
        dragStateRef.current = null;
        setDragState(null);
        if (commit && finalState && finalState.overId && finalState.overId !== finalState.draggedId) {
          void commitManualReorder(finalState.side, finalState.draggedId, finalState.overId);
        }
      };

      const onUp = () => finish(true);
      const onCancel = () => finish(false);

      dragCleanupRef.current?.();
      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [commitManualReorder]
  );

  const activeVisibleItems = activeSide === 'left' ? leftItems : rightItems;
  const activeFolderCount = activeVisibleItems.filter((i) => i.isDirectory).length;
  const activeFileCount = activeVisibleItems.filter((i) => !i.isDirectory).length;

  const selectedItems = useMemo(
    () => activeVisibleItems.filter((i) => selectedIds.has(i.id)),
    [activeVisibleItems, selectedIds]
  );

  // Real volume stats for top bar
  const internalLoc = overview?.locations.find((l) => l.providerId === 'local_internal');
  const volTotal = overview?.analysis.volumeTotalBytes ?? internalLoc?.totalBytes ?? null;
  const volFree = overview?.analysis.volumeFreeBytes ?? internalLoc?.freeBytes ?? null;
  const volUsed =
    volTotal !== null && volFree !== null
      ? Math.max(0, volTotal - volFree)
      : overview?.analysis.managedUsedBytes ?? 0;

  const baseRootPath = internalLoc?.subtitle?.includes('/storage/')
    ? '/storage/emulated/0'
    : '/Internal Storage';
  const activeDisplayPath = activePane.path
    ? `${baseRootPath}/${activePane.path}`
    : `${baseRootPath}/`;

  // History & navigation controls
  const canGoBack = activePane.historyIndex > 0;
  const canGoForward = activePane.historyIndex < activePane.history.length - 1;
  const canGoUp = activePane.path !== '';

  const handleGoBack = () => {
    if (!canGoBack) return;
    const nextIdx = activePane.historyIndex - 1;
    const targetPath = activePane.history[nextIdx];
    setSelectedIds(new Set());
    setPanes((prev) => ({
      ...prev,
      [activeSide]: { ...prev[activeSide], path: targetPath, historyIndex: nextIdx },
    }));
    void loadPane(activeSide, targetPath);
  };

  const handleGoForward = () => {
    if (!canGoForward) return;
    const nextIdx = activePane.historyIndex + 1;
    const targetPath = activePane.history[nextIdx];
    setSelectedIds(new Set());
    setPanes((prev) => ({
      ...prev,
      [activeSide]: { ...prev[activeSide], path: targetPath, historyIndex: nextIdx },
    }));
    void loadPane(activeSide, targetPath);
  };

  const handleGoUp = () => {
    if (!canGoUp) return;
    navigatePane(activeSide, getParentPath(activePane.path));
  };

  const handleSwapWindows = () => {
    setSelectedIds(new Set());
    setPanes((prev) => ({
      left: prev.right,
      right: prev.left,
    }));
    onNotify('Swapped left and right windows', 'info');
  };

  const handleSyncOppositePane = () => {
    navigatePane(oppositeSide, activePane.path);
    setActiveSide(activeSide);
    onNotify('Synced opposite window to current folder', 'info');
  };

  const handleSelectAll = () => {
    if (selectedIds.size === activeVisibleItems.length && activeVisibleItems.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(activeVisibleItems.map((i) => i.id)));
    }
  };

  const toggleItemSelection = (side: PaneSide, item: StorageItem) => {
    if (side !== activeSide) {
      setActiveSide(side);
      setSelectedIds(new Set([item.id]));
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  };

  // Real File Operations
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = createName.trim();
    if (!trimmed || !createDialog) return;
    try {
      if (createDialog === 'folder') {
        await api.createFolder('local_internal', null, activePane.path, trimmed);
        onNotify(`Created folder "${trimmed}"`, 'success');
      } else {
        await api.createFile('local_internal', null, activePane.path, trimmed, '');
        onNotify(`Created file "${trimmed}"`, 'success');
      }
      setCreateDialog(null);
      setCreateName('');
      refreshBoth();
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    try {
      await api.uploadFiles('local_internal', null, activePane.path, Array.from(fileList));
      onNotify(`Uploaded ${fileList.length} file(s)`, 'success');
      refreshBoth();
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleTransferToOpposite = async (mode: 'copy' | 'move', itemsToTransfer: StorageItem[]) => {
    if (itemsToTransfer.length === 0) return;
    if (mode === 'move' && activePane.path === oppositePane.path && itemsToTransfer.length === 1) {
      setSingleWindowOp({
        action: 'move',
        item: itemsToTransfer[0],
        destPath: activePane.path,
      });
      return;
    }
    try {
      const paths = itemsToTransfer.map((i) => i.path);
      await api.transferItems({
        action: mode,
        sourceProviderId: 'local_internal',
        sourceAccountId: null,
        sourcePaths: paths,
        destProviderId: 'local_internal',
        destAccountId: null,
        destDir: oppositePane.path,
        conflictPolicy: 'rename',
      });
      onNotify(
        `${mode === 'copy' ? 'Copied' : 'Moved'} ${paths.length} item(s) to opposite window`,
        'success'
      );
      setSelectedIds(new Set());
      refreshBoth();
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSingleWindowSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!singleWindowOp) return;
    const cleanDest = singleWindowOp.destPath.trim().replace(/^\/+|\/+$/g, '');
    try {
      await api.transferItems({
        action: singleWindowOp.action,
        sourceProviderId: 'local_internal',
        sourceAccountId: null,
        sourcePaths: [singleWindowOp.item.path],
        destProviderId: 'local_internal',
        destAccountId: null,
        destDir: cleanDest,
        conflictPolicy: 'rename',
      });
      onNotify(
        `${singleWindowOp.action === 'copy' ? 'Copied' : 'Moved'} "${singleWindowOp.item.name}" to /${cleanDest}`,
        'success'
      );
      setSingleWindowOp(null);
      setSelectedIds(new Set());
      refreshBoth();
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleDeleteItems = async (itemsToDelete: StorageItem[]) => {
    if (itemsToDelete.length === 0) return;
    try {
      await api.deleteItems(
        'local_internal',
        null,
        itemsToDelete.map((i) => i.path),
        false
      );
      onNotify(`Moved ${itemsToDelete.length} item(s) to Recycle Bin`, 'success');
      setSelectedIds(new Set());
      refreshBoth();
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    try {
      await api.renameItem('local_internal', null, renameTarget.path, renameValue.trim());
      onNotify(`Renamed to "${renameValue.trim()}"`, 'success');
      setRenameTarget(null);
      setRenameValue('');
      setSelectedIds(new Set());
      refreshBoth();
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleAddBookmark = async (targetPathOverride?: string, labelOverride?: string) => {
    try {
      const targetPath = targetPathOverride !== undefined ? targetPathOverride : activePane.path;
      const label =
        labelOverride ||
        (targetPath ? targetPath.split('/').filter(Boolean).pop() || 'Folder' : 'Internal Storage');
      await api.addBookmark({
        label,
        storageProviderId: 'local_internal',
        accountId: null,
        targetPath,
      });
      onNotify(`Bookmarked "${label}"`, 'success');
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSetAsHome = () => {
    try {
      localStorage.setItem(HOME_PATH_STORAGE_KEY, activePane.path);
      onNotify(`Set "${activeDisplayPath}" as startup folder`, 'success');
    } catch {
      onNotify('Unable to save home folder preference', 'error');
    }
  };

  const handleToggleFavorite = async (item: StorageItem) => {
    try {
      await api.toggleFavorite({
        storageProviderId: 'local_internal',
        accountId: null,
        itemPath: item.path,
        itemName: item.name,
        isDirectory: item.isDirectory,
        mimeType: item.mimeType || '',
      });
      onNotify(`Updated favorite for "${item.name}"`, 'success');
      onStorageMutated();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleRowTap = (side: PaneSide, item: StorageItem) => {
    if (selectedIds.size > 0 && side === activeSide) {
      toggleItemSelection(side, item);
      return;
    }
    setActiveSide(side);
    if (item.isDirectory) {
      navigatePane(side, item.path);
    } else if (['zip', 'tar', 'gz', 'tgz'].includes((item.extension || '').toLowerCase())) {
      onInspectArchive(item);
    } else {
      onOpenFile(item);
    }
  };

  const renderPane = (side: PaneSide, items: StorageItem[]) => {
    const pane = panes[side];
    const isActive = activeSide === side;
    const hasParent = pane.path !== '';

    return (
      <div
        onClick={() => setActiveSide(side)}
        className={`flex flex-col min-w-0 h-full overflow-hidden relative ${
          side === 'left' ? 'border-r border-slate-200 dark:border-slate-800/90' : ''
        } ${
          isActive
            ? 'bg-white dark:bg-[#0d121f]'
            : 'bg-slate-50/70 dark:bg-[#090d17]'
        }`}
      >
        {/* Subtle active pane indicator line + compact path bar */}
        <div
          className={`h-[2px] w-full shrink-0 transition-colors ${
            isActive ? 'bg-blue-500' : 'bg-transparent'
          }`}
        />
        <div className="px-2 py-1 border-b border-slate-200/70 dark:border-slate-800/70 flex items-center justify-between gap-1 text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
          <span className="truncate">
            <span
              className={`font-bold mr-1 ${
                isActive ? 'text-blue-600 dark:text-sky-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {side === 'left' ? 'L' : 'R'}
            </span>
            /{pane.path}
          </span>
          <span className="shrink-0 tabular-nums">{items.length}</span>
        </div>

        {/* Scrollable Directory Listing */}
        <div
          ref={side === 'left' ? leftListRef : rightListRef}
          className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/50"
        >
          {/* Parent Directory Row (..) */}
          {hasParent && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigatePane(side, getParentPath(pane.path));
              }}
              className="w-full px-2 py-2 flex items-center gap-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer select-none touch-no-callout"
            >
              <span className="w-8 h-8 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center shrink-0">
                <Folder className="w-4 h-4" />
              </span>
              <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">
                ..
              </span>
            </button>
          )}

          {(pane.loading && !pane.listing) || (isCategoryMode && categoryLoading && items.length === 0) ? (
            <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              {isCategoryMode
                ? `Scanning ${CATEGORY_LABELS[filterCategory] || filterCategory}...`
                : 'Loading...'}
            </div>
          ) : pane.error ? (
            <div className="p-3 text-xs text-rose-600 dark:text-rose-400">{pane.error}</div>
          ) : items.length === 0 ? (
            filterCategory !== 'all' || filterQuery.trim() !== '' ? (
              <div className="p-4 text-center space-y-2.5">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  No matching {CATEGORY_LABELS[filterCategory] || 'files'} found
                </div>
                <div className="flex flex-wrap justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFilterCategory('all');
                      setFilterQuery('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-[11px] font-semibold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Show All Files
                  </button>
                  {isCategoryMode &&
                    mediaStoreMeta &&
                    mediaStoreMeta.permissionState === 'denied' &&
                    isNativeAndroid() && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          requestNativeMediaPermissions(mediaStoreMeta.category);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-[11px] font-semibold text-white hover:bg-amber-700 cursor-pointer"
                      >
                        Grant Media Access
                      </button>
                    )}
                </div>
              </div>
            ) : (
              <div className="p-4 text-center space-y-2">
                <div className="text-xs text-slate-500 dark:text-slate-400">Empty folder</div>
                <div className="flex flex-wrap justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveSide(side);
                      setCreateDialog('folder');
                      setCreateName('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-300/70 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    + Folder
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveSide(side);
                      setCreateDialog('file');
                      setCreateName('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-[11px] font-semibold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    + File
                  </button>
                </div>
              </div>
            )
          ) : (
            items.map((item) => {
              const isSelected = isActive && selectedIds.has(item.id);
              const paneIsManual =
                reorderMode ||
                sortBy === 'manual' ||
                (pane.listing?.viewConfig?.orderingMode === 'manual' &&
                  (pane.listing?.manualOrder?.length || 0) > 0);
              const isDraggingThis =
                dragState?.side === side && dragState.draggedId === item.id;
              const isDropTarget =
                dragState?.side === side &&
                dragState.overId === item.id &&
                dragState.draggedId !== item.id;

              return (
                <div
                  key={item.id}
                  data-pane-side={side}
                  data-item-id={item.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (reorderMode || dragStateRef.current) return;
                    // Ignore duplicate native contextmenu right after touch long-press already opened the menu
                    if (Date.now() - lastTouchLongPressAtRef.current < 700) return;
                    try {
                      window.getSelection()?.removeAllRanges();
                    } catch {
                      // Ignore
                    }
                    setActiveSide(side);
                    setContextItem({ item, side });
                  }}
                  onTouchStart={(e) => {
                    if (reorderMode || dragStateRef.current) return;
                    const t = e.touches[0];
                    touchStartPosRef.current = t ? { x: t.clientX, y: t.clientY } : null;
                    longPressTriggeredRef.current = false;
                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                    longPressTimerRef.current = window.setTimeout(() => {
                      longPressTriggeredRef.current = true;
                      lastTouchLongPressAtRef.current = Date.now();
                      try {
                        window.getSelection()?.removeAllRanges();
                      } catch {
                        // Ignore
                      }
                      setActiveSide(side);
                      setContextItem({ item, side });
                    }, 480);
                  }}
                  onTouchEnd={() => {
                    touchStartPosRef.current = null;
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onTouchCancel={() => {
                    touchStartPosRef.current = null;
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onTouchMove={(e) => {
                    if (!longPressTimerRef.current || !touchStartPosRef.current) return;
                    const t = e.touches[0];
                    if (!t) return;
                    const dx = Math.abs(t.clientX - touchStartPosRef.current.x);
                    const dy = Math.abs(t.clientY - touchStartPosRef.current.y);
                    if (dx > 10 || dy > 10) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  className={`group flex items-center gap-2 px-2 py-2 transition-colors select-none touch-no-callout ${
                    isDraggingThis
                      ? 'bg-indigo-600/20 dark:bg-indigo-500/25 opacity-80 ring-1 ring-indigo-500/50'
                      : isSelected
                        ? 'bg-blue-600/15 dark:bg-blue-500/20'
                        : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
                  } ${isDropTarget ? 'border-t-2 border-t-blue-500 dark:border-t-sky-400' : ''}`}
                >
                  {/* Tap icon to toggle multi-select */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (longPressTriggeredRef.current) {
                        longPressTriggeredRef.current = false;
                        return;
                      }
                      toggleItemSelection(side, item);
                    }}
                    aria-label={`Select ${item.name}`}
                    className="shrink-0 relative cursor-pointer select-none touch-no-callout"
                  >
                    <FileIcon
                      isDirectory={item.isDirectory}
                      extension={item.extension}
                      mimeType={item.mimeType}
                      size="sm"
                    />
                    {isSelected && (
                      <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-blue-600 text-white text-[10px] font-bold inline-flex items-center justify-center shadow-xs">
                        ✓
                      </span>
                    )}
                  </button>

                  {/* Tap row body to open folder or file */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (longPressTriggeredRef.current) {
                        longPressTriggeredRef.current = false;
                        return;
                      }
                      if (reorderMode) return;
                      handleRowTap(side, item);
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer select-none touch-no-callout"
                  >
                    <div className="text-xs sm:text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate leading-tight select-none touch-no-callout">
                      {item.name}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate mt-0.5 select-none touch-no-callout">
                      {isCategoryMode && item.parentId
                        ? `${item.parentId}${!item.isDirectory ? ` · ${formatBytes(item.size)}` : ''}`
                        : `${formatCompactDate(item.modifiedAt)}${!item.isDirectory ? ` · ${formatBytes(item.size)}` : ''}`}
                    </div>
                  </button>

                  {/* Unified Touch + Mouse Drag Handle for Custom Rearrangement */}
                  {paneIsManual && !isCategoryMode && (
                    <button
                      type="button"
                      onPointerDown={(e) => startPointerDrag(side, item.id, e)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Drag to reorder ${item.name}`}
                      title="Drag to rearrange"
                      style={{ touchAction: 'none' }}
                      className={`shrink-0 min-w-[32px] min-h-[34px] inline-flex items-center justify-center rounded-lg cursor-grab active:cursor-grabbing select-none touch-no-callout ${
                        reorderMode
                          ? 'text-blue-600 dark:text-sky-400 bg-blue-500/10 hover:bg-blue-500/20'
                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70'
                      }`}
                    >
                      <GripVertical className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })
          )}

          {isCategoryMode &&
            pane.path === '' &&
            mediaStoreMeta?.hasMore &&
            items.length > 0 && (
              <div className="p-2.5 text-center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleLoadMoreMediaStore();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-300/70 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Load more ({items.length} / {mediaStoreMeta.totalCount})
                </button>
              </div>
            )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-3.75rem)] lg:h-screen bg-[#f4f7fb] dark:bg-[#070b14] relative overflow-hidden">
      {/* Hidden multi-file upload input */}
      <input
        ref={fileUploadRef}
        type="file"
        multiple
        onChange={handleUploadFiles}
        className="hidden"
      />

      {/* MT Manager Style Top Path & Stats Header */}
      <header className="pt-safe bg-white dark:bg-[#0d1220] border-b border-slate-200 dark:border-slate-800/90 shrink-0 z-20">
        <div className="h-14 px-2 sm:px-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Open navigation drawer"
              className="min-w-[42px] min-h-[42px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="min-w-0 flex-1 leading-tight">
              <div
                title={activeDisplayPath}
                className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-white truncate"
              >
                {activeDisplayPath}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate mt-0.5">
                Folders: {activeFolderCount} &nbsp;Files: {activeFileCount}
                {volTotal !== null
                  ? `  Disk: ${formatBytes(volUsed)}/${formatBytes(volTotal)}`
                  : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0 relative">
            <button
              type="button"
              onClick={() => {
                setReorderMode((v) => {
                  const next = !v;
                  if (next) {
                    setSortBy('manual');
                  }
                  return next;
                });
              }}
              aria-label={reorderMode ? 'Finish rearranging files and folders' : 'Rearrange files and folders'}
              title="Drag & drop rearrange"
              className={`min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                reorderMode
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <GripVertical className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={refreshBoth}
              aria-label="Refresh both windows"
              title="Refresh"
              className="hidden sm:inline-flex min-w-[40px] min-h-[40px] items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setOverflowOpen((v) => !v);
                setSortMenuOpen(false);
                setCreateMenuOpen(false);
              }}
              aria-label="More file options"
              className="min-w-[42px] min-h-[42px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {/* MT Manager Overflow Action Menu (Screenshot 2) */}
            {overflowOpen && (
              <>
                <div
                  onClick={() => setOverflowOpen(false)}
                  className="fixed inset-0 z-30"
                />
                <div
                  role="menu"
                  aria-label="File window actions"
                  className="absolute right-0 top-12 z-40 w-56 rounded-2xl bg-white dark:bg-[#161d2e] border border-slate-200 dark:border-slate-700/80 shadow-2xl py-1.5 text-sm"
                >
                  {[
                    {
                      label: reorderMode ? 'Finish Reordering' : 'Reorder (Drag & Drop)',
                      icon: GripVertical,
                      onClick: () => {
                        setReorderMode((v) => {
                          const next = !v;
                          if (next) setSortBy('manual');
                          return next;
                        });
                      },
                    },
                    {
                      label: 'Refresh',
                      icon: RefreshCw,
                      onClick: () => refreshBoth(),
                    },
                    {
                      label: 'Search',
                      icon: Search,
                      onClick: () => onOpenGlobalSearch(),
                    },
                    {
                      label:
                        selectedIds.size === activeVisibleItems.length && activeVisibleItems.length > 0
                          ? 'Deselect all'
                          : 'Select all',
                      icon: CheckSquare,
                      onClick: () => handleSelectAll(),
                    },
                    {
                      label: filterBarOpen ? 'Hide filter' : 'Filter',
                      icon: Filter,
                      onClick: () => setFilterBarOpen((v) => !v),
                    },
                    {
                      label: 'Sort',
                      icon: ArrowUpDown,
                      onClick: () => setSortMenuOpen(true),
                    },
                    {
                      label: `Hidden files (${showHidden ? 'On' : 'Off'})`,
                      icon: showHidden ? Eye : EyeOff,
                      onClick: () => setShowHidden((v) => !v),
                    },
                    {
                      label: 'Add bookmark',
                      icon: BookmarkPlus,
                      onClick: () => void handleAddBookmark(),
                    },
                    {
                      label: 'Set as Home',
                      icon: Home,
                      onClick: () => handleSetAsHome(),
                    },
                    {
                      label: 'Swap windows',
                      icon: ArrowLeftRight,
                      onClick: () => handleSwapWindows(),
                    },
                    {
                      label: 'Sync other window',
                      icon: SlidersHorizontal,
                      onClick: () => handleSyncOppositePane(),
                    },
                    {
                      label: 'Preferences',
                      icon: Settings,
                      onClick: () => onOpenSettings(),
                    },
                  ].map((entry) => {
                    const Icon = entry.icon;
                    return (
                      <button
                        key={entry.label}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOverflowOpen(false);
                          entry.onClick();
                        }}
                        className="w-full px-4 py-2.5 flex items-center gap-3 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                      >
                        <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                        <span className="truncate">{entry.label}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Reorder Mode Helper Banner */}
        {reorderMode && (
          <div className="px-3 py-2 border-t border-blue-200/70 dark:border-blue-500/25 bg-blue-50 dark:bg-blue-500/10 flex items-center justify-between gap-2 text-xs">
            <span className="text-blue-800 dark:text-sky-200 font-medium flex items-center gap-1.5 min-w-0">
              <GripVertical className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Drag handles to rearrange items</span>
            </span>
            <button
              type="button"
              onClick={() => setReorderMode(false)}
              className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-semibold text-[11px] shrink-0 cursor-pointer"
            >
              Done
            </button>
          </div>
        )}

        {/* Optional Inline Filter Strip */}
        {filterBarOpen && (
          <div className="px-3 pb-2.5 pt-1 border-t border-slate-100 dark:border-slate-800/70 space-y-2">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filter current windows by name..."
                  className="w-full pl-8 pr-8 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/90 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
                {filterQuery && (
                  <button
                    type="button"
                    onClick={() => setFilterQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setFilterBarOpen(false);
                  setFilterCategory('all');
                  setFilterQuery('');
                }}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { id: 'all', label: 'All' },
                { id: 'folders', label: 'Folders' },
                { id: 'files', label: 'Files' },
                { id: 'images', label: 'Images' },
                { id: 'videos', label: 'Videos' },
                { id: 'audio', label: 'Audio' },
                { id: 'documents', label: 'Docs' },
                { id: 'archives', label: 'Archives' },
                { id: 'apps', label: 'Apps' },
                { id: 'downloads', label: 'Downloads' },
              ].map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setFilterCategory(cat.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    filterCategory === cat.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Side-by-Side Dual-Pane Split Workspace (Always 2 Columns — Mobile & Desktop!) */}
      <div className="flex-1 min-h-0 grid grid-cols-2">
        {renderPane('left', leftItems)}
        {renderPane('right', rightItems)}
      </div>

      {/* MT Manager Style Bottom Quick Action Bar (Default or Selection Mode) */}
      <div className="shrink-0 border-t border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0d1220] px-2 py-1.5 z-20 relative">
        {selectedItems.length > 0 ? (
          <div className="flex items-center justify-between gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              {selectedItems.length}
            </button>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleTransferToOpposite('copy', selectedItems)}
                className="px-2.5 py-2 rounded-xl text-xs font-semibold text-blue-600 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy →
              </button>
              <button
                type="button"
                onClick={() => void handleTransferToOpposite('move', selectedItems)}
                className="px-2.5 py-2 rounded-xl text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <MoveRight className="w-3.5 h-3.5" />
                Move →
              </button>
              {selectedItems.length === 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setRenameTarget(selectedItems[0]);
                    setRenameValue(selectedItems[0].name);
                  }}
                  className="px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Rename
                </button>
              )}
              {selectedItems.length === 2 &&
                !selectedItems[0].isDirectory &&
                !selectedItems[1].isDirectory && (
                  <button
                    type="button"
                    onClick={() => onCompareFiles(selectedItems[0], selectedItems[1])}
                    className="px-2.5 py-2 rounded-xl text-xs font-semibold text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-500/15 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <GitCompare className="w-3.5 h-3.5" />
                    Diff
                  </button>
                )}
              <button
                type="button"
                onClick={() =>
                  onOpenCompressModal(
                    'local_internal',
                    null,
                    activePane.path,
                    selectedItems.map((i) => i.path)
                  )
                }
                className="px-2.5 py-2 rounded-xl text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/15 inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                Zip
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteItems(selectedItems)}
                className="px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-5 items-center max-w-xl mx-auto">
            <button
              type="button"
              onClick={handleGoBack}
              disabled={!canGoBack}
              aria-label="Back in active window"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleGoForward}
              disabled={!canGoForward}
              aria-label="Forward in active window"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
            >
              <ArrowRight className="w-5 h-5" />
            </button>
            <div className="relative flex justify-center">
              <button
                type="button"
                onClick={() => setCreateMenuOpen((v) => !v)}
                aria-label="Create or upload"
                className="min-h-[40px] w-full inline-flex items-center justify-center rounded-xl text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-5 h-5" />
              </button>
              {createMenuOpen && (
                <>
                  <div onClick={() => setCreateMenuOpen(false)} className="fixed inset-0 z-30" />
                  <div className="absolute bottom-12 left-1/2 -translate-x-1/2 z-40 w-44 rounded-2xl bg-white dark:bg-[#161d2e] border border-slate-200 dark:border-slate-700 shadow-2xl py-1.5 text-sm">
                    <button
                      type="button"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        setCreateDialog('folder');
                        setCreateName('');
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <FolderPlus className="w-4 h-4 text-amber-500" />
                      New Folder
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        setCreateDialog('file');
                        setCreateName('');
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <FilePlus className="w-4 h-4 text-blue-500" />
                      New File
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        fileUploadRef.current?.click();
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Upload className="w-4 h-4 text-emerald-500" />
                      Upload Files
                    </button>
                  </div>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={handleSwapWindows}
              aria-label="Swap left and right windows"
              title="Swap windows"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ArrowLeftRight className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleGoUp}
              disabled={!canGoUp}
              aria-label="Parent directory"
              title="Parent folder"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
            >
              <ArrowUp className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>

      {/* Sort Dialog */}
      {sortMenuOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setSortMenuOpen(false);
          }}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#141b2d] border border-slate-200 dark:border-slate-700 p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                Sort Order
              </h3>
              <button
                type="button"
                onClick={() => setSortMenuOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1">
              {(
                [
                  { id: 'manual', label: 'Custom (Drag & Drop)' },
                  { id: 'name', label: 'Name' },
                  { id: 'modified', label: 'Date Modified' },
                  { id: 'size', label: 'File Size' },
                  { id: 'type', label: 'File Type' },
                ] as Array<{ id: SortField; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleApplySortOption(opt.id)}
                  className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-medium cursor-pointer ${
                    sortBy === opt.id
                      ? 'bg-blue-600/12 text-blue-600 dark:text-sky-400'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{opt.label}</span>
                  {sortBy === opt.id && (
                    <span className="text-xs font-mono uppercase">
                      {opt.id === 'manual' ? 'Custom' : sortDir}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Create Folder / File Modal */}
      {createDialog && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setCreateDialog(null);
          }}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#141b2d] border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
              {createDialog === 'folder' ? 'New Folder' : 'New File'}
            </h3>
            <input
              type="text"
              autoFocus
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder={createDialog === 'folder' ? 'Folder name' : 'File name (e.g. notes.txt)'}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateDialog(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#141b2d] border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
              Rename Item
            </h3>
            <input
              type="text"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Single-Window Copy / Move Destination Modal (Long-press Copy -> ● / Move -> ●) */}
      {singleWindowOp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Single-window ${singleWindowOp.action}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSingleWindowOp(null);
          }}
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSingleWindowSubmit}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#2c2e34] border border-slate-200 dark:border-white/10 p-5 space-y-4 shadow-2xl"
          >
            <div>
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                {singleWindowOp.action === 'copy' ? 'Copy in Single Window' : 'Move in Single Window'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                Item: {singleWindowOp.item.name}
              </p>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Target folder path (leave blank for root)
              </label>
              <input
                type="text"
                autoFocus
                value={singleWindowOp.destPath}
                onChange={(e) =>
                  setSingleWindowOp((prev) => (prev ? { ...prev, destPath: e.target.value } : null))
                }
                placeholder="e.g. Documents/Backup"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSingleWindowOp(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
              >
                {singleWindowOp.action === 'copy' ? 'Copy Here' : 'Move Here'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MT Manager 2-Column Context Menu (Reference Screenshot 5) */}
      {contextItem && (
        <MtContextMenuModal
          item={contextItem.item}
          sideLabel={contextItem.side}
          sameFolderInOpposite={panes.left.path === panes.right.path}
          onClose={() => setContextItem(null)}
          onCopyToOpposite={() => void handleTransferToOpposite('copy', [contextItem.item])}
          onCopySingleWindow={() =>
            setSingleWindowOp({
              action: 'copy',
              item: contextItem.item,
              destPath: panes[contextItem.side].path,
            })
          }
          onMoveToOpposite={() => void handleTransferToOpposite('move', [contextItem.item])}
          onMoveSingleWindow={() =>
            setSingleWindowOp({
              action: 'move',
              item: contextItem.item,
              destPath: panes[contextItem.side].path,
            })
          }
          onDelete={() => void handleDeleteItems([contextItem.item])}
          onRename={() => {
            setRenameTarget(contextItem.item);
            setRenameValue(contextItem.item.name);
          }}
          onCompress={() =>
            onOpenCompressModal('local_internal', null, panes[contextItem.side].path, [
              contextItem.item.path,
            ])
          }
          onProperties={() => onOpenProperties(contextItem.item)}
          onShare={() => {
            void shareItemExternally(contextItem.item).then((res) => {
              onNotify(res.message, res.ok ? 'info' : 'error');
            });
          }}
          onOpenWith={() => onOpenWithFile(contextItem.item)}
          onAddBookmark={() =>
            void handleAddBookmark(
              contextItem.item.isDirectory
                ? contextItem.item.path
                : getParentPath(contextItem.item.path),
              contextItem.item.name
            )
          }
          onToggleFavorite={() => void handleToggleFavorite(contextItem.item)}
          onCopyPath={() => {
            const fullDisplay = `${baseRootPath}/${contextItem.item.path}`;
            void navigator.clipboard?.writeText(fullDisplay);
            onNotify(`Text has been copied to the clipboard: ${fullDisplay}`, 'info');
          }}
          onStartReorder={() => {
            setSortBy('manual');
            setReorderMode(true);
            onNotify('Reorder mode active — drag handles to rearrange freely', 'info');
          }}
          onCompareWithOpposite={
            !contextItem.item.isDirectory
              ? () => {
                  const otherItems = (contextItem.side === 'left' ? rightItems : leftItems).filter(
                    (i) => !i.isDirectory
                  );
                  if (otherItems.length > 0) {
                    onCompareFiles(contextItem.item, otherItems[0]);
                  } else {
                    onCompareFiles(contextItem.item, contextItem.item);
                  }
                }
              : undefined
          }
        />
      )}
    </div>
  );
};
