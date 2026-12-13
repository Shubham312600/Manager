import {
  buildDriveListQuery,
  getGoogleWorkspaceExportSpec,
  GOOGLE_FOLDER_MIME,
  isGoogleWorkspaceDoc,
  type DriveFileSummary,
  type DriveSectionFilter,
} from './googleDriveHelpers';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export class DriveAuthError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in with Google again.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export interface DriveAboutInfo {
  user: {
    displayName: string;
    emailAddress: string;
    photoLink?: string;
  };
  storageQuota: {
    limit: number | null;
    usage: number;
    usageInDrive: number;
    usageInDriveTrash: number;
  };
}

interface RawDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  createdTime?: string;
  starred?: boolean;
  trashed?: boolean;
  shared?: boolean;
  parents?: string[];
  webViewLink?: string;
  iconLink?: string;
  thumbnailLink?: string;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

function normalizeDriveFile(raw: RawDriveFile): DriveFileSummary {
  return {
    id: raw.id,
    name: raw.name,
    mimeType: raw.mimeType,
    size: raw.size ? Number(raw.size) : 0,
    modifiedTime: raw.modifiedTime || new Date().toISOString(),
    createdTime: raw.createdTime,
    starred: Boolean(raw.starred),
    trashed: Boolean(raw.trashed),
    shared: Boolean(raw.shared),
    parents: raw.parents || [],
    webViewLink: raw.webViewLink,
    iconLink: raw.iconLink,
    thumbnailLink: raw.thumbnailLink,
    owners: raw.owners,
  };
}

