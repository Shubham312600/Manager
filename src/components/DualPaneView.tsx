import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  GitCompare,
  Link2,
  MoveRight,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CloudAccount, StorageItem, StorageProviderId } from '../types/fileManager';
import { FileBrowserPane, type ClipboardState } from './FileBrowserPane';

interface DualPaneViewProps {
  cloudAccounts: CloudAccount[];
  clipboard: ClipboardState | null;
  onSetClipboard: (clip: ClipboardState | null) => void;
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
}

interface PaneTarget {
  providerId: StorageProviderId;
  accountId: string | null;
  label: string;
}

export const DualPaneView: React.FC<DualPaneViewProps> = ({
  cloudAccounts,
  clipboard,
  onSetClipboard,
  onOpenFile,
  onOpenWithFile,
  onInspectArchive,
  onOpenCompressModal,
  onOpenProperties,
  onCompareFiles,
  onNotify,
}) => {
  const availableTargets: PaneTarget[] = [
    { providerId: 'local_internal', accountId: null, label: 'Internal Storage' },
    ...cloudAccounts
      .filter((a) => a.status === 'connected')
      .map((a) => ({
        providerId: a.providerId,
        accountId: a.id,
        label: `${a.displayName} (${a.providerName})`,
      })),
  ];

  const [leftTargetIdx, setLeftTargetIdx] = useState(0);
  const [rightTargetIdx, setRightTargetIdx] = useState(availableTargets.length > 1 ? 1 : 0);
  const [leftPath, setLeftPath] = useState('Documents');
  const [rightPath, setRightPath] = useState('Downloads');
  const [leftSelected, setLeftSelected] = useState<StorageItem[]>([]);
  const [rightSelected, setRightSelected] = useState<StorageItem[]>([]);
  const [activePane, setActivePane] = useState<'left' | 'right'>('left');
  const [syncNav, setSyncNav] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const leftTarget = availableTargets[leftTargetIdx] || availableTargets[0];
  const rightTarget = availableTargets[rightTargetIdx] || availableTargets[0];

  const handleCrossTransfer = async (direction: 'L2R' | 'R2L', action: 'copy' | 'move') => {
    const srcItems = direction === 'L2R' ? leftSelected : rightSelected;
    if (srcItems.length === 0) {
      onNotify(
        `Select one or more items in the ${direction === 'L2R' ? 'Left' : 'Right'} pane first.`,
        'error'
      );
      return;
    }

    const srcTarget = direction === 'L2R' ? leftTarget : rightTarget;
    const dstTarget = direction === 'L2R' ? rightTarget : leftTarget;
    const dstPath = direction === 'L2R' ? rightPath : leftPath;

    try {
      const res = await api.transferItems({
        action,
        sourceProviderId: srcTarget.providerId,
        sourceAccountId: srcTarget.accountId,
        sourcePaths: srcItems.map((i) => i.path),
        destProviderId: dstTarget.providerId,
        destAccountId: dstTarget.accountId,
        destDir: dstPath,
        conflictPolicy: 'rename',
      });
      onNotify(
        `${action === 'copy' ? 'Copied' : 'Moved'} ${res.processed.length} item(s) to ${dstTarget.label}/${dstPath || ''}`,
        'success'
      );
      setRefreshTick((t) => t + 1);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSwapPanes = () => {
    setLeftTargetIdx(rightTargetIdx);
    setRightTargetIdx(leftTargetIdx);
    setLeftPath(rightPath);
    setRightPath(leftPath);
  };

  const canCompareAcross =
    leftSelected.length === 1 &&
    !leftSelected[0].isDirectory &&
    rightSelected.length === 1 &&
    !rightSelected[0].isDirectory;

  return (
    <div className="p-4 lg:p-6 h-full flex flex-col gap-4 max-w-[1600px] mx-auto">
      {/* Top Dual-Pane Action Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-50">
            Dual-Pane Explorer
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Two independent panels with cross-storage copy, move, swap, and file comparison
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => handleCrossTransfer('L2R', 'copy')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700 whitespace-nowrap"
          >
            Copy L
            <ArrowRight className="w-3.5 h-3.5" />R
          </button>
          <button
            type="button"
            onClick={() => handleCrossTransfer('L2R', 'move')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-medium hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            Move L
            <MoveRight className="w-3.5 h-3.5" />R
          </button>
          <button
            type="button"
            onClick={() => handleCrossTransfer('R2L', 'copy')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700 whitespace-nowrap"
          >
            Copy R
            <ArrowLeft className="w-3.5 h-3.5" />L
          </button>
          <button
            type="button"
            onClick={handleSwapPanes}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Swap
          </button>
          <button
            type="button"
            disabled={!canCompareAcross}
            onClick={() => {
              if (canCompareAcross) onCompareFiles(leftSelected[0], rightSelected[0]);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-40 whitespace-nowrap"
          >
            <GitCompare className="w-3.5 h-3.5" />
            Compare Selected
          </button>
          <button
            type="button"
            onClick={() => setSyncNav((s) => !s)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border font-medium whitespace-nowrap ${
              syncNav
                ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            Sync Nav {syncNav ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      {/* Mobile Pane Switcher */}
      <div className="flex lg:hidden rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-medium">
        <button
          type="button"
          onClick={() => setActivePane('left')}
          className={`flex-1 py-2 rounded-lg ${
            activePane === 'left'
              ? 'bg-white dark:bg-[#161d2d] text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Left Pane ({leftTarget.label})
        </button>
        <button
          type="button"
          onClick={() => setActivePane('right')}
          className={`flex-1 py-2 rounded-lg ${
            activePane === 'right'
              ? 'bg-white dark:bg-[#161d2d] text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Right Pane ({rightTarget.label})
        </button>
      </div>

      {/* Split Panels */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left Pane */}
        <div className={`flex flex-col min-h-[520px] gap-2 ${activePane === 'right' ? 'hidden lg:flex' : 'flex'}`}>
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Left Panel
            </span>
            <select
              aria-label="Left panel storage location"
              value={leftTargetIdx}
              onChange={(e) => {
                setLeftTargetIdx(Number(e.target.value));
                setLeftPath('');
              }}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161d2d] px-2.5 py-1.5 text-slate-800 dark:text-slate-100"
            >
              {availableTargets.map((t, i) => (
                <option key={`${t.providerId}-${t.accountId ?? i}`} value={i}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-h-0">
            <FileBrowserPane
              paneId="left"
              compact
              providerId={leftTarget.providerId}
              accountId={leftTarget.accountId}
              locationLabel={leftTarget.label}
              initialPath={leftPath}
              isActive={activePane === 'left'}
              onActivate={() => setActivePane('left')}
              clipboard={clipboard}
              onSetClipboard={onSetClipboard}
              onPathChange={(p) => {
                setLeftPath(p);
                if (syncNav) setRightPath(p);
              }}
              onSelectionChange={setLeftSelected}
              onOpenFile={onOpenFile}
              onOpenWithFile={onOpenWithFile}
              onInspectArchive={onInspectArchive}
              onOpenCompressModal={onOpenCompressModal}
              onOpenProperties={onOpenProperties}
              onCompareFiles={onCompareFiles}
              onNotify={onNotify}
              refreshSignal={refreshTick}
            />
          </div>
        </div>

        {/* Right Pane */}
        <div className={`flex flex-col min-h-[520px] gap-2 ${activePane === 'left' ? 'hidden lg:flex' : 'flex'}`}>
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Right Panel
            </span>
            <select
              aria-label="Right panel storage location"
              value={rightTargetIdx}
              onChange={(e) => {
                setRightTargetIdx(Number(e.target.value));
                setRightPath('');
              }}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161d2d] px-2.5 py-1.5 text-slate-800 dark:text-slate-100"
            >
              {availableTargets.map((t, i) => (
                <option key={`${t.providerId}-${t.accountId ?? i}`} value={i}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-h-0">
            <FileBrowserPane
              paneId="right"
              compact
              providerId={rightTarget.providerId}
              accountId={rightTarget.accountId}
              locationLabel={rightTarget.label}
              initialPath={rightPath}
              isActive={activePane === 'right'}
              onActivate={() => setActivePane('right')}
              clipboard={clipboard}
              onSetClipboard={onSetClipboard}
              onPathChange={(p) => {
                setRightPath(p);
                if (syncNav) setLeftPath(p);
              }}
              onSelectionChange={setRightSelected}
              onOpenFile={onOpenFile}
              onOpenWithFile={onOpenWithFile}
              onInspectArchive={onInspectArchive}
              onOpenCompressModal={onOpenCompressModal}
              onOpenProperties={onOpenProperties}
              onCompareFiles={onCompareFiles}
              onNotify={onNotify}
              refreshSignal={refreshTick}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
