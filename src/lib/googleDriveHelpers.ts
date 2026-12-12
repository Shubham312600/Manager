export const GOOGLE_FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveExportSpec {
  mimeType: string;
  extension: string;
  label: string;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  createdTime?: string;
  starred: boolean;
  trashed: boolean;
  shared: boolean;
  parents: string[];
  webViewLink?: string;
  iconLink?: string;
  thumbnailLink?: string;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

export type DriveSectionFilter = 'my_drive' | 'shared' | 'starred' | 'recent' | 'trash';

export const BLUEPRINT_LIMITS = {
  idMaxLength: 128,
  idPattern: /^[a-zA-Z0-9_-]+$/,
  displayNameMaxLength: 120,
  emailMaxLength: 254,
  photoUrlMaxLength: 512,
  bookmarkLabelMaxLength: 120,
  targetPathMaxLength: 512,
  driveFileNameMaxLength: 255,
  mimeTypeMaxLength: 150,
  webViewLinkMaxLength: 512,
  noteMaxLength: 500,
  gridColumnsMin: 2,
  gridColumnsMax: 6,
  retentionMin: 0,
  retentionMax: 365,
} as const;

export function escapeDriveQueryString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function buildDriveListQuery(options: {
  section: DriveSectionFilter;
  folderId: string;
  searchQuery?: string;
}): string {
  const trimmedSearch = (options.searchQuery || '').trim();
  const clauses: string[] = [];

  if (options.section === 'trash') {
    clauses.push('trashed = true');
  } else {
    clauses.push('trashed = false');
  }

  if (trimmedSearch) {
    const escaped = escapeDriveQueryString(trimmedSearch);
    clauses.push(`name contains '${escaped}'`);
    return clauses.join(' and ');
  }

  if (options.section === 'my_drive') {
    const safeFolder = escapeDriveQueryString(options.folderId || 'root');
    clauses.push(`'${safeFolder}' in parents`);
  } else if (options.section === 'shared') {
    clauses.push('sharedWithMe = true');
  } else if (options.section === 'starred') {
    clauses.push('starred = true');
  }

  return clauses.join(' and ');
}

export function isGoogleWorkspaceDoc(mimeType: string): boolean {
  return mimeType.startsWith('application/vnd.google-apps.') && mimeType !== GOOGLE_FOLDER_MIME;
}

export function isDriveFolder(mimeType: string): boolean {
  return mimeType === GOOGLE_FOLDER_MIME;
}

export function getGoogleWorkspaceExportSpec(mimeType: string): DriveExportSpec | null {
  switch (mimeType) {
    case 'application/vnd.google-apps.document':
      return { mimeType: 'application/pdf', extension: 'pdf', label: 'Google Doc (PDF)' };
    case 'application/vnd.google-apps.spreadsheet':
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        extension: 'xlsx',
        label: 'Google Sheet (XLSX)',
      };
    case 'application/vnd.google-apps.presentation':
      return { mimeType: 'application/pdf', extension: 'pdf', label: 'Google Slides (PDF)' };
    case 'application/vnd.google-apps.drawing':
      return { mimeType: 'image/png', extension: 'png', label: 'Google Drawing (PNG)' };
    case 'application/vnd.google-apps.script':
      return {
        mimeType: 'application/vnd.google-apps.script+json',
        extension: 'json',
        label: 'Apps Script (JSON)',
      };
    default:
      return null;
  }
}

export function isDriveTextEditable(mimeType: string, name: string): boolean {
  if (isDriveFolder(mimeType)) return false;
  if (mimeType === 'application/vnd.google-apps.document') return false;
  if (mimeType.startsWith('text/')) return true;
  if (
    [
      'application/json',
      'application/xml',
      'application/javascript',
      'application/typescript',
      'application/x-yaml',
    ].includes(mimeType)
  ) {
    return true;
  }
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  return ['txt', 'md', 'json', 'csv', 'xml', 'yaml', 'yml', 'ts', 'tsx', 'js', 'jsx', 'css', 'html', 'log', 'ini', 'env'].includes(ext);
}

export function isDriveTextReadable(mimeType: string, name: string): boolean {
  return isDriveTextEditable(mimeType, name) || mimeType === 'application/vnd.google-apps.document';
}

export function getDriveTypeLabel(mimeType: string, name: string): string {
  switch (mimeType) {
    case GOOGLE_FOLDER_MIME:
      return 'Folder';
    case 'application/vnd.google-apps.document':
      return 'Google Doc';
    case 'application/vnd.google-apps.spreadsheet':
      return 'Google Sheet';
    case 'application/vnd.google-apps.presentation':
      return 'Google Slides';
    case 'application/vnd.google-apps.form':
      return 'Google Form';
    case 'application/pdf':
      return 'PDF Document';
    default: {
      if (mimeType.startsWith('image/')) return 'Image';
      if (mimeType.startsWith('video/')) return 'Video';
      if (mimeType.startsWith('audio/')) return 'Audio';
      if (mimeType.startsWith('text/')) return 'Text File';
      const ext = name.includes('.') ? name.split('.').pop()?.toUpperCase() : '';
      return ext ? `${ext} File` : 'File';
    }
  }
}

export function getExtensionFromDriveFile(name: string, mimeType: string): string {
  if (isDriveFolder(mimeType)) return '';
  if (mimeType === 'application/vnd.google-apps.document') return 'gdoc';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'gsheet';
  if (mimeType === 'application/vnd.google-apps.presentation') return 'gslides';
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export function validateDriveItemName(name: string): { valid: boolean; error?: string; clean: string } {
  const clean = name.trim();
  if (!clean) {
    return { valid: false, error: 'Name cannot be empty.', clean };
  }
  if (clean.length > BLUEPRINT_LIMITS.driveFileNameMaxLength) {
    return { valid: false, error: 'Name must be 255 characters or fewer.', clean };
  }
  if (clean.includes('/') || clean.includes('\0')) {
    return { valid: false, error: 'Name cannot contain "/" or null characters.', clean };
  }
  return { valid: true, clean };
}

export function computeQuotaPercent(usage: number, limit: number | null): number {
  if (!limit || limit <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((usage / limit) * 100)));
}

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, BLUEPRINT_LIMITS.idMaxLength);
  return cleaned || `item_${Date.now()}`;
}

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function truncateString(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength);
}
