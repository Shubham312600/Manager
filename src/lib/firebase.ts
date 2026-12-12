import { Capacitor } from '@capacitor/core';
import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  type Auth,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Google Workspace OAuth scopes requested via Firebase Auth
export const SCOPES = ['https://www.googleapis.com/auth/drive'];

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

function createFirebaseAuth(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createFirebaseAuth();

const googleProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// ==================== Startup Firestore Connection Check ====================

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

// ==================== Structured Firestore Error Handling ====================

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// ==================== In-Memory Google Workspace Token Management ====================

const REDIRECT_PENDING_KEY = 'nexus_google_redirect_pending';
let isSigningIn = false;
// Strictly in-memory OAuth access token cache — NEVER persisted in localStorage/sessionStorage
let cachedAccessToken: string | null = null;
let redirectChecked = false;

export function hasPendingGoogleRedirect(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

function setPendingGoogleRedirect(pending: boolean): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (pending) {
      sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
    } else {
      sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

export function formatFirebaseAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  const rawMessage = error instanceof Error ? error.message : String(error || '');
  if (rawMessage.toLowerCase().includes('access_denied')) {
    return 'Google blocked this account because the OAuth app is still in Testing mode. Sign in with an approved test account or add this email under Test Users / Publish App in Google Cloud Console.';
  }
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/redirect-cancelled-by-user':
      return 'Google sign-in was cancelled. Tap "Sign in with Google" to try again.';
    case 'auth/network-request-failed':
      return 'Network error during Google sign-in. Check your internet connection and try again.';
    case 'auth/unauthorized-domain':
      return 'This app build uses an unauthorized sign-in domain. Please update to the latest APK release (v1.1.2+).';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    default:
      return rawMessage || 'Google sign-in failed. Please try again.';
  }
}

export const initAuth = (
  onAuthChange?: (state: {
    user: User | null;
    accessToken: string | null;
    error?: string | null;
    redirectComplete?: boolean;
    pendingRedirect?: boolean;
  }) => void
): (() => void) => {
  const hadPendingRedirect = hasPendingGoogleRedirect();

  // Resolve any pending Google OAuth redirect result (critical on native Android & mobile browsers)
  if (!redirectChecked) {
    redirectChecked = true;
    if (hadPendingRedirect) {
      onAuthChange?.({
        user: auth.currentUser,
        accessToken: cachedAccessToken,
        pendingRedirect: true,
      });
    }
    void getRedirectResult(auth, browserPopupRedirectResolver)
      .then((result) => {
        setPendingGoogleRedirect(false);
        if (!result) {
          if (hadPendingRedirect) {
            onAuthChange?.({
              user: auth.currentUser,
              accessToken: cachedAccessToken,
              pendingRedirect: false,
            });
          }
          return;
        }
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (credential?.accessToken) {
          cachedAccessToken = credential.accessToken;
        }
        onAuthChange?.({
          user: result.user,
          accessToken: cachedAccessToken,
          error: null,
          redirectComplete: true,
          pendingRedirect: false,
        });
      })
      .catch((err) => {
        setPendingGoogleRedirect(false);
        onAuthChange?.({
          user: auth.currentUser,
          accessToken: cachedAccessToken,
          error: formatFirebaseAuthError(err),
          pendingRedirect: false,
        });
      });
  }

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthChange?.({ user, accessToken: cachedAccessToken });
      } else if (!isSigningIn) {
        onAuthChange?.({ user, accessToken: cachedAccessToken });
      }
    } else {
      cachedAccessToken = null;
      onAuthChange?.({ user: null, accessToken: null });
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;

    // On native Android / Capacitor WebView, use redirect inside the authorized app origin
    // (https://arched-axle-n6t0w.web.app) so Google OAuth returns directly to the app.
    if (Capacitor.isNativePlatform()) {
      setPendingGoogleRedirect(true);
      await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
      return null;
    }

    try {
      const result = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to obtain Google Drive access token from sign-in.');
      }
      cachedAccessToken = credential.accessToken;
      return { user: result.user, accessToken: cachedAccessToken };
    } catch (popupErr) {
      const code = (popupErr as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        setPendingGoogleRedirect(true);
        await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
        return null;
      }
      throw new Error(formatFirebaseAuthError(popupErr));
    }
  } catch (err) {
    setPendingGoogleRedirect(false);
    throw err instanceof Error ? err : new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const clearAccessToken = (): void => {
  cachedAccessToken = null;
};

export const logout = async (): Promise<void> => {
  setPendingGoogleRedirect(false);
  cachedAccessToken = null;
  await auth.signOut();
};
