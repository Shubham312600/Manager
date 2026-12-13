import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, Loader2 } from 'lucide-react';
import { api, type ItemPropertiesResponse } from '../lib/api';
import { getCapabilityForFile } from '../lib/fileCapabilityRegistry';
import {
  bitsToOctal,
  bitsToSymbolicRwx,
  DEFAULT_GROUP_OPTIONS,
  DEFAULT_OWNER_OPTIONS,
  formatMtDateTime,
  formatMtSizeCompact,
  formatMtSizeWithBytes,
  formatPosixDisplay,
  mergeIdentityOptions,
  normalizeOctalModeString,
  parseMtDateTime,
  parseOctalMode,
  type PosixModeBits,
} from '../lib/posixUtils';
import type { StorageItem } from '../types/fileManager';

interface PropertiesModalProps {
  item: StorageItem;
  onClose: () => void;
  onOpenWith: (item: StorageItem) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onMutated?: () => void;
}

type SubDialogKind = null | 'modify_time' | 'permissions' | 'owner_group';

export const PropertiesModal: React.FC<PropertiesModalProps> = ({
  item,
  onClose,
  onOpenWith,
  onNotify,
  onMutated,
}) => {
  const [details, setDetails] = useState<ItemPropertiesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [subDialog, setSubDialog] = useState<SubDialogKind>(null);
  const [saving, setSaving] = useState(false);

  // Modify Time sub-dialog state
  const [timeInput, setTimeInput] = useState('');
  const [timeError, setTimeError] = useState<string | null>(null);
  const [applySubFiles, setApplySubFiles] = useState(false);
  const [applySubFolders, setApplySubFolders] = useState(false);

  // Permissions sub-dialog state
  const [permBits, setPermBits] = useState<PosixModeBits>(() =>
    parseOctalMode(item.isDirectory ? '0755' : '0644', item.isDirectory)
  );
  const [octalEditValue, setOctalEditValue] = useState(item.isDirectory ? '0755' : '0644');

  // Owner & Group sub-dialog state
  const [selectedUid, setSelectedUid] = useState<number>(10000);
  const [selectedGid, setSelectedGid] = useState<number>(1023);

  const loadSeqRef = useRef(0);

  const loadProperties = useCallback(async () => {
    const reqId = ++loadSeqRef.current;
    setLoading(true);
    try {
      const res = await api.getProperties(item.storageProviderId, item.accountId, item.path);
      if (loadSeqRef.current === reqId) {
        setDetails(res);
      }
    } catch (err) {
      if (loadSeqRef.current === reqId) {
        onNotify(err instanceof Error ? err.message : 'Unable to read properties.', 'error');
      }
    } finally {
      if (loadSeqRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [item.accountId, item.path, item.storageProviderId, onNotify]);

  useEffect(() => {
    void loadProperties();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [loadProperties]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (subDialog) {
        setSubDialog(null);
      } else if (moreMenuOpen) {
        setMoreMenuOpen(false);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [subDialog, moreMenuOpen, onClose]);

  const fileCapability = useMemo(
    () => (item.isDirectory ? null : getCapabilityForFile(item.name, item.mimeType)),
    [item.isDirectory, item.name, item.mimeType]
  );

  const ownerOptions = useMemo(
    () =>
      mergeIdentityOptions(
        details?.ownerName || 'u0_a0',
        details?.ownerUid ?? 10000,
        DEFAULT_OWNER_OPTIONS
      ),
    [details?.ownerName, details?.ownerUid]
  );

  const groupOptions = useMemo(
    () =>
      mergeIdentityOptions(
        details?.groupName || 'media_rw',
        details?.groupGid ?? 1023,
        DEFAULT_GROUP_OPTIONS
      ),
    [details?.groupName, details?.groupGid]
  );

  const copyValue = async (textToCopy: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      } else {
        const ta = document.createElement('textarea');
        ta.value = textToCopy;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!ok) throw new Error('Clipboard copy failed');
      }
      onNotify(`Text has been copied to the clipboard: ${textToCopy}`, 'info');
    } catch {
      onNotify('Unable to copy to clipboard.', 'error');
    }
  };

  const openModifyTime = () => {
    setMoreMenuOpen(false);
    setTimeInput(formatMtDateTime(details?.modifiedAt ?? item.modifiedAt));
    setTimeError(null);
    setApplySubFiles(false);
    setApplySubFolders(false);
    setSubDialog('modify_time');
  };

  const openPermissions = () => {
    setMoreMenuOpen(false);
    const octal = normalizeOctalModeString(details?.permissions, item.isDirectory);
    setPermBits(parseOctalMode(octal, item.isDirectory));
    setOctalEditValue(octal);
    setApplySubFiles(false);
    setApplySubFolders(false);
    setSubDialog('permissions');
  };

  const openOwnerGroup = () => {
    setMoreMenuOpen(false);
    setSelectedUid(details?.ownerUid ?? 10000);
    setSelectedGid(details?.groupGid ?? 1023);
    setApplySubFiles(false);
    setApplySubFolders(false);
    setSubDialog('owner_group');
  };

  const togglePermBit = (key: keyof PosixModeBits) => {
    setPermBits((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      setOctalEditValue(bitsToOctal(next));
      return next;
    });
  };

  const handleOctalInputChange = (val: string) => {
    const cleaned = val.replace(/[^0-7]/g, '').slice(0, 4);
    setOctalEditValue(cleaned);
    if (cleaned.length >= 3) {
      setPermBits(parseOctalMode(cleaned, item.isDirectory));
    }
  };

  const handleSaveModifyTime = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseMtDateTime(timeInput);
    if (!parsed.valid) {
      setTimeError(parsed.error || 'Invalid date/time format.');
      return;
    }
    setSaving(true);
    setTimeError(null);
    try {
      const res = await api.modifyFileTime({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        path: item.path,
        modifiedAt: parsed.ms,
        applyToSubFiles: item.isDirectory && applySubFiles,
        applyToSubFolders: item.isDirectory && applySubFolders,
      });
      onNotify(
        `Updated modified time (${res.updatedCount} item${res.updatedCount === 1 ? '' : 's'})`,
        'success'
      );
      setSubDialog(null);
      await loadProperties();
      onMutated?.();
    } catch (err) {
      setTimeError(err instanceof Error ? err.message : 'Unable to modify timestamp.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalOctal = bitsToOctal(permBits);
    setSaving(true);
    try {
      const res = await api.updateFilePermissions({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        path: item.path,
        modeOctal: finalOctal,
        applyToSubFiles: item.isDirectory && applySubFiles,
        applyToSubFolders: item.isDirectory && applySubFolders,
      });
      onNotify(
        `Updated permissions to ${finalOctal} (${res.updatedCount} item${res.updatedCount === 1 ? '' : 's'})`,
        'success'
      );
      setSubDialog(null);
      await loadProperties();
      onMutated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update permissions.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOwnerGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const ownerObj = ownerOptions.find((o) => o.id === selectedUid);
    const groupObj = groupOptions.find((g) => g.id === selectedGid);
    setSaving(true);
    try {
      const res = await api.updateFileOwner({
        providerId: item.storageProviderId,
        accountId: item.accountId,
        path: item.path,
        uid: selectedUid,
        ownerName: ownerObj?.name || String(selectedUid),
        gid: selectedGid,
        groupName: groupObj?.name || String(selectedGid),
        applyToSubFiles: item.isDirectory && applySubFiles,
        applyToSubFolders: item.isDirectory && applySubFolders,
      });
      onNotify(
        `Updated owner/group (${res.updatedCount} item${res.updatedCount === 1 ? '' : 's'})`,
        'success'
      );
      setSubDialog(null);
      await loadProperties();
      onMutated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to change owner/group.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const resolvedSize = details?.size ?? item.size;
  const resolvedModified = details?.modifiedAt ?? item.modifiedAt;
  const resolvedPermDisplay = formatPosixDisplay(details?.permissions, item.isDirectory);
  const resolvedParent =
    details?.parentPath ||
    (item.path.includes('/')
      ? `/Internal Storage/${item.path.slice(0, item.path.lastIndexOf('/'))}/`
      : '/Internal Storage/');
  const resolvedType = item.isDirectory
    ? 'Folder'
    : item.extension
    ? `${item.extension.toUpperCase()} File (${details?.mimeType || item.mimeType})`
    : details?.mimeType || item.mimeType || 'File';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Properties of ${item.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !subDialog) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
    >
      {/* Main MT Manager Properties Dialog */}
      <div className="relative w-full max-w-md rounded-2xl bg-white dark:bg-[#323337] border border-slate-200 dark:border-white/10 shadow-2xl overflow-visible">
        <div className="px-6 pt-5 pb-3">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Properties
          </h2>
        </div>

        <div className="px-6 pb-4 text-[14px] max-h-[68vh] overflow-y-auto">
          {loading && !details ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-slate-500 dark:text-slate-300">
              <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
              <span className="text-xs">Calculating size, permissions & counts...</span>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Group 1: Name, Parent, Type, Size, Modified */}
              <dl className="space-y-2">
                {[
                  { label: 'Name', value: details?.name || item.name, copy: details?.name || item.name },
                  { label: 'Parent', value: resolvedParent, copy: resolvedParent },
                  { label: 'Type', value: resolvedType, copy: resolvedType },
                  ...(fileCapability
                    ? [
                        {
                          label: 'Editor',
                          value: `${fileCapability.formatLabel} · ${fileCapability.supportTier}`,
                          copy: `${fileCapability.formatLabel} (${fileCapability.supportTier})`,
                        },
                      ]
                    : []),
                  {
                    label: 'Size',
                    value: formatMtSizeWithBytes(resolvedSize),
                    copy: formatMtSizeCompact(resolvedSize),
                  },
                  {
                    label: 'Modified',
                    value: formatMtDateTime(resolvedModified),
                    copy: formatMtDateTime(resolvedModified),
                  },
                ].map((row) => (
                  <div key={row.label} className="grid grid-cols-[96px_1fr] gap-3 items-start">
                    <dt className="text-slate-500 dark:text-slate-300 font-normal">{row.label}</dt>
                    <dd>
                      <button
                        type="button"
                        onClick={() => void copyValue(row.copy)}
                        title="Tap to copy to clipboard"
                        className="text-left text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-sky-400 break-all tabular-nums transition-colors cursor-pointer"
                      >
                        {row.value}
                      </button>
                    </dd>
                  </div>
                ))}
              </dl>

              {/* Group 2: Permissions */}
              <div className="grid grid-cols-[96px_1fr] gap-3 items-start">
                <span className="text-slate-500 dark:text-slate-300">Permissions</span>
                <button
                  type="button"
                  onClick={() => void copyValue(resolvedPermDisplay)}
                  title="Tap to copy permissions"
                  className="text-left font-mono text-[13.5px] text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-sky-400 cursor-pointer"
                >
                  {resolvedPermDisplay}
                </button>
              </div>

              {/* Group 3: Owner & Group */}
              <dl className="space-y-2">
                <div className="grid grid-cols-[96px_1fr] gap-3 items-start">
                  <dt className="text-slate-500 dark:text-slate-300">Owner</dt>
                  <dd>
                    <button
                      type="button"
                      onClick={() => void copyValue(details?.ownerName || 'u0_a0')}
                      className="text-left text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-sky-400 cursor-pointer"
                    >
                      {details?.ownerName || 'u0_a0'}
                    </button>
                  </dd>
                </div>
                <div className="grid grid-cols-[96px_1fr] gap-3 items-start">
                  <dt className="text-slate-500 dark:text-slate-300">Group</dt>
                  <dd>
                    <button
                      type="button"
                      onClick={() => void copyValue(details?.groupName || 'media_rw')}
                      className="text-left text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-sky-400 cursor-pointer"
                    >
                      {details?.groupName || 'media_rw'}
                    </button>
                  </dd>
                </div>
              </dl>

              {/* Group 4: Folder Counts OR File SHA-256 */}
              {item.isDirectory ? (
                <dl className="space-y-2">
                  <div className="grid grid-cols-[96px_1fr] gap-3 items-start">
                    <dt className="text-slate-500 dark:text-slate-300">File Count</dt>
                    <dd className="tabular-nums text-slate-900 dark:text-slate-100">
                      {details?.fileCount ?? 0}
                    </dd>
                  </div>
                  <div className="grid grid-cols-[96px_1fr] gap-3 items-start">
                    <dt className="text-slate-500 dark:text-slate-300">Folder Count</dt>
                    <dd className="tabular-nums text-slate-900 dark:text-slate-100">
                      {details?.folderCount ?? 0}
                    </dd>
                  </div>
                </dl>
              ) : (
                details?.sha256 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-white/10 space-y-1">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>SHA-256</span>
                      <button
                        type="button"
                        onClick={() => void copyValue(details.sha256!)}
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-sky-400 font-medium hover:underline cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        Copy
                      </button>
                    </div>
                    <div className="font-mono text-[11px] bg-slate-100 dark:bg-black/25 p-2 rounded-lg break-all text-slate-700 dark:text-slate-300">
                      {details.sha256}
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>

        {/* Footer: MORE (left, with popup menu) + CLOSE (right) */}
        <div className="px-6 py-4 flex items-center justify-between relative">
          <div className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              className="px-2 py-1.5 rounded-lg text-sm font-semibold tracking-wide text-blue-600 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-sky-500/10 uppercase cursor-pointer"
            >
              MORE
            </button>

            {moreMenuOpen && (
              <>
                <div
                  onClick={() => setMoreMenuOpen(false)}
                  className="fixed inset-0 z-10"
                />
                <div
                  role="menu"
                  aria-label="More property actions"
                  className="absolute left-0 top-10 z-20 w-52 rounded-xl bg-white dark:bg-[#3a3b40] border border-slate-200 dark:border-white/10 shadow-2xl py-1.5 text-[15px]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={openModifyTime}
                    className="w-full px-4 py-3 text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                  >
                    Modify time
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={openPermissions}
                    className="w-full px-4 py-3 text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                  >
                    Permissions
                  </button>
                  {!item.isDirectory && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onClose();
                        onOpenWith(item);
                      }}
                      className="w-full px-4 py-3 text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      Open with...
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={openOwnerGroup}
                    className="w-full px-4 py-3 text-left text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                  >
                    Owner and group
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1.5 rounded-lg text-sm font-semibold tracking-wide text-blue-600 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-sky-500/10 uppercase cursor-pointer"
          >
            CLOSE
          </button>
        </div>
      </div>

      {/* Sub-Dialog 1: Modify Time (MT Manager Reference Screenshot 2) */}
      {subDialog === 'modify_time' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Modify time"
          className="fixed inset-0 z-[60] bg-black/55 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveModifyTime}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#38393e] border border-slate-200 dark:border-white/10 shadow-2xl p-6 space-y-5"
          >
            <h3 className="text-xl font-semibold text-slate-900 dark:text-white">
              Modify time
            </h3>

            <div className="space-y-1.5">
              <input
                type="text"
                autoFocus
                aria-label="Modified timestamp"
                value={timeInput}
                onChange={(e) => {
                  setTimeInput(e.target.value);
                  setTimeError(null);
                }}
                placeholder="YYYY-MM-DD HH:mm:ss"
                className="w-full bg-transparent border-b-2 border-blue-500 dark:border-sky-400 pb-1.5 text-base font-mono text-slate-900 dark:text-white focus:outline-none"
              />
              {timeError && (
                <p className="text-xs text-rose-500 dark:text-rose-400">{timeError}</p>
              )}
            </div>

            {item.isDirectory && (
              <div className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applySubFiles}
                    onChange={(e) => setApplySubFiles(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Also apply to all sub-files</span>
                </label>
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applySubFolders}
                    onChange={(e) => setApplySubFolders(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Also apply to all sub-folders</span>
                </label>
              </div>
            )}

            <div className="pt-2 flex items-center justify-between gap-2 text-sm font-semibold">
              <button
                type="button"
                onClick={() => {
                  setTimeInput(formatMtDateTime(Date.now()));
                  setTimeError(null);
                }}
                className="px-1.5 py-1 text-blue-600 dark:text-sky-400 hover:underline uppercase cursor-pointer"
              >
                CURRENT TIME
              </button>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setSubDialog(null)}
                  className="px-1.5 py-1 text-blue-600 dark:text-sky-400 hover:underline uppercase cursor-pointer"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-1.5 py-1 text-blue-600 dark:text-sky-400 hover:underline uppercase disabled:opacity-50 cursor-pointer"
                >
                  {saving ? '...' : 'OK'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Sub-Dialog 2: Permissions / chmod (MT Manager Reference Screenshot 6) */}
      {subDialog === 'permissions' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Permissions"
          className="fixed inset-0 z-[60] bg-black/55 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSavePermissions}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#38393e] border border-slate-200 dark:border-white/10 shadow-2xl p-6 space-y-5"
          >
            <h3 className="text-xl font-semibold text-slate-900 dark:text-white">
              Permissions
            </h3>

            {/* 3x3 Owner / Group / Other x Read / Write / Exec Matrix */}
            <div className="grid grid-cols-[1fr_56px_56px_56px] gap-y-3 items-center text-sm">
              <div />
              <div className="text-center text-slate-600 dark:text-slate-300 font-medium">Read</div>
              <div className="text-center text-slate-600 dark:text-slate-300 font-medium">Write</div>
              <div className="text-center text-slate-600 dark:text-slate-300 font-medium">Exec</div>

              {(
                [
                  { label: 'Owner', r: 'ownerRead', w: 'ownerWrite', x: 'ownerExec' },
                  { label: 'Group', r: 'groupRead', w: 'groupWrite', x: 'groupExec' },
                  { label: 'Other', r: 'otherRead', w: 'otherWrite', x: 'otherExec' },
                ] as const
              ).map((row) => (
                <React.Fragment key={row.label}>
                  <div className="text-slate-800 dark:text-slate-100 font-medium">{row.label}</div>
                  <div className="flex justify-center">
                    <input
                      type="checkbox"
                      aria-label={`${row.label} Read`}
                      checked={permBits[row.r]}
                      onChange={() => togglePermBit(row.r)}
                      className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                    />
                  </div>
                  <div className="flex justify-center">
                    <input
                      type="checkbox"
                      aria-label={`${row.label} Write`}
                      checked={permBits[row.w]}
                      onChange={() => togglePermBit(row.w)}
                      className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                    />
                  </div>
                  <div className="flex justify-center">
                    <input
                      type="checkbox"
                      aria-label={`${row.label} Exec`}
                      checked={permBits[row.x]}
                      onChange={() => togglePermBit(row.x)}
                      className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                    />
                  </div>
                </React.Fragment>
              ))}
            </div>

            {/* Special Permissions */}
            <div className="space-y-3">
              <div className="text-center text-xs text-slate-500 dark:text-slate-300 tracking-wide">
                ---- Special Permissions ----
              </div>
              <div className="flex items-center justify-between gap-2 text-sm text-slate-800 dark:text-slate-100">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={permBits.setUid}
                    onChange={() => togglePermBit('setUid')}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Set UID</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={permBits.setGid}
                    onChange={() => togglePermBit('setGid')}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Set GID</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={permBits.sticky}
                    onChange={() => togglePermBit('sticky')}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Sticky</span>
                </label>
              </div>
            </div>

            {/* Live Symbolic + Editable Octal Preview: rwxrws---(2770) */}
            <div className="flex items-center justify-center gap-0.5 font-mono text-base text-slate-900 dark:text-slate-100">
              <span>{bitsToSymbolicRwx(permBits)}(</span>
              <input
                type="text"
                aria-label="Octal permission code"
                value={octalEditValue}
                onChange={(e) => handleOctalInputChange(e.target.value)}
                maxLength={4}
                className="w-12 text-center bg-transparent border-b border-slate-500 dark:border-slate-300 focus:border-blue-500 focus:outline-none font-mono"
              />
              <span>)</span>
            </div>

            {item.isDirectory && (
              <div className="space-y-2.5 text-sm text-slate-700 dark:text-slate-200">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applySubFiles}
                    onChange={(e) => setApplySubFiles(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Also apply to all sub-files</span>
                </label>
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applySubFolders}
                    onChange={(e) => setApplySubFolders(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Also apply to all sub-folders</span>
                </label>
              </div>
            )}

            <div className="pt-1 flex items-center justify-end gap-5 text-sm font-semibold">
              <button
                type="button"
                onClick={() => setSubDialog(null)}
                className="px-1.5 py-1 text-blue-600 dark:text-sky-400 hover:underline uppercase cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-1.5 py-1 text-blue-600 dark:text-sky-400 hover:underline uppercase disabled:opacity-50 cursor-pointer"
              >
                {saving ? '...' : 'OK'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sub-Dialog 3: Owner and Group / chown (MT Manager Reference Screenshot 7) */}
      {subDialog === 'owner_group' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Owner and group"
          className="fixed inset-0 z-[60] bg-black/55 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveOwnerGroup}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#38393e] border border-slate-200 dark:border-white/10 shadow-2xl p-6 space-y-5"
          >
            <h3 className="text-xl font-semibold text-slate-900 dark:text-white truncate">
              {item.name}
            </h3>

            <div className="space-y-4">
              <label className="grid grid-cols-[64px_1fr] items-center gap-3">
                <span className="text-sm text-slate-600 dark:text-slate-300">Owner</span>
                <div className="relative">
                  <select
                    aria-label="Owner"
                    value={selectedUid}
                    onChange={(e) => setSelectedUid(Number(e.target.value))}
                    className="w-full appearance-none bg-transparent border-b border-slate-300 dark:border-white/20 py-1.5 pr-7 text-sm text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none cursor-pointer"
                  >
                    {ownerOptions.map((opt) => (
                      <option
                        key={opt.id}
                        value={opt.id}
                        className="bg-white dark:bg-[#2a2b2f] text-slate-900 dark:text-white"
                      >
                        {opt.name} - {opt.id}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-1 top-1/2 -translate-y-1/2" />
                </div>
              </label>

              <label className="grid grid-cols-[64px_1fr] items-center gap-3">
                <span className="text-sm text-slate-600 dark:text-slate-300">Group</span>
                <div className="relative">
                  <select
                    aria-label="Group"
                    value={selectedGid}
                    onChange={(e) => setSelectedGid(Number(e.target.value))}
                    className="w-full appearance-none bg-transparent border-b border-slate-300 dark:border-white/20 py-1.5 pr-7 text-sm text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none cursor-pointer"
                  >
                    {groupOptions.map((opt) => (
                      <option
                        key={opt.id}
                        value={opt.id}
                        className="bg-white dark:bg-[#2a2b2f] text-slate-900 dark:text-white"
                      >
                        {opt.name} - {opt.id}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-1 top-1/2 -translate-y-1/2" />
                </div>
              </label>
            </div>

            {item.isDirectory && (
              <div className="space-y-2.5 text-sm text-slate-700 dark:text-slate-200">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applySubFiles}
                    onChange={(e) => setApplySubFiles(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Also apply to all sub-files</span>
                </label>
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applySubFolders}
                    onChange={(e) => setApplySubFolders(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Also apply to all sub-folders</span>
                </label>
              </div>
            )}

            <div className="pt-1 flex items-center justify-end gap-5 text-sm font-semibold">
              <button
                type="button"
                onClick={() => setSubDialog(null)}
                className="px-1.5 py-1 text-blue-600 dark:text-sky-400 hover:underline uppercase cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-1.5 py-1 text-blue-600 dark:text-sky-400 hover:underline uppercase disabled:opacity-50 cursor-pointer"
              >
                {saving ? '...' : 'OK'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
