import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  CheckSquare,
  ChevronRight,
  ClipboardPaste,
  CloudDownload,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  GitCompare,
  GripVertical,
  Info,
  Layers,
  LayoutGrid,
  List,
  MoreVertical,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, isStandaloneMode } from '../lib/api';
import { openItemWithExternalApp } from '../lib/fileMediaLoader';
import {
  applyAutoSort,
  applyCustomGroups,
  applyManualOrder,
  reorderItemIds,
} from '../lib/manualOrdering';
import { formatBytes, formatDateTime, isArchiveExtension } from '../lib/format';
import {
  hasNativeMediaStoreBridge,
  isNativeAndroid,
  onNativeMediaPermissionsUpdated,
  queryNativeMediaStoreCategory,
  requestNativeMediaPermissions,
  type MediaPermissionState,
  type MediaStoreCategory,
} from '../lib/capacitorNative';
import {
  mergeDeduplicatedMediaItems,
  toMediaStoreCategory,
} from '../lib/androidNativeHelpers';
import type {
  AutoSortField,
  CustomGroup,
  FolderViewConfig,
  ManualOrderRecord,
  OrderingMode,
  StorageItem,
  StorageProviderId,
} from '../types/fileManager';
import { FileIcon } from './FileIcon';

export interface ClipboardState {
  action: 'copy' | 'move';
  sourceProviderId: StorageProviderId;
  sourceAccountId: string | null;
  paths: string[];
}

interface FileBrowserPaneProps {
  paneId?: string;
  providerId: StorageProviderId;
  accountId: string | null;
  locationLabel: string;
  initialPath?: string;
  initialCategoryFilter?: string;
  compact?: boolean;
  isActive?: boolean;
  onActivate?: () => void;
  clipboard: ClipboardState | null;
  onSetClipboard: (clip: ClipboardState | null) => void;
  onPathChange?: (nextPath: string) => void;
  onSelectionChange?: (selectedItems: StorageItem[]) => void;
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
  refreshSignal?: number;
}

const GROUP_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];

