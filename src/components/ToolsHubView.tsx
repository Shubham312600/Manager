import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  Gem,
  Menu,
  Moon,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import type {
  NavSection,
  ToolCategoryId,
  ToolboxPreferences,
  UserPreferences,
} from '../types/fileManager';
import type { OverviewResponse } from '../lib/api';
import {
  evaluateToolAvailability,
  getMostUsedToolsFromPrefs,
  getRegistryCounts,
  groupToolsByCategory,
  normalizeToolboxPreferences,
  recordSearchQueryInPrefs,
  recordToolLaunchInPrefs,
  searchAndFilterTools,
  toggleToolFavoriteInPrefs,
  TOOL_CATEGORIES,
  TOOL_REGISTRY,
  type ToolAvailabilityState,
  type ToolDefinition,
} from '../lib/toolsRegistry';
import { isNativeAndroid } from '../lib/capacitorNative';
import { ToolIcon } from './tools/ToolIconResolver';
import { ToolsCustomizeModal } from './tools/ToolsCustomizeModal';
import { FileToolsWorkspace } from './tools/FileToolsWorkspace';
import { ApkToolsWorkspace } from './tools/ApkToolsWorkspace';
import { ArchiveProWorkspace } from './tools/ArchiveProWorkspace';
import { MediaToolsWorkspace } from './tools/MediaToolsWorkspace';
import { NetworkToolsWorkspace } from './tools/NetworkToolsWorkspace';
import { SecurityToolsWorkspace } from './tools/SecurityToolsWorkspace';
import { CodeToolsWorkspace } from './tools/CodeToolsWorkspace';
import { StorageToolsWorkspace } from './tools/StorageToolsWorkspace';
import { PdfStudioWorkspace } from './tools/PdfStudioWorkspace';

interface ToolsHubViewProps {
  overview: OverviewResponse | null;
  preferences?: UserPreferences;
  theme?: 'light' | 'dark' | 'system';
  onToggleTheme?: () => void;
  onOpenDrawer?: () => void;
  onUpdatePreferences?: (patch: Partial<UserPreferences>) => void;
  onNavigate: (section: NavSection) => void;
  onOpenGlobalSearch: () => void;
  onNotify?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onStorageChanged?: () => void;
}

