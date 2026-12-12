import type {
  AppAssociationRecord,
  HandlerApp,
} from '../types/fileManager';

export const EXTENSION_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  jsx: 'text/javascript',
  kt: 'text/x-kotlin',
  java: 'text/x-java-source',
  py: 'text/x-python',
  csv: 'text/csv',
  log: 'text/plain',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  zip: 'application/zip',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',
};

const GENERIC_MIMES = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/unknown',
  '*/*',
]);

/**
 * Real handlers actually available inside this application and browser runtime.
 * We intentionally do NOT fabricate installed Android APKs as live handlers.
 */
export const AVAILABLE_HANDLERS: HandlerApp[] = [
  {
    id: 'builtin_text_editor',
    label: 'Built-in Code & Text Editor',
    description: 'Syntax-highlighted editor with line numbers, find/replace, and undo/redo',
    category: 'editor',
    supportedExtensions: [
      'txt', 'md', 'json', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx',
      'kt', 'java', 'py', 'csv', 'log', 'yaml', 'yml', 'sh', 'sql', 'ini', 'env',
    ],
    supportedMimePrefixes: ['text/', 'application/json', 'application/xml'],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_image_viewer',
    label: 'Built-in Image Viewer',
    description: 'Zoom, pan, rotate, full-screen preview, and image metadata',
    category: 'viewer',
    supportedExtensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'],
    supportedMimePrefixes: ['image/'],
    isBuiltIn: true,
    isAvailable: true,
  },
  {
    id: 'builtin_pdf_viewer',
    label: 'Built-in PDF Viewer',
    description: 'Embedded PDF document reader with zoom and full-screen controls',
    category: 'viewer',
    supportedExtensions: ['pdf'],
    supportedMimePrefixes: ['application/pdf'],
    isBuiltIn: true,
    isAvailable: true,
  },
  {
    id: 'builtin_video_player',
    label: 'Built-in Media Player',
    description: 'Playback, seek, volume, speed, and full-screen media controls',
    category: 'viewer',
    supportedExtensions: ['mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg'],
    supportedMimePrefixes: ['video/', 'audio/'],
    isBuiltIn: true,
    isAvailable: true,
  },
  {
    id: 'builtin_archive_browser',
    label: 'Built-in Archive Explorer',
    description: 'Inspect entries, verify integrity, and extract ZIP/TAR/GZIP archives',
    category: 'archive',
    supportedExtensions: ['zip', 'tar', 'gz', 'tgz', '7z', 'bz2', 'xz'],
    supportedMimePrefixes: [
      'application/zip',
      'application/x-tar',
      'application/gzip',
      'application/x-7z-compressed',
    ],
    isBuiltIn: true,
    isAvailable: true,
  },
  {
    id: 'browser_inline_tab',
    label: 'Browser Native Viewer (New Tab)',
    description: 'Open via browser content stream in a new tab',
    category: 'browser',
    supportedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'txt', 'html', 'mp4', 'webm', 'mp3'],
    supportedMimePrefixes: ['application/pdf', 'image/', 'text/', 'video/', 'audio/'],
    isBuiltIn: false,
    isAvailable: true,
  },
  {
    id: 'system_download_handler',
    label: 'Download to Device / OS Default App',
    description: 'Save a copy locally so your operating system opens it with your installed app',
    category: 'download',
    supportedExtensions: ['*'],
    supportedMimePrefixes: ['*'],
    isBuiltIn: false,
    isAvailable: true,
  },
];

export function normalizeExtension(nameOrExt: string): string {
  const trimmed = nameOrExt.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('.')) {
    const parts = trimmed.split('.');
    const last = parts[parts.length - 1];
    return last.replace(/[^a-z0-9]/g, '');
  }
  return trimmed.replace(/^\./, '').replace(/[^a-z0-9]/g, '');
}

export function resolveEffectiveMimeType(extension: string, reportedMimeType?: string): string {
  const normExt = normalizeExtension(extension);
  const cleanReported = (reportedMimeType || '').trim().toLowerCase().split(';')[0];

  if (cleanReported && !GENERIC_MIMES.has(cleanReported)) {
    return cleanReported;
  }
  if (normExt && EXTENSION_TO_MIME[normExt]) {
    return EXTENSION_TO_MIME[normExt];
  }
  return cleanReported || 'application/octet-stream';
}

/**
 * Deterministic file-type key builder (Spec §46.4).
 * Prefers extension-qualified keys so distinct formats with generic MIME types
 * never collide or overwrite each other's preferences.
 */
export function buildFileTypeKey(extension: string, mimeType?: string): string {
  const normExt = normalizeExtension(extension);
  if (normExt) return `ext:${normExt}`;
  const resolved = resolveEffectiveMimeType('', mimeType);
  if (!GENERIC_MIMES.has(resolved)) return `mime:${resolved}`;
  return 'ext:unknown';
}

