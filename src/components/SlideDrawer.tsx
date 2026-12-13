import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Cloud,
  Columns2,
  CopyCheck,
  GitCompare,
  Hammer,
  HardDrive,
  Home,
  LogOut,
  Mail,
  MemoryStick,
  Moon,
  PieChart,
  Settings,
  Smartphone,
  Star,
  Sun,
  Trash2,
  Usb,
  Wrench,
  X,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { formatBytes } from '../lib/format';
import type { OverviewResponse } from '../lib/api';
import type { NavSection, UserPreferences } from '../types/fileManager';
import { GoogleSignInButton } from './GoogleSignInButton';

interface SlideDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  section: NavSection;
  overview: OverviewResponse | null;
  preferences: UserPreferences;
  onNavigate: (section: NavSection, path?: string, categoryFilter?: string) => void;
  onToggleTheme: () => void;
  onOpenEmailSignIn: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const DRAWER_WIDTH = 300;
const EDGE_ACTIVATION_PX = 42;

export const SlideDrawer: React.FC<SlideDrawerProps> = ({
  open,
  onOpenChange,
  section,
  overview,
  preferences,
  onNavigate,
  onToggleTheme,
  onOpenEmailSignIn,
  onNotify,
}) => {
  const {
    user: firebaseUser,
    authProvider,
    hasDriveToken,
    isLoggingIn,
    signInWithGoogle,
    signOutUser,
  } = useFirebase();

  const [localExpanded, setLocalExpanded] = useState(true);
  const [toolsExpanded, setToolsExpanded] = useState(true);
  const drawerRootRef = useRef<HTMLDivElement | null>(null);

  // Real-time touch drag state (0 = closed, 1 = fully open)
  const [dragProgress, setDragProgress] = useState<number | null>(null);
  const gestureRef = useRef<{
    mode: 'opening' | 'closing' | null;
    startX: number;
    startY: number;
    startTime: number;
    locked: boolean;
    lastX: number;
  }>({
    mode: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    locked: false,
    lastX: 0,
  });

  // Global left-to-right edge swipe to open & right-to-left swipe to close
  useEffect(() => {
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const g = gestureRef.current;

      if (!open) {
        if (touch.clientX <= EDGE_ACTIVATION_PX) {
          g.mode = 'opening';
          g.startX = touch.clientX;
          g.startY = touch.clientY;
          g.lastX = touch.clientX;
          g.startTime = Date.now();
          g.locked = false;
        } else {
          g.mode = null;
        }
      } else {
        g.mode = 'closing';
        g.startX = touch.clientX;
        g.startY = touch.clientY;
        g.lastX = touch.clientX;
        g.startTime = Date.now();
        g.locked = false;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      if (!g.mode || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;

      if (!g.locked) {
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) {
          // Vertical scroll gesture — cancel drawer swipe
          g.mode = null;
          setDragProgress(null);
          return;
        }
        if (g.mode === 'opening' && dx > 10) {
          g.locked = true;
        } else if (g.mode === 'closing' && dx < -10) {
          g.locked = true;
        } else {
          return;
        }
      }

      g.lastX = touch.clientX;
      if (g.mode === 'opening') {
        const progress = Math.max(0, Math.min(1, dx / DRAWER_WIDTH));
        setDragProgress(progress);
      } else if (g.mode === 'closing') {
        const progress = Math.max(0, Math.min(1, 1 + dx / DRAWER_WIDTH));
        setDragProgress(progress);
      }
    };

    const onTouchEnd = () => {
      const g = gestureRef.current;
      if (!g.mode) return;
      if (g.locked) {
        const dx = g.lastX - g.startX;
        const dt = Math.max(1, Date.now() - g.startTime);
        const velocity = dx / dt; // px/ms

        if (g.mode === 'opening') {
          const shouldOpen = dx > DRAWER_WIDTH * 0.28 || velocity > 0.35;
          onOpenChange(shouldOpen);
        } else if (g.mode === 'closing') {
          const shouldClose = dx < -DRAWER_WIDTH * 0.25 || velocity < -0.35;
          onOpenChange(!shouldClose);
        }
      }
      g.mode = null;
      g.locked = false;
      setDragProgress(null);
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [open, onOpenChange]);

  // Close drawer on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const effectiveProgress = dragProgress !== null ? dragProgress : open ? 1 : 0;
  const isVisible = effectiveProgress > 0 || open;

  // Prevent offscreen drawer controls from receiving keyboard focus or pointer hits when closed
  useEffect(() => {
    const el = drawerRootRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) {
      el.inert = !isVisible;
    }
  }, [isVisible]);

  const internalLoc = overview?.locations.find((l) => l.providerId === 'local_internal');
  const sdcardLoc = overview?.locations.find((l) => l.providerId === 'local_sdcard');
  const usbLoc = overview?.locations.find((l) => l.providerId === 'local_usb');

  const internalTotal = overview?.analysis.volumeTotalBytes ?? internalLoc?.totalBytes ?? null;
  const internalFree = overview?.analysis.volumeFreeBytes ?? internalLoc?.freeBytes ?? null;
  const internalUsed =
    internalTotal !== null && internalFree !== null
      ? Math.max(0, internalTotal - internalFree)
      : overview?.analysis.managedUsedBytes ?? 0;
  const internalPercent =
    internalTotal && internalTotal > 0
      ? Math.min(100, Math.round((internalUsed / internalTotal) * 100))
      : 0;

  const sdTotal = sdcardLoc?.available ? sdcardLoc.totalBytes ?? null : null;
  const sdFree = sdcardLoc?.available ? sdcardLoc.freeBytes ?? null : null;
  const sdUsed = sdTotal !== null && sdFree !== null ? Math.max(0, sdTotal - sdFree) : 0;
  const sdPercent = sdTotal && sdTotal > 0 ? Math.min(100, Math.round((sdUsed / sdTotal) * 100)) : 0;

  const usbTotal = usbLoc?.available ? usbLoc.totalBytes ?? null : null;
  const usbFree = usbLoc?.available ? usbLoc.freeBytes ?? null : null;
  const usbUsed = usbTotal !== null && usbFree !== null ? Math.max(0, usbTotal - usbFree) : 0;
  const usbPercent =
    usbTotal && usbTotal > 0 ? Math.min(100, Math.round((usbUsed / usbTotal) * 100)) : 0;

  const handleNav = (target: NavSection, path?: string) => {
    onNavigate(target, path);
    onOpenChange(false);
  };

  const toolItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'internal', label: 'Dual-Pane Files', icon: Columns2 },
    { id: 'tools', label: 'Tools Hub', icon: Wrench },
    { id: 'app_builder', label: 'App Builder Studio', icon: Hammer },
    {
      id: 'recycle_bin',
      label: 'Recycle Bin',
      icon: Trash2,
      badge: overview?.recycleBinCount || undefined,
    },
    { id: 'cloud', label: 'Cloud Storage', icon: Cloud },
    { id: 'archives', label: 'Archive Manager', icon: Archive },
    { id: 'storage_analyzer', label: 'Storage Analyzer', icon: PieChart },
    { id: 'duplicates', label: 'Duplicate Finder', icon: CopyCheck },
    { id: 'compare', label: 'File Compare', icon: GitCompare },
    { id: 'transfers', label: 'Activity Record', icon: ArrowLeftRight },
    { id: 'bookmarks', label: 'Bookmarks', icon: Bookmark },
    { id: 'favorites', label: 'Favorites', icon: Star },
    { id: 'settings', label: 'Preferences', icon: Settings },
  ];

  return (
    <div
      ref={drawerRootRef}
      aria-hidden={!isVisible}
      className={`fixed inset-0 z-50 ${
        isVisible ? 'visible pointer-events-auto' : 'invisible pointer-events-none'
      }`}
    >
      {/* Dimmed Backdrop */}
      <div
        onClick={() => onOpenChange(false)}
        style={{
          opacity: effectiveProgress * 0.6,
          transition: dragProgress !== null ? 'none' : 'opacity 220ms ease',
        }}
        className="absolute inset-0 bg-black"
      />

      {/* Slidable Left-to-Right Drawer Panel */}
      <aside
        role="dialog"
        aria-label="Navigation drawer"
        style={{
          width: `${DRAWER_WIDTH}px`,
          maxWidth: '84vw',
          transform: `translate3d(${(effectiveProgress - 1) * 100}%, 0, 0)`,
          transition: dragProgress !== null ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="relative h-full bg-white dark:bg-[#131823] border-r border-slate-200 dark:border-slate-800/90 shadow-2xl flex flex-col pt-safe pb-safe"
      >
        {/* Top Drawer Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800/90 bg-slate-50/80 dark:bg-[#0d111a] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleNav(firebaseUser ? 'google_drive' : 'cloud')}
            className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
          >
            {firebaseUser?.photoURL ? (
              <img
                src={firebaseUser.photoURL}
                alt={firebaseUser.displayName || 'Google account'}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-xl object-cover shrink-0 ring-1 ring-slate-200 dark:ring-slate-700"
              />
            ) : (
              <img
                src="/zmanager-icon-192.png"
                alt=""
                className="w-10 h-10 rounded-xl object-cover shadow-sm shadow-purple-600/30 ring-1 ring-purple-500/40 shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="font-display font-bold text-base text-slate-900 dark:text-white truncate">
                ZManager
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {firebaseUser
                  ? `${firebaseUser.email || firebaseUser.displayName} · ${authProvider.shortLabel}`
                  : 'Not signed in'}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle light and dark theme"
              title="Toggle theme"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              {preferences.theme === 'dark' ? (
                <Sun className="w-5 h-5" />
              ) : (
                <Moon className="w-5 h-5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close navigation drawer"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Drawer Body */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800/80">
          {/* Collapsible Local Storage Section */}
          <div className="py-2">
            <button
              type="button"
              onClick={() => setLocalExpanded((v) => !v)}
              className="w-full px-4 py-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <span>Local</span>
              {localExpanded ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {localExpanded && (
              <div className="px-2 space-y-1 mt-0.5">
                {/* Internal Storage */}
                <button
                  type="button"
                  onClick={() => handleNav('internal', '')}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-full bg-slate-100 dark:bg-[#1e2636] text-slate-700 dark:text-slate-200 inline-flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      Internal Storage
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="flex-1 h-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all"
                          style={{
                            width: `${internalTotal && internalUsed > 0 ? Math.max(internalPercent, 2) : 0}%`,
                          }}
                        />
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-blue-600 dark:text-sky-400 shrink-0">
                        {internalTotal
                          ? internalUsed > 0 && internalPercent === 0
                            ? '<1%'
                            : `${internalPercent}%`
                          : '0%'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                      {internalTotal !== null && internalFree !== null
                        ? `${formatBytes(internalUsed)} used, ${formatBytes(internalFree)} available`
                        : `${formatBytes(internalUsed)} used`}
                    </div>
                  </div>
                </button>

                {/* SD Card */}
                <button
                  type="button"
                  onClick={() => handleNav('sdcard')}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-full bg-slate-100 dark:bg-[#1e2636] text-slate-700 dark:text-slate-200 inline-flex items-center justify-center shrink-0">
                    <MemoryStick className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      SD Card
                    </div>
                    {sdTotal !== null && sdFree !== null ? (
                      <>
                        <div className="mt-1 flex items-center gap-2">
                          <div className="flex-1 h-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{ width: `${sdPercent}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                            {sdPercent}%
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                          {formatBytes(sdUsed)} used, {formatBytes(sdFree)} available
                        </div>
                      </>
                    ) : (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Not mounted
                      </div>
                    )}
                  </div>
                </button>

                {/* USB OTG */}
                <button
                  type="button"
                  onClick={() => handleNav('usb')}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-full bg-slate-100 dark:bg-[#1e2636] text-slate-700 dark:text-slate-200 inline-flex items-center justify-center shrink-0">
                    <Usb className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      USB OTG
                    </div>
                    {usbTotal !== null && usbFree !== null ? (
                      <>
                        <div className="mt-1 flex items-center gap-2">
                          <div className="flex-1 h-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-purple-500"
                              style={{ width: `${usbPercent}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-purple-600 dark:text-purple-400 shrink-0">
                            {usbPercent}%
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                          {formatBytes(usbUsed)} used, {formatBytes(usbFree)} available
                        </div>
                      </>
                    ) : (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Not connected
                      </div>
                    )}
                  </div>
                </button>

                {/* Google Drive */}
                <button
                  type="button"
                  onClick={() => handleNav('google_drive')}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-full bg-slate-100 dark:bg-[#1e2636] text-blue-600 dark:text-blue-400 inline-flex items-center justify-center shrink-0">
                    <HardDrive className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      Google Drive
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {firebaseUser && hasDriveToken
                        ? firebaseUser.email || 'Connected'
                        : 'Sign in with Google'}
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Collapsible Tools Section */}
          <div className="py-2">
            <button
              type="button"
              onClick={() => setToolsExpanded((v) => !v)}
              className="w-full px-4 py-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <span>Tools</span>
              {toolsExpanded ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {toolsExpanded && (
              <ul className="px-2 space-y-0.5 mt-0.5">
                {toolItems.map((item) => {
                  const Icon = item.icon;
                  const active =
                    section === item.id || (item.id === 'internal' && section === 'dual_pane');
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleNav(item.id)}
                        className={`w-full px-2.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-600/12 text-blue-600 dark:bg-blue-500/15 dark:text-sky-400'
                            : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <span className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#1e2636] inline-flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4" />
                          </span>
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
            )}
          </div>
        </div>

        {/* Account Sign-In Footer (Email & Password + Google) */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#0d111a] space-y-2">
          {firebaseUser ? (
            <button
              type="button"
              onClick={async () => {
                try {
                  await signOutUser();
                  onNotify('Signed out of account', 'info');
                  onOpenChange(false);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Sign out failed', 'error');
                }
              }}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Sign Out ({authProvider.shortLabel})
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onOpenEmailSignIn();
                }}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
              >
                <Mail className="w-4 h-4" />
                Sign in with Email
              </button>
              <GoogleSignInButton
                compact
                loading={isLoggingIn}
                label="Sign in with Google"
                className="w-full"
                onClick={async () => {
                  onOpenChange(false);
                  try {
                    const res = await signInWithGoogle();
                    if (res) {
                      onNotify(`Signed in as ${res.user.email || res.user.displayName}`, 'success');
                    }
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Google sign-in failed', 'error');
                  }
                }}
              />
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