async function driveFetch(accessToken: string, url: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  if (!res.ok) {
    let detail = `Google Drive request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: { message?: string } };
      if (payload?.error?.message) {
        detail = payload.error.message;
      }
    } catch {
      // ignore parse failure
    }
    throw new Error(detail);
  }
  return res;
}

export async function getDriveAbout(accessToken: string): Promise<DriveAboutInfo> {
  const params = new URLSearchParams({
    fields: 'user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
  });
  const res = await driveFetch(accessToken, `${DRIVE_API_BASE}/about?${params.toString()}`);
  const data = (await res.json()) as {
    user?: { displayName?: string; emailAddress?: string; photoLink?: string };
    storageQuota?: {
      limit?: string;
      usage?: string;
      usageInDrive?: string;
      usageInDriveTrash?: string;
    };
  };
  return {
    user: {
      displayName: data.user?.displayName || 'Google Drive User',
      emailAddress: data.user?.emailAddress || '',
      photoLink: data.user?.photoLink,
    },
    storageQuota: {
      limit: data.storageQuota?.limit ? Number(data.storageQuota.limit) : null,
      usage: Number(data.storageQuota?.usage || 0),
      usageInDrive: Number(data.storageQuota?.usageInDrive || 0),
      usageInDriveTrash: Number(data.storageQuota?.usageInDriveTrash || 0),
    },
  };
}

export async function listDriveFiles(
  accessToken: string,
  options: {
    section: DriveSectionFilter;
    folderId: string;
    searchQuery?: string;
    pageToken?: string | null;
    pageSize?: number;
  }
): Promise<{ files: DriveFileSummary[]; nextPageToken: string | null }> {
  const q = buildDriveListQuery({
    section: options.section,
    folderId: options.folderId,
    searchQuery: options.searchQuery,
  });

  const orderBy =
    options.section === 'recent'
      ? 'modifiedTime desc'
      : 'folder,name_natural';

  const params = new URLSearchParams({
    q,
    pageSize: String(options.pageSize ?? 50),
    orderBy,
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink,iconLink,thumbnailLink,owners(displayName,emailAddress))',
  });
  if (options.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const res = await driveFetch(accessToken, `${DRIVE_API_BASE}/files?${params.toString()}`);
  const data = (await res.json()) as { files?: RawDriveFile[]; nextPageToken?: string };
  return {
    files: (data.files || []).map(normalizeDriveFile),
    nextPageToken: data.nextPageToken || null,
  };
}

export async function createDriveFolder(
  accessToken: string,
  parentId: string,
  name: string
): Promise<DriveFileSummary> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: GOOGLE_FOLDER_MIME,
  };
  if (parentId && parentId !== 'root') {
    metadata.parents = [parentId];
  }
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink',
  });
  const res = await driveFetch(accessToken, `${DRIVE_API_BASE}/files?${params.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  return normalizeDriveFile((await res.json()) as RawDriveFile);
}

export interface DriveUploadOptions {
  onProgress?: (loaded: number, total: number, bytesPerSec: number) => void;
  signal?: AbortSignal;
}

export async function uploadFileToDrive(
  accessToken: string,
  parentId: string,
  file: File,
  options?: DriveUploadOptions
): Promise<DriveFileSummary> {
  const metadata: Record<string, unknown> = {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
  };
  if (parentId && parentId !== 'root') {
    metadata.parents = [parentId];
  }

  const boundary = `nexus_drive_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metaPart = new Blob(
    [
      `--${boundary}\r\n`,
      'Content-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\n`,
      `Content-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`,
    ],
    { type: 'text/plain' }
  );
  const endPart = new Blob([`\r\n--${boundary}--`], { type: 'text/plain' });
  const body = new Blob([metaPart, file, endPart]);

  const params = new URLSearchParams({
    uploadType: 'multipart',
    fields: 'id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink',
  });
  const url = `${DRIVE_UPLOAD_BASE}/files?${params.toString()}`;

  if (options?.onProgress || options?.signal) {
    return new Promise<DriveFileSummary>((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new DOMException('Upload cancelled', 'AbortError'));
        return;
      }
      const xhr = new XMLHttpRequest();
      const startedAt = Date.now();
      xhr.open('POST', url, true);
      xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
      xhr.setRequestHeader('Content-Type', `multipart/related; boundary=${boundary}`);

      const onAbort = () => {
        xhr.abort();
        reject(new DOMException('Upload cancelled', 'AbortError'));
      };
      options.signal?.addEventListener('abort', onAbort, { once: true });

      xhr.upload.onprogress = (ev) => {
        const total = ev.lengthComputable && ev.total > 0 ? ev.total : Math.max(1, file.size);
        const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
        options.onProgress?.(ev.loaded, total, Math.round(ev.loaded / elapsedSec));
      };

      xhr.onload = () => {
        options.signal?.removeEventListener('abort', onAbort);
        if (xhr.status === 401) {
          reject(new DriveAuthError());
          return;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          let detail = `Google Drive upload failed (${xhr.status})`;
          try {
            const parsed = JSON.parse(xhr.responseText) as { error?: { message?: string } };
            if (parsed?.error?.message) detail = parsed.error.message;
          } catch {
            // ignore
          }
          reject(new Error(detail));
          return;
        }
        try {
          options.onProgress?.(file.size, Math.max(1, file.size), 0);
          resolve(normalizeDriveFile(JSON.parse(xhr.responseText) as RawDriveFile));
        } catch {
          reject(new Error('Invalid JSON returned from Google Drive upload.'));
        }
      };

      xhr.onerror = () => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(new Error('Network error while uploading to Google Drive.'));
      };

      xhr.send(body);
    });
  }

  const res = await driveFetch(accessToken, url, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return normalizeDriveFile((await res.json()) as RawDriveFile);
}

