import React, { useEffect, useState } from 'react';
import { Copy, Info, Layers, X } from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatDateTime } from '../lib/format';
import type { StorageItem } from '../types/fileManager';

interface PropertiesModalProps {
  item: StorageItem;
  onClose: () => void;
  onOpenWith: (item: StorageItem) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const PropertiesModal: React.FC<PropertiesModalProps> = ({
  item,
  onClose,
  onOpenWith,
  onNotify,
}) => {
  const [details, setDetails] = useState<{
    size: number;
    modifiedAt: number;
    createdAt: number;
    mimeType: string;
    sha256: string | null;
    permissions: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api
      .getProperties(item.storageProviderId, item.accountId, item.path)
      .then((res) => {
        if (!cancelled) setDetails(res);
      })
      .catch((err) => {
        if (!cancelled) onNotify((err as Error).message, 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item, onNotify]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Properties of ${item.name}`}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <Info className="w-4 h-4 text-blue-500" />
            Properties
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close properties"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-sm">
          {loading ? (
            <div className="py-6 text-center text-slate-500">Computing metadata & SHA-256...</div>
          ) : (
            <dl className="space-y-2.5">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Name</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 text-right break-all">
                  {item.name}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Logical Path</dt>
                <dd className="font-mono text-xs text-slate-800 dark:text-slate-200 text-right break-all">
                  /{item.path}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Storage Provider</dt>
                <dd className="font-mono text-xs text-slate-800 dark:text-slate-200">
                  {item.storageProviderId}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">MIME Type</dt>
                <dd className="font-mono text-xs text-slate-800 dark:text-slate-200">
                  {details?.mimeType || item.mimeType}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Size</dt>
                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatBytes(details?.size ?? item.size)} ({(details?.size ?? item.size).toLocaleString()} bytes)
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Modified</dt>
                <dd className="tabular-nums text-slate-800 dark:text-slate-200">
                  {formatDateTime(details?.modifiedAt ?? item.modifiedAt)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Created</dt>
                <dd className="tabular-nums text-slate-800 dark:text-slate-200">
                  {formatDateTime(details?.createdAt ?? item.createdAt)}
                </dd>
              </div>
              {details?.permissions && (
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">POSIX Mode</dt>
                  <dd className="font-mono text-xs text-slate-800 dark:text-slate-200">
                    0{details.permissions}
                  </dd>
                </div>
              )}
              {details?.sha256 && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between">
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      SHA-256 Digest
                    </dt>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(details.sha256!);
                        onNotify('Copied SHA-256 hash', 'info');
                      }}
                      className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <Copy className="w-3 h-3" />
                      Copy
                    </button>
                  </div>
                  <dd className="font-mono text-[11px] bg-slate-50 dark:bg-slate-900 p-2.5 rounded-lg break-all text-slate-700 dark:text-slate-300">
                    {details.sha256}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center">
          {!item.isDirectory ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWith(item);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Layers className="w-3.5 h-3.5" />
              Open with...
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white text-xs font-medium hover:bg-slate-800"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
