import type {
  AppAssociationRecord,
  HandlerApp,
} from '../types/fileManager';

export const EXTENSION_TO_MIME: Record<string, string> = {
  // 1. Documents
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  epub: 'application/epub+zip',
  tex: 'application/x-tex',
  // 2. PDF
  pdf: 'application/pdf',
  // 3. Spreadsheets
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xltx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  xlsb: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
  // 4. Presentations
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  odp: 'application/vnd.oasis.opendocument.presentation',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
  // 5. Images
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  tif: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  raw: 'image/x-raw',
  dng: 'image/x-adobe-dng',
  // 6. Audio
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  aiff: 'audio/aiff',
  wma: 'audio/x-ms-wma',
  mid: 'audio/midi',
  midi: 'audio/midi',
  // 7. Video
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  webm: 'video/webm',
  '3gp': 'video/3gpp',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  m4v: 'video/x-m4v',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  // 8. Code & Programming
  py: 'text/x-python',
  java: 'text/x-java-source',
  kt: 'text/x-kotlin',
  js: 'text/javascript',
  jsx: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  c: 'text/x-c',
  h: 'text/x-c',
  cpp: 'text/x-c++src',
  cs: 'text/x-csharp',
  css: 'text/css',
  php: 'application/x-httpd-php',
  json: 'application/json',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  sql: 'application/sql',
  dart: 'application/dart',
  sh: 'application/x-sh',
  swift: 'text/x-swift',
  rs: 'text/rust',
  go: 'text/x-go',
  rb: 'text/x-ruby',
  log: 'text/plain',
  // 9. Design & Publishing
  psd: 'image/vnd.adobe.photoshop',
  ai: 'application/postscript',
  indd: 'application/x-indesign',
  cdr: 'application/cdr',
  sketch: 'application/zip',
  afdesign: 'application/octet-stream',
  afphoto: 'application/octet-stream',
  xcf: 'image/x-xcf',
  // 10. Other Formats
  mobi: 'application/x-mobipocket-ebook',
  azw3: 'application/vnd.amazon.ebook',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',
  db: 'application/vnd.sqlite3',
  sqlite: 'application/vnd.sqlite3',
  sqlite3: 'application/vnd.sqlite3',
  ics: 'text/calendar',
  vcf: 'text/vcard',
  ini: 'text/plain',
  conf: 'text/plain',
  cfg: 'text/plain',
  env: 'text/plain',
  obj: 'model/obj',
  stl: 'model/stl',
  fbx: 'application/octet-stream',
  gltf: 'model/gltf+json',
  glb: 'model/gltf-binary',
  dwg: 'image/vnd.dwg',
  dxf: 'image/vnd.dxf',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  apk: 'application/vnd.android.package-archive',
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
    description: 'Syntax-aware editor with line numbers, find/replace, live preview, and undo/redo',
    category: 'editor',
    supportedExtensions: [
      'txt', 'md', 'json', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'tsx', 'jsx',
      'kt', 'java', 'py', 'log', 'yaml', 'yml', 'sh', 'sql', 'tex',
      'gradle', 'properties', 'dart', 'cpp', 'c', 'cs', 'h', 'go', 'rs', 'php', 'rb', 'swift',
    ],
    supportedMimePrefixes: ['text/plain', 'text/markdown', 'text/html', 'text/css', 'text/javascript', 'text/typescript', 'application/json', 'application/xml'],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_document_editor',
    label: 'Built-in Document & E-Book Studio',
    description: 'Read, edit, and save Word (.docx/.doc), OpenDocument (.odt), RTF, and EPUB files',
    category: 'editor',
    supportedExtensions: ['docx', 'doc', 'odt', 'rtf', 'epub'],
    supportedMimePrefixes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'application/vnd.oasis.opendocument.text',
      'application/rtf',
      'application/epub+zip',
    ],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_spreadsheet_editor',
    label: 'Built-in Spreadsheet Editor',
    description: 'Multi-sheet table editor for Excel (.xlsx/.xls/.xlsm/.xlsb/.xltx), ODS, CSV, and TSV',
    category: 'editor',
    supportedExtensions: ['xlsx', 'xls', 'xlsm', 'ods', 'csv', 'tsv', 'xltx', 'xlsb'],
    supportedMimePrefixes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/vnd.oasis.opendocument.spreadsheet',
      'text/csv',
      'text/tab-separated-values',
    ],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_presentation_editor',
    label: 'Built-in Presentation Studio',
    description: 'View, edit slides, add slides, and save PowerPoint (.pptx/.pptm/.ppsx/.potx) and ODP',
    category: 'editor',
    supportedExtensions: ['pptx', 'ppt', 'pptm', 'odp', 'ppsx', 'potx'],
    supportedMimePrefixes: [
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.ms-powerpoint',
      'application/vnd.oasis.opendocument.presentation',
    ],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_image_viewer',
    label: 'Built-in Image Viewer & Canvas Editor',
    description: 'View, zoom, rotate, draw, adjust filters, edit SVG source, and save images',
    category: 'viewer',
    supportedExtensions: ['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic', 'heif'],
    supportedMimePrefixes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml', 'image/bmp'],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_pdf_viewer',
    label: 'Built-in PDF Reader & Editor',
    description: 'Render PDF pages, annotate text, fill forms, rotate/add pages, and save PDFs',
    category: 'viewer',
    supportedExtensions: ['pdf'],
    supportedMimePrefixes: ['application/pdf'],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_video_player',
    label: 'Built-in Audio & Video Studio',
    description: 'Playback, speed control, audio WAV trimming, and video frame snapshot capture',
    category: 'viewer',
    supportedExtensions: [
      'mp4', 'webm', 'mov', 'mkv', 'avi', '3gp', 'mpeg', 'mpg', 'm4v', 'wmv', 'flv',
      'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'aiff', 'wma', 'mid', 'midi',
    ],
    supportedMimePrefixes: ['video/', 'audio/'],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
  },
  {
    id: 'builtin_universal_studio',
    label: 'Built-in Universal Format Studio',
    description: 'Structured editors & inspectors for 3D (.obj/.stl/.gltf), CAD (.dxf/.dwg), Fonts, SQLite, Config, Calendar/vCard, Design & Hex',
    category: 'editor',
    supportedExtensions: [
      'ini', 'conf', 'cfg', 'env', 'ics', 'vcf',
      'db', 'sqlite', 'sqlite3',
      'obj', 'stl', 'fbx', 'gltf', 'glb',
      'dxf', 'dwg',
      'ttf', 'otf', 'woff', 'woff2',
      'psd', 'ai', 'indd', 'cdr', 'sketch', 'afdesign', 'afphoto', 'xcf',
      'tiff', 'tif', 'raw', 'dng', 'mobi', 'azw3', 'rar',
    ],
    supportedMimePrefixes: [
      'model/',
      'font/',
      'text/calendar',
      'text/vcard',
      'application/vnd.sqlite3',
      'image/vnd.adobe.photoshop',
    ],
    isBuiltIn: true,
    isAvailable: true,
    supportsEdit: true,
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
    label: 'Open in External App / Browser Tab',
    description: 'Launch an installed Android app chooser or open inline in a browser tab',
    category: 'browser',
    supportedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'txt', 'html', 'mp4', 'webm', 'mp3'],
    supportedMimePrefixes: ['application/pdf', 'image/', 'text/', 'video/', 'audio/'],
    isBuiltIn: false,
    isAvailable: true,
  },
  {
    id: 'system_download_handler',
    label: 'Open with Installed App / Save Copy',
    description: 'Open using an installed app on Android or download to open on desktop',
    category: 'download',
    supportedExtensions: ['*'],
    supportedMimePrefixes: ['*'],
    isBuiltIn: false,
    isAvailable: true,
  },
];

