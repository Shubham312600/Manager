import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  UserPlus,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { validateEmailPasswordInput, type AuthProviderInfo } from '../lib/authHelpers';

export type EmailAuthMode = 'signin' | 'signup' | 'reset';

interface EmailAuthFormProps {
  initialMode?: EmailAuthMode;
  variant?: 'card' | 'modal';
  onSuccess?: (message: string) => void;
}

export const AuthProviderBadge: React.FC<{
  provider: AuthProviderInfo;
  onDarkSurface?: boolean;
}> = ({ provider, onDarkSurface = false }) => {
  if (provider.id === 'unknown') return null;

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
        onDarkSurface
          ? 'bg-white/18 text-white border border-white/20'
          : provider.isEmailPassword && !provider.isGoogle
          ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300'
          : 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300'
      }`}
    >
      {provider.isEmailPassword && !provider.isGoogle ? (
        <Mail className="w-3 h-3 shrink-0" />
      ) : (
        <svg viewBox="0 0 24 24" className="w-3 h-3 shrink-0" aria-hidden="true">
          <path
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            fill="#4285F4"
          />
          <path
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            fill="#34A853"
          />
          <path
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            fill="#FBBC05"
          />
          <path
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            fill="#EA4335"
          />
        </svg>
      )}
      <span>Provider: {provider.label}</span>
    </span>
  );
};

export const EmailAuthForm: React.FC<EmailAuthFormProps> = ({
  initialMode = 'signin',
  variant = 'card',
  onSuccess,
}) => {
  const {
    isLoggingIn,
    authError,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    clearAuthError,
  } = useFirebase();

  const [mode, setMode] = useState<EmailAuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const switchMode = (next: EmailAuthMode) => {
    setMode(next);
    setLocalError(null);
    setInfoMessage(null);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);
    clearAuthError();

    const validation = validateEmailPasswordInput(email, password, mode);
    if (!validation.valid) {
      setLocalError(validation.error || 'Please check your email and password.');
      return;
    }

    if (mode === 'reset') {
      const ok = await sendPasswordReset(validation.email);
      if (ok) {
        const msg = `Password reset link sent to ${validation.email}. Check your inbox or spam folder.`;
        setInfoMessage(msg);
        onSuccess?.(msg);
      }
      return;
    }

    if (mode === 'signup') {
      const created = await signUpWithEmail(validation.email, password, displayName);
      if (created) {
        onSuccess?.(`Account created for ${created.email}. Verification email sent.`);
      }
      return;
    }

    const signedIn = await signInWithEmail(validation.email, password);
    if (signedIn) {
      onSuccess?.(`Signed in with Email as ${signedIn.email}`);
    }
  };

  const activeError = localError || authError;

  return (
    <div className="space-y-4">
      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="Email authentication mode"
        className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0b101d] border border-slate-200 dark:border-slate-800"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'signin'}
          onClick={() => switchMode('signin')}
          className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            mode === 'signin'
              ? 'bg-white dark:bg-[#19233a] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          Email Sign In
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'signup'}
          onClick={() => switchMode('signup')}
          className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            mode === 'signup'
              ? 'bg-white dark:bg-[#19233a] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          Create Account
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-3">
        {mode === 'signup' && (
          <div>
            <label
              htmlFor={`email-auth-name-${variant}`}
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Display Name (optional)
            </label>
            <input
              id={`email-auth-name-${variant}`}
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1120] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
        )}

        <div>
          <label
            htmlFor={`email-auth-email-${variant}`}
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
          >
            Email Address
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id={`email-auth-email-${variant}`}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder="you@gmail.com"
              className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1120] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
        </div>

        {mode !== 'reset' && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor={`email-auth-password-${variant}`}
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Password
              </label>
              {mode === 'signin' && (
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id={`email-auth-password-${variant}`}
                type={showPassword ? 'text' : 'password'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (localError) setLocalError(null);
                }}
                placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1120] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {activeError && (
          <div
            role="alert"
            className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{activeError}</span>
          </div>
        )}

        {infoMessage && (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-200 flex items-start gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{infoMessage}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={isLoggingIn}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 transition-colors disabled:opacity-60 cursor-pointer"
        >
          {isLoggingIn ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : mode === 'signup' ? (
            <UserPlus className="w-4 h-4" />
          ) : (
            <Mail className="w-4 h-4" />
          )}
          <span>
            {mode === 'reset'
              ? 'Send Password Reset Link'
              : mode === 'signup'
              ? 'Create Email Account'
              : 'Sign in with Email'}
          </span>
        </button>

        {mode === 'reset' && (
          <button
            type="button"
            onClick={() => switchMode('signin')}
            className="w-full py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            Back to Email Sign In
          </button>
        )}
      </form>
    </div>
  );
};
