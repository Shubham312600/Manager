import React, { useState } from 'react';
import {
  ChevronRight,
  KeyRound,
  Lock,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';

import { useModalEscape } from './useModalEscape';

export const SecurityTrustBanner: React.FC = () => {
  const [open, setOpen] = useState(false);
  useModalEscape(open, () => setOpen(false));

  return (
    <>
      <section className="rounded-[20px] border border-sky-200/80 dark:border-sky-500/25 bg-gradient-to-r from-[#eaf4ff] via-[#eef8ff] to-[#e7f7fb] dark:from-[#0f1d38] dark:via-[#102342] dark:to-[#0d273c] px-4 py-3.5 sm:px-5 sm:py-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white leading-snug">
              Your data is secure
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
              Protected with encrypted credential storage, HTTPS transport, and verified authentication.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="min-h-[38px] inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-white dark:bg-slate-900/90 border border-sky-200 dark:border-sky-500/30 text-[#1b64f2] dark:text-sky-300 text-xs font-bold shadow-xs hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          Security Info
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </section>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="security-info-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-lg max-h-[85vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#11192c] border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="sticky top-0 flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-[#11192c]/95 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <h2
                  id="security-info-title"
                  className="text-base font-display font-bold text-slate-900 dark:text-white"
                >
                  Cloud Security Architecture
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close security info"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 flex items-start gap-3">
                <Lock className="w-4 h-4 text-blue-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    Firebase Authentication &amp; Firestore Ownership Rules
                  </div>
                  <p className="mt-0.5">
                    Sign-in uses Firebase Auth (Google OAuth &amp; Email/Password). Cloud bookmarks and activity records are strictly isolated per UID and require verified email for writes.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 flex items-start gap-3">
                <KeyRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    AES-256-GCM Encrypted Credential Vault
                  </div>
                  <p className="mt-0.5">
                    WebDAV passwords are encrypted at rest on the local backend using AES-256-GCM and are never returned to the frontend or exported in versioned backups.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 flex items-start gap-3">
                <Server className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    SSRF-Hardened Outbound Requests &amp; Session Auth
                  </div>
                  <p className="mt-0.5">
                    All remote WebDAV requests validate DNS-resolved targets against loopback and cloud metadata ranges. Backend API routes enforce authenticated sessions, admin guards, and sliding-window rate limiting.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