export interface NativeAndroidAppDescriptor {
  packageName: string;
  activityName: string;
  label: string;
  iconBase64?: string | null;
}

export function buildNativeAndroidHandlerId(packageName: string, activityName = ''): string {
  return activityName ? `android:${packageName}/${activityName}` : `android:${packageName}`;
}

export function parseNativeAndroidHandlerId(
  handlerId: string | null | undefined
): { packageName: string; activityName: string } | null {
  if (!handlerId || !handlerId.startsWith('android:')) return null;
  const rest = handlerId.slice('android:'.length).trim();
  if (!rest) return null;
  const slashIdx = rest.indexOf('/');
  if (slashIdx === -1) {
    return { packageName: rest, activityName: '' };
  }
  return {
    packageName: rest.slice(0, slashIdx),
    activityName: rest.slice(slashIdx + 1),
  };
}

/**
 * Converts real Android PackageManager queryIntentActivities results into HandlerApp entries
 * scoped to the queried extension and MIME type.
 */
export function buildNativeAndroidHandlers(
  apps: NativeAndroidAppDescriptor[],
  extension: string,
  mimeType?: string
): HandlerApp[] {
  const normExt = normalizeExtension(extension);
  const resolvedMime = resolveEffectiveMimeType(normExt, mimeType);
  return apps
    .filter((app) => Boolean(app.packageName))
    .map((app) => ({
      id: buildNativeAndroidHandlerId(app.packageName, app.activityName),
      label: app.label || app.packageName,
      description: `Installed Android app (${app.packageName})`,
      category: 'android_app' as const,
      supportedExtensions: normExt ? [normExt] : ['*'],
      supportedMimePrefixes: resolvedMime ? [resolvedMime] : ['*'],
      isBuiltIn: false,
      isAvailable: true,
      packageName: app.packageName,
      activityName: app.activityName,
      iconBase64: app.iconBase64 ?? null,
    }));
}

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
