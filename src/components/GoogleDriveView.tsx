import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  ChevronRight,
  Clock,
  Cloud,
  Download,
  Edit3,
  ExternalLink,
  Folder,
  FolderPlus,
  HardDriveDownload,
  LayoutGrid,
  List,
  Pin,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { api } from '../lib/api';
import { formatBytes, formatDateTime, formatRelativeTime } from '../lib/format';
import {
  computeQuotaPercent,
  getDriveTypeLabel,
  getExtensionFromDriveFile,
  isDriveFolder,
  isDriveTextEditable,
  isDriveTextReadable,
  validateDriveItemName,
  type DriveFileSummary,
  type DriveSectionFilter,
} from '../lib/googleDriveHelpers';
import {
  createDriveFolder,
  deleteDriveFilePermanently,
  downloadDriveBlob,
  DriveAuthError,
  getDriveAbout,
  listDriveFiles,
  readDriveTextContent,
  renameDriveFile,
  setDriveFileStarred,
  setDriveFileTrashed,
  updateDriveTextContent,
  uploadFileToDrive,
  type DriveAboutInfo,
} from '../lib/googleDriveService';
import { FileIcon } from './FileIcon';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleDriveViewProps {
  initialFolderId?: string;
  initialFolderName?: string;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onLocalFilesChanged: () => void;
}

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface PendingConfirmAction {
  title: string;
  description: string;
  items?: string[];
  confirmLabel: string;
  tone: 'danger' | 'primary';
  execute: () => Promise<void>;
}

