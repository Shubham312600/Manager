import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatRelativeTime } from '../lib/format';
import type { StorageItem } from '../types/fileManager';
import { FileIcon } from './FileIcon';

interface GlobalSearchModalProps {
  onClose: () => void;
  onOpenFile: (item: StorageItem) => void;
  onOpenFolder: (folderPath: string) => void;
}

const CATEGORIES = [
  { id: '', label: 'All' },
  { id: 'images', label: 'Images' },
  { id: 'videos', label: 'Videos' },
  { id: 'documents', label: 'Documents' },
  { id: 'audio', label: 'Music' },
  { id: 'archives', label: 'Archives' },
  { id: 'apps', label: 'Apps' },
];

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  onClose,
  onOpenFile,
  onOpenFolder,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [results, setResults] = useState<StorageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasFilter = query.trim().length > 0 || category.length > 0;

  useEffect(() => {
    if (!hasFilter) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.search({
          providerId: 'local_internal',
          accountId: null,
          basePath: '',
          q: query.trim(),
          category: category || undefined,
          showHidden: false,
        });
        if (active) setResults(res.results || []);
      } catch (err) {
        if (active) {
          setResults([]);
          setError(err instanceof Error ? err.message : 'Search failed.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, category, hasFilter]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center p-3 sm:p-6 pt-10 sm:pt-16"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global file search"
        className="w-full max-w-2xl rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
      >
        {/* Search Header */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <Search className="w-5 h-5 text-blue-500 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search files and folders across Internal Storage..."
            className="flex-1 bg-transparent text-sm sm:text-base text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id || 'all'}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                category === cat.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Searching storage...
            </div>
          ) : error ? (
            <div className="p-8 text-center text-sm text-rose-600 dark:text-rose-400">
              {error}
            </div>
          ) : !hasFilter ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Type a keyword or select a category above to search Internal Storage.
            </div>
          ) : results.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No matching files found.
            </div>
          ) : (
            <>
              {results.slice(0, 60).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    if (item.isDirectory) {
                      onOpenFolder(item.path);
                    } else {
                      onOpenFile(item);
                    }
                  }}
                  className="w-full px-4 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors text-left cursor-pointer"
                >
                  <FileIcon
                    isDirectory={item.isDirectory}
                    extension={item.extension}
                    mimeType={item.mimeType}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                      {item.parentId || 'Internal Storage'}
                      {!item.isDirectory ? ` · ${formatBytes(item.size)}` : ''} ·{' '}
                      {formatRelativeTime(item.modifiedAt)}
                    </div>
                  </div>
                </button>
              ))}
              {results.length > 60 && (
                <div className="px-4 py-3 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/50">
                  Showing first 60 of {results.length} matches — refine your search query to narrow
                  results.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
