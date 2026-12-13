import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  BLUEPRINT_LIMITS,
  clampInt,
  sanitizeFirestoreId,
  truncateString,
} from './googleDriveHelpers';
import type { UserPreferences } from '../types/fileManager';

export interface CloudProfileDoc {
  ownerId: string;
  displayName: string;
  email: string;
  photoURL?: string;
  theme: 'light' | 'dark' | 'system';
  showHiddenFiles: boolean;
  defaultOrderingMode: 'manual' | 'auto' | 'custom_groups';
  defaultViewMode: 'list' | 'grid';
  gridColumns: number;
  recycleBinRetentionDays: number;
  confirmBeforeDelete: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const SUPPORTED_CLOUD_BOOKMARK_PROVIDERS = [
  'local_internal',
  'cloud_gdrive',
  'cloud_webdav',
] as const;

export type SupportedCloudBookmarkProvider = (typeof SUPPORTED_CLOUD_BOOKMARK_PROVIDERS)[number];

export interface CloudBookmarkDoc {
  id: string;
  ownerId: string;
  label: string;
  providerId: SupportedCloudBookmarkProvider | 'legacy_unsupported';
  targetPath: string;
  driveFolderId?: string;
  isLegacyUnsupported?: boolean;
  legacyProviderId?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export function isSupportedCloudBookmarkProvider(
  providerId: unknown
): providerId is SupportedCloudBookmarkProvider {
  return (
    typeof providerId === 'string' &&
    (SUPPORTED_CLOUD_BOOKMARK_PROVIDERS as readonly string[]).includes(providerId)
  );
}

/**
 * Safely normalizes stored Firestore bookmark records.
 * Existing legacy records (for example obsolete `cloud_sandbox` bookmarks) are flagged
 * explicitly as `legacy_unsupported` without crashing or silently remapping to real providers.
 */
export function normalizeCloudBookmarkRecord(
  id: string,
  data: Record<string, unknown>
): CloudBookmarkDoc {
  const rawProvider = typeof data.providerId === 'string' ? data.providerId : '';
  const supported = isSupportedCloudBookmarkProvider(rawProvider);
  return {
    id,
    ownerId: String(data.ownerId || ''),
    label: String(data.label || 'Bookmark'),
    providerId: supported ? rawProvider : 'legacy_unsupported',
    targetPath: String(data.targetPath || ''),
    driveFolderId: typeof data.driveFolderId === 'string' ? data.driveFolderId : undefined,
    ...(supported
      ? { isLegacyUnsupported: false }
      : { isLegacyUnsupported: true, legacyProviderId: rawProvider || 'unknown' }),
    createdAtMs: tsToMillis(data.createdAt),
    updatedAtMs: tsToMillis(data.updatedAt),
  };
}

export interface DriveFavoriteDoc {
  id: string;
  ownerId: string;
  driveFileId: string;
  name: string;
  mimeType: string;
  size: number;
  webViewLink?: string;
  note?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type CloudActivityAction =
  | 'drive_upload'
  | 'drive_mkdir'
  | 'drive_rename'
  | 'drive_edit'
  | 'drive_trash'
  | 'drive_restore'
  | 'drive_delete'
  | 'drive_download'
  | 'drive_import_local'
  | 'settings_sync';

export interface CloudActivityDoc {
  id: string;
  ownerId: string;
  action: CloudActivityAction;
  targetName: string;
  targetId?: string;
  status: 'completed' | 'failed';
  createdAtMs: number;
}

function tsToMillis(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return Date.now();
}

export async function fetchUserCloudProfile(uid: string): Promise<CloudProfileDoc | null> {
  const path = `users/${uid}/private/profile`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
    if (!snap.exists()) return null;
    return snap.data() as CloudProfileDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserCloudProfile(
  user: User,
  prefs: UserPreferences
): Promise<void> {
  const uid = user.uid;
  const path = `users/${uid}/private/profile`;
  const ref = doc(db, 'users', uid, 'private', 'profile');

  const safeFields = {
    displayName: truncateString(user.displayName || 'Nexus User', BLUEPRINT_LIMITS.displayNameMaxLength),
    email: truncateString(user.email || '', BLUEPRINT_LIMITS.emailMaxLength),
    ...(user.photoURL
      ? { photoURL: truncateString(user.photoURL, BLUEPRINT_LIMITS.photoUrlMaxLength) }
      : {}),
    theme: prefs.theme,
    showHiddenFiles: Boolean(prefs.showHiddenFiles),
    defaultOrderingMode: prefs.defaultOrderingMode,
    defaultViewMode: prefs.defaultViewMode,
    gridColumns: clampInt(prefs.gridColumns, BLUEPRINT_LIMITS.gridColumnsMin, BLUEPRINT_LIMITS.gridColumnsMax),
    recycleBinRetentionDays: clampInt(
      prefs.recycleBinRetentionDays,
      BLUEPRINT_LIMITS.retentionMin,
      BLUEPRINT_LIMITS.retentionMax
    ),
    confirmBeforeDelete: Boolean(prefs.confirmBeforeDelete),
    updatedAt: serverTimestamp(),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, safeFields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...safeFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listCloudBookmarks(uid: string): Promise<CloudBookmarkDoc[]> {
  const path = `users/${uid}/bookmarks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'bookmarks'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => normalizeCloudBookmarkRecord(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCloudBookmark(
  uid: string,
  input: {
    label: string;
    providerId: SupportedCloudBookmarkProvider;
    targetPath: string;
    driveFolderId?: string;
  }
): Promise<string> {
  if (!isSupportedCloudBookmarkProvider(input.providerId)) {
    throw new Error(
      `Unsupported bookmark provider "${String(input.providerId)}". Only local_internal, cloud_gdrive, and cloud_webdav are allowed.`
    );
  }
  const bookmarkId = sanitizeFirestoreId(`bm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const path = `users/${uid}/bookmarks/${bookmarkId}`;
  const cleanLabel = truncateString(input.label.trim() || 'Folder', BLUEPRINT_LIMITS.bookmarkLabelMaxLength);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    label: cleanLabel,
    providerId: input.providerId,
    targetPath: truncateString(input.targetPath, BLUEPRINT_LIMITS.targetPathMaxLength),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.driveFolderId) {
    payload.driveFolderId = truncateString(input.driveFolderId, BLUEPRINT_LIMITS.idMaxLength);
  }
  try {
    await setDoc(doc(db, 'users', uid, 'bookmarks', bookmarkId), payload);
    return bookmarkId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCloudBookmark(uid: string, bookmarkId: string): Promise<void> {
  const path = `users/${uid}/bookmarks/${bookmarkId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'bookmarks', bookmarkId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listDriveFavorites(uid: string): Promise<DriveFavoriteDoc[]> {
  const path = `users/${uid}/driveFavorites`;
  try {
    const q = query(
      collection(db, 'users', uid, 'driveFavorites'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        driveFileId: String(data.driveFileId),
        name: String(data.name),
        mimeType: String(data.mimeType),
        size: Number(data.size || 0),
        webViewLink: typeof data.webViewLink === 'string' ? data.webViewLink : undefined,
        note: typeof data.note === 'string' ? data.note : undefined,
        createdAtMs: tsToMillis(data.createdAt),
        updatedAtMs: tsToMillis(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertDriveFavorite(
  uid: string,
  input: {
    driveFileId: string;
    name: string;
    mimeType: string;
    size: number;
    webViewLink?: string;
    note?: string;
  }
): Promise<void> {
  const safeId = sanitizeFirestoreId(input.driveFileId);
  const path = `users/${uid}/driveFavorites/${safeId}`;
  const ref = doc(db, 'users', uid, 'driveFavorites', safeId);

  const mutableFields: Record<string, unknown> = {
    name: truncateString(input.name.trim() || 'Untitled', BLUEPRINT_LIMITS.driveFileNameMaxLength),
    mimeType: truncateString(input.mimeType || 'application/octet-stream', BLUEPRINT_LIMITS.mimeTypeMaxLength),
    size: Math.max(0, Math.floor(Number.isFinite(input.size) ? input.size : 0)),
    updatedAt: serverTimestamp(),
  };
  if (input.webViewLink) {
    mutableFields.webViewLink = truncateString(input.webViewLink, BLUEPRINT_LIMITS.webViewLinkMaxLength);
  }
  if (input.note !== undefined) {
    mutableFields.note = truncateString(input.note, BLUEPRINT_LIMITS.noteMaxLength);
  }

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        driveFileId: safeId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDriveFavorite(uid: string, favoriteId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(favoriteId);
  const path = `users/${uid}/driveFavorites/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'driveFavorites', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listCloudActivity(uid: string): Promise<CloudActivityDoc[]> {
  const path = `users/${uid}/activity`;
  try {
    const q = query(
      collection(db, 'users', uid, 'activity'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        action: data.action as CloudActivityAction,
        targetName: String(data.targetName),
        targetId: typeof data.targetId === 'string' ? data.targetId : undefined,
        status: data.status as 'completed' | 'failed',
        createdAtMs: tsToMillis(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function logCloudActivity(
  uid: string,
  input: {
    action: CloudActivityAction;
    targetName: string;
    targetId?: string;
    status: 'completed' | 'failed';
  }
): Promise<void> {
  const activityId = sanitizeFirestoreId(`act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const path = `users/${uid}/activity/${activityId}`;
  const payload: Record<string, unknown> = {
    ownerId: uid,
    action: input.action,
    targetName: truncateString(input.targetName.trim() || 'Item', BLUEPRINT_LIMITS.driveFileNameMaxLength),
    status: input.status,
    createdAt: serverTimestamp(),
  };
  if (input.targetId) {
    payload.targetId = truncateString(input.targetId, BLUEPRINT_LIMITS.idMaxLength);
  }
  try {
    await setDoc(doc(db, 'users', uid, 'activity', activityId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
