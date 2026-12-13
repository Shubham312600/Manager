import React from 'react';
import type { StorageProviderId } from '../../types/fileManager';

export const GoogleDriveLogo: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 87.3 78" className={className} aria-hidden="true">
    <path
      d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z"
      fill="#0066da"
    />
    <path
      d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z"
      fill="#00ac47"
    />
    <path
      d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z"
      fill="#ea4335"
    />
    <path
      d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z"
      fill="#00832d"
    />
    <path
      d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"
      fill="#2684fc"
    />
    <path
      d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
      fill="#ffba00"
    />
  </svg>
);

export const OneDriveLogo: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 64 44" className={className} aria-hidden="true">
    <path
      d="M25.6 10.2C29.4 5.8 35.4 3.4 41.6 4.4c6.6 1.1 11.8 6.4 12.6 13.1 4.9 1.4 8.3 6 8.3 11.2 0 6.5-5.3 11.8-11.8 11.8H16.2C8.9 40.5 3 34.6 3 27.3c0-6.5 4.7-12 11-13 1.9-4.5 6.4-7.6 11.6-7.6 0 1.2 0 2.4 0 3.5z"
      fill="#0364b8"
    />
    <path
      d="M41.6 4.4c-6.2-1-12.2 1.4-16 5.8-1.5 1.7-2.6 3.7-3.3 5.9l17.3 10.3 14.6-8.9C53.4 10.8 48.2 5.5 41.6 4.4z"
      fill="#0078d4"
    />
    <path
      d="M22.3 16.1L14 14.3C7.7 15.3 3 20.8 3 27.3c0 5.3 3.1 9.9 7.6 12l22.7-13.5-11-9.7z"
      fill="#1490df"
    />
    <path
      d="M54.2 17.5l-14.6 8.9 18.8 11.1c2.5-2.1 4.1-5.3 4.1-8.8 0-5.2-3.4-9.8-8.3-11.2z"
      fill="#28a8ea"
    />
    <path
      d="M39.6 26.4l-6.3-.6L10.6 39.3c1.7.8 3.6 1.2 5.6 1.2h34.5c2.9 0 5.6-1.1 7.7-3l-18.8-11.1z"
      fill="#28a8ea"
    />
  </svg>
);

export const DropboxLogo: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 64 56" className={className} aria-hidden="true">
    <path d="M19.2 3L3 13.4l16.2 10.4L32 13.4 19.2 3z" fill="#0061ff" />
    <path d="M44.8 3L32 13.4l12.8 10.4L61 13.4 44.8 3z" fill="#0061ff" />
    <path d="M3 34.2l16.2 10.4L32 34.2 19.2 23.8 3 34.2z" fill="#0061ff" />
    <path d="M44.8 23.8L32 34.2l12.8 10.4L61 34.2 44.8 23.8z" fill="#0061ff" />
    <path d="M19.3 47.4L32 37l12.7 10.4L32 55 19.3 47.4z" fill="#0061ff" />
  </svg>
);

export const WebDavLogo: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 48 48" className={className} aria-hidden="true" fill="none">
    <circle cx="24" cy="24" r="18" stroke="currentColor" strokeWidth="3.2" />
    <ellipse cx="24" cy="24" rx="9" ry="18" stroke="currentColor" strokeWidth="2.8" />
    <path d="M6.5 24h35" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
    <path d="M10 14.5h28M10 33.5h28" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const SftpLogo: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 48 48" className={className} aria-hidden="true" fill="none">
    <rect x="6" y="8" width="36" height="32" rx="8" stroke="currentColor" strokeWidth="3" />
    <path d="M14 20l5 4-5 4" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M23 28h10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    <circle cx="34" cy="16" r="3" fill="currentColor" />
  </svg>
);

export const ManagerFolderLogo: React.FC<{ className?: string }> = ({ className = 'w-9 h-9' }) => (
  <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="mgrFolderBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#4f93ff" />
        <stop offset="100%" stopColor="#1b5ef0" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="44" height="44" rx="12" fill="url(#mgrFolderBg)" />
    <path
      d="M12.5 16.5a2.5 2.5 0 0 1 2.5-2.5h6.2a2.5 2.5 0 0 1 1.8.8l1.7 1.7a1.5 1.5 0 0 0 1.1.5H33a2.5 2.5 0 0 1 2.5 2.5v12a2.5 2.5 0 0 1-2.5 2.5H15a2.5 2.5 0 0 1-2.5-2.5v-15Z"
      fill="none"
      stroke="#ffffff"
      strokeWidth="2.5"
      strokeLinejoin="round"
    />
  </svg>
);

export const ProviderGlyph: React.FC<{
  providerId: StorageProviderId | 'system';
  className?: string;
}> = ({ providerId, className = 'w-6 h-6' }) => {
  switch (providerId) {
    case 'cloud_gdrive':
      return <GoogleDriveLogo className={className} />;
    case 'cloud_onedrive':
      return <OneDriveLogo className={className} />;
    case 'cloud_dropbox':
      return <DropboxLogo className={className} />;
    case 'cloud_webdav':
      return <WebDavLogo className={`${className} text-slate-900 dark:text-sky-300`} />;
    case 'cloud_sftp':
      return <SftpLogo className={`${className} text-emerald-600 dark:text-emerald-400`} />;
    default:
      return <ManagerFolderLogo className={className} />;
  }
};