export function ToolsHubView({
  overview,
  preferences,
  theme = 'light',
  onToggleTheme,
  onOpenDrawer,
  onUpdatePreferences,
  onNavigate,
  onOpenGlobalSearch,
  onNotify,
  onStorageChanged,
}: ToolsHubViewProps) {
  const notify = onNotify || (() => {});
  const refreshStorage = onStorageChanged || (() => {});
  const nativeAndroid = isNativeAndroid();

  const toolboxPrefs = useMemo(
    () => normalizeToolboxPreferences(preferences?.toolboxPreferences),
    [preferences?.toolboxPreferences]
  );

  const saveToolboxPrefs = (next: ToolboxPreferences) => {
    onUpdatePreferences?.({ toolboxPreferences: next });
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<ToolCategoryId | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ToolAvailabilityState>('all');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<ToolCategoryId | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [activeTool, setActiveTool] = useState<ToolDefinition | null>(null);

  const categoryRefs = useRef<Partial<Record<ToolCategoryId, HTMLElement | null>>>({});

  useEffect(() => {
    if (!activeTool) return;
    window.scrollTo({ top: 0, behavior: 'auto' });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      setActiveTool(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool]);

  const runtimeEnv = useMemo(
    () => ({ isNativeAndroid: nativeAndroid, hasBackendConnection: Boolean(overview) }),
    [nativeAndroid, overview]
  );

  const registryCounts = useMemo(() => getRegistryCounts(), []);

  const filteredTools = useMemo(
    () =>
      searchAndFilterTools({
        query: searchQuery,
        category: selectedCategoryFilter,
        statusFilter,
        onlyAvailable,
        onlyFavorites,
        prefs: toolboxPrefs,
        env: runtimeEnv,
      }),
    [searchQuery, selectedCategoryFilter, statusFilter, onlyAvailable, onlyFavorites, toolboxPrefs, runtimeEnv]
  );

  const groupedByCategory = useMemo(
    () => groupToolsByCategory(filteredTools, toolboxPrefs.categoryOrder),
    [filteredTools, toolboxPrefs.categoryOrder]
  );

  const isFiltering =
    searchQuery.trim().length > 0 ||
    selectedCategoryFilter !== 'all' ||
    statusFilter !== 'all' ||
    onlyAvailable ||
    onlyFavorites;

  const recentTools = useMemo(() => {
    return toolboxPrefs.recentUsage
      .map((entry) => ({
        entry,
        tool: TOOL_REGISTRY.find((t) => t.id === entry.toolId),
      }))
      .filter((x): x is { entry: (typeof toolboxPrefs.recentUsage)[number]; tool: ToolDefinition } =>
        Boolean(x.tool)
      )
      .slice(0, 8);
  }, [toolboxPrefs.recentUsage]);

  const favoriteTools = useMemo(() => {
    return toolboxPrefs.favorites
      .map((id) => TOOL_REGISTRY.find((t) => t.id === id))
      .filter((t): t is ToolDefinition => Boolean(t));
  }, [toolboxPrefs.favorites]);

  const mostUsedTools = useMemo(() => getMostUsedToolsFromPrefs(toolboxPrefs, 4), [toolboxPrefs]);

  const handleLaunchTool = (tool: ToolDefinition) => {
    const nextPrefs = recordToolLaunchInPrefs(toolboxPrefs, tool.id);
    saveToolboxPrefs(nextPrefs);

    if (tool.target.kind === 'navigate') {
      onNavigate(tool.target.section);
      return;
    }
    if (tool.target.kind === 'global_search') {
      onOpenGlobalSearch();
      return;
    }
    setActiveTool(tool);
  };

  const handleToggleFavorite = (e: React.MouseEvent, toolId: string) => {
    e.stopPropagation();
    const next = toggleToolFavoriteInPrefs(toolboxPrefs, toolId);
    saveToolboxPrefs(next);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setSearchQuery('');
    } else if (e.key === 'Enter' && searchQuery.trim()) {
      saveToolboxPrefs(recordSearchQueryInPrefs(toolboxPrefs, searchQuery));
    }
  };

  const scrollToCategory = (catId: ToolCategoryId) => {
    setExpandedCategory(null);
    if (isFiltering) {
      setSelectedCategoryFilter(catId);
      return;
    }
    const el = categoryRefs.current[catId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Active Tool Workspace Modal / View
  if (activeTool && activeTool.target.kind === 'workspace') {
    const { workspaceId, initialTab } = activeTool.target;
    const availability = evaluateToolAvailability(activeTool, runtimeEnv);
    const isFav = toolboxPrefs.favorites.includes(activeTool.id);
    const catMeta = TOOL_CATEGORIES[activeTool.category];

    return (
      <div className="min-h-screen bg-[#f4f7fc] dark:bg-[#070d1a] pb-24 lg:pb-10">
        {/* Workspace Hero Bar */}
        <div className="bg-gradient-to-r from-[#0e2262] via-[#1c40ad] to-[#5622b4] text-white px-4 lg:px-8 pt-safe pb-5 shadow-lg">
          <div className="max-w-5xl mx-auto pt-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setActiveTool(null)}
                aria-label="Back to Tools & Utilities"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 transition-colors"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur-md flex items-center justify-center shrink-0">
                <ToolIcon name={activeTool.iconName} className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-blue-100/90 truncate">
                  {catMeta.name} · {availability.label}
                </div>
                <h1 className="text-base sm:text-lg font-bold truncate">{activeTool.name}</h1>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => handleToggleFavorite(e, activeTool.id)}
              aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25"
            >
              <Star className={`w-5 h-5 ${isFav ? 'text-amber-300' : 'text-white'}`} fill={isFav ? 'currentColor' : 'none'} />
            </button>
          </div>
          <p className="max-w-5xl mx-auto mt-2 text-xs text-blue-100/90">
            {activeTool.fullDescription}
          </p>
        </div>

        <div className="max-w-5xl mx-auto px-4 lg:px-8 py-5">
          <div className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 shadow-sm p-4 sm:p-6">
            {[
              'batch_renamer',
              'folder_sync',
              'file_permissions',
              'checksum_generator',
              'file_splitter',
              'file_metadata',
              'file_type_detector',
              'folder_size',
              'content_search',
              'batch_organizer',
              'file_version_history',
            ].includes(workspaceId) && (
              <FileToolsWorkspace
                workspaceId={workspaceId}
                onNotify={notify}
                onStorageChanged={refreshStorage}
              />
            )}

            {workspaceId === 'pdf_studio' && (
              <PdfStudioWorkspace
                initialTab={initialTab}
                onNotify={notify}
                onStorageChanged={refreshStorage}
              />
            )}

            {(workspaceId === 'apk_suite' || workspaceId === 'installed_apps') && (
              <ApkToolsWorkspace
                workspaceId={workspaceId}
                initialTab={initialTab}
                onNotify={notify}
              />
            )}

            {workspaceId === 'archive_pro' && (
              <ArchiveProWorkspace
                initialTab={initialTab}
                onNotify={notify}
                onStorageChanged={refreshStorage}
              />
            )}

            {workspaceId === 'media_suite' && (
              <MediaToolsWorkspace initialTab={initialTab} onNotify={notify} />
            )}

            {workspaceId === 'network_suite' && (
              <NetworkToolsWorkspace
                initialTab={initialTab}
                onNavigate={onNavigate}
                onNotify={notify}
              />
            )}

            {workspaceId === 'security_suite' && (
              <SecurityToolsWorkspace
                initialTab={initialTab}
                onNotify={notify}
                onStorageChanged={refreshStorage}
              />
            )}

            {workspaceId === 'code_suite' && (
              <CodeToolsWorkspace initialTab={initialTab} onNotify={notify} />
            )}

            {workspaceId === 'storage_suite' && (
              <StorageToolsWorkspace
                initialTab={initialTab}
                onNotify={notify}
                onStorageChanged={refreshStorage}
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  // Category Drill-Down ("View All") Modal / Screen
  const renderToolTile = (tool: ToolDefinition) => {
    const availability = evaluateToolAvailability(tool, runtimeEnv);
    const isFav = toolboxPrefs.favorites.includes(tool.id);

    return (
      <div
        key={tool.id}
        className="group relative rounded-2xl bg-slate-50/90 dark:bg-[#111c33] hover:bg-white dark:hover:bg-[#162442] border border-slate-200/70 dark:border-slate-800/90 hover:border-blue-300 dark:hover:border-blue-500/50 transition-all hover:shadow-md select-none"
      >
        <button
          type="button"
          onClick={() => handleLaunchTool(tool)}
          className="w-full h-full flex flex-col items-center text-center p-3 sm:p-3.5 rounded-2xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center mb-2 shadow-xs ${TOOL_CATEGORIES[tool.category].shortcutTileBg} ${tool.iconTint} group-hover:scale-105 transition-transform`}
          >
            <ToolIcon name={tool.iconName} className="w-5 h-5" />
          </div>
          <div className="text-[12px] sm:text-[13px] font-bold text-slate-900 dark:text-white leading-tight line-clamp-1">
            {tool.name}
          </div>
          <div className="text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug line-clamp-2">
            {tool.shortDescription}
          </div>
        </button>

        <button
          type="button"
          onClick={(e) => handleToggleFavorite(e, tool.id)}
          aria-label={isFav ? `Unpin ${tool.name}` : `Pin ${tool.name} to favorites`}
          className={`absolute top-2 right-2 z-10 p-1 rounded-lg transition-opacity cursor-pointer ${
            isFav
              ? 'opacity-100 text-amber-500'
              : 'opacity-0 group-hover:opacity-100 focus:opacity-100 text-slate-400 hover:text-amber-500'
          }`}
        >
          <Star className="w-3.5 h-3.5" fill={isFav ? 'currentColor' : 'none'} />
        </button>

        {availability.state !== 'implemented' && (
          <span
            title={availability.reason}
            className={`pointer-events-none absolute top-2 left-2 px-1.5 py-0.5 rounded-md text-[9px] font-bold ${
              availability.state === 'device_test_required'
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                : availability.state === 'partially_supported'
                  ? 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                  : availability.state === 'permission_required'
                    ? 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300'
                    : availability.state === 'credentials_required'
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
            }`}
          >
            {availability.state === 'device_test_required'
              ? 'Device'
              : availability.state === 'partially_supported'
                ? 'Partial'
                : availability.state === 'permission_required'
                  ? 'Perm'
                  : availability.state === 'credentials_required'
                    ? 'Creds'
                    : availability.state === 'unsupported'
                      ? 'N/A'
                      : 'Offline'}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#f2f5fb] dark:bg-[#070d1a] pb-24 lg:pb-10">
      {/* Premium Material Blue-to-Violet Hero Banner (matching reference UI) */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#0a1d56] via-[#1b3ca8] to-[#5d23ba] text-white pt-safe pb-14 px-4 lg:px-8">
        {/* Ambient luminous glows */}
        <div className="pointer-events-none absolute -top-20 -right-16 w-72 h-72 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/4 w-80 h-64 rounded-full bg-fuchsia-500/20 blur-3xl" />

        <div className="relative max-w-6xl mx-auto pt-2.5 space-y-4">
          {/* Top App Bar (full mobile header matching reference; streamlined actions on desktop) */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 lg:hidden">
              {onOpenDrawer && (
                <button
                  type="button"
                  onClick={onOpenDrawer}
                  aria-label="Open navigation menu"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  <Menu className="w-5 h-5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('home')}
                className="flex items-center gap-2.5 min-w-0 text-left"
              >
                <img
                  src="/zmanager-icon-192.png"
                  alt=""
                  className="w-9 h-9 rounded-xl object-cover shadow-md ring-1 ring-white/30 shrink-0"
                />
                <div className="min-w-0 leading-tight">
                  <div className="font-display font-bold text-base text-white truncate">
                    Manager
                  </div>
                  <div className="text-[11px] text-blue-100/85 truncate">
                    File Manager · Organize · Access
                  </div>
                </div>
              </button>
            </div>

            <div className="hidden lg:flex items-center gap-2 text-xs font-medium text-blue-100/85">
              <span>Manager Toolbox</span>
              <span className="opacity-50">·</span>
              <span>File Manager · Organize · Access</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onOpenGlobalSearch}
                aria-label="Search files"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white"
              >
                <Search className="w-5 h-5" />
              </button>
              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label="Toggle theme"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  {theme === 'dark' ||
                  (theme === 'system' &&
                    typeof window !== 'undefined' &&
                    window.matchMedia('(prefers-color-scheme: dark)').matches) ? (
                    <Sun className="w-5 h-5" />
                  ) : (
                    <Moon className="w-5 h-5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                aria-label="Customize toolbox"
                className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold text-white"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span className="hidden sm:inline">Customize</span>
              </button>
            </div>
          </div>

          {/* Hero Title + Dynamic Tool Count Pill */}
          <div className="flex items-center justify-between gap-2.5 pt-1">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-gradient-to-br from-sky-400/35 to-indigo-500/40 ring-2 ring-sky-300/45 shadow-lg shadow-blue-950/40 flex items-center justify-center shrink-0">
                <Wrench className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-2xl font-display font-extrabold tracking-tight text-white leading-tight">
                  Tools & Utilities
                </h1>
                <p className="text-[11px] sm:text-sm text-blue-100/90 leading-snug">
                  Your complete file management toolbox
                </p>
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-white/15 border border-white/25 backdrop-blur-md text-[11px] sm:text-xs font-bold text-white shrink-0 shadow-sm">
              <Gem className="w-3.5 h-3.5 text-amber-300" />
              <span>{registryCounts.total} Tools</span>
            </div>
          </div>

          {/* Prominent Global Tool Search Bar */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-2 rounded-2xl bg-white dark:bg-[#0f172a] text-slate-900 dark:text-white shadow-xl shadow-blue-950/25 px-3.5 py-2.5 border border-white/50 dark:border-slate-700/80">
              <Search className="w-4 h-4 text-blue-600 dark:text-sky-400 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search tools... (e.g. compress, encrypt, APK, SHA256, JSON)"
                aria-label="Search tools"
                className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setFilterOpen((f) => !f)}
                aria-label="Toggle search filters"
                className={`p-1.5 rounded-xl transition-colors ${
                  filterOpen ||
                  onlyAvailable ||
                  onlyFavorites ||
                  selectedCategoryFilter !== 'all' ||
                  statusFilter !== 'all'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            </div>

            {filterOpen && (
              <div className="rounded-2xl bg-white/95 dark:bg-[#0f172a]/95 text-slate-800 dark:text-slate-100 p-3 shadow-lg border border-white/40 dark:border-slate-700 flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setOnlyAvailable((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    onlyAvailable ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  Ready in This Runtime Only
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyFavorites((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    onlyFavorites ? 'bg-amber-500 text-white' : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  Favorites Only
                </button>
                <select
                  value={selectedCategoryFilter}
                  onChange={(e) => setSelectedCategoryFilter(e.target.value as ToolCategoryId | 'all')}
                  aria-label="Filter by category"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 font-medium"
                >
                  <option value="all">All Categories</option>
                  {toolboxPrefs.categoryOrder.map((cid) => (
                    <option key={cid} value={cid}>
                      {TOOL_CATEGORIES[cid].name}
                    </option>
                  ))}
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | ToolAvailabilityState)}
                  aria-label="Filter by availability status"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 font-medium"
                >
                  <option value="all">All Statuses</option>
                  <option value="implemented">Implemented</option>
                  <option value="device_test_required">Device Test Required</option>
                  <option value="partially_supported">Partially Supported</option>
                  <option value="permission_required">Permission Required</option>
                  <option value="credentials_required">Credentials Required</option>
                  <option value="unsupported">Unsupported</option>
                  <option value="unavailable">Unavailable</option>
                </select>
                {isFiltering && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategoryFilter('all');
                      setStatusFilter('all');
                      setOnlyAvailable(false);
                      setOnlyFavorites(false);
                    }}
                    className="ml-auto text-blue-600 dark:text-sky-400 font-semibold hover:underline"
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            )}

            {toolboxPrefs.recentSearches.length > 0 && !searchQuery && (
              <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                <span className="text-blue-200/80">Recent searches:</span>
                {toolboxPrefs.recentSearches.slice(0, 5).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setSearchQuery(q)}
                    className="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 -mt-9 relative z-10 space-y-5">
        {/* Horizontal Quick Category Shortcut Dock (matching reference screenshot) */}
        <div className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 shadow-lg shadow-slate-900/5 p-2.5 sm:p-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-none">
            {toolboxPrefs.categoryOrder.map((catId) => {
              const cat = TOOL_CATEGORIES[catId];
              const isSelected = selectedCategoryFilter === catId;
              return (
                <button
                  key={catId}
                  type="button"
                  onClick={() => scrollToCategory(catId)}
                  className={`flex flex-col items-center justify-center min-w-[68px] sm:min-w-[82px] flex-1 py-2.5 px-2 rounded-2xl transition-all ${
                    cat.shortcutTileBg
                  } ${
                    isSelected
                      ? 'ring-2 ring-blue-600 dark:ring-sky-400 scale-[1.02]'
                      : 'hover:brightness-95 dark:hover:brightness-110'
                  }`}
                >
                  <ToolIcon name={cat.iconName} className={`w-5 h-5 ${cat.shortcutIconColor}`} />
                  <span className="mt-1 text-[11px] font-bold text-slate-800 dark:text-slate-100">
                    {cat.shortName}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Search Results Summary Banner */}
        {isFiltering && (
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Showing {filteredTools.length} matching tool(s)
              {searchQuery.trim() ? ` for "${searchQuery.trim()}"` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategoryFilter('all');
                setStatusFilter('all');
                setOnlyAvailable(false);
                setOnlyFavorites(false);
              }}
              className="text-blue-600 dark:text-sky-400 font-semibold hover:underline"
            >
              Clear Search & Filters
            </button>
          </div>
        )}

        {/* Favorite Tools Quick Strip (when not filtering) */}
        {!isFiltering && favoriteTools.length > 0 && (
          <section className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 shadow-xs p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <Star className="w-4 h-4" fill="currentColor" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Favorite Tools</h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Your pinned shortcuts · synced to preferences
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold text-slate-500">
                {favoriteTools.length} pinned
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {favoriteTools.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => handleLaunchTool(tool)}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-2xl bg-slate-50 dark:bg-[#111c33] hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <ToolIcon name={tool.iconName} className={`w-4 h-4 ${tool.iconTint}`} />
                  <span>{tool.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Grouped Category Sections */}
        {groupedByCategory.length === 0 ? (
          <div className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
            <div className="text-sm font-bold text-slate-800 dark:text-white">No matching tools found</div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Try another keyword like APK, SHA256, encrypt, JSON, batch, LAN, or EXIF.
            </p>
          </div>
        ) : (
          groupedByCategory.map(({ category, tools }) => {
            const isExpanded = expandedCategory === category.id || isFiltering;
            const visibleTools = isExpanded ? tools : tools.slice(0, category.id === 'files' ? 8 : 4);

            return (
              <section
                key={category.id}
                ref={(el) => {
                  categoryRefs.current[category.id] = el;
                }}
                className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 shadow-xs p-4 sm:p-5 space-y-3.5 scroll-mt-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${category.shortcutTileBg} ${category.shortcutIconColor}`}
                    >
                      <ToolIcon name={category.iconName} className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                        {category.name}
                      </h2>
                      <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                        {category.subtitle}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedCategory((cur) => (cur === category.id ? null : category.id))
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 shrink-0 transition-colors"
                  >
                    <span>
                      {isExpanded && tools.length > (category.id === 'files' ? 8 : 4)
                        ? 'Show Less'
                        : `${tools.length} Tools`}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                  {visibleTools.map(renderToolTile)}
                </div>
              </section>
            );
          })
        )}

        {/* Recent Tools & Local Most-Used Discovery Strip (matching bottom of reference screenshot) */}
        {!isFiltering && (
          <section className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 shadow-xs p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-violet-100 dark:bg-violet-500/20 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Recent Tools</h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Quick access to your recently launched utilities
                  </p>
                </div>
              </div>
              {mostUsedTools.length > 0 && (
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                  <Sparkles className="w-3.5 h-3.5" /> Most used: {mostUsedTools[0].tool.name} ({mostUsedTools[0].launchCount}×)
                </span>
              )}
            </div>

            {recentTools.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
                Launch any tool above to build your real local Recent Tools & Most Used history.
              </div>
            ) : (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {recentTools.map(({ tool, entry }) => (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => handleLaunchTool(tool)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-slate-50 dark:bg-[#111c33] hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <ToolIcon name={tool.iconName} className={`w-4 h-4 ${tool.iconTint}`} />
                    <span>{tool.name}</span>
                    <span className="text-[10px] text-slate-400">{entry.launchCount}×</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Toolbox Customization Modal */}
      <ToolsCustomizeModal
        open={customizeOpen}
        prefs={toolboxPrefs}
        onClose={() => setCustomizeOpen(false)}
        onSave={saveToolboxPrefs}
      />
    </div>
  );
}
