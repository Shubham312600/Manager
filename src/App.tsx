import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  Bookmark,
  Clock,
  Cloud,
  Columns2,
  CopyCheck,
  Folder,
  GitCompare,
  Hammer,
  HardDrive,
  Home,
  LogOut,
  Mail,
  Menu,
  Moon,
  PieChart,
  MemoryStick,
  Radio,
  Search,
  Settings,
  Square,
  Star,
  Sun,
  Trash2,
  Usb,
  Wrench,
} from 'lucide-react';
import { useFirebase } from './context/FirebaseContext';
import {
  api,
  getBackendConnectionState,
  subscribeBackendConnection,
  type BackendConnectionState,
  type OverviewResponse,
} from './lib/api';
import {
  getNativeSafTrees,
  isNativeAndroid,
  isNativeAppAvailable,
  onNativeResume,
  onNativeSafTreeGranted,
  onNativeStorageVolumesChanged,
  registerAndroidBackButton,
  syncNativeStatusBar,
  type NativeSafTree,
} from './lib/capacitorNative';
import {
  openItemWithExternalApp,
  openItemWithSpecificNativeApp,
  resolveFileMediaSource,
} from './lib/fileMediaLoader';
import {
  AVAILABLE_HANDLERS,
  buildFileTypeKey,
  normalizeExtension,
  parseNativeAndroidHandlerId,
  resolveEffectiveMimeType,
  resolveOpenAction,
} from './lib/appAssociationEngine';
import type {
  AppAssociationMode,
  AppAssociationRecord,
  HandlerApp,
  LanShareStatus,
  NavSection,
  StorageItem,
  StorageProviderId,
  UserPreferences,
} from './types/fileManager';
import {
  invalidateNativeStorageCache,
  storagePermissionManager,
} from './lib/standaloneStorage';
import { LAN_SHARE_STATUS_EVENT } from './components/tools/NetworkToolsWorkspace';
import { emitStorageMutation } from './lib/part5OperationLifecycle';
import { HomeView } from './components/HomeView';
import { FileBrowserPane, type ClipboardState } from './components/FileBrowserPane';
import { BuiltInViewersModal, type ViewerKind } from './components/BuiltInViewersModal';
import { ArchiveExplorerModal, CompressArchiveModal } from './components/ArchiveTools';
import {
  BookmarksView,
  DuplicateFinderView,
  FavoritesView,
  FileCompareView,
  RecentFilesView,
  RecycleBinView,
  StorageAnalyzerView,
} from './components/AdvancedToolsViews';
import { OperationsCenterView } from './components/OperationsCenterView';
import { RemovableStorageView } from './components/RemovableStorageView';
import { OpenWithModal } from './components/OpenWithModal';
import { PropertiesModal } from './components/PropertiesModal';
import { CloudStorageView } from './components/CloudStorageView';
import { GoogleDriveView } from './components/GoogleDriveView';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { SettingsView } from './components/SettingsView';
import { ToolsHubView } from './components/ToolsHubView';
import { ArchivesView } from './components/ArchivesView';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { SlideDrawer } from './components/SlideDrawer';
import { DualPaneMTView } from './components/DualPaneMTView';
import { EmailAuthModal } from './components/EmailAuthModal';
import { AppBuilderView } from './components/AppBuilderView';
import {
  BackendConnectionCard,
  BackendDisconnectedBanner,
} from './components/BackendConnectionError';

const DEFAULT_PREFS: UserPreferences = {
  theme: 'dark',
  showHiddenFiles: false,
  defaultOrderingMode: 'manual',
  defaultViewMode: 'list',
  gridColumns: 4,
  recycleBinRetentionDays: 30,
  rootModeEnabled: false,
  confirmBeforeDelete: true,
  maxOfflineCacheMb: 512,
};

interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export const App: React.FC = () => {
  const {
    user: firebaseUser,
    authProvider,
    hasDriveToken,
    isLoggingIn,
    signInWithGoogle,
    signOutUser,
  } = useFirebase();
  const [section, setSection] = useState<NavSection>('home');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [emailAuthModalOpen, setEmailAuthModalOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [driveTarget, setDriveTarget] = useState<{ folderId?: string; folderName?: string }>({});

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [backendConnection, setBackendConnection] = useState<BackendConnectionState>(() =>
    getBackendConnectionState()
  );
  const [retryingConnection, setRetryingConnection] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFS);
  const [associations, setAssociations] = useState<AppAssociationRecord[]>([]);

  // Active browser target state
  const [browserTarget, setBrowserTarget] = useState<{
    providerId: StorageProviderId;
    accountId: string | null;
    label: string;
    path: string;
    categoryFilter: string;
  }>({
    providerId: 'local_internal',
    accountId: null,
    label: 'Internal Storage',
    path: '',
    categoryFilter: '',
  });

  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [browserRefreshTick, setBrowserRefreshTick] = useState(0);

  // Modals & viewers state
  const [activeViewer, setActiveViewer] = useState<{ item: StorageItem; kind: ViewerKind } | null>(
    null
  );
  const [activeArchiveItem, setActiveArchiveItem] = useState<StorageItem | null>(null);
  const [compressPayload, setCompressPayload] = useState<{
    providerId: StorageProviderId;
    accountId: string | null;
    destDir: string;
    sourcePaths: string[];
  } | null>(null);
  const [openWithTarget, setOpenWithTarget] = useState<{
    item: StorageItem;
    staleReason?: string;
  } | null>(null);
  const [propertiesItem, setPropertiesItem] = useState<StorageItem | null>(null);
  const [comparePaths, setComparePaths] = useState<{ left: string; right: string }>({
    left: '',
    right: '',
  });
  const [safTrees, setSafTrees] = useState<NativeSafTree[]>(() => getNativeSafTrees());
  const [activeLanShare, setActiveLanShare] = useState<LanShareStatus | null>(null);
  const [stoppingLanShare, setStoppingLanShare] = useState(false);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const viewerCloseGuardRef = useRef<(() => boolean) | null>(null);
  const toastTimersRef = useRef<Map<number, number>>(new Map());

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => {
      const dropped = prev.filter((t) => t.message === message);
      for (const old of dropped) {
        const oldTimer = toastTimersRef.current.get(old.id);
        if (oldTimer !== undefined) {
          window.clearTimeout(oldTimer);
          toastTimersRef.current.delete(old.id);
        }
      }
      const filtered = prev.filter((t) => t.message !== message);
      return [...filtered.slice(-2), { id, message, tone }];
    });
    const timerId = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
    toastTimersRef.current.set(id, timerId);
  }, []);

  const refreshOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const [ov, assocRes] = await Promise.all([api.getOverview(), api.getAppAssociations()]);
      if (ov && Array.isArray(ov.locations) && ov.analysis) {
        setOverview(ov);
      }
      setPreferences((prev) => ({
        ...DEFAULT_PREFS,
        ...(prev || DEFAULT_PREFS),
        ...(ov?.preferences || {}),
      }));
      setAssociations(Array.isArray(assocRes?.associations) ? assocRes.associations : []);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setOverviewLoading(false);
    }
  }, [notify]);

  const refreshAssociations = useCallback(async () => {
    const res = await api.getAppAssociations();
    setAssociations(Array.isArray(res?.associations) ? res.associations : []);
  }, []);

  useEffect(() => {
    return subscribeBackendConnection(setBackendConnection);
  }, []);

  const handleRetryBackendConnection = useCallback(async () => {
    setRetryingConnection(true);
    try {
      await api.checkHealth();
      await refreshOverview();
      setBrowserRefreshTick((t) => t + 1);
      notify('Connected to local backend server', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reach backend server', 'error');
    } finally {
      setRetryingConnection(false);
    }
  }, [notify, refreshOverview]);

  useEffect(() => {
    refreshOverview();
  }, [refreshOverview]);

  // Poll/sync active LAN HTTP Share status so a persistent banner with Stop Sharing stays visible everywhere
  useEffect(() => {
    let cancelled = false;
    const syncLan = async () => {
      try {
        const res = await api.toolsLanShareStatus();
        if (!cancelled) {
          setActiveLanShare(res.status);
        }
      } catch {
        // ignore if unreachable
      }
    };
    void syncLan();
    const onLanEvent = (ev: Event) => {
      const custom = ev as CustomEvent<LanShareStatus>;
      if (custom.detail && typeof custom.detail.active === 'boolean') {
        setActiveLanShare(custom.detail);
      }
    };
    window.addEventListener(LAN_SHARE_STATUS_EVENT, onLanEvent);
    return () => {
      cancelled = true;
      window.removeEventListener(LAN_SHARE_STATUS_EVENT, onLanEvent);
    };
  }, []);

  const handleStopActiveLanShare = useCallback(async () => {
    setStoppingLanShare(true);
    try {
      const res = await api.toolsLanShareStop();
      setActiveLanShare(res.status);
      window.dispatchEvent(new CustomEvent(LAN_SHARE_STATUS_EVENT, { detail: res.status }));
      notify('LAN share server stopped and access token revoked.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to stop LAN share.', 'error');
    } finally {
      setStoppingLanShare(false);
    }
  }, [notify]);

  // Refresh real Android storage stats, invalidate cached handles & detect revocations when returning from system settings
  useEffect(() => {
    const offResume = onNativeResume(() => {
      invalidateNativeStorageCache();
      void storagePermissionManager.refresh('resume').then((snap) => {
        setSafTrees(snap.safTrees);
        if (snap.recoveryMessage && (snap.permissionState === 'revoked' || snap.revokedSafUris.length > 0)) {
          notify(snap.recoveryMessage, 'error');
        }
      });
      void refreshOverview();
      setBrowserRefreshTick((t) => t + 1);
    });
    const offSaf = onNativeSafTreeGranted(() => {
      invalidateNativeStorageCache();
      void storagePermissionManager.refresh('saf_grant').then((snap) => {
        setSafTrees(snap.safTrees);
      });
      notify('Folder access granted via Android Storage Access Framework', 'success');
      void refreshOverview();
    });
    const offVolumes = onNativeStorageVolumesChanged((action) => {
      invalidateNativeStorageCache();
      void storagePermissionManager.refresh('volume_disconnect').then((snap) => {
        setSafTrees(snap.safTrees);
      });
      if (action.includes('REMOVED') || action.includes('UNMOUNTED') || action.includes('EJECT')) {
        notify('Removable storage disconnected. Active SAF handles refreshed safely.', 'info');
      }
      void refreshOverview();
    });
    return () => {
      offResume();
      offSaf();
      offVolumes();
    };
  }, [notify, refreshOverview]);

  // Apply light/dark class on <html>, listen to OS theme changes in system mode, and sync native Android StatusBar
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const isDark =
        preferences.theme === 'dark' || (preferences.theme === 'system' && Boolean(mq?.matches));
      document.documentElement.classList.toggle('dark', isDark);
      void syncNativeStatusBar(isDark);
    };
    applyTheme();
    if (preferences.theme === 'system' && mq) {
      mq.addEventListener?.('change', applyTheme);
      return () => mq.removeEventListener?.('change', applyTheme);
    }
    return undefined;
  }, [preferences.theme]);

  // Handle native Android hardware Back button
  useEffect(() => {
    return registerAndroidBackButton(() => {
      if (activeViewer) {
        if (viewerCloseGuardRef.current && !viewerCloseGuardRef.current()) {
          return true;
        }
        setActiveViewer(null);
        return true;
      }
      if (activeArchiveItem) {
        setActiveArchiveItem(null);
        return true;
      }
      if (compressPayload) {
        setCompressPayload(null);
        return true;
      }
      if (openWithTarget) {
        setOpenWithTarget(null);
        return true;
      }
      if (propertiesItem) {
        setPropertiesItem(null);
        return true;
      }
      if (emailAuthModalOpen) {
        setEmailAuthModalOpen(false);
        return true;
      }
      if (globalSearchOpen) {
        setGlobalSearchOpen(false);
        return true;
      }
      if (mobileDrawerOpen) {
        setMobileDrawerOpen(false);
        return true;
      }
      if (section !== 'home') {
        setSection('home');
        return true;
      }
      return false;
    });
  }, [
    activeViewer,
    activeArchiveItem,
    compressPayload,
    openWithTarget,
    propertiesItem,
    emailAuthModalOpen,
    globalSearchOpen,
    mobileDrawerOpen,
    section,
  ]);

  const handleUpdatePreferences = async (patch: Partial<UserPreferences>) => {
    try {
      const res = await api.updatePreferences(patch);
      setPreferences((prev) => ({
        ...DEFAULT_PREFS,
        ...(prev || DEFAULT_PREFS),
        ...(res?.preferences || patch),
      }));
      notify('Preferences saved', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save preferences', 'error');
    }
  };

  /* ==================== Centralized File-Opening Coordinator (Spec §46.7) ==================== */

  const launchHandlerForItem = useCallback(
    (item: StorageItem, handler: HandlerApp) => {
      const nativeSpec = parseNativeAndroidHandlerId(handler.id);
      if (nativeSpec || handler.category === 'android_app') {
        const pkg = handler.packageName || nativeSpec?.packageName || '';
        const act = handler.activityName || nativeSpec?.activityName || '';
        void openItemWithSpecificNativeApp(item, pkg, act, false).then((res) => {
          if (res.ok) {
            notify(res.message, 'info');
          } else if (res.errorCode === 'APP_UNAVAILABLE') {
            setOpenWithTarget({
              item,
              staleReason: `Saved Android app "${handler.label || pkg}" is no longer installed or enabled. Choose another handler.`,
            });
          } else {
            notify(res.message, 'error');
          }
        });
        return;
      }

      switch (handler.id) {
        case 'builtin_text_editor':
          setActiveViewer({ item, kind: 'editor' });
          break;
        case 'builtin_document_editor':
          setActiveViewer({ item, kind: 'document' });
          break;
        case 'builtin_spreadsheet_editor':
          setActiveViewer({ item, kind: 'spreadsheet' });
          break;
        case 'builtin_presentation_editor':
          setActiveViewer({ item, kind: 'presentation' });
          break;
        case 'builtin_image_viewer':
          setActiveViewer({ item, kind: 'image' });
          break;
        case 'builtin_pdf_viewer':
          setActiveViewer({ item, kind: 'pdf' });
          break;
        case 'builtin_video_player':
          setActiveViewer({ item, kind: 'video' });
          break;
        case 'builtin_universal_studio':
          setActiveViewer({ item, kind: 'universal' });
          break;
        case 'builtin_archive_browser':
          setActiveArchiveItem(item);
          break;
        case 'browser_inline_tab': {
          void (async () => {
            try {
              const media = await resolveFileMediaSource(item);
              if (media.nativeUri) {
                const res = await openItemWithExternalApp(item);
                notify(res.message, res.ok ? 'info' : 'error');
                return;
              }
              const a = document.createElement('a');
              a.href = media.url;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              a.click();
              if (media.revokeOnCleanup) {
                window.setTimeout(() => URL.revokeObjectURL(media.url), 60_000);
              }
              notify(`Opened "${item.name}" in browser viewer`, 'info');
            } catch (err) {
              notify(err instanceof Error ? err.message : 'Unable to open file.', 'error');
            }
          })();
          break;
        }
        case 'system_download_handler': {
          void openItemWithExternalApp(item).then((res) => {
            notify(res.message, res.ok ? 'info' : 'error');
          });
          break;
        }
        default:
          setActiveViewer({ item, kind: 'other' });
      }
    },
    [notify]
  );

  const handleOpenFile = useCallback(
    (item: StorageItem) => {
      const normExt = normalizeExtension(item.extension || item.name);
      const effectiveMime = resolveEffectiveMimeType(normExt, item.mimeType);
      const dynamicHandlers: HandlerApp[] = [...AVAILABLE_HANDLERS];

      for (const assoc of associations) {
        const parsed = parseNativeAndroidHandlerId(assoc.handlerId);
        if (parsed && isNativeAndroid() && isNativeAppAvailable(parsed.packageName, parsed.activityName)) {
          dynamicHandlers.push({
            id: assoc.handlerId!,
            label: assoc.handlerLabel || parsed.packageName,
            description: `Installed Android app (${parsed.packageName})`,
            category: 'android_app',
            supportedExtensions: [assoc.extension || '*'],
            supportedMimePrefixes: [assoc.mimeType || '*'],
            isBuiltIn: false,
            isAvailable: true,
            packageName: parsed.packageName,
            activityName: parsed.activityName,
          });
        }
      }

      const resolution = resolveOpenAction(
        item.extension || item.name,
        effectiveMime,
        associations,
        dynamicHandlers
      );

      if (
        (resolution.action === 'open_built_in' || resolution.action === 'open_handler') &&
        resolution.handler
      ) {
        launchHandlerForItem(item, resolution.handler);
        return;
      }

      if (resolution.action === 'stale_handler') {
        setOpenWithTarget({ item, staleReason: resolution.reason });
        return;
      }

      if (resolution.action === 'show_chooser') {
        setOpenWithTarget({ item });
        return;
      }

      notify(resolution.reason || 'No compatible handler available.', 'error');
    },
    [associations, launchHandlerForItem, notify]
  );

  const handleExecuteOpenWith = async (handler: HandlerApp, persistMode?: AppAssociationMode) => {
    if (!openWithTarget) return;
    const item = openWithTarget.item;
    if (persistMode) {
      const normExt = normalizeExtension(item.extension || item.name);
      const effectiveMime = resolveEffectiveMimeType(normExt, item.mimeType);
      const key = buildFileTypeKey(normExt, effectiveMime);
      try {
        await api.saveAppAssociation({
          fileTypeKey: key,
          extension: normExt,
          mimeType: effectiveMime,
          handlerId: handler.id,
          handlerLabel: handler.label,
          mode: persistMode,
        });
        await refreshAssociations();
        notify(`Saved "${handler.label}" for .${normExt.toUpperCase()} files`, 'success');
      } catch (err) {
        notify((err as Error).message, 'error');
      }
    }
    setOpenWithTarget(null);
    launchHandlerForItem(item, handler);
  };

  const handleSaveAskEveryTime = async (
    fileTypeKey: string,
    extension: string,
    mimeType: string
  ) => {
    try {
      await api.saveAppAssociation({
        fileTypeKey,
        extension,
        mimeType,
        handlerId: null,
        handlerLabel: null,
        mode: 'ask_every_time',
      });
      await refreshAssociations();
      notify(`Set .${extension.toUpperCase()} to "Ask every time"`, 'info');
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  /* ==================== Navigation Helpers ==================== */

  const navigateTo = (nextSection: NavSection, path = '', category = '') => {
    setMobileDrawerOpen(false);
    if (nextSection === 'internal') {
      setBrowserTarget({
        providerId: 'local_internal',
        accountId: null,
        label: 'Internal Storage',
        path,
        categoryFilter: category,
      });
    }
    setSection(nextSection);
  };

  const openCloudAccountBrowser = (
    providerId: StorageProviderId,
    accountId: string,
    labelOrPath?: string
  ) => {
    const acct = overview?.cloudAccounts.find((a) => a.id === accountId);
    const derivedPath =
      labelOrPath && acct && labelOrPath !== acct.displayName
        ? labelOrPath.replace(/^\/+/, '')
        : '';
    setBrowserTarget({
      providerId,
      accountId,
      label: acct?.displayName || labelOrPath || 'Cloud Storage',
      path: derivedPath,
      categoryFilter: '',
    });
    setSection('internal');
    setMobileDrawerOpen(false);
  };

  const handleCompareFiles = (left: StorageItem, right: StorageItem) => {
    setComparePaths({ left: left.path, right: right.path });
    setSection('compare');
  };

  const navGroups: Array<{
    title: string;
    items: Array<{
      id: NavSection;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
    }>;
  }> = [
    {
      title: 'Storage',
      items: [
        { id: 'home', label: 'Home', icon: Home },
        { id: 'internal', label: 'Internal Storage', icon: HardDrive },
        { id: 'google_drive', label: 'Google Drive', icon: Cloud },
        { id: 'dual_pane', label: 'Dual-Pane', icon: Columns2 },
        { id: 'sdcard', label: 'SD Card', icon: MemoryStick },
        { id: 'usb', label: 'USB OTG', icon: Usb },
        { id: 'cloud', label: 'Cloud Storage', icon: Cloud },
      ],
    },
    {
      title: 'Library',
      items: [
        { id: 'recent', label: 'Recent Files', icon: Clock },
        { id: 'favorites', label: 'Favorites', icon: Star },
        { id: 'bookmarks', label: 'Bookmarks', icon: Bookmark },
        { id: 'archives', label: 'Archives', icon: Archive },
      ],
    },
    {
      title: 'Tools',
      items: [
        { id: 'tools', label: 'Tools Hub', icon: Wrench },
        { id: 'app_builder', label: 'App Builder Studio', icon: Hammer },
        { id: 'transfers', label: 'Transfers', icon: ArrowLeftRight },
        {
          id: 'recycle_bin',
          label: 'Recycle Bin',
          icon: Trash2,
          badge: overview?.recycleBinCount || undefined,
        },
        { id: 'duplicates', label: 'Duplicate Finder', icon: CopyCheck },
        { id: 'compare', label: 'File Compare', icon: GitCompare },
        { id: 'storage_analyzer', label: 'Storage Analyzer', icon: PieChart },
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full">
      <div className="px-3.5 py-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => navigateTo('home')}
          className="text-left flex items-center gap-2.5 min-w-0"
        >
          <img
            src="/zmanager-icon-192.png"
            alt=""
            className="w-9 h-9 rounded-xl object-cover shadow-md shadow-purple-600/30 ring-1 ring-purple-500/40 shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-white truncate">
              ZManager
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              File Manager
            </div>
          </div>
        </button>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setGlobalSearchOpen(true)}
            aria-label="Global file search"
            title="Search all files"
            className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() =>
              handleUpdatePreferences({
                theme: preferences.theme === 'dark' ? 'light' : 'dark',
              })
            }
            aria-label={preferences.theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            title={preferences.theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {preferences.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto p-3 space-y-5">
        {navGroups.map((group) => (
          <div key={group.title}>
            <div className="px-3 mb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
              {group.title}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active =
                  section === item.id &&
                  !(item.id === 'internal' && browserTarget.providerId !== 'local_internal');
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => navigateTo(item.id)}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-blue-600/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Firebase / Google Account Footer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800/80">
        {firebaseUser ? (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {firebaseUser.photoURL ? (
                <img
                  src={firebaseUser.photoURL}
                  alt={firebaseUser.displayName || 'User avatar'}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full shrink-0 object-cover"
                />
              ) : (
                <span className="w-8 h-8 rounded-full bg-blue-600 text-white text-xs font-bold inline-flex items-center justify-center shrink-0">
                  {(firebaseUser.displayName || firebaseUser.email || 'U').slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {firebaseUser.displayName ||
                    (authProvider.isEmailPassword ? 'Email Account' : 'Google User')}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {hasDriveToken
                    ? `Drive · ${authProvider.shortLabel}`
                    : `${firebaseUser.email || 'Signed in'} · ${authProvider.shortLabel}`}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await signOutUser();
                  notify('Signed out of account', 'info');
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Sign out failed', 'error');
                }
              }}
              aria-label="Sign out of account"
              title="Sign out"
              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setEmailAuthModalOpen(true)}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              Sign in with Email
            </button>
            <GoogleSignInButton
              compact
              loading={isLoggingIn}
              onClick={async () => {
                try {
                  const res = await signInWithGoogle();
                  if (res) {
                    notify(`Signed in as ${res.user.email || res.user.displayName}`, 'success');
                  }
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Google sign-in failed', 'error');
                }
              }}
              className="w-full"
            />
          </div>
        )}
      </div>
    </div>
  );

  const sdcardLoc = overview?.locations.find((l) => l.providerId === 'local_sdcard');
  const usbLoc = overview?.locations.find((l) => l.providerId === 'local_usb');

  return (
    <div className="min-h-screen flex bg-[#f4f7fb] dark:bg-[#070b14] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 flex-col border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0d1324] h-screen sticky top-0">
        {renderSidebarNav()}
      </aside>

      {/* Touch-Slidable Left-to-Right Navigation Drawer */}
      <SlideDrawer
        open={mobileDrawerOpen}
        onOpenChange={setMobileDrawerOpen}
        section={section}
        overview={overview}
        preferences={preferences}
        onNavigate={navigateTo}
        onToggleTheme={() =>
          handleUpdatePreferences({
            theme: preferences.theme === 'dark' ? 'light' : 'dark',
          })
        }
        onOpenEmailSignIn={() => setEmailAuthModalOpen(true)}
        onNotify={notify}
      />

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Compact Mobile Top Header (Hidden on MT Dual-Pane, Cloud & Tools pages which provide their own hero headers) */}
        {!(
          (section === 'internal' && browserTarget.providerId === 'local_internal') ||
          section === 'dual_pane' ||
          section === 'cloud' ||
          section === 'tools'
        ) && (
          <header className="lg:hidden sticky top-0 z-30 pt-safe border-b border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-[#0b1120]/95 backdrop-blur-md">
          <div className="h-14 px-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="flex items-center gap-2.5 min-w-0 text-left"
              >
                <img
                  src="/zmanager-icon-192.png"
                  alt=""
                  className="w-8 h-8 rounded-xl object-cover shadow-sm shadow-purple-600/30 ring-1 ring-purple-500/40 shrink-0"
                />
                <div className="min-w-0 leading-tight">
                  <div className="font-display font-bold text-sm text-slate-900 dark:text-white truncate">
                    ZManager
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    Manage · Organize · Access
                  </div>
                </div>
              </button>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                aria-label="Search files"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Search className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  handleUpdatePreferences({
                    theme: preferences.theme === 'dark' ? 'light' : 'dark',
                  })
                }
                aria-label="Toggle theme"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {preferences.theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </header>
        )}

        {/* Clear connection banner if backend becomes unreachable mid-session */}
        {backendConnection.status === 'unreachable' && overview && (
          <BackendDisconnectedBanner
            connection={backendConnection}
            retrying={retryingConnection}
            onRetry={handleRetryBackendConnection}
          />
        )}

        {/* Persistent Active LAN HTTP Share Indicator Banner (Visible across all screens with 1-click Stop) */}
        {activeLanShare?.active && (
          <div
            role="status"
            aria-live="polite"
            className="bg-amber-500/15 dark:bg-amber-950/70 border-b border-amber-300 dark:border-amber-500/40 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Radio className="w-4 h-4 text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
              <span className="font-bold">LAN HTTP Share Active (Unencrypted · Read-Only):</span>
              <span className="font-mono truncate">
                /{activeLanShare.folderPath}
                {activeLanShare.activeInterface ? ` · ${activeLanShare.activeInterface}` : ''}
                {activeLanShare.bindAddress && activeLanShare.port
                  ? ` (${activeLanShare.bindAddress}:${activeLanShare.port})`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              disabled={stoppingLanShare}
              onClick={() => void handleStopActiveLanShare()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Square className="w-3 h-3" />
              {stoppingLanShare ? 'Stopping…' : 'Stop Sharing'}
            </button>
          </div>
        )}

        {/* Active Screen Viewport */}
        <main
          className={`flex-1 min-w-0 ${
            (section === 'internal' && browserTarget.providerId === 'local_internal') ||
            section === 'dual_pane'
              ? 'pb-16 lg:pb-0'
              : 'pb-22 lg:pb-6'
          }`}
        >
          {section === 'home' &&
            (backendConnection.status === 'unreachable' && !overview && !overviewLoading ? (
              <BackendConnectionCard
                connection={backendConnection}
                retrying={retryingConnection}
                onRetry={handleRetryBackendConnection}
              />
            ) : (
              <HomeView
                overview={overview}
                loading={overviewLoading}
                onRefresh={handleRetryBackendConnection}
                onNavigate={navigateTo}
                onOpenCloudAccount={(pid, aid) => openCloudAccountBrowser(pid, aid)}
                onOpenItem={handleOpenFile}
                onOpenWithItem={(item) => setOpenWithTarget({ item })}
                onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
              />
            ))}

          {((section === 'internal' && browserTarget.providerId === 'local_internal') ||
            section === 'dual_pane') && (
            <DualPaneMTView
              initialPath={browserTarget.path}
              initialCategoryFilter={browserTarget.categoryFilter}
              defaultShowHidden={preferences.showHiddenFiles}
              overview={overview}
              refreshSignal={browserRefreshTick}
              onOpenDrawer={() => setMobileDrawerOpen(true)}
              onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
              onOpenSettings={() => navigateTo('settings')}
              onOpenFile={handleOpenFile}
              onOpenWithFile={(item) => setOpenWithTarget({ item })}
              onInspectArchive={(item) => setActiveArchiveItem(item)}
              onOpenCompressModal={(pid, aid, destDir, sourcePaths) =>
                setCompressPayload({ providerId: pid, accountId: aid, destDir, sourcePaths })
              }
              onOpenProperties={(item) => setPropertiesItem(item)}
              onCompareFiles={handleCompareFiles}
              onNotify={notify}
              onStorageMutated={() => {
                setBrowserRefreshTick((t) => t + 1);
                void refreshOverview();
              }}
            />
          )}

          {section === 'internal' && browserTarget.providerId !== 'local_internal' && (
            <div className="p-4 lg:p-6 h-[calc(100vh-4rem)] lg:h-screen max-w-[1440px] mx-auto">
              <FileBrowserPane
                paneId="main"
                providerId={browserTarget.providerId}
                accountId={browserTarget.accountId}
                locationLabel={browserTarget.label}
                initialPath={browserTarget.path}
                initialCategoryFilter={browserTarget.categoryFilter}
                clipboard={clipboard}
                onSetClipboard={setClipboard}
                onOpenFile={handleOpenFile}
                onOpenWithFile={(item) => setOpenWithTarget({ item })}
                onInspectArchive={(item) => setActiveArchiveItem(item)}
                onOpenCompressModal={(pid, aid, destDir, sourcePaths) =>
                  setCompressPayload({ providerId: pid, accountId: aid, destDir, sourcePaths })
                }
                onOpenProperties={(item) => setPropertiesItem(item)}
                onCompareFiles={handleCompareFiles}
                onNotify={notify}
                refreshSignal={browserRefreshTick}
              />
            </div>
          )}

          {section === 'sdcard' &&
            (sdcardLoc?.available ? (
              <div className="p-4 lg:p-6 h-[calc(100vh-4rem)] lg:h-screen max-w-[1440px] mx-auto">
                <FileBrowserPane
                  paneId="sdcard"
                  providerId="local_sdcard"
                  accountId={null}
                  locationLabel="SD Card"
                  initialPath=""
                  clipboard={clipboard}
                  onSetClipboard={setClipboard}
                  onOpenFile={handleOpenFile}
                  onOpenWithFile={(item) => setOpenWithTarget({ item })}
                  onInspectArchive={(item) => setActiveArchiveItem(item)}
                  onOpenCompressModal={(pid, aid, destDir, sourcePaths) =>
                    setCompressPayload({ providerId: pid, accountId: aid, destDir, sourcePaths })
                  }
                  onOpenProperties={(item) => setPropertiesItem(item)}
                  onCompareFiles={handleCompareFiles}
                  onNotify={notify}
                  refreshSignal={browserRefreshTick}
                />
              </div>
            ) : (
              <RemovableStorageView
                kind="sdcard"
                title="SD Card"
                reason={
                  sdcardLoc?.availabilityReason ||
                  'No removable SD card is mounted in this runtime.'
                }
                safTrees={safTrees}
                onRefreshSafTrees={() => setSafTrees(getNativeSafTrees())}
                onBrowseInternal={() => navigateTo('internal', '')}
                onNotify={notify}
              />
            ))}

          {section === 'usb' &&
            (usbLoc?.available ? (
              <div className="p-4 lg:p-6 h-[calc(100vh-4rem)] lg:h-screen max-w-[1440px] mx-auto">
                <FileBrowserPane
                  paneId="usb"
                  providerId="local_usb"
                  accountId={null}
                  locationLabel="USB OTG"
                  initialPath=""
                  clipboard={clipboard}
                  onSetClipboard={setClipboard}
                  onOpenFile={handleOpenFile}
                  onOpenWithFile={(item) => setOpenWithTarget({ item })}
                  onInspectArchive={(item) => setActiveArchiveItem(item)}
                  onOpenCompressModal={(pid, aid, destDir, sourcePaths) =>
                    setCompressPayload({ providerId: pid, accountId: aid, destDir, sourcePaths })
                  }
                  onOpenProperties={(item) => setPropertiesItem(item)}
                  onCompareFiles={handleCompareFiles}
                  onNotify={notify}
                  refreshSignal={browserRefreshTick}
                />
              </div>
            ) : (
              <RemovableStorageView
                kind="usb"
                title="USB OTG"
                reason={
                  usbLoc?.availabilityReason ||
                  'No USB OTG mass-storage drive is connected to this runtime.'
                }
                safTrees={safTrees}
                onRefreshSafTrees={() => setSafTrees(getNativeSafTrees())}
                onBrowseInternal={() => navigateTo('internal', '')}
                onNotify={notify}
              />
            ))}

          {section === 'google_drive' && (
            <GoogleDriveView
              initialFolderId={driveTarget.folderId}
              initialFolderName={driveTarget.folderName}
              onNotify={notify}
              onLocalFilesChanged={() => {
                setBrowserRefreshTick((t) => t + 1);
                void refreshOverview();
              }}
            />
          )}

          {section === 'cloud' && (
            <CloudStorageView
              onBrowseAccount={(pid, aid, label) => openCloudAccountBrowser(pid, aid, label)}
              onOpenGoogleDrive={() => navigateTo('google_drive')}
              onNotify={notify}
              onAccountsChanged={refreshOverview}
              onOpenDrawer={() => setMobileDrawerOpen(true)}
              theme={preferences.theme}
              onToggleTheme={() =>
                handleUpdatePreferences({
                  theme: preferences.theme === 'dark' ? 'light' : 'dark',
                })
              }
              preferences={preferences}
              onUpdatePreferences={handleUpdatePreferences}
            />
          )}

          {section === 'recent' && (
            <RecentFilesView
              files={overview?.recentFiles || []}
              onOpenFile={handleOpenFile}
              onOpenWith={(item) => setOpenWithTarget({ item })}
              onClearRecent={async () => {
                try {
                  await api.clearRecentHistory();
                  await refreshOverview();
                  notify('Cleared recent files history', 'info');
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Unable to clear recent history', 'error');
                }
              }}
            />
          )}

          {section === 'favorites' && (
            <FavoritesView
              onOpenLocation={(pid, aid, p) => {
                setBrowserTarget({
                  providerId: pid,
                  accountId: aid,
                  label: pid === 'local_internal' ? 'Internal Storage' : 'Cloud Storage',
                  path: p,
                  categoryFilter: '',
                });
                setSection('internal');
              }}
              onNotify={notify}
            />
          )}

          {section === 'bookmarks' && (
            <BookmarksView
              onOpenLocation={(pid, aid, p) => {
                setBrowserTarget({
                  providerId: pid,
                  accountId: aid,
                  label: pid === 'local_internal' ? 'Internal Storage' : 'Cloud Storage',
                  path: p,
                  categoryFilter: '',
                });
                setSection('internal');
              }}
              onNotify={notify}
            />
          )}

          {section === 'transfers' && (
            <OperationsCenterView
              onNotify={notify}
              onStorageChanged={() => {
                emitStorageMutation('transfers');
                setBrowserRefreshTick((t) => t + 1);
                void refreshOverview();
              }}
            />
          )}

          {section === 'recycle_bin' && (
            <RecycleBinView
              onNotify={notify}
              onChanged={() => {
                emitStorageMutation('recycle_bin');
                void refreshOverview();
              }}
            />
          )}

          {section === 'duplicates' && (
            <DuplicateFinderView
              onNotify={notify}
              onChanged={() => {
                emitStorageMutation('duplicates_cleanup');
                void refreshOverview();
              }}
              onCompareFiles={(leftPath, rightPath) => {
                setComparePaths({ left: leftPath, right: rightPath });
                setSection('compare');
              }}
            />
          )}

          {section === 'compare' && (
            <FileCompareView
              initialLeftPath={comparePaths.left}
              initialRightPath={comparePaths.right}
              onNotify={notify}
            />
          )}

          {section === 'storage_analyzer' && (
            <StorageAnalyzerView
              onNavigateFolder={(folderPath) => navigateTo('internal', folderPath)}
              onNotify={notify}
              onChanged={() => {
                emitStorageMutation('storage_analyzer');
                setBrowserRefreshTick((t) => t + 1);
                void refreshOverview();
              }}
            />
          )}

          {section === 'tools' && (
            <ToolsHubView
              overview={overview}
              preferences={preferences}
              theme={preferences.theme}
              onToggleTheme={() =>
                handleUpdatePreferences({
                  theme: preferences.theme === 'dark' ? 'light' : 'dark',
                })
              }
              onOpenDrawer={() => setMobileDrawerOpen(true)}
              onUpdatePreferences={handleUpdatePreferences}
              onNavigate={navigateTo}
              onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
              onNotify={notify}
              onStorageChanged={() => {
                emitStorageMutation('tools_hub');
                setBrowserRefreshTick((t) => t + 1);
                void refreshOverview();
              }}
            />
          )}

          {section === 'app_builder' && (
            <AppBuilderView
              onOpenFile={handleOpenFile}
              onStorageChanged={() => {
                emitStorageMutation('app_builder');
                setBrowserRefreshTick((t) => t + 1);
                void refreshOverview();
              }}
              onNotify={notify}
            />
          )}

          {section === 'archives' && (
            <ArchivesView
              onInspectArchive={(item) => setActiveArchiveItem(item)}
              onBrowseInternal={(folderPath) => navigateTo('internal', folderPath)}
              onNotify={notify}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              preferences={preferences}
              onUpdatePreferences={handleUpdatePreferences}
              associations={associations}
              onRefreshAssociations={refreshAssociations}
              onOpenGoogleDriveFolder={(folderId, folderName) => {
                setDriveTarget({ folderId, folderName });
                navigateTo('google_drive');
              }}
              onOpenEmailSignIn={() => setEmailAuthModalOpen(true)}
              onNotify={notify}
            />
          )}
        </main>

        {/* Mobile Fixed Bottom Navigation Bar (5 tabs matching Reference Image 1, Safe-Area Aware) */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 pb-safe bg-white/95 dark:bg-[#0b1120]/95 backdrop-blur-md border-t border-slate-200/80 dark:border-slate-800/80"
        >
          <div className="h-[58px] grid grid-cols-5 items-center">
            {(
              [
                { id: 'home', label: 'Home', icon: Home },
                { id: 'internal', label: 'Files', icon: Folder },
                { id: 'cloud', label: 'Cloud', icon: Cloud },
                { id: 'tools', label: 'Tools', icon: Wrench },
                { id: 'settings', label: 'Settings', icon: Settings },
              ] as Array<{
                id: NavSection;
                label: string;
                icon: React.ComponentType<{ className?: string }>;
              }>
            ).map((tab) => {
              const Icon = tab.icon;
              const active =
                section === tab.id ||
                (tab.id === 'cloud' && section === 'google_drive') ||
                (tab.id === 'tools' &&
                  [
                    'dual_pane',
                    'archives',
                    'transfers',
                    'recycle_bin',
                    'duplicates',
                    'compare',
                    'storage_analyzer',
                    'app_builder',
                    'recent',
                    'favorites',
                    'bookmarks',
                  ].includes(section));
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => navigateTo(tab.id)}
                  className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'text-blue-600 dark:text-sky-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {active && (
                    <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-blue-600 dark:bg-sky-400" />
                  )}
                  <Icon className="w-5 h-5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Global Modals */}
      {activeViewer && (
        <BuiltInViewersModal
          item={activeViewer.item}
          kind={activeViewer.kind}
          beforeCloseGuardRef={viewerCloseGuardRef}
          onClose={() => setActiveViewer(null)}
          onOpenWith={(item) => {
            setActiveViewer(null);
            setOpenWithTarget({ item });
          }}
          onSaved={() => {
            setBrowserRefreshTick((t) => t + 1);
            refreshOverview();
          }}
          onGoToFile={(savedPath) => {
            setActiveViewer(null);
            const parent = savedPath.includes('/')
              ? savedPath.slice(0, savedPath.lastIndexOf('/'))
              : '';
            navigateTo('internal', parent);
            setBrowserRefreshTick((t) => t + 1);
            void refreshOverview();
          }}
          onOpenTrash={() => {
            setActiveViewer(null);
            navigateTo('recycle_bin');
            void refreshOverview();
          }}
          onNotify={notify}
        />
      )}

      {activeArchiveItem && (
        <ArchiveExplorerModal
          item={activeArchiveItem}
          onClose={() => setActiveArchiveItem(null)}
          onExtracted={() => {
            setBrowserRefreshTick((t) => t + 1);
            refreshOverview();
          }}
          onNotify={notify}
        />
      )}

      {compressPayload && (
        <CompressArchiveModal
          providerId={compressPayload.providerId}
          accountId={compressPayload.accountId}
          destDir={compressPayload.destDir}
          sourcePaths={compressPayload.sourcePaths}
          onClose={() => setCompressPayload(null)}
          onSuccess={() => {
            setBrowserRefreshTick((t) => t + 1);
            refreshOverview();
          }}
          onNotify={notify}
        />
      )}

      {openWithTarget && (
        <OpenWithModal
          item={openWithTarget.item}
          existingAssociation={(() => {
            const normExt = normalizeExtension(
              openWithTarget.item.extension || openWithTarget.item.name
            );
            const effectiveMime = resolveEffectiveMimeType(
              normExt,
              openWithTarget.item.mimeType
            );
            const key = buildFileTypeKey(normExt, effectiveMime);
            return associations.find((a) => a.fileTypeKey === key) || null;
          })()}
          staleReason={openWithTarget.staleReason}
          onClose={() => setOpenWithTarget(null)}
          onExecuteOpen={handleExecuteOpenWith}
          onSaveAskEveryTime={handleSaveAskEveryTime}
        />
      )}

      {propertiesItem && (
        <PropertiesModal
          item={propertiesItem}
          onClose={() => setPropertiesItem(null)}
          onOpenWith={(item) => setOpenWithTarget({ item })}
          onNotify={notify}
          onMutated={() => {
            setBrowserRefreshTick((t) => t + 1);
            void refreshOverview();
          }}
        />
      )}

      {globalSearchOpen && (
        <GlobalSearchModal
          onClose={() => setGlobalSearchOpen(false)}
          onOpenFile={(item) => {
            setGlobalSearchOpen(false);
            handleOpenFile(item);
          }}
          onOpenFolder={(folderPath) => {
            setGlobalSearchOpen(false);
            navigateTo('internal', folderPath);
          }}
        />
      )}

      <EmailAuthModal
        open={emailAuthModalOpen}
        onClose={() => setEmailAuthModalOpen(false)}
        onNotify={notify}
      />

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-18 lg:bottom-5 left-4 right-4 sm:left-auto sm:w-96 z-50 space-y-2 pointer-events-none"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto px-4 py-3 rounded-xl shadow-xl border text-xs font-medium flex items-center justify-between gap-2 ${
                t.tone === 'error'
                  ? 'bg-rose-600 text-white border-rose-700'
                  : t.tone === 'success'
                  ? 'bg-emerald-600 text-white border-emerald-700'
                  : 'bg-slate-900 dark:bg-slate-800 text-white border-slate-700'
              }`}
            >
              <span>{t.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default App;
