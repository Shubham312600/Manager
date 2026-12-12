import React, { useEffect } from 'react';
import { Mail, X } from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { EmailAuthForm } from './EmailAuthForm';
import { GoogleSignInButton } from './GoogleSignInButton';

interface EmailAuthModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const EmailAuthModal: React.FC<EmailAuthModalProps> = ({ open, onClose, onNotify }) => {
  const { isLoggingIn, signInWithGoogle, clearAuthError } = useFirebase();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearAuthError();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, clearAuthError]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sign in with Email or Google"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          clearAuthError();
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-blue-600/12 text-blue-600 dark:bg-blue-500/20 dark:text-sky-400 inline-flex items-center justify-center shrink-0">
              <Mail className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-base text-slate-900 dark:text-white truncate">
                Account Sign In
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Email &amp; Password or Google Sign-In
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clearAuthError();
              onClose();
            }}
            aria-label="Close sign in dialog"
            className="min-w-[38px] min-h-[38px] rounded-xl inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <EmailAuthForm
            variant="modal"
            onSuccess={(msg) => {
              onNotify(msg, 'success');
              if (!msg.toLowerCase().includes('reset link')) {
                onClose();
              }
            }}
          />

          <div className="relative flex items-center">
            <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
            <span className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              or
            </span>
            <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
          </div>

          <GoogleSignInButton
            loading={isLoggingIn}
            label="Sign in with Google"
            className="w-full"
            onClick={async () => {
              const res = await signInWithGoogle();
              if (res) {
                onNotify(`Signed in as ${res.user.email || res.user.displayName}`, 'success');
                onClose();
              }
            }}
          />
        </div>
      </div>
    </div>
  );
};