export function isHandlerCompatible(
  handler: HandlerApp,
  extension: string,
  mimeType?: string
): boolean {
  if (!handler.isAvailable) return false;
  const normExt = normalizeExtension(extension);
  const resolvedMime = resolveEffectiveMimeType(normExt, mimeType);

  if (handler.supportedExtensions.includes('*')) return true;
  if (normExt && handler.supportedExtensions.includes(normExt)) return true;

  if (!GENERIC_MIMES.has(resolvedMime)) {
    for (const prefix of handler.supportedMimePrefixes) {
      if (prefix === '*') return true;
      if (prefix.endsWith('/') && resolvedMime.startsWith(prefix)) return true;
      if (resolvedMime === prefix) return true;
    }
  }
  return false;
}

export function getCompatibleHandlers(
  extension: string,
  mimeType?: string,
  handlers: HandlerApp[] = AVAILABLE_HANDLERS
): HandlerApp[] {
  return handlers.filter((h) => isHandlerCompatible(h, extension, mimeType));
}

export function getPreferredBuiltInHandler(
  extension: string,
  mimeType?: string,
  handlers: HandlerApp[] = AVAILABLE_HANDLERS
): HandlerApp | null {
  return (
    getCompatibleHandlers(extension, mimeType, handlers).find((h) => h.isBuiltIn) ?? null
  );
}

/**
 * Matches a saved association with strict precedence:
 * 1. Exact normalized extension match (`ext:<ext>`)
 * 2. Exact specific (non-generic) MIME match (`mime:<mime>`)
 * Never uses wildcard matching and never lets one file type match another.
 */
export function matchAppAssociation(
  extension: string,
  mimeType: string | undefined,
  associations: AppAssociationRecord[]
): AppAssociationRecord | null {
  const normExt = normalizeExtension(extension);
  const resolvedMime = resolveEffectiveMimeType(normExt, mimeType);

  if (normExt) {
    const extKey = `ext:${normExt}`;
    const byExt = associations.find(
      (a) => a.fileTypeKey.toLowerCase() === extKey || normalizeExtension(a.extension) === normExt
    );
    if (byExt) return byExt;
  }

  if (!GENERIC_MIMES.has(resolvedMime)) {
    const mimeKey = `mime:${resolvedMime}`;
    const byMime = associations.find(
      (a) => a.fileTypeKey.toLowerCase() === mimeKey || (!a.extension && a.mimeType.toLowerCase() === resolvedMime)
    );
    if (byMime) return byMime;
  }

  return null;
}

export interface OpenResolution {
  action: 'open_built_in' | 'open_handler' | 'show_chooser' | 'stale_handler' | 'no_handler';
  handler: HandlerApp | null;
  association: AppAssociationRecord | null;
  compatibleHandlers: HandlerApp[];
  reason?: string;
}

/**
 * Centralized file-opening coordinator (Spec §46.7).
 */
export function resolveOpenAction(
  extension: string,
  mimeType: string | undefined,
  associations: AppAssociationRecord[],
  handlers: HandlerApp[] = AVAILABLE_HANDLERS
): OpenResolution {
  const compatibleHandlers = getCompatibleHandlers(extension, mimeType, handlers);
  const association = matchAppAssociation(extension, mimeType, associations);
  const builtIn = getPreferredBuiltInHandler(extension, mimeType, handlers);

  if (compatibleHandlers.length === 0) {
    return {
      action: 'no_handler',
      handler: null,
      association,
      compatibleHandlers,
      reason: 'No compatible handler is available for this file type.',
    };
  }

  if (!association) {
    if (builtIn) {
      return {
        action: 'open_built_in',
        handler: builtIn,
        association: null,
        compatibleHandlers,
      };
    }
    return {
      action: 'show_chooser',
      handler: null,
      association: null,
      compatibleHandlers,
    };
  }

  if (association.mode === 'ask_every_time') {
    return {
      action: 'show_chooser',
      handler: null,
      association,
      compatibleHandlers,
    };
  }

  if (association.mode === 'built_in') {
    if (builtIn) {
      return {
        action: 'open_built_in',
        handler: builtIn,
        association,
        compatibleHandlers,
      };
    }
    return {
      action: 'stale_handler',
      handler: null,
      association,
      compatibleHandlers,
      reason: 'No built-in viewer or editor supports this file type. Choose another handler.',
    };
  }

  // mode === 'always'
  const target = handlers.find((h) => h.id === association.handlerId) ?? null;
  if (!target || !target.isAvailable || !isHandlerCompatible(target, extension, mimeType)) {
    return {
      action: 'stale_handler',
      handler: null,
      association,
      compatibleHandlers,
      reason: `Saved handler "${association.handlerLabel || association.handlerId || 'Unknown'}" is unavailable or no longer compatible with this file type.`,
    };
  }

  return {
    action: target.isBuiltIn ? 'open_built_in' : 'open_handler',
    handler: target,
    association,
    compatibleHandlers,
  };
}
