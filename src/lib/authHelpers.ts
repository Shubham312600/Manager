export type AuthProviderKind = 'password' | 'google.com' | 'linked' | 'unknown';

export interface AuthProviderInfo {
  id: AuthProviderKind;
  label: string;
  shortLabel: string;
  isEmailPassword: boolean;
  isGoogle: boolean;
  providerIds: string[];
}

export interface MinimalAuthUser {
  email?: string | null;
  providerData?: Array<{ providerId?: string | null }>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function getAuthProviderInfo(user: MinimalAuthUser | null | undefined): AuthProviderInfo {
  if (!user) {
    return {
      id: 'unknown',
      label: 'Not signed in',
      shortLabel: 'Signed out',
      isEmailPassword: false,
      isGoogle: false,
      providerIds: [],
    };
  }

  const providerIds = Array.from(
    new Set(
      (user.providerData || [])
        .map((p) => p?.providerId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
  );

  const isEmailPassword = providerIds.includes('password');
  const isGoogle = providerIds.includes('google.com');

  if (isEmailPassword && isGoogle) {
    return {
      id: 'linked',
      label: 'Email & Google',
      shortLabel: 'Email + Google',
      isEmailPassword: true,
      isGoogle: true,
      providerIds,
    };
  }
  if (isEmailPassword) {
    return {
      id: 'password',
      label: 'Email & Password',
      shortLabel: 'Email',
      isEmailPassword: true,
      isGoogle: false,
      providerIds,
    };
  }
  if (isGoogle) {
    return {
      id: 'google.com',
      label: 'Google',
      shortLabel: 'Google',
      isEmailPassword: false,
      isGoogle: true,
      providerIds,
    };
  }
  return {
    id: 'unknown',
    label: 'Account',
    shortLabel: 'Account',
    isEmailPassword: false,
    isGoogle: false,
    providerIds,
  };
}

export function validateEmailPasswordInput(
  emailRaw: string,
  password: string,
  mode: 'signin' | 'signup' | 'reset'
): { valid: boolean; email: string; error?: string } {
  const email = emailRaw.trim();
  if (!email) {
    return { valid: false, email, error: 'Please enter your email address.' };
  }
  if (!EMAIL_PATTERN.test(email)) {
    return { valid: false, email, error: 'Please enter a valid email address (e.g. name@gmail.com).' };
  }
  if (mode === 'reset') {
    return { valid: true, email };
  }
  if (!password) {
    return { valid: false, email, error: 'Please enter your password.' };
  }
  if (mode === 'signup' && password.length < 6) {
    return { valid: false, email, error: 'Password must be at least 6 characters long.' };
  }
  return { valid: true, email };
}

export function formatFirebaseAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  const rawMessage = error instanceof Error ? error.message : String(error || '');
  if (rawMessage.toLowerCase().includes('access_denied')) {
    return 'Google blocked this account because the OAuth app is in Testing mode. Use Email & Password sign-in for this account or add it under Test Users in Google Cloud Console.';
  }
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Double-check your credentials or tap "Forgot password?" to reset it.';
    case 'auth/invalid-email':
      return 'That email address format looks invalid. Please check and try again.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Switch to Sign In instead.';
    case 'auth/weak-password':
      return 'Password is too weak. Please use at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a few minutes or reset your password.';
    case 'auth/user-disabled':
      return 'This account has been disabled in Firebase Authentication.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet. Enable Email/Password in Firebase Console → Authentication → Sign-in method.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/redirect-cancelled-by-user':
      return 'Google sign-in was cancelled. Tap "Sign in with Google" to try again.';
    case 'auth/network-request-failed':
      return 'Network error during sign-in. Check your internet connection and try again.';
    case 'auth/unauthorized-domain':
      return 'This app build uses an unauthorized sign-in domain. Please update to the latest APK release.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in provider.';
    default:
      return rawMessage || 'Authentication failed. Please try again.';
  }
}