export async function searchDriveFiles(
  accessToken: string,
  options: {
    query?: string;
    extension?: string;
    folderId?: string;
    modifiedAfterIso?: string;
    pageSize?: number;
  }
): Promise<DriveFileSummary[]> {
  const clauses: string[] = ['trashed = false'];
  const qClean = (options.query || '').trim().replace(/'/g, "\\'");
  if (qClean) {
    clauses.push(`name contains '${qClean}'`);
  }
  const extClean = (options.extension || '').trim().replace(/^\./, '').replace(/'/g, "\\'");
  if (extClean) {
    clauses.push(`name contains '.${extClean}'`);
  }
  if (options.folderId && options.folderId !== 'all') {
    const safeFolder = options.folderId.replace(/'/g, "\\'");
    clauses.push(`'${safeFolder}' in parents`);
  }
  if (options.modifiedAfterIso) {
    const safeIso = options.modifiedAfterIso.replace(/'/g, '');
    clauses.push(`modifiedTime >= '${safeIso}'`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    pageSize: String(Math.min(100, Math.max(1, options.pageSize ?? 50))),
    orderBy: 'modifiedTime desc',
    fields:
      'files(id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink,iconLink,thumbnailLink,owners(displayName,emailAddress))',
  });

  const res = await driveFetch(accessToken, `${DRIVE_API_BASE}/files?${params.toString()}`);
  const data = (await res.json()) as { files?: RawDriveFile[] };
  return (data.files || []).map(normalizeDriveFile);
}

export async function renameDriveFile(
  accessToken: string,
  fileId: string,
  newName: string
): Promise<DriveFileSummary> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink',
  });
  const res = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    }
  );
  return normalizeDriveFile((await res.json()) as RawDriveFile);
}

export async function setDriveFileStarred(
  accessToken: string,
  fileId: string,
  starred: boolean
): Promise<DriveFileSummary> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink',
  });
  const res = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred }),
    }
  );
  return normalizeDriveFile((await res.json()) as RawDriveFile);
}

export async function setDriveFileTrashed(
  accessToken: string,
  fileId: string,
  trashed: boolean
): Promise<DriveFileSummary> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink',
  });
  const res = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed }),
    }
  );
  return normalizeDriveFile((await res.json()) as RawDriveFile);
}

export async function deleteDriveFilePermanently(
  accessToken: string,
  fileId: string
): Promise<void> {
  await driveFetch(accessToken, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

export async function readDriveTextContent(
  accessToken: string,
  file: DriveFileSummary
): Promise<{ content: string; readOnly: boolean }> {
  if (file.mimeType === 'application/vnd.google-apps.document') {
    const params = new URLSearchParams({ mimeType: 'text/plain' });
    const res = await driveFetch(
      accessToken,
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?${params.toString()}`
    );
    return { content: await res.text(), readOnly: true };
  }
  const res = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`
  );
  return { content: await res.text(), readOnly: false };
}

export async function updateDriveTextContent(
  accessToken: string,
  fileId: string,
  content: string,
  mimeType = 'text/plain'
): Promise<DriveFileSummary> {
  const params = new URLSearchParams({
    uploadType: 'media',
    fields: 'id,name,mimeType,size,modifiedTime,createdTime,starred,trashed,shared,parents,webViewLink',
  });
  const res = await driveFetch(
    accessToken,
    `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': mimeType || 'text/plain' },
      body: content,
    }
  );
  return normalizeDriveFile((await res.json()) as RawDriveFile);
}

export async function downloadDriveBlob(
  accessToken: string,
  file: DriveFileSummary
): Promise<{ blob: Blob; filename: string }> {
  if (isGoogleWorkspaceDoc(file.mimeType)) {
    const exportSpec = getGoogleWorkspaceExportSpec(file.mimeType);
    if (!exportSpec) {
      throw new Error(`This Google Workspace file type (${file.mimeType}) cannot be exported directly.`);
    }
    const params = new URLSearchParams({ mimeType: exportSpec.mimeType });
    const res = await driveFetch(
      accessToken,
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?${params.toString()}`
    );
    const blob = await res.blob();
    const hasExt = file.name.toLowerCase().endsWith(`.${exportSpec.extension}`);
    const filename = hasExt ? file.name : `${file.name}.${exportSpec.extension}`;
    return { blob, filename };
  }

  const res = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`
  );
  const blob = await res.blob();
  return { blob, filename: file.name };
}
