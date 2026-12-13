import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { getAuthProviderInfo, type AuthProviderInfo } from '../lib/authHelpers';
import {
  clearAccessToken,
  emailSignIn,
  emailSignUp,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
  reloadCurrentUser,
  resendEmailVerification,
  resetPasswordByEmail,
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
  type SupportedCloudBookmarkProvider,
} from '../lib/firestoreSyncService';
import type { UserPreferences } from '../types/fileManager';

interface FirebaseContextValue {
  user: User | null;
  authProvider: AuthProviderInfo;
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
  signInWithEmail: (email: string, password: string) => Promise<User | null>;
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<User | null>;
  sendPasswordReset: (email: string) => Promise<boolean>;
  sendVerificationEmail: () => Promise<boolean>;
  refreshAuthUser: () => Promise<User | null>;
  clearAuthError: () => void;
  signOutUser: () => Promise<void>;
  getDriveToken: () => Promise<string | null>;
  invalidateDriveToken: () => void;
  refreshCloudData: () => Promise<void>;
  syncPreferencesToCloud: (prefs: UserPreferences) => Promise<void>;
  addCloudBookmark: (input: {
    label: string;
    providerId: SupportedCloudBookmarkProvider;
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
  const [userRevision, setUserRevision] = useState(0);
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

  const authProvider = useMemo(() => getAuthProviderInfo(user), [user, userRevision]);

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

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const signedInUser = await emailSignIn(email, password);
      setUser(signedInUser);
      setHasDriveToken(false);
      setAuthReady(true);
      return signedInUser;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Email sign-in failed.';
      setAuthError(msg);
      return null;
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName?: string) => {
      setIsLoggingIn(true);
      setAuthError(null);
      try {
        const createdUser = await emailSignUp(email, password, displayName);
        setUser(createdUser);
        setHasDriveToken(false);
        setAuthReady(true);
        return createdUser;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Account creation failed.';
        setAuthError(msg);
        return null;
      } finally {
        setIsLoggingIn(false);
      }
    },
    []
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      await resetPasswordByEmail(email);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send password reset email.';
      setAuthError(msg);
      return false;
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const sendVerificationEmail = useCallback(async () => {
    setAuthError(null);
    try {
      await resendEmailVerification();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send verification email.';
      setAuthError(msg);
      return false;
    }
  }, []);

  const refreshAuthUser = useCallback(async () => {
    try {
      const refreshed = await reloadCurrentUser();
      if (refreshed) {
        // Trigger React re-render while preserving Firebase User prototype methods (getIdToken, reload)
        setUser(refreshed);
        setUserRevision((v) => v + 1);
      }
      return refreshed;
    } catch {
      return user;
    }
  }, [user]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const signOutUser = useCallback(async () => {
    await logout();
    setUser(null);
    setHasDriveToken(false);
    setAuthError(null);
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
      providerId: SupportedCloudBookmarkProvider;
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
        authProvider,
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
        signInWithEmail,
        signUpWithEmail,
        sendPasswordReset,
        sendVerificationEmail,
        refreshAuthUser,
        clearAuthError,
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
