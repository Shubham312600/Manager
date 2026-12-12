import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  clearAccessToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from '../lib/firebase';
import {
  createCloudBookmark,
  deleteCloudBookmark,
  deleteDriveFavorite,
  fetchUserCloudProfile,
  listCloudActivity,
  listCloudBookmarks,
  listDriveFavorites,
  logCloudActivity,
  saveUserCloudProfile,
  upsertDriveFavorite,
  type CloudActivityAction,
  type CloudActivityDoc,
  type CloudBookmarkDoc,
  type CloudProfileDoc,
  type DriveFavoriteDoc,
} from '../lib/firestoreSyncService';
import type { UserPreferences } from '../types/fileManager';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  hasDriveToken: boolean;
  isLoggingIn: boolean;
  authError: string | null;
  cloudProfile: CloudProfileDoc | null;
  cloudBookmarks: CloudBookmarkDoc[];
  driveFavorites: DriveFavoriteDoc[];
  cloudActivity: CloudActivityDoc[];
  syncingCloud: boolean;
  lastSyncedAt: number | null;
  signInWithGoogle: () => Promise<{ user: User; accessToken: string } | null>;
  signOutUser: () => Promise<void>;
  getDriveToken: () => Promise<string | null>;
  invalidateDriveToken: () => void;
  refreshCloudData: () => Promise<void>;
  syncPreferencesToCloud: (prefs: UserPreferences) => Promise<void>;
  addCloudBookmark: (input: {
    label: string;
    providerId: CloudBookmarkDoc['providerId'];
    targetPath: string;
    driveFolderId?: string;
  }) => Promise<void>;
  removeCloudBookmark: (bookmarkId: string) => Promise<void>;
  saveDriveFavorite: (input: {
    driveFileId: string;
    name: string;
    mimeType: string;
    size: number;
    webViewLink?: string;
    note?: string;
  }) => Promise<void>;
  removeDriveFavorite: (favoriteId: string) => Promise<void>;
  recordCloudActivity: (input: {
    action: CloudActivityAction;
    targetName: string;
    targetId?: string;
    status: 'completed' | 'failed';
  }) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [cloudProfile, setCloudProfile] = useState<CloudProfileDoc | null>(null);
  const [cloudBookmarks, setCloudBookmarks] = useState<CloudBookmarkDoc[]>([]);
  const [driveFavorites, setDriveFavorites] = useState<DriveFavoriteDoc[]>([]);
  const [cloudActivity, setCloudActivity] = useState<CloudActivityDoc[]>([]);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  useEffect(() => {
    const unsubscribe = initAuth(
      ({ user: nextUser, accessToken, error, pendingRedirect, redirectComplete }) => {
        if (typeof pendingRedirect === 'boolean') {
          setIsLoggingIn(pendingRedirect);
        }
        if (error) {
          setAuthError(error);
        } else if (redirectComplete) {
          setAuthError(null);
        }
        setUser(nextUser);
        setHasDriveToken(Boolean(accessToken));
        if (!pendingRedirect) {
          setAuthReady(true);
        }
        if (!nextUser && !pendingRedirect) {
          setCloudProfile(null);
          setCloudBookmarks([]);
          setDriveFavorites([]);
          setCloudActivity([]);
          setLastSyncedAt(null);
        }
      }
    );
    return unsubscribe;
  }, []);

  const refreshCloudData = useCallback(async () => {
    const uid = user?.uid;
    if (!authReady || !uid) return;
    setSyncingCloud(true);
    try {
      const [profile, bookmarks, favorites, activity] = await Promise.all([
        fetchUserCloudProfile(uid),
        listCloudBookmarks(uid),
        listDriveFavorites(uid),
        listCloudActivity(uid),
      ]);
      setCloudProfile(profile);
      setCloudBookmarks(bookmarks);
      setDriveFavorites(favorites);
      setCloudActivity(activity);
      setLastSyncedAt(Date.now());
    } catch (err) {
      console.error('Failed to load Firestore cloud data:', err);
    } finally {
      setSyncingCloud(false);
    }
  }, [authReady, user?.uid]);

  useEffect(() => {
    if (authReady && user?.uid) {
      void refreshCloudData();
    }
  }, [authReady, user?.uid, refreshCloudData]);

  const signInWithGoogle = useCallback(async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      if (!result) {
        // Redirect flow initiated (Android WebView or popup-blocked browser)
        return null;
      }
      setUser(result.user);
      setHasDriveToken(Boolean(result.accessToken));
      setAuthReady(true);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setAuthError(msg);
      return null;
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await logout();
    setUser(null);
    setHasDriveToken(false);
    setCloudProfile(null);
    setCloudBookmarks([]);
    setDriveFavorites([]);
    setCloudActivity([]);
    setLastSyncedAt(null);
  }, []);

  const getDriveToken = useCallback(async () => {
    const token = await getAccessToken();
    setHasDriveToken(Boolean(token));
    return token;
  }, []);

  const invalidateDriveToken = useCallback(() => {
    clearAccessToken();
    setHasDriveToken(false);
  }, []);

  const syncPreferencesToCloud = useCallback(
    async (prefs: UserPreferences) => {
      if (!user) return;
      setSyncingCloud(true);
      try {
        await saveUserCloudProfile(user, prefs);
        await logCloudActivity(user.uid, {
          action: 'settings_sync',
          targetName: 'Workspace Preferences',
          status: 'completed',
        });
        await refreshCloudData();
      } finally {
        setSyncingCloud(false);
      }
    },
    [user, refreshCloudData]
  );

  const addCloudBookmark = useCallback(
    async (input: {
      label: string;
      providerId: CloudBookmarkDoc['providerId'];
      targetPath: string;
      driveFolderId?: string;
    }) => {
      if (!user) return;
      await createCloudBookmark(user.uid, input);
      await refreshCloudData();
    },
    [user, refreshCloudData]
  );

  const removeCloudBookmark = useCallback(
    async (bookmarkId: string) => {
      if (!user) return;
      await deleteCloudBookmark(user.uid, bookmarkId);
      setCloudBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
    },
    [user]
  );

  const saveDriveFavorite = useCallback(
    async (input: {
      driveFileId: string;
      name: string;
      mimeType: string;
      size: number;
      webViewLink?: string;
      note?: string;
    }) => {
      if (!user) return;
      await upsertDriveFavorite(user.uid, input);
      await refreshCloudData();
    },
    [user, refreshCloudData]
  );

  const removeDriveFavorite = useCallback(
    async (favoriteId: string) => {
      if (!user) return;
      await deleteDriveFavorite(user.uid, favoriteId);
      setDriveFavorites((prev) => prev.filter((f) => f.id !== favoriteId));
    },
    [user]
  );

  const recordCloudActivity = useCallback(
    async (input: {
      action: CloudActivityAction;
      targetName: string;
      targetId?: string;
      status: 'completed' | 'failed';
    }) => {
      if (!user) return;
      await logCloudActivity(user.uid, input);
      const latest = await listCloudActivity(user.uid);
      setCloudActivity(latest);
    },
    [user]
  );

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        hasDriveToken,
        isLoggingIn,
        authError,
        cloudProfile,
        cloudBookmarks,
        driveFavorites,
        cloudActivity,
        syncingCloud,
        lastSyncedAt,
        signInWithGoogle,
        signOutUser,
        getDriveToken,
        invalidateDriveToken,
        refreshCloudData,
        syncPreferencesToCloud,
        addCloudBookmark,
        removeCloudBookmark,
        saveDriveFavorite,
        removeDriveFavorite,
        recordCloudActivity,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside a FirebaseProvider');
  }
  return ctx;
}