export const FileBrowserPane: React.FC<FileBrowserPaneProps> = ({
  paneId = 'main',
  providerId,
  accountId,
  locationLabel,
  initialPath = '',
  initialCategoryFilter = '',
  compact = false,
  isActive = true,
  onActivate,
  clipboard,
  onSetClipboard,
  onPathChange,
  onSelectionChange,
  onOpenFile,
  onOpenWithFile,
  onInspectArchive,
  onOpenCompressModal,
  onOpenProperties,
  onCompareFiles,
  onNotify,
  refreshSignal = 0,
}) => {
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [items, setItems] = useState<StorageItem[]>([]);
  const [manualOrder, setManualOrder] = useState<ManualOrderRecord[]>([]);
  const [customGroups, setCustomGroups] = useState<CustomGroup[]>([]);
  const [viewConfig, setViewConfig] = useState<FolderViewConfig>({
    orderingMode: 'manual',
    autoSortField: 'name',
    autoSortDirection: 'asc',
    foldersFirstInAuto: true,
    viewMode: 'list',
    gridColumns: 4,
  });
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(initialCategoryFilter);
  const [typeQuickFilter, setTypeQuickFilter] = useState<'all' | 'folders' | 'files'>('all');
  const [searchResults, setSearchResults] = useState<StorageItem[] | null>(null);
  const [mediaStoreMeta, setMediaStoreMeta] = useState<{
    category: MediaStoreCategory;
    permissionState: MediaPermissionState;
    totalCount: number;
    offset: number;
    hasMore: boolean;
    error?: string;
  } | null>(null);
  const [mediaPermissionTick, setMediaPermissionTick] = useState(0);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Drag & Drop state
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // Dialog states
  const [createDialog, setCreateDialog] = useState<'folder' | 'file' | null>(null);
  const [createName, setCreateName] = useState('');
  const [renameTarget, setRenameTarget] = useState<StorageItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState(GROUP_COLORS[0]);
  const [conflictPrompt, setConflictPrompt] = useState<{
    itemName: string;
    pendingClipboard: ClipboardState;
  } | null>(null);
  const [deleteConfirmPaths, setDeleteConfirmPaths] = useState<string[] | null>(null);
  const [mutating, setMutating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    setCurrentPath(initialPath);
  }, [initialPath, providerId, accountId]);

  useEffect(() => {
    setCategoryFilter(initialCategoryFilter);
  }, [initialCategoryFilter]);

  useEffect(() => {
    if (!openMenuId) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-item-menu-root="true"]')) return;
      setOpenMenuId(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuId]);

  const loadDirectory = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDirectory(providerId, accountId, currentPath, showHidden);
      if (seq !== loadSeqRef.current) return;
      setItems(res.items);
      setManualOrder(res.manualOrder);
      setCustomGroups(res.customGroups);
      setViewConfig(res.viewConfig);
      setSelectedIds(new Set());
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError((err as Error).message);
      setItems([]);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [providerId, accountId, currentPath, showHidden]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory, refreshSignal]);

  useEffect(() => {
    onPathChange?.(currentPath);
  }, [currentPath, onPathChange]);

  // Listen for Android runtime MediaStore permission updates
  useEffect(() => {
    if (!isNativeAndroid()) return;
    return onNativeMediaPermissionsUpdated(() => {
      setMediaPermissionTick((t) => t + 1);
    });
  }, []);

  // Search & Android MediaStore category indexing effect
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q && !categoryFilter) {
      setSearchResults(null);
      setMediaStoreMeta(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const nativeMediaCat =
        providerId === 'local_internal' && isNativeAndroid() && hasNativeMediaStoreBridge()
          ? toMediaStoreCategory(categoryFilter)
          : null;

      if (nativeMediaCat) {
        const res = queryNativeMediaStoreCategory(nativeMediaCat, 60, 0, q);
        if (cancelled) return;
        setMediaStoreMeta({
          category: nativeMediaCat,
          permissionState: res.permissionState,
          totalCount: res.totalCount,
          offset: res.items.length,
          hasMore: res.hasMore,
          error: res.ok ? undefined : res.error,
        });
        setSearchResults(mergeDeduplicatedMediaItems([], res.items));
        return;
      }

      setMediaStoreMeta(null);
      try {
        const res = await api.search({
          providerId,
          accountId,
          basePath: currentPath,
          q,
          category: categoryFilter || undefined,
          showHidden,
        });
        if (!cancelled) setSearchResults(res.results);
      } catch (err) {
        if (!cancelled) onNotify((err as Error).message, 'error');
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    searchQuery,
    categoryFilter,
    providerId,
    accountId,
    currentPath,
    showHidden,
    onNotify,
    mediaPermissionTick,
  ]);

  const handleLoadMoreMediaStore = useCallback(() => {
    if (!mediaStoreMeta || !mediaStoreMeta.hasMore) return;
    const next = queryNativeMediaStoreCategory(
      mediaStoreMeta.category,
      60,
      mediaStoreMeta.offset,
      searchQuery.trim()
    );
    if (!next.ok) {
      onNotify(next.error || 'Unable to load additional MediaStore items.', 'error');
      return;
    }
    setSearchResults((prev) => mergeDeduplicatedMediaItems(prev || [], next.items));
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
  }, [mediaStoreMeta, searchQuery, onNotify]);

  // Compute displayed items strictly according to ordering mode
  const displayedItems = useMemo(() => {
    let base: StorageItem[];
    if (searchResults !== null) {
      base = searchResults;
    } else if (viewConfig.orderingMode === 'manual') {
      base = applyManualOrder(items, manualOrder);
    } else if (viewConfig.orderingMode === 'auto') {
      base = applyAutoSort(
        items,
        viewConfig.autoSortField,
        viewConfig.autoSortDirection,
        viewConfig.foldersFirstInAuto
      );
    } else {
      base = applyManualOrder(items, manualOrder);
    }
    if (typeQuickFilter === 'folders') return base.filter((i) => i.isDirectory);
    if (typeQuickFilter === 'files') return base.filter((i) => !i.isDirectory);
    return base;
  }, [items, manualOrder, viewConfig, searchResults, typeQuickFilter]);

  const groupedItems = useMemo(() => {
    if (viewConfig.orderingMode !== 'custom_groups' || searchResults !== null) return null;
    return applyCustomGroups(items, customGroups, manualOrder);
  }, [items, customGroups, manualOrder, viewConfig.orderingMode, searchResults]);

  useEffect(() => {
    if (!onSelectionChange) return;
    const selectedList = displayedItems.filter((i) => selectedIds.has(i.id));
    onSelectionChange(selectedList);
  }, [selectedIds, displayedItems, onSelectionChange]);

  const persistViewConfig = async (next: FolderViewConfig) => {
    setViewConfig(next);
    try {
      await api.saveFolderConfig(providerId, accountId, currentPath, next);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const commitManualReorder = async (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
    const orderedIds = displayedItems.map((i) => i.id);
    const updatedOrder = reorderItemIds(orderedIds, fromIndex, toIndex);
    const now = Date.now();
    const existingGroupMap = new Map(manualOrder.map((m) => [m.childItemId, m.groupId ?? null]));

    const nextRecords: ManualOrderRecord[] = updatedOrder.map((entry) => ({
      id: `${providerId}:${accountId ?? ''}:${currentPath}:${entry.childItemId}`,
      storageProviderId: providerId,
      accountId,
      parentFolderId: currentPath,
      childItemId: entry.childItemId,
      orderIndex: entry.orderIndex,
      groupId: existingGroupMap.get(entry.childItemId) ?? null,
      createdAt: now,
      updatedAt: now,
    }));

    setManualOrder(nextRecords);
    try {
      await api.saveManualOrder(
        providerId,
        accountId,
        currentPath,
        updatedOrder.map((u) => ({
          childItemId: u.childItemId,
          orderIndex: u.orderIndex,
          groupId: existingGroupMap.get(u.childItemId) ?? null,
        }))
      );
    } catch (err) {
      onNotify(`Failed to save order: ${(err as Error).message}`, 'error');
      loadDirectory();
    }
  };

  const handleDropOnItem = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = displayedItems.findIndex((i) => i.id === draggedId);
    const toIdx = displayedItems.findIndex((i) => i.id === targetId);
    setDraggedId(null);
    setDragOverId(null);
    if (fromIdx !== -1 && toIdx !== -1) {
      await commitManualReorder(fromIdx, toIdx);
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(displayedItems.map((i) => i.id)));
  };

  const handleInvertSelection = () => {
    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const item of displayedItems) {
        if (!prev.has(item.id)) next.add(item.id);
      }
      return next;
    });
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mutating || !createName.trim() || !createDialog) return;
    setMutating(true);
    try {
      if (createDialog === 'folder') {
        await api.createFolder(providerId, accountId, currentPath, createName.trim());
        onNotify(`Created folder "${createName.trim()}"`, 'success');
      } else {
        await api.createFile(providerId, accountId, currentPath, createName.trim(), '');
        onNotify(`Created file "${createName.trim()}"`, 'success');
      }
      setCreateDialog(null);
      setCreateName('');
      await loadDirectory();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mutating || !renameTarget || !renameValue.trim()) return;
    setMutating(true);
    try {
      await api.renameItem(providerId, accountId, renameTarget.path, renameValue.trim());
      onNotify(`Renamed to "${renameValue.trim()}" (position preserved)`, 'success');
      setRenameTarget(null);
      setRenameValue('');
      await loadDirectory();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    try {
      const res = await api.uploadFiles(providerId, accountId, currentPath, e.target.files);
      onNotify(`Uploaded ${res.uploaded.length} file(s)`, 'success');
      await loadDirectory();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const executePaste = async (
    clip: ClipboardState,
    conflictPolicy: 'fail' | 'replace' | 'skip' | 'rename' = 'fail'
  ) => {
    try {
      const res = await api.transferItems({
        action: clip.action,
        sourceProviderId: clip.sourceProviderId,
        sourceAccountId: clip.sourceAccountId,
        sourcePaths: clip.paths,
        destProviderId: providerId,
        destAccountId: accountId,
        destDir: currentPath,
        conflictPolicy,
      });
      setConflictPrompt(null);
      if (clip.action === 'move') onSetClipboard(null);
      onNotify(
        `${clip.action === 'copy' ? 'Copied' : 'Moved'} ${res.processed.length} item(s)${
          res.skipped.length ? `, skipped ${res.skipped.length}` : ''
        }`,
        'success'
      );
      await loadDirectory();
    } catch (err) {
      const e = err as Error & { status?: number; payload?: { conflict?: boolean; itemName?: string } };
      if (e.status === 409 && e.payload?.conflict) {
        setConflictPrompt({ itemName: e.payload.itemName || 'item', pendingClipboard: clip });
      } else {
        onNotify(e.message, 'error');
      }
    }
  };

  const handleDeleteConfirmed = async (permanent: boolean) => {
    if (mutating || !deleteConfirmPaths || deleteConfirmPaths.length === 0) return;
    setMutating(true);
    try {
      const res = await api.deleteItems(providerId, accountId, deleteConfirmPaths, permanent);
      onNotify(
        permanent
          ? `Permanently deleted ${res.deletedCount} item(s)`
          : `Moved ${res.recycledCount} item(s) to Recycle Bin`,
        'success'
      );
      setDeleteConfirmPaths(null);
      setSelectedIds(new Set());
      await loadDirectory();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleToggleFavorite = async (item: StorageItem) => {
    try {
      const res = await api.toggleFavorite({
        storageProviderId: providerId,
        accountId,
        itemPath: item.path,
        itemName: item.name,
        isDirectory: item.isDirectory,
        mimeType: item.mimeType,
      });
      onNotify(res.favorited ? `Added "${item.name}" to Favorites` : `Removed from Favorites`, 'info');
      await loadDirectory();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleAddBookmark = async (item: StorageItem) => {
    try {
      await api.addBookmark({
        label: item.name,
        storageProviderId: providerId,
        accountId,
        targetPath: item.path,
      });
      onNotify(`Bookmarked folder "${item.name}"`, 'success');
      await loadDirectory();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mutating || !newGroupName.trim()) return;
    setMutating(true);
    try {
      await api.createCustomGroup(providerId, accountId, currentPath, newGroupName.trim(), newGroupColor);
      setNewGroupName('');
      setGroupDialogOpen(false);
      await loadDirectory();
      onNotify('Created custom group', 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleAssignGroup = async (itemId: string, groupId: string | null) => {
    try {
      await api.assignItemToGroup(providerId, accountId, currentPath, itemId, groupId);
      setOpenMenuId(null);
      await loadDirectory();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handlePinOffline = async (item: StorageItem) => {
    if (!accountId) return;
    try {
      await api.pinOfflineCache(providerId, accountId, item.path);
      onNotify(`Cached "${item.name}" for offline access`, 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const breadcrumbs = currentPath ? currentPath.split('/').filter(Boolean) : [];
  const selectedItems = displayedItems.filter((i) => selectedIds.has(i.id));
  const selectedFilesOnly = selectedItems.filter((i) => !i.isDirectory);

  const renderItemRow = (item: StorageItem, idx: number, totalCount: number) => {
    const isSelected = selectedIds.has(item.id);
    const isManualDraggable = viewConfig.orderingMode === 'manual' && searchResults === null;
    const isDropTarget = dragOverId === item.id && draggedId !== item.id;

    return (
      <div
        key={item.id}
        data-testid={`${paneId}-item-${item.name}`}
        draggable={isManualDraggable}
        onDragStart={(e) => {
          if (!isManualDraggable) return;
          setDraggedId(item.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.id);
        }}
        onDragOver={(e) => {
          if (!isManualDraggable) return;
          e.preventDefault();
          setDragOverId(item.id);
        }}
        onDragLeave={() => {
          if (dragOverId === item.id) setDragOverId(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleDropOnItem(item.id);
        }}
        onDragEnd={() => {
          setDraggedId(null);
          setDragOverId(null);
        }}
        className={`relative group flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors border ${
          isDropTarget
            ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-500/15'
            : isSelected
            ? 'border-blue-500/50 bg-blue-50/60 dark:bg-blue-500/10'
            : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
        }`}
      >
        {isManualDraggable && (
          <span
            className="text-slate-400 dark:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
            title="Drag to reorder"
            aria-hidden="true"
          >
            <GripVertical className="w-4 h-4" />
          </span>
        )}

        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => handleToggleSelect(item.id)}
          aria-label={`Select ${item.name}`}
          className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-blue-600 cursor-pointer focus:ring-blue-500 shrink-0"
        />

        <button
          type="button"
          onClick={() => {
            if (item.isDirectory) {
              setCurrentPath(item.path);
              setSearchQuery('');
              setCategoryFilter('');
            } else {
              onOpenFile(item);
            }
          }}
          className="flex items-center gap-3 min-w-0 flex-1 text-left"
        >
          <FileIcon
            isDirectory={item.isDirectory}
            extension={item.extension}
            mimeType={item.mimeType}
            size={compact ? 'sm' : 'md'}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                {item.name}
              </span>
              {item.isFavorite && (
                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" aria-label="Favorited" />
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
              {item.isDirectory
                ? `${item.childCount ?? 0} items`
                : formatBytes(item.size)}{' '}
              · {formatDateTime(item.modifiedAt)}
              {item.syncState !== 'local' && ` · ${item.syncState.replace('_', ' ')}`}
            </div>
          </div>
        </button>

        {/* Accessible Manual Move Up / Down Buttons */}
        {isManualDraggable && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => commitManualReorder(idx, idx - 1)}
              aria-label={`Move ${item.name} up`}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 disabled:opacity-30"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={idx >= totalCount - 1}
              onClick={() => commitManualReorder(idx, idx + 1)}
              aria-label={`Move ${item.name} down`}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 disabled:opacity-30"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Item Context Menu Trigger */}
        <div className="relative shrink-0" data-item-menu-root="true">
          <button
            type="button"
            onClick={() => setOpenMenuId(openMenuId === item.id ? null : item.id)}
            aria-label={`Actions for ${item.name}`}
            aria-expanded={openMenuId === item.id}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {openMenuId === item.id && (
            <div
              role="menu"
              className="absolute right-0 top-10 z-40 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1a2335] shadow-xl py-1.5 text-sm"
            >
              {!item.isDirectory && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      onOpenFile(item);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
                  >
                    <ExternalLink className="w-4 h-4 text-slate-500" />
                    Open
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      onOpenWithFile(item);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
                  >
                    <Layers className="w-4 h-4 text-blue-500" />
                    Open with...
                  </button>
                </>
              )}
              {!item.isDirectory && isArchiveExtension(item.extension) && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenuId(null);
                    onInspectArchive(item);
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-orange-600 dark:text-orange-400"
                >
                  <Archive className="w-4 h-4" />
                  Browse / Extract Archive
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  setRenameTarget(item);
                  setRenameValue(item.name);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
              >
                <Edit3 className="w-4 h-4 text-slate-500" />
                Rename
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  onSetClipboard({
                    action: 'copy',
                    sourceProviderId: providerId,
                    sourceAccountId: accountId,
                    paths: [item.path],
                  });
                  onNotify(`Copied "${item.name}" to clipboard`, 'info');
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
              >
                <Copy className="w-4 h-4 text-slate-500" />
                Copy
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  onSetClipboard({
                    action: 'move',
                    sourceProviderId: providerId,
                    sourceAccountId: accountId,
                    paths: [item.path],
                  });
                  onNotify(`Cut "${item.name}" — navigate to destination and click Paste`, 'info');
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
              >
                <Scissors className="w-4 h-4 text-slate-500" />
                Cut
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  onOpenCompressModal(providerId, accountId, currentPath, [item.path]);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
              >
                <Archive className="w-4 h-4 text-slate-500" />
                Compress to Archive
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  handleToggleFavorite(item);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
              >
                <Star className="w-4 h-4 text-amber-500" />
                {item.isFavorite ? 'Remove Favorite' : 'Add to Favorites'}
              </button>
              {item.isDirectory && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenuId(null);
                    handleAddBookmark(item);
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
                >
                  <Bookmark className="w-4 h-4 text-blue-500" />
                  Bookmark Folder
                </button>
              )}
              {!item.isDirectory && providerId !== 'local_internal' && accountId && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenuId(null);
                    handlePinOffline(item);
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
                >
                  <CloudDownload className="w-4 h-4 text-sky-500" />
                  Make Available Offline
                </button>
              )}
              {!item.isDirectory && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    setOpenMenuId(null);
                    if (isStandaloneMode()) {
                      try {
                        const res = await openItemWithExternalApp(item);
                        onNotify(res.message, 'info');
                      } catch (err) {
                        onNotify((err as Error).message || 'Unable to export file.', 'error');
                      }
                      return;
                    }
                    const link = document.createElement('a');
                    link.href = api.getRawFileUrl(providerId, accountId, item.path, true);
                    link.download = item.name;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200"
                >
                  <Download className="w-4 h-4 text-slate-500" />
                  Download
                </button>
              )}
              {customGroups.length > 0 && (
                <div className="border-t border-slate-100 dark:border-slate-800 mt-1 pt-1 px-3.5 py-1">
                  <div className="text-[11px] font-medium text-slate-500 mb-1">Assign to Group</div>
                  <div className="space-y-0.5">
                    {customGroups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => handleAssignGroup(item.id, g.id)}
                        className="w-full text-left text-xs py-1 px-2 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between text-slate-700 dark:text-slate-300"
                      >
                        <span>{g.name}</span>
                        {item.groupId === g.id && <span className="text-blue-500">Active</span>}
                      </button>
                    ))}
                    {item.groupId && (
                      <button
                        type="button"
                        onClick={() => handleAssignGroup(item.id, null)}
                        className="w-full text-left text-xs py-1 px-2 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Remove from group
                      </button>
                    )}
                  </div>
                </div>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  onOpenProperties(item);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-800 dark:text-slate-200 border-t border-slate-100 dark:border-slate-800 mt-1"
              >
                <Info className="w-4 h-4 text-slate-500" />
                Properties & SHA-256
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenuId(null);
                  setDeleteConfirmPaths([item.path]);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-rose-50 dark:hover:bg-rose-950/50 flex items-center gap-2.5 text-rose-600 dark:text-rose-400"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderGridCard = (item: StorageItem, idx: number, totalCount: number) => {
    const isSelected = selectedIds.has(item.id);
    const isManualDraggable = viewConfig.orderingMode === 'manual' && searchResults === null;
    const isDropTarget = dragOverId === item.id && draggedId !== item.id;

    return (
      <div
        key={item.id}
        data-testid={`${paneId}-item-${item.name}`}
        draggable={isManualDraggable}
        onDragStart={(e) => {
          if (!isManualDraggable) return;
          setDraggedId(item.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          if (!isManualDraggable) return;
          e.preventDefault();
          setDragOverId(item.id);
        }}
        onDragLeave={() => {
          if (dragOverId === item.id) setDragOverId(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleDropOnItem(item.id);
        }}
        onDragEnd={() => {
          setDraggedId(null);
          setDragOverId(null);
        }}
        className={`relative rounded-2xl border p-3.5 flex flex-col justify-between transition-colors ${
          isDropTarget
            ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-500/15'
            : isSelected
            ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-500/10'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] hover:border-slate-300 dark:hover:border-slate-700'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-3">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => handleToggleSelect(item.id)}
            aria-label={`Select ${item.name}`}
            className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-blue-600 cursor-pointer"
          />
          <div className="flex items-center gap-0.5">
            {isManualDraggable && (
              <>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => commitManualReorder(idx, idx - 1)}
                  aria-label={`Move ${item.name} up`}
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx >= totalCount - 1}
                  onClick={() => commitManualReorder(idx, idx + 1)}
                  aria-label={`Move ${item.name} down`}
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <div className="relative" data-item-menu-root="true">
              <button
                type="button"
                onClick={() => setOpenMenuId(openMenuId === item.id ? null : item.id)}
                aria-label={`Actions for ${item.name}`}
                aria-expanded={openMenuId === item.id}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
              {openMenuId === item.id && (
                <div
                  role="menu"
                  className="absolute right-0 top-7 z-40 w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1a2335] shadow-xl py-1.5 text-xs"
                >
                  {!item.isDirectory && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenuId(null);
                        onOpenWithFile(item);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-800 dark:text-slate-200"
                    >
                      <Layers className="w-3.5 h-3.5 text-blue-500" />
                      Open with...
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      setRenameTarget(item);
                      setRenameValue(item.name);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-800 dark:text-slate-200"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                    Rename
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      onSetClipboard({
                        action: 'copy',
                        sourceProviderId: providerId,
                        sourceAccountId: accountId,
                        paths: [item.path],
                      });
                      onNotify(`Copied "${item.name}" to clipboard`, 'info');
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-800 dark:text-slate-200"
                  >
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    Copy
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      onSetClipboard({
                        action: 'move',
                        sourceProviderId: providerId,
                        sourceAccountId: accountId,
                        paths: [item.path],
                      });
                      onNotify(`Cut "${item.name}" to clipboard`, 'info');
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-800 dark:text-slate-200"
                  >
                    <Scissors className="w-3.5 h-3.5 text-slate-500" />
                    Cut
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      onOpenProperties(item);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-800 dark:text-slate-200"
                  >
                    <Info className="w-3.5 h-3.5 text-slate-500" />
                    Properties
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      setDeleteConfirmPaths([item.path]);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-rose-50 dark:hover:bg-rose-950/50 flex items-center gap-2 text-rose-600 dark:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            if (item.isDirectory) {
              setCurrentPath(item.path);
              setSearchQuery('');
              setCategoryFilter('');
            } else {
              onOpenFile(item);
            }
          }}
          className="flex flex-col items-center text-center gap-2 py-2"
        >
          <FileIcon
            isDirectory={item.isDirectory}
            extension={item.extension}
            mimeType={item.mimeType}
            size="lg"
          />
          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 line-clamp-2 break-all">
            {item.name}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {item.isDirectory ? `${item.childCount ?? 0} items` : formatBytes(item.size)}
          </span>
        </button>
      </div>
    );
  };

  const gridColsClass =
    viewConfig.gridColumns === 3
      ? 'grid-cols-2 sm:grid-cols-3'
      : viewConfig.gridColumns === 5
      ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
      : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4';

  return (
    <div
      onClick={onActivate}
      className={`flex flex-col h-full rounded-2xl border bg-white dark:bg-[#11192c] overflow-hidden ${
        compact
          ? isActive
            ? 'border-blue-500/70 dark:border-blue-400/70'
            : 'border-slate-200 dark:border-slate-800'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      {/* Quick Category Filter Bar (Reference Files Design) */}
      {!compact && (
        <div className="px-4 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'folders', label: 'Folders' },
              { id: 'files', label: 'Files' },
              { id: 'images', label: 'Images' },
              { id: 'videos', label: 'Videos' },
              { id: 'audio', label: 'Audio' },
              { id: 'documents', label: 'Docs' },
              { id: 'archives', label: 'Archives' },
            ] as const
          ).map((chip) => {
            const isActiveChip =
              chip.id === 'all'
                ? !categoryFilter && typeQuickFilter === 'all'
                : chip.id === 'folders' || chip.id === 'files'
                ? !categoryFilter && typeQuickFilter === chip.id
                : categoryFilter === chip.id;

            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  if (chip.id === 'all') {
                    setCategoryFilter('');
                    setTypeQuickFilter('all');
                  } else if (chip.id === 'folders' || chip.id === 'files') {
                    setCategoryFilter('');
                    setTypeQuickFilter(chip.id);
                  } else {
                    setTypeQuickFilter('all');
                    setCategoryFilter(chip.id);
                  }
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                  isActiveChip
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Breadcrumb & Primary Toolbar */}
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Breadcrumbs */}
          <nav aria-label="Folder breadcrumbs" className="flex items-center gap-1 text-sm min-w-0 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setCurrentPath('');
                setSearchQuery('');
                setCategoryFilter('');
              }}
              className="font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 px-1.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {locationLabel}
            </button>
            {breadcrumbs.map((seg, i) => {
              const target = breadcrumbs.slice(0, i + 1).join('/');
              return (
                <React.Fragment key={target}>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentPath(target);
                      setSearchQuery('');
                    }}
                    className="text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 px-1.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 truncate max-w-[140px]"
                  >
                    {seg}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>

          {/* Action Buttons */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setCreateDialog('folder');
                setCreateName('');
              }}
              aria-label="New Folder"
              title="New Folder"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              {!compact && 'New Folder'}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateDialog('file');
                setCreateName('');
              }}
              aria-label="New File"
              title="New File"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <FilePlus className="w-3.5 h-3.5" />
              {!compact && 'New File'}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload Files"
              title="Upload Files"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {!compact && 'Upload'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleUploadChange}
              className="hidden"
            />
            {clipboard && (
              <button
                type="button"
                onClick={() => executePaste(clipboard, 'fail')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Paste ({clipboard.paths.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowHidden((h) => !h)}
              aria-label={showHidden ? 'Hide hidden files' : 'Show hidden files'}
              title={showHidden ? 'Hide dotfiles' : 'Show dotfiles'}
              className={`p-1.5 rounded-lg border text-xs ${
                showHidden
                  ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {showHidden ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={loadDirectory}
              aria-label="Refresh directory"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Ordering Mode, Search & View Mode Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Ordering Mode Segmented Control */}
          <div className="flex items-center gap-2 flex-wrap">
            <div
              role="group"
              aria-label="Ordering Mode"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/90 text-xs"
            >
              {(
                [
                  { id: 'manual', label: 'Manual Order' },
                  { id: 'auto', label: 'Auto Sort' },
                  { id: 'custom_groups', label: 'Custom Groups' },
                ] as Array<{ id: OrderingMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => persistViewConfig({ ...viewConfig, orderingMode: m.id })}
                  className={`px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                    viewConfig.orderingMode === m.id
                      ? 'bg-white dark:bg-[#161d2d] text-blue-600 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {viewConfig.orderingMode === 'auto' && (
              <div className="inline-flex items-center gap-1.5 text-xs">
                <select
                  aria-label="Sort field"
                  value={viewConfig.autoSortField}
                  onChange={(e) =>
                    persistViewConfig({
                      ...viewConfig,
                      autoSortField: e.target.value as AutoSortField,
                    })
                  }
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-slate-800 dark:text-slate-200"
                >
                  <option value="name">Name</option>
                  <option value="modifiedAt">Modified Date</option>
                  <option value="createdAt">Created Date</option>
                  <option value="size">Size</option>
                  <option value="type">File Type</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    persistViewConfig({
                      ...viewConfig,
                      autoSortDirection: viewConfig.autoSortDirection === 'asc' ? 'desc' : 'asc',
                    })
                  }
                  aria-label="Toggle sort direction"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  {viewConfig.autoSortDirection === 'asc' ? 'Asc' : 'Desc'}
                </button>
              </div>
            )}

            {viewConfig.orderingMode === 'custom_groups' && (
              <button
                type="button"
                onClick={() => setGroupDialogOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Group
              </button>
            )}
          </div>

          {/* Search & List/Grid Toggle */}
          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
            <div className="relative flex-1 sm:w-52">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search folder..."
                aria-label={`Search in ${locationLabel}`}
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              {(searchQuery || categoryFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('');
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
              <button
                type="button"
                onClick={() => persistViewConfig({ ...viewConfig, viewMode: 'list' })}
                aria-label="List view"
                className={`p-1.5 rounded-md ${
                  viewConfig.viewMode === 'list'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => persistViewConfig({ ...viewConfig, viewMode: 'grid' })}
                aria-label="Grid view"
                className={`p-1.5 rounded-md ${
                  viewConfig.viewMode === 'grid'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
            {viewConfig.viewMode === 'grid' && !compact && (
              <select
                aria-label="Grid columns"
                value={viewConfig.gridColumns}
                onChange={(e) =>
                  persistViewConfig({ ...viewConfig, gridColumns: Number(e.target.value) })
                }
                className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-slate-700 dark:text-slate-200"
              >
                <option value={3}>3 cols</option>
                <option value={4}>4 cols</option>
                <option value={5}>5 cols</option>
              </select>
            )}
          </div>
        </div>

        {/* Active Mode Informational Line */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>
            {searchResults !== null
              ? `Search results: ${searchResults.length} match(es)${
                  categoryFilter ? ` in ${categoryFilter}` : ''
                }`
              : viewConfig.orderingMode === 'manual'
              ? 'Manual Order active · Drag handles or use arrow buttons to arrange files and folders freely without renaming.'
              : viewConfig.orderingMode === 'auto'
              ? `Sorted by ${viewConfig.autoSortField} (${viewConfig.autoSortDirection}) · Saved manual order is preserved.`
              : 'Custom Groups active · Organize items into named sections while keeping manual positions inside each group.'}
          </span>
          <span className="tabular-nums">{displayedItems.length} items</span>
        </div>
      </div>

      {/* Multi-selection Action Bar */}
      {selectedIds.size > 0 && (
        <div className="px-4 py-2.5 bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200/80 dark:border-blue-900 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-medium text-blue-900 dark:text-blue-200">
            <CheckSquare className="w-4 h-4" />
            <span className="tabular-nums">{selectedIds.size} selected</span>
            <button
              type="button"
              onClick={handleSelectAll}
              className="underline hover:text-blue-700 dark:hover:text-blue-100 ml-1"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={handleInvertSelection}
              className="underline hover:text-blue-700 dark:hover:text-blue-100"
            >
              Invert
            </button>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                onSetClipboard({
                  action: 'copy',
                  sourceProviderId: providerId,
                  sourceAccountId: accountId,
                  paths: selectedItems.map((i) => i.path),
                });
                onNotify(`Copied ${selectedItems.length} item(s) to clipboard`, 'info');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy
            </button>
            <button
              type="button"
              onClick={() => {
                onSetClipboard({
                  action: 'move',
                  sourceProviderId: providerId,
                  sourceAccountId: accountId,
                  paths: selectedItems.map((i) => i.path),
                });
                onNotify(`Cut ${selectedItems.length} item(s) to clipboard`, 'info');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100"
            >
              <Scissors className="w-3.5 h-3.5" />
              Cut
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenCompressModal(
                  providerId,
                  accountId,
                  currentPath,
                  selectedItems.map((i) => i.path)
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100"
            >
              <Archive className="w-3.5 h-3.5" />
              Compress
            </button>
            {selectedFilesOnly.length === 2 && (
              <button
                type="button"
                onClick={() => onCompareFiles(selectedFilesOnly[0], selectedFilesOnly[1])}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
              >
                <GitCompare className="w-3.5 h-3.5" />
                Compare
              </button>
            )}
            <button
              type="button"
              onClick={() => setDeleteConfirmPaths(selectedItems.map((i) => i.path))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              aria-label="Clear selection"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Native Android MediaStore Permission Status Banner */}
      {mediaStoreMeta && mediaStoreMeta.permissionState !== 'granted' && (
        <div className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/35 border-b border-amber-200 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-amber-900 dark:text-amber-200">
            {mediaStoreMeta.permissionState === 'denied'
              ? mediaStoreMeta.error ||
                `Android MediaStore permission for ${mediaStoreMeta.category} is denied.`
              : `Scoped Android MediaStore access is partial for ${mediaStoreMeta.category} (showing permitted items only).`}
          </span>
          <button
            type="button"
            onClick={() => {
              const launched = requestNativeMediaPermissions(mediaStoreMeta.category);
              if (!launched) {
                onNotify('Unable to open Android media permission dialog.', 'error');
              }
            }}
            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
          >
            {mediaStoreMeta.permissionState === 'denied' ? 'Grant Permission' : 'Manage Access'}
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-3" data-testid={`${paneId}-file-list`}>
        {loading ? (
          <div className="space-y-2 p-2 animate-pulse">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
            ))}
          </div>
        ) : error ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-rose-600 dark:text-rose-400">{error}</p>
            <button
              type="button"
              onClick={loadDirectory}
              className="mt-3 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
            >
              Retry
            </button>
          </div>
        ) : displayedItems.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {searchResults !== null ? 'No matching files found.' : 'This folder is empty.'}
            </p>
            {searchResults === null && (
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreateDialog('folder')}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  Create Folder
                </button>
                <button
                  type="button"
                  onClick={() => setCreateDialog('file')}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                >
                  Create File
                </button>
              </div>
            )}
          </div>
        ) : groupedItems ? (
          <div className="space-y-5">
            {groupedItems.map((section) => (
              <div key={section.group?.id ?? 'ungrouped'}>
                <div className="flex items-center justify-between px-2 py-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-sm"
                      style={{ backgroundColor: section.group?.color || '#64748b' }}
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {section.group ? section.group.name : 'Ungrouped'}
                    </span>
                    <span className="text-xs text-slate-400 tabular-nums">
                      ({section.items.length})
                    </span>
                  </div>
                  {section.group && (
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={async () => {
                        if (mutating) return;
                        setMutating(true);
                        try {
                          await api.deleteCustomGroup(section.group!.id);
                          await loadDirectory();
                        } catch (err) {
                          onNotify((err as Error).message || 'Failed to remove group', 'error');
                        } finally {
                          setMutating(false);
                        }
                      }}
                      className="text-xs text-rose-500 hover:underline disabled:opacity-45"
                    >
                      Remove group
                    </button>
                  )}
                </div>
                {section.items.length === 0 ? (
                  <p className="text-xs text-slate-400 px-3 py-2">
                    Use an item&apos;s menu to assign files or folders to this group.
                  </p>
                ) : viewConfig.viewMode === 'grid' ? (
                  <div className={`grid ${gridColsClass} gap-3`}>
                    {section.items.map((item, idx) =>
                      renderGridCard(item, idx, section.items.length)
                    )}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {section.items.map((item, idx) =>
                      renderItemRow(item, idx, section.items.length)
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : viewConfig.viewMode === 'grid' ? (
          <div className={`grid ${gridColsClass} gap-3`}>
            {displayedItems.map((item, idx) => renderGridCard(item, idx, displayedItems.length))}
          </div>
        ) : (
          <div className="space-y-0.5">
            {displayedItems.map((item, idx) => renderItemRow(item, idx, displayedItems.length))}
          </div>
        )}
        {mediaStoreMeta && mediaStoreMeta.hasMore && (
          <div className="pt-3 pb-2 flex justify-center">
            <button
              type="button"
              onClick={handleLoadMoreMediaStore}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Load more from MediaStore ({displayedItems.length} of {mediaStoreMeta.totalCount})
            </button>
          </div>
        )}
      </div>

      {/* Create Folder / File Dialog */}
      {createDialog && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {createDialog === 'folder' ? 'Create New Folder' : 'Create New File'}
            </h3>
            <div>
              <label
                htmlFor="create-item-name"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                {createDialog === 'folder' ? 'Folder name' : 'Filename (with extension)'}
              </label>
              <input
                id="create-item-name"
                type="text"
                autoFocus
                required
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder={createDialog === 'folder' ? 'e.g. Q4 Reports' : 'e.g. notes.md'}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateDialog(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mutating}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {mutating ? 'Creating...' : 'Create'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Dialog */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Rename &ldquo;{renameTarget.name}&rdquo;
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Renaming preserves this item&apos;s exact manual ordering position.
            </p>
            <input
              type="text"
              autoFocus
              required
              aria-label="New name"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mutating}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {mutating ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Custom Group Dialog */}
      {groupDialogOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateGroup}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              New Custom Group
            </h3>
            <input
              type="text"
              required
              autoFocus
              aria-label="Group name"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="e.g. Priority Deliverables"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            />
            <div className="flex items-center gap-2">
              {GROUP_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setNewGroupColor(col)}
                  aria-label={`Select color ${col}`}
                  className={`w-7 h-7 rounded-full border-2 ${
                    newGroupColor === col ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: col }}
                />
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setGroupDialogOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mutating}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {mutating ? 'Creating...' : 'Create Group'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* File Conflict Resolution Dialog */}
      {conflictPrompt && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              File Conflict Detected
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              &ldquo;{conflictPrompt.itemName}&rdquo; already exists in this folder. How would you
              like to proceed?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => executePaste(conflictPrompt.pendingClipboard, 'rename')}
                className="px-3 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
              >
                Keep Both (Rename)
              </button>
              <button
                type="button"
                onClick={() => executePaste(conflictPrompt.pendingClipboard, 'replace')}
                className="px-3 py-2 rounded-xl bg-amber-600 text-white text-sm font-medium hover:bg-amber-700"
              >
                Replace Existing
              </button>
              <button
                type="button"
                onClick={() => executePaste(conflictPrompt.pendingClipboard, 'skip')}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Skip Conflicting
              </button>
              <button
                type="button"
                onClick={() => setConflictPrompt(null)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-400"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteConfirmPaths && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Delete {deleteConfirmPaths.length} item(s)?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Items moved to the Recycle Bin can be restored later. Permanent deletion cannot be
              undone.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmPaths(null)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={() => handleDeleteConfirmed(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Move to Recycle Bin
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={() => handleDeleteConfirmed(true)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