export const GoogleDriveView: React.FC<GoogleDriveViewProps> = ({
  initialFolderId,
  initialFolderName,
  onNotify,
  onLocalFilesChanged,
}) => {
  const {
    user,
    authReady,
    hasDriveToken,
    isLoggingIn,
    authError,
    cloudBookmarks,
    driveFavorites,
    signInWithGoogle,
    getDriveToken,
    invalidateDriveToken,
    addCloudBookmark,
    removeCloudBookmark,
    saveDriveFavorite,
    removeDriveFavorite,
    recordCloudActivity,
  } = useFirebase();

  const [section, setSection] = useState<DriveSectionFilter | 'pinned'>('my_drive');
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>(() =>
    initialFolderId && initialFolderId !== 'root'
      ? [
          { id: 'root', name: 'My Drive' },
          { id: initialFolderId, name: initialFolderName || 'Folder' },
        ]
      : [{ id: 'root', name: 'My Drive' }]
  );
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

  const [about, setAbout] = useState<DriveAboutInfo | null>(null);
  const [files, setFiles] = useState<DriveFileSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveFileSummary | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [editorTarget, setEditorTarget] = useState<{
    file: DriveFileSummary;
    content: string;
    originalContent: string;
    readOnly: boolean;
    loading: boolean;
  } | null>(null);
  const [pinTarget, setPinTarget] = useState<{
    file: DriveFileSummary;
    note: string;
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [executingConfirm, setExecutingConfirm] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);
  const currentFolder = breadcrumbs[breadcrumbs.length - 1] || { id: 'root', name: 'My Drive' };

  useEffect(() => {
    if (initialFolderId && initialFolderId !== 'root') {
      setSection('my_drive');
      setBreadcrumbs([
        { id: 'root', name: 'My Drive' },
        { id: initialFolderId, name: initialFolderName || 'Bookmarked Folder' },
      ]);
    }
  }, [initialFolderId, initialFolderName]);

  const withValidToken = useCallback(async (): Promise<string | null> => {
    const token = await getDriveToken();
    if (!token) {
      invalidateDriveToken();
      return null;
    }
    return token;
  }, [getDriveToken, invalidateDriveToken]);

  const handleDriveError = useCallback(
    (err: unknown) => {
      if (err instanceof DriveAuthError) {
        invalidateDriveToken();
        setErrorMsg(err.message);
        onNotify(err.message, 'error');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Google Drive operation failed.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    },
    [invalidateDriveToken, onNotify]
  );

  const loadDriveAbout = useCallback(async () => {
    const token = await withValidToken();
    if (!token) return;
    try {
      const info = await getDriveAbout(token);
      setAbout(info);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        invalidateDriveToken();
      }
    }
  }, [withValidToken, invalidateDriveToken]);

  const loadFiles = useCallback(
    async (append = false, pageTokenOverride?: string | null) => {
      if (section === 'pinned') return;
      const reqId = ++loadSeqRef.current;
      const token = await withValidToken();
      if (!token || reqId !== loadSeqRef.current) return;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setSelectedIds(new Set());
      }
      setErrorMsg(null);

      try {
        const res = await listDriveFiles(token, {
          section,
          folderId: currentFolder.id,
          searchQuery: activeSearch,
          pageToken: append ? pageTokenOverride ?? nextPageToken : null,
          pageSize: 50,
        });
        if (reqId !== loadSeqRef.current) return;
        setFiles((prev) => (append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        if (reqId !== loadSeqRef.current) return;
        handleDriveError(err);
      } finally {
        if (reqId === loadSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [section, currentFolder.id, activeSearch, nextPageToken, withValidToken, handleDriveError]
  );

  useEffect(() => {
    if (user && hasDriveToken) {
      void loadDriveAbout();
    }
  }, [user, hasDriveToken, loadDriveAbout]);

  useEffect(() => {
    if (user && hasDriveToken && section !== 'pinned') {
      void loadFiles(false, null);
    }
  }, [user, hasDriveToken, section, currentFolder.id, activeSearch]);

  const handleSignIn = async () => {
    try {
      const result = await signInWithGoogle();
      if (result) {
        onNotify(`Connected Google Drive as ${result.user.email || result.user.displayName}`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
    }
  };

  const openFolder = (folder: DriveFileSummary) => {
    setActiveSearch('');
    setSearchInput('');
    if (section !== 'my_drive') {
      setSection('my_drive');
      setBreadcrumbs([
        { id: 'root', name: 'My Drive' },
        { id: folder.id, name: folder.name },
      ]);
      return;
    }
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateDriveItemName(newFolderName);
    if (!check.valid) {
      onNotify(check.error || 'Invalid folder name.', 'error');
      return;
    }
    const token = await withValidToken();
    if (!token) return;

    setNewFolderOpen(false);
    setConfirmAction({
      title: 'Create folder in Google Drive?',
      description: `Create a new folder named "${check.clean}" inside "${currentFolder.name}"?`,
      confirmLabel: 'Create Folder',
      tone: 'primary',
      execute: async () => {
        const freshToken = await withValidToken();
        if (!freshToken) return;
        const created = await createDriveFolder(freshToken, currentFolder.id, check.clean);
        await recordCloudActivity({
          action: 'drive_mkdir',
          targetName: created.name,
          targetId: created.id,
          status: 'completed',
        });
        setNewFolderName('');
        onNotify(`Created folder "${created.name}" in Google Drive`, 'success');
        await loadFiles(false, null);
      },
    });
  };

  const handleUploadSelection = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const selectedFiles = Array.from(fileList);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    setConfirmAction({
      title: `Upload ${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'} to Google Drive?`,
      description: `These files will be uploaded into "${currentFolder.name}" in your Google Drive.`,
      items: selectedFiles.map((f) => `${f.name} (${formatBytes(f.size)})`),
      confirmLabel: 'Upload to Drive',
      tone: 'primary',
      execute: async () => {
        const token = await withValidToken();
        if (!token) return;
        for (const f of selectedFiles) {
          const uploaded = await uploadFileToDrive(token, currentFolder.id, f);
          await recordCloudActivity({
            action: 'drive_upload',
            targetName: uploaded.name,
            targetId: uploaded.id,
            status: 'completed',
          });
        }
        onNotify(
          `Uploaded ${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'} to Google Drive`,
          'success'
        );
        await Promise.all([loadFiles(false, null), loadDriveAbout()]);
      },
    });
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const check = validateDriveItemName(renameValue);
    if (!check.valid) {
      onNotify(check.error || 'Invalid name.', 'error');
      return;
    }
    const target = renameTarget;
    setRenameTarget(null);

    setConfirmAction({
      title: 'Rename item in Google Drive?',
      description: `Rename "${target.name}" to "${check.clean}" in your Google Drive?`,
      confirmLabel: 'Confirm Rename',
      tone: 'primary',
      execute: async () => {
        const token = await withValidToken();
        if (!token) return;
        await renameDriveFile(token, target.id, check.clean);
        await recordCloudActivity({
          action: 'drive_rename',
          targetName: `${target.name} -> ${check.clean}`,
          targetId: target.id,
          status: 'completed',
        });
        onNotify(`Renamed "${target.name}" to "${check.clean}"`, 'success');
        await loadFiles(false, null);
      },
    });
  };

  const handleOpenTextEditor = async (file: DriveFileSummary) => {
    const token = await withValidToken();
    if (!token) return;
    setEditorTarget({
      file,
      content: '',
      originalContent: '',
      readOnly: !isDriveTextEditable(file.mimeType, file.name),
      loading: true,
    });
    try {
      const res = await readDriveTextContent(token, file);
      setEditorTarget({
        file,
        content: res.content,
        originalContent: res.content,
        readOnly: res.readOnly || !isDriveTextEditable(file.mimeType, file.name),
        loading: false,
      });
    } catch (err) {
      setEditorTarget(null);
      handleDriveError(err);
    }
  };

  const handleRequestSaveEditor = () => {
    if (!editorTarget || editorTarget.readOnly) return;
    const { file, content } = editorTarget;
    setConfirmAction({
      title: `Overwrite "${file.name}" in Google Drive?`,
      description:
        'Saving will replace the current file content stored in your Google Drive with your edited text.',
      confirmLabel: 'Save Changes',
      tone: 'primary',
      execute: async () => {
        const token = await withValidToken();
        if (!token) return;
        await updateDriveTextContent(token, file.id, content, file.mimeType || 'text/plain');
        await recordCloudActivity({
          action: 'drive_edit',
          targetName: file.name,
          targetId: file.id,
          status: 'completed',
        });
        setEditorTarget((prev) =>
          prev ? { ...prev, originalContent: content } : null
        );
        onNotify(`Saved changes to "${file.name}" in Google Drive`, 'success');
        await loadFiles(false, null);
      },
    });
  };

  const handleDownload = async (file: DriveFileSummary) => {
    const token = await withValidToken();
    if (!token) return;
    try {
      const { blob, filename } = await downloadDriveBlob(token, file);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      await recordCloudActivity({
        action: 'drive_download',
        targetName: filename,
        targetId: file.id,
        status: 'completed',
      });
      onNotify(`Downloaded "${filename}" from Google Drive`, 'success');
    } catch (err) {
      handleDriveError(err);
    }
  };

  const handleCopyToInternalStorage = async (file: DriveFileSummary) => {
    const token = await withValidToken();
    if (!token) return;
    try {
      const { blob, filename } = await downloadDriveBlob(token, file);
      const localFile = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      await api.uploadFiles('local_internal', null, 'Downloads', [localFile]);
      await recordCloudActivity({
        action: 'drive_import_local',
        targetName: filename,
        targetId: file.id,
        status: 'completed',
      });
      onLocalFilesChanged();
      onNotify(`Copied "${filename}" to Internal Storage (/Downloads)`, 'success');
    } catch (err) {
      handleDriveError(err);
    }
  };

  const handleToggleStar = (file: DriveFileSummary) => {
    const nextStarred = !file.starred;
    setConfirmAction({
      title: nextStarred ? `Star "${file.name}" in Google Drive?` : `Remove star from "${file.name}"?`,
      description: nextStarred
        ? 'This marks the file as Starred in your Google Drive account.'
        : 'This removes the Starred flag from the file in your Google Drive account.',
      confirmLabel: nextStarred ? 'Star File' : 'Remove Star',
      tone: 'primary',
      execute: async () => {
        const token = await withValidToken();
        if (!token) return;
        await setDriveFileStarred(token, file.id, nextStarred);
        onNotify(
          nextStarred ? `Starred "${file.name}"` : `Removed star from "${file.name}"`,
          'info'
        );
        await loadFiles(false, null);
      },
    });
  };

  const requestTrashFiles = (targets: DriveFileSummary[]) => {
    if (targets.length === 0) return;
    setConfirmAction({
      title: `Move ${targets.length} item${targets.length === 1 ? '' : 's'} to Google Drive Trash?`,
      description:
        'Selected items will be moved to your Google Drive Trash. You can restore them from the Trash tab later.',
      items: targets.map((f) => f.name),
      confirmLabel: 'Move to Trash',
      tone: 'danger',
      execute: async () => {
        const token = await withValidToken();
        if (!token) return;
        for (const f of targets) {
          await setDriveFileTrashed(token, f.id, true);
          await recordCloudActivity({
            action: 'drive_trash',
            targetName: f.name,
            targetId: f.id,
            status: 'completed',
          });
        }
        onNotify(
          `Moved ${targets.length} item${targets.length === 1 ? '' : 's'} to Google Drive Trash`,
          'info'
        );
        await Promise.all([loadFiles(false, null), loadDriveAbout()]);
      },
    });
  };

  const requestRestoreFiles = (targets: DriveFileSummary[]) => {
    if (targets.length === 0) return;
    setConfirmAction({
      title: `Restore ${targets.length} item${targets.length === 1 ? '' : 's'} from Google Drive Trash?`,
      description: 'Selected items will be restored to your Google Drive.',
      items: targets.map((f) => f.name),
      confirmLabel: 'Restore Items',
      tone: 'primary',
      execute: async () => {
        const token = await withValidToken();
        if (!token) return;
        for (const f of targets) {
          await setDriveFileTrashed(token, f.id, false);
          await recordCloudActivity({
            action: 'drive_restore',
            targetName: f.name,
            targetId: f.id,
            status: 'completed',
          });
        }
        onNotify(`Restored ${targets.length} item${targets.length === 1 ? '' : 's'}`, 'success');
        await Promise.all([loadFiles(false, null), loadDriveAbout()]);
      },
    });
  };

  const requestPermanentDeleteFiles = (targets: DriveFileSummary[]) => {
    if (targets.length === 0) return;
    setConfirmAction({
      title: `Permanently delete ${targets.length} item${targets.length === 1 ? '' : 's'} from Google Drive?`,
      description:
        'This permanently deletes the selected items from your Google Drive account. This action cannot be undone.',
      items: targets.map((f) => f.name),
      confirmLabel: 'Delete Permanently',
      tone: 'danger',
      execute: async () => {
        const token = await withValidToken();
        if (!token) return;
        for (const f of targets) {
          await deleteDriveFilePermanently(token, f.id);
          await recordCloudActivity({
            action: 'drive_delete',
            targetName: f.name,
            targetId: f.id,
            status: 'completed',
          });
        }
        onNotify(
          `Permanently deleted ${targets.length} item${targets.length === 1 ? '' : 's'} from Google Drive`,
          'info'
        );
        await Promise.all([loadFiles(false, null), loadDriveAbout()]);
      },
    });
  };

  const handleConfirmExecute = async () => {
    if (!confirmAction) return;
    setExecutingConfirm(true);
    try {
      await confirmAction.execute();
      setConfirmAction(null);
    } catch (err) {
      handleDriveError(err);
    } finally {
      setExecutingConfirm(false);
    }
  };

  const handleBookmarkCurrentFolder = async () => {
    try {
      await addCloudBookmark({
        label: currentFolder.name,
        providerId: 'cloud_gdrive',
        targetPath: breadcrumbs.map((b) => b.name).join(' / '),
        driveFolderId: currentFolder.id,
      });
      onNotify(`Bookmarked "${currentFolder.name}" to Firebase Cloud`, 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSavePinNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    try {
      await saveDriveFavorite({
        driveFileId: pinTarget.file.id,
        name: pinTarget.file.name,
        mimeType: pinTarget.file.mimeType,
        size: pinTarget.file.size,
        webViewLink: pinTarget.file.webViewLink,
        note: pinTarget.note.trim(),
      });
      onNotify(`Pinned "${pinTarget.file.name}" to Firebase Firestore`, 'success');
      setPinTarget(null);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const selectedFiles = files.filter((f) => selectedIds.has(f.id));
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // ==================== Auth Gate View ====================
  if (!authReady) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11192c] p-8 animate-pulse space-y-4">
          <div className="h-6 w-48 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-96 rounded bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    );
  }

  if (!user || !hasDriveToken) {
    return (
      <div className="p-4 sm:p-5 lg:p-8 max-w-5xl mx-auto space-y-6">
        <div className="rounded-3xl border border-indigo-200/80 dark:border-indigo-500/25 bg-white dark:bg-[#11192c] p-6 lg:p-10 space-y-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <span className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500/15 to-violet-500/20 text-indigo-600 dark:text-violet-400 inline-flex items-center justify-center shrink-0">
                <Cloud className="w-6 h-6" />
              </span>
              <div>
                <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
                  Google Drive
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-xl">
                  {user
                    ? `Signed into Firebase as ${user.email || user.displayName}. Authorize your session to access live Google Drive files (access tokens stay strictly in memory and clear on reload).`
                    : 'Sign in with Google to browse, search, upload, download, edit, and organize your Google Drive files directly inside ZManager, with preferences and bookmarks synced via Firebase.'}
                </p>
              </div>
            </div>
          </div>

          {authError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 p-3.5 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <GoogleSignInButton
              onClick={handleSignIn}
              loading={isLoggingIn}
              label={user ? 'Reconnect Google Drive' : 'Sign in with Google'}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Full Drive File Browser
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Browse My Drive, Shared with me, Starred, Recent, and Trash with live search and
                Google Docs/Sheets/Slides export.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Safe Confirmed Edits
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Upload, create folders, rename, edit text files, or delete with explicit
                confirmation before any Drive mutation.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Firebase Cloud Sync
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Sync workspace preferences, Drive folder bookmarks, pinned file notes, and activity
                history privately in Firestore.
              </p>
            </div>
          </div>
        </div>

        {/* If user is signed into Firebase already, show their synced Firestore pinned items & bookmarks */}
        {user && (cloudBookmarks.length > 0 || driveFavorites.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Firebase Cloud Bookmarks ({cloudBookmarks.length})
              </h2>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {cloudBookmarks.map((bm) => (
                  <li key={bm.id} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {bm.label}
                    </span>
                    <span className="text-slate-500 font-mono truncate">{bm.targetPath}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pinned Drive Items ({driveFavorites.length})
              </h2>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {driveFavorites.map((fav) => (
                  <li key={fav.id} className="py-2">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {fav.name}
                    </div>
                    {fav.note && (
                      <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {fav.note}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>
    );
  }

  // ==================== Authenticated Live Google Drive Browser ====================
  const quotaPercent = about
    ? computeQuotaPercent(about.storageQuota.usage, about.storageQuota.limit)
    : 0;

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-5">
      {/* Top Bar: Account Card, Quota & Primary Actions (Reference Image 5 Right) */}
      <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-500/25 bg-white dark:bg-[#11192c] p-5 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="w-11 h-11 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-indigo-500/30 shadow-xs inline-flex items-center justify-center shrink-0 font-display font-bold text-lg text-indigo-600 dark:text-violet-400">
              G
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg sm:text-xl font-display font-bold text-slate-900 dark:text-white truncate">
                  {about?.user.emailAddress || user.email || 'Google Drive'}
                </h1>
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                  Connected
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
                {about
                  ? `${formatBytes(about.storageQuota.usage)}${
                      about.storageQuota.limit
                        ? ` of ${formatBytes(about.storageQuota.limit)} used (${quotaPercent}%)`
                        : ' used'
                    }`
                  : 'Google Drive Live Storage'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleUploadSelection(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Files
            </button>
            <button
              type="button"
              onClick={() => {
                setNewFolderName('');
                setNewFolderOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Folder
            </button>
            <button
              type="button"
              onClick={handleBookmarkCurrentFolder}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Save current Drive folder to Firebase bookmarks"
            >
              <Bookmark className="w-3.5 h-3.5" />
              Bookmark
            </button>
            <button
              type="button"
              onClick={() => void loadFiles(false, null)}
              aria-label="Refresh Google Drive files"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Storage Quota Progress Bar */}
        {about?.storageQuota.limit && (
          <div className="space-y-1">
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 dark:bg-blue-500 transition-all"
                style={{ width: `${quotaPercent > 0 ? Math.max(1, quotaPercent) : 0}%` }}
              />
            </div>
          </div>
        )}

        {/* Filter Tabs + Search + View Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div
            role="tablist"
            aria-label="Google Drive sections"
            className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80"
          >
            {(
              [
                { id: 'my_drive', label: 'My Drive', icon: Folder },
                { id: 'shared', label: 'Shared', icon: Users },
                { id: 'starred', label: 'Starred', icon: Star },
                { id: 'recent', label: 'Recent', icon: Clock },
                { id: 'trash', label: 'Trash', icon: Trash2 },
                { id: 'pinned', label: `Pinned (${driveFavorites.length})`, icon: Pin },
              ] as Array<{
                id: DriveSectionFilter | 'pinned';
                label: string;
                icon: React.ComponentType<{ className?: string }>;
              }>
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={section === t.id}
                  onClick={() => {
                    setSection(t.id);
                    setActiveSearch('');
                    setSearchInput('');
                    if (t.id === 'my_drive') {
                      setBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    section === t.id
                      ? 'bg-violet-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
            {section !== 'pinned' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setActiveSearch(searchInput.trim());
                }}
                className="relative flex-1 sm:w-64"
              >
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    if (e.target.value === '') setActiveSearch('');
                  }}
                  placeholder="Search Google Drive..."
                  aria-label="Search Google Drive files"
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
              </form>
            )}
            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                className={`p-1.5 ${
                  viewMode === 'list'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                className={`p-1.5 ${
                  viewMode === 'grid'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Breadcrumbs (My Drive) */}
        {section === 'my_drive' && !activeSearch && (
          <nav aria-label="Google Drive folder path" className="flex flex-wrap items-center gap-1 text-xs">
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.id}>
                {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                <button
                  type="button"
                  onClick={() => setBreadcrumbs((prev) => prev.slice(0, idx + 1))}
                  className={`px-2 py-1 rounded-lg font-medium ${
                    idx === breadcrumbs.length - 1
                      ? 'text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                      : 'text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
          </nav>
        )}

        {/* Bulk Selection Action Bar */}
        {selectedFiles.length > 0 && section !== 'pinned' && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-blue-600/10 border border-blue-500/30 text-xs">
            <span className="font-semibold text-blue-700 dark:text-blue-300">
              {selectedFiles.length} item{selectedFiles.length === 1 ? '' : 's'} selected
            </span>
            <div className="flex items-center gap-2">
              {section === 'trash' ? (
                <>
                  <button
                    type="button"
                    onClick={() => requestRestoreFiles(selectedFiles)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => requestPermanentDeleteFiles(selectedFiles)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium hover:bg-rose-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Permanently
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => requestTrashFiles(selectedFiles)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium hover:bg-rose-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Move to Trash
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-slate-600 dark:text-slate-300 hover:underline"
              >
                Clear
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Firebase Pinned Drive Files & Bookmarks Panel */}
      {section === 'pinned' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 font-semibold text-sm text-slate-900 dark:text-slate-100">
              Pinned Google Drive Files & Notes (Firebase Firestore)
            </div>
            {driveFavorites.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Pin any Google Drive file from your file list to save quick access and personal
                notes across devices in Firebase Firestore.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {driveFavorites.map((fav) => (
                  <li key={fav.id} className="px-5 py-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {fav.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {getDriveTypeLabel(fav.mimeType, fav.name)}
                        {fav.size > 0 ? ` · ${formatBytes(fav.size)}` : ''} · Saved{' '}
                        {formatRelativeTime(fav.updatedAtMs)}
                      </div>
                      {fav.note && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 bg-slate-50 dark:bg-slate-900/60 px-2.5 py-1.5 rounded-lg">
                          {fav.note}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {fav.webViewLink && (
                        <a
                          href={fav.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                          aria-label={`Open ${fav.name} in Google Drive`}
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await removeDriveFavorite(fav.id);
                            onNotify(`Unpinned "${fav.name}"`, 'info');
                          } catch (err) {
                            onNotify((err as Error).message || 'Failed to unpin item.', 'error');
                          }
                        }}
                        aria-label={`Remove pin for ${fav.name}`}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 font-semibold text-sm text-slate-900 dark:text-slate-100">
              Cloud Folder Bookmarks ({cloudBookmarks.length})
            </div>
            {cloudBookmarks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Click &ldquo;Bookmark&rdquo; while browsing any Google Drive folder to save it in
                Firebase Firestore.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {cloudBookmarks.map((bm) => (
                  <li key={bm.id} className="px-5 py-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (bm.driveFolderId) {
                          setSection('my_drive');
                          setBreadcrumbs(
                            bm.driveFolderId === 'root'
                              ? [{ id: 'root', name: 'My Drive' }]
                              : [
                                  { id: 'root', name: 'My Drive' },
                                  { id: bm.driveFolderId, name: bm.label },
                                ]
                          );
                        }
                      }}
                      className="text-left min-w-0 flex-1 hover:text-blue-600 dark:hover:text-blue-400"
                    >
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {bm.label}
                      </div>
                      <div className="text-xs text-slate-500 font-mono truncate">
                        {bm.targetPath}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await removeCloudBookmark(bm.id);
                          onNotify(`Removed bookmark "${bm.label}"`, 'info');
                        } catch (err) {
                          onNotify((err as Error).message || 'Failed to remove bookmark.', 'error');
                        }
                      }}
                      aria-label={`Delete cloud bookmark ${bm.label}`}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : (
        /* Live Google Drive File List / Grid */
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161d2d] overflow-hidden">
          {errorMsg && (
            <div className="px-5 py-3 bg-rose-50 dark:bg-rose-950/30 border-b border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-3">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => void loadFiles(false, null)}
                className="font-semibold underline"
              >
                Retry
              </button>
            </div>
          )}

          {loading ? (
            <div className="p-8 space-y-3 animate-pulse">
              {[1, 2, 3, 4, 5].map((n) => (
                <div key={n} className="h-11 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
              ))}
            </div>
          ) : files.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Cloud className="w-9 h-9 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {activeSearch
                  ? `No Google Drive files matching "${activeSearch}"`
                  : 'This Google Drive view is empty'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload files or create a new folder to start organizing in Google Drive.
              </p>
            </div>
          ) : viewMode === 'list' ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {files.map((file) => {
                const isDir = isDriveFolder(file.mimeType);
                const ext = getExtensionFromDriveFile(file.name, file.mimeType);
                const isPinned = driveFavorites.some((fav) => fav.driveFileId === file.id);
                const readable = isDriveTextReadable(file.mimeType, file.name);
                const checked = selectedIds.has(file.id);

                return (
                  <div
                    key={file.id}
                    className={`px-4 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                      checked ? 'bg-blue-50/60 dark:bg-blue-950/20' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(file.id)}
                      aria-label={`Select ${file.name}`}
                      className="w-4 h-4 rounded text-blue-600 shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (isDir) {
                          openFolder(file);
                        } else if (readable) {
                          void handleOpenTextEditor(file);
                        } else if (file.webViewLink) {
                          const a = document.createElement('a');
                          a.href = file.webViewLink;
                          a.target = '_blank';
                          a.rel = 'noopener noreferrer';
                          a.click();
                        }
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      {isDir ? (
                        <span className="w-10 h-10 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 inline-flex items-center justify-center shrink-0">
                          <Folder className="w-5 h-5 fill-violet-500/80 text-violet-500" />
                        </span>
                      ) : (
                        <FileIcon isDirectory={false} extension={ext} mimeType={file.mimeType} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {file.name}
                          </span>
                          {file.starred && (
                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" />
                          )}
                          {isPinned && (
                            <Pin className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          )}
                          {file.shared && (
                            <Share2 className="w-3 h-3 text-slate-400 shrink-0" />
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {getDriveTypeLabel(file.mimeType, file.name)}
                          {!isDir && file.size > 0 ? ` · ${formatBytes(file.size)}` : ''} ·{' '}
                          {formatDateTime(Date.parse(file.modifiedTime))}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {!isDir && readable && (
                        <button
                          type="button"
                          onClick={() => void handleOpenTextEditor(file)}
                          aria-label={`View or edit ${file.name}`}
                          title={isDriveTextEditable(file.mimeType, file.name) ? 'Edit text' : 'Preview text'}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}
                      {!isDir && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleDownload(file)}
                            aria-label={`Download ${file.name}`}
                            title="Download / Export"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyToInternalStorage(file)}
                            aria-label={`Copy ${file.name} to Internal Storage`}
                            title="Copy to Internal Storage (/Downloads)"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                          >
                            <HardDriveDownload className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const existingPin = driveFavorites.find((d) => d.driveFileId === file.id);
                          setPinTarget({ file, note: existingPin?.note || '' });
                        }}
                        aria-label={`Pin ${file.name} with note`}
                        title="Pin & Note (Firebase Sync)"
                        className={`p-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-700/60 ${
                          isPinned ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500'
                        }`}
                      >
                        <Pin className="w-4 h-4" />
                      </button>
                      {section !== 'trash' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleStar(file)}
                            aria-label={file.starred ? `Unstar ${file.name}` : `Star ${file.name}`}
                            title={file.starred ? 'Remove star' : 'Star in Drive'}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-amber-500 hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                          >
                            <Star
                              className={`w-4 h-4 ${
                                file.starred ? 'text-amber-500 fill-amber-500' : ''
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenameTarget(file);
                              setRenameValue(file.name);
                            }}
                            aria-label={`Rename ${file.name}`}
                            title="Rename"
                            className="px-2 py-1 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            onClick={() => requestTrashFiles([file])}
                            aria-label={`Move ${file.name} to Trash`}
                            title="Move to Trash"
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => requestRestoreFiles([file])}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                          >
                            Restore
                          </button>
                          <button
                            type="button"
                            onClick={() => requestPermanentDeleteFiles([file])}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          >
                            Delete Forever
                          </button>
                        </>
                      )}
                      {file.webViewLink && (
                        <a
                          href={file.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${file.name} in Google Drive`}
                          title="Open in Google Drive"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {files.map((file) => {
                const isDir = isDriveFolder(file.mimeType);
                const ext = getExtensionFromDriveFile(file.name, file.mimeType);
                const checked = selectedIds.has(file.id);
                return (
                  <div
                    key={file.id}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                      checked
                        ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-blue-500/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(file.id)}
                        aria-label={`Select ${file.name}`}
                        className="w-4 h-4 rounded text-blue-600"
                      />
                      <FileIcon isDirectory={isDir} extension={ext} mimeType={file.mimeType} />
                      <button
                        type="button"
                        onClick={() =>
                          section === 'trash'
                            ? requestPermanentDeleteFiles([file])
                            : requestTrashFiles([file])
                        }
                        aria-label={`Delete ${file.name}`}
                        className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (isDir) openFolder(file);
                        else if (isDriveTextReadable(file.mimeType, file.name)) {
                          void handleOpenTextEditor(file);
                        } else if (!isDir) {
                          void handleDownload(file);
                        }
                      }}
                      className="text-left"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {file.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {getDriveTypeLabel(file.mimeType, file.name)}
                        {!isDir && file.size > 0 ? ` · ${formatBytes(file.size)}` : ''}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {nextPageToken && !loading && (
            <div className="p-4 border-t border-slate-100 dark:border-slate-800 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadFiles(true, nextPageToken)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                {loadingMore ? 'Loading more...' : 'Load more files'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* New Folder Modal */}
      {newFolderOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFolderSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                New Google Drive Folder
              </h2>
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                aria-label="Close"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label htmlFor="drive-new-folder" className="block text-xs font-medium text-slate-500 mb-1">
                Folder Name (in {currentFolder.name})
              </label>
              <input
                id="drive-new-folder"
                type="text"
                autoFocus
                required
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="e.g. Project Assets"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
              >
                Continue
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Rename in Google Drive
            </h2>
            <div>
              <label htmlFor="drive-rename-input" className="block text-xs font-medium text-slate-500 mb-1">
                New Name
              </label>
              <input
                id="drive-rename-input"
                type="text"
                autoFocus
                required
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
              >
                Continue
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Text Preview / Editor Modal */}
      {editorTarget && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {editorTarget.file.name}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {editorTarget.readOnly ? 'Read-only preview from Google Drive' : 'Google Drive text editor'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!editorTarget.readOnly && (
                  <button
                    type="button"
                    disabled={editorTarget.loading || editorTarget.content === editorTarget.originalContent}
                    onClick={handleRequestSaveEditor}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save to Drive
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditorTarget(null)}
                  aria-label="Close editor"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 p-4 overflow-auto">
              {editorTarget.loading ? (
                <div className="h-64 flex items-center justify-center text-xs text-slate-500">
                  Loading file content from Google Drive...
                </div>
              ) : (
                <textarea
                  value={editorTarget.content}
                  readOnly={editorTarget.readOnly}
                  onChange={(e) =>
                    setEditorTarget((prev) => (prev ? { ...prev, content: e.target.value } : null))
                  }
                  className="w-full h-[56vh] p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pin & Note Modal (Firebase Firestore) */}
      {pinTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePinNote}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Pin & Note in Firebase
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {pinTarget.file.name}
            </p>
            <div>
              <label htmlFor="drive-pin-note" className="block text-xs font-medium text-slate-500 mb-1">
                Personal Note (max 500 chars, synced privately in Firestore)
              </label>
              <textarea
                id="drive-pin-note"
                rows={3}
                maxLength={500}
                value={pinTarget.note}
                onChange={(e) =>
                  setPinTarget((prev) => (prev ? { ...prev, note: e.target.value } : null))
                }
                placeholder="Add a reminder or summary about this Drive file..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPinTarget(null)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
              >
                Save Pin
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mandatory Explicit Confirmation Modal for All Mutating/Destructive Google Drive Actions */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161d2d] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  confirmAction.tone === 'danger' ? 'text-rose-500' : 'text-blue-500'
                }`}
              />
              <div>
                <h2
                  id="drive-confirm-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-50"
                >
                  {confirmAction.title}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  {confirmAction.description}
                </p>
              </div>
            </div>

            {confirmAction.items && confirmAction.items.length > 0 && (
              <ul className="max-h-36 overflow-y-auto rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1 text-xs font-mono text-slate-700 dark:text-slate-300">
                {confirmAction.items.slice(0, 12).map((item, idx) => (
                  <li key={`${item}-${idx}`} className="truncate">
                    • {item}
                  </li>
                ))}
                {confirmAction.items.length > 12 && (
                  <li className="text-slate-400">
                    ...and {confirmAction.items.length - 12} more item(s)
                  </li>
                )}
              </ul>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={executingConfirm}
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={executingConfirm}
                onClick={() => void handleConfirmExecute()}
                className={`px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50 ${
                  confirmAction.tone === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {executingConfirm ? 'Working...' : confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
