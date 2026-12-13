export type EditorFamily =
  | 'image'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'code'
  | 'audio'
  | 'midi'
  | 'video'
  | 'archive'
  | 'font'
  | 'model3d'
  | 'database'
  | 'calendar'
  | 'contact'
  | 'ebook'
  | 'binary';

export type SupportTierLabel =
  | 'Full Edit'
  | 'Annotate'
  | 'Partial Edit'
  | 'Extract Only'
  | 'View Only'
  | 'Convert'
  | 'Open With';

export interface FormatCapabilityFlags {
  view: boolean;
  annotate: boolean;
  edit: boolean;
  create: boolean;
  convert: boolean;
  export: boolean;
}

export interface FileFormatCapability {
  extension: string;
  formatLabel: string;
  family: EditorFamily;
  supportTier: SupportTierLabel;
  flags: FormatCapabilityFlags;
  limitationNote?: string;
  conversionWarning?: string;
  defaultExportExt?: string;
  sensitiveByDefault?: boolean;
}

export interface MagicSignatureResult {
  detectedExt: string | null;
  detectedMime: string | null;
  formatLabel: string | null;
  confidence: 'magic' | 'heuristic' | 'none';
}

export interface FileDetectionReport {
  extension: string;
  claimedMime: string;
  magic: MagicSignatureResult;
  signatureMismatch: boolean;
  mismatchWarning: string | null;
  capability: FileFormatCapability;
  isSensitiveConfig: boolean;
}

function bytesMatch(bytes: Uint8Array, offset: number, pattern: number[]): boolean {
  if (bytes.length < offset + pattern.length) return false;
  for (let i = 0; i < pattern.length; i++) {
    if (bytes[offset + i] !== pattern[i]) return false;
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

/**
 * Inspects leading file bytes safely (never executes content) to detect real file signature.
 */
export function detectMagicSignature(bytes: Uint8Array): MagicSignatureResult {
  if (!bytes || bytes.length < 2) {
    return { detectedExt: null, detectedMime: null, formatLabel: null, confidence: 'none' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytesMatch(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { detectedExt: 'png', detectedMime: 'image/png', formatLabel: 'PNG Image', confidence: 'magic' };
  }
  // JPEG: FF D8 FF
  if (bytesMatch(bytes, 0, [0xff, 0xd8, 0xff])) {
    return { detectedExt: 'jpg', detectedMime: 'image/jpeg', formatLabel: 'JPEG Image', confidence: 'magic' };
  }
  // GIF87a / GIF89a
  if (asciiAt(bytes, 0, 6) === 'GIF87a' || asciiAt(bytes, 0, 6) === 'GIF89a') {
    return { detectedExt: 'gif', detectedMime: 'image/gif', formatLabel: 'GIF Image', confidence: 'magic' };
  }
  // WEBP / WAV / AVI (RIFF....XXXX)
  if (asciiAt(bytes, 0, 4) === 'RIFF' && bytes.length >= 12) {
    const fourcc = asciiAt(bytes, 8, 4);
    if (fourcc === 'WEBP') {
      return { detectedExt: 'webp', detectedMime: 'image/webp', formatLabel: 'WebP Image', confidence: 'magic' };
    }
    if (fourcc === 'WAVE') {
      return { detectedExt: 'wav', detectedMime: 'audio/wav', formatLabel: 'WAV Audio', confidence: 'magic' };
    }
    if (fourcc === 'AVI ') {
      return { detectedExt: 'avi', detectedMime: 'video/x-msvideo', formatLabel: 'AVI Video', confidence: 'magic' };
    }
  }
  // BMP
  if (bytesMatch(bytes, 0, [0x42, 0x4d])) {
    return { detectedExt: 'bmp', detectedMime: 'image/bmp', formatLabel: 'BMP Image', confidence: 'magic' };
  }
  // ICO
  if (bytesMatch(bytes, 0, [0x00, 0x00, 0x01, 0x00])) {
    return { detectedExt: 'ico', detectedMime: 'image/x-icon', formatLabel: 'ICO Icon', confidence: 'magic' };
  }
  // TIFF
  if (
    bytesMatch(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) ||
    bytesMatch(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return { detectedExt: 'tiff', detectedMime: 'image/tiff', formatLabel: 'TIFF Image', confidence: 'magic' };
  }
  // PSD
  if (asciiAt(bytes, 0, 4) === '8BPS') {
    return { detectedExt: 'psd', detectedMime: 'image/vnd.adobe.photoshop', formatLabel: 'Photoshop PSD', confidence: 'magic' };
  }
  // PDF: %PDF-
  if (asciiAt(bytes, 0, 5) === '%PDF-') {
    return { detectedExt: 'pdf', detectedMime: 'application/pdf', formatLabel: 'PDF Document', confidence: 'magic' };
  }
  // MIDI: MThd
  if (asciiAt(bytes, 0, 4) === 'MThd') {
    return { detectedExt: 'mid', detectedMime: 'audio/midi', formatLabel: 'MIDI Sequence', confidence: 'magic' };
  }
  // SQLite 3
  if (asciiAt(bytes, 0, 15) === 'SQLite format 3') {
    return { detectedExt: 'sqlite', detectedMime: 'application/vnd.sqlite3', formatLabel: 'SQLite Database', confidence: 'magic' };
  }
  // ZIP container (also DOCX, XLSX, PPTX, APK, EPUB, ODT, JAR)
  if (
    bytesMatch(bytes, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    bytesMatch(bytes, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    bytesMatch(bytes, 0, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return { detectedExt: 'zip', detectedMime: 'application/zip', formatLabel: 'ZIP Container', confidence: 'magic' };
  }
  // RAR
  if (bytesMatch(bytes, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) {
    return { detectedExt: 'rar', detectedMime: 'application/vnd.rar', formatLabel: 'RAR Archive', confidence: 'magic' };
  }
  // 7z
  if (bytesMatch(bytes, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { detectedExt: '7z', detectedMime: 'application/x-7z-compressed', formatLabel: '7-Zip Archive', confidence: 'magic' };
  }
  // GZIP
  if (bytesMatch(bytes, 0, [0x1f, 0x8b])) {
    return { detectedExt: 'gz', detectedMime: 'application/gzip', formatLabel: 'GZIP Archive', confidence: 'magic' };
  }
  // TAR (ustar at offset 257)
  if (bytes.length > 262 && asciiAt(bytes, 257, 5) === 'ustar') {
    return { detectedExt: 'tar', detectedMime: 'application/x-tar', formatLabel: 'TAR Archive', confidence: 'magic' };
  }
  // MP3 (ID3 or MPEG sync)
  if (asciiAt(bytes, 0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return { detectedExt: 'mp3', detectedMime: 'audio/mpeg', formatLabel: 'MP3 Audio', confidence: 'magic' };
  }
  // OGG
  if (asciiAt(bytes, 0, 4) === 'OggS') {
    return { detectedExt: 'ogg', detectedMime: 'audio/ogg', formatLabel: 'OGG Audio', confidence: 'magic' };
  }
  // FLAC
  if (asciiAt(bytes, 0, 4) === 'fLaC') {
    return { detectedExt: 'flac', detectedMime: 'audio/flac', formatLabel: 'FLAC Audio', confidence: 'magic' };
  }
  // ISO BMFF (MP4 / MOV / M4A / HEIC / AVIF)
  if (bytes.length >= 12 && asciiAt(bytes, 4, 4) === 'ftyp') {
    const brand = asciiAt(bytes, 8, 4).toLowerCase();
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1') {
      return { detectedExt: 'heic', detectedMime: 'image/heic', formatLabel: 'HEIC Image', confidence: 'magic' };
    }
    if (brand === 'avif' || brand === 'avis') {
      return { detectedExt: 'avif', detectedMime: 'image/avif', formatLabel: 'AVIF Image', confidence: 'magic' };
    }
    if (brand === 'm4a ') {
      return { detectedExt: 'm4a', detectedMime: 'audio/mp4', formatLabel: 'M4A Audio', confidence: 'magic' };
    }
    if (brand === 'qt  ') {
      return { detectedExt: 'mov', detectedMime: 'video/quicktime', formatLabel: 'QuickTime Video', confidence: 'magic' };
    }
    return { detectedExt: 'mp4', detectedMime: 'video/mp4', formatLabel: 'MP4 Media', confidence: 'magic' };
  }
  // Matroska / WebM EBML
  if (bytesMatch(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { detectedExt: 'webm', detectedMime: 'video/webm', formatLabel: 'WebM / MKV Media', confidence: 'magic' };
  }
  // Fonts: WOFF / WOFF2 / OTF / TTF
  if (asciiAt(bytes, 0, 4) === 'wOF2') {
    return { detectedExt: 'woff2', detectedMime: 'font/woff2', formatLabel: 'WOFF2 Font', confidence: 'magic' };
  }
  if (asciiAt(bytes, 0, 4) === 'wOFF') {
    return { detectedExt: 'woff', detectedMime: 'font/woff', formatLabel: 'WOFF Font', confidence: 'magic' };
  }
  if (asciiAt(bytes, 0, 4) === 'OTTO') {
    return { detectedExt: 'otf', detectedMime: 'font/otf', formatLabel: 'OpenType Font', confidence: 'magic' };
  }
  if (bytesMatch(bytes, 0, [0x00, 0x01, 0x00, 0x00])) {
    return { detectedExt: 'ttf', detectedMime: 'font/ttf', formatLabel: 'TrueType Font', confidence: 'magic' };
  }
  // Legacy Microsoft OLE2 (DOC, XLS, PPT)
  if (bytesMatch(bytes, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return { detectedExt: 'doc', detectedMime: 'application/msword', formatLabel: 'Legacy Office Binary (OLE2)', confidence: 'magic' };
  }

  // Text-based header heuristics (safe, first 512 bytes)
  const headSlice = bytes.subarray(0, Math.min(bytes.length, 512));
  const hasNull = headSlice.some((b) => b === 0);
  if (!hasNull) {
    const headText = new TextDecoder('utf-8', { fatal: false }).decode(headSlice).trimStart();
    if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
      return { detectedExt: 'svg', detectedMime: 'image/svg+xml', formatLabel: 'SVG Vector', confidence: 'heuristic' };
    }
    if (headText.startsWith('BEGIN:VCALENDAR')) {
      return { detectedExt: 'ics', detectedMime: 'text/calendar', formatLabel: 'iCalendar (.ics)', confidence: 'heuristic' };
    }
    if (headText.startsWith('BEGIN:VCARD')) {
      return { detectedExt: 'vcf', detectedMime: 'text/vcard', formatLabel: 'vCard Contact (.vcf)', confidence: 'heuristic' };
    }
    if (headText.startsWith('<!DOCTYPE html') || headText.startsWith('<html')) {
      return { detectedExt: 'html', detectedMime: 'text/html', formatLabel: 'HTML Document', confidence: 'heuristic' };
    }
    if (headText.startsWith('<?xml')) {
      return { detectedExt: 'xml', detectedMime: 'application/xml', formatLabel: 'XML Document', confidence: 'heuristic' };
    }
    if (headText.startsWith('{') || headText.startsWith('[')) {
      return { detectedExt: 'json', detectedMime: 'application/json', formatLabel: 'JSON Data', confidence: 'heuristic' };
    }
  }

  return { detectedExt: null, detectedMime: null, formatLabel: null, confidence: 'none' };
}

const ZIP_COMPATIBLE_EXTS = new Set([
  'zip', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'apk', 'aab', 'xapk', 'jar', 'kmz',
]);
const OLE2_COMPATIBLE_EXTS = new Set(['doc', 'xls', 'ppt', 'msg']);
const MP4_COMPATIBLE_EXTS = new Set(['mp4', 'm4v', 'm4a', 'mov', '3gp', 'heic', 'avif']);
const WEBM_COMPATIBLE_EXTS = new Set(['webm', 'mkv', 'mka']);
const JPEG_COMPATIBLE_EXTS = new Set(['jpg', 'jpeg', 'jpe', 'jfif']);
const TIFF_COMPATIBLE_EXTS = new Set(['tif', 'tiff', 'dng', 'cr2', 'nef', 'arw']);
const MIDI_COMPATIBLE_EXTS = new Set(['mid', 'midi']);
const SQLITE_COMPATIBLE_EXTS = new Set(['db', 'sqlite', 'sqlite3']);

function isSignatureCompatibleWithExt(claimedExt: string, detectedExt: string): boolean {
  if (claimedExt === detectedExt) return true;
  if (detectedExt === 'zip' && ZIP_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'doc' && OLE2_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'mp4' && MP4_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'webm' && WEBM_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'jpg' && JPEG_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'tiff' && TIFF_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'mid' && MIDI_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'sqlite' && SQLITE_COMPATIBLE_EXTS.has(claimedExt)) return true;
  if (detectedExt === 'gz' && (claimedExt === 'tgz' || claimedExt === 'gz')) return true;
  if (detectedExt === 'xml' && ['svg', 'xhtml', 'plist', 'xaml', 'kml', 'gpx', 'rss', 'atom'].includes(claimedExt)) {
    return true;
  }
  if (detectedExt === 'json' && ['geojson', 'ipynb', 'webmanifest', 'jsonc', 'har', 'arb', 'lottie'].includes(claimedExt)) {
    return true;
  }
  return false;
}

export function isSensitiveConfigFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.') || lower.endsWith('.env')) return true;
  if (lower.endsWith('.pem') || lower.endsWith('.key') || lower.endsWith('.p12') || lower.endsWith('.pfx')) {
    return true;
  }
  if (lower === 'id_rsa' || lower === 'id_ed25519' || lower.includes('secret') || lower.includes('credentials')) {
    return true;
  }
  return false;
}

const CODE_TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'mdx', 'log', 'json', 'jsonc', 'jsonl', 'ndjson', 'xml', 'yaml', 'yml',
  'toml', 'ini', 'cfg', 'conf', 'properties', 'env', 'csv', 'tsv', 'html', 'htm', 'css', 'scss',
  'less', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'java', 'kt', 'kts', 'c', 'cpp', 'cc', 'h',
  'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'dart', 'sh', 'bash', 'zsh', 'bat', 'ps1', 'sql',
  'graphql', 'gql', 'gradle', 'dockerfile', 'makefile', 'gitignore', 'editorconfig', 'srt', 'vtt',
  'sub', 'ass', 'lrc', 'geojson', 'kml', 'gpx', 'tex', 'bib', 'diff', 'patch', 'smali',
]);

export function getCapabilityForFile(filename: string, mimeType = ''): FileFormatCapability {
  const lower = (filename || '').toLowerCase();
  const isTarGz = lower.endsWith('.tar.gz') || lower.endsWith('.tgz');
  const dotIdx = lower.lastIndexOf('.');
  const ext = isTarGz ? 'tar.gz' : dotIdx > 0 ? lower.slice(dotIdx + 1) : '';
  const sensitive = isSensitiveConfigFile(filename);

  // Images
  if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'avif'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: ext.toUpperCase() + ' Image',
      family: 'image',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: true, edit: true, create: true, convert: true, export: true },
      defaultExportExt: ext === 'jpeg' ? 'jpg' : ext,
    };
  }
  if (ext === 'gif') {
    return {
      extension: ext,
      formatLabel: 'GIF Image',
      family: 'image',
      supportTier: 'Partial Edit',
      flags: { view: true, annotate: true, edit: true, create: false, convert: true, export: true },
      limitationNote: 'Editing a GIF flattens animation frames into a still image on export.',
      conversionWarning: 'Animated GIF frames will be flattened to a single static image (PNG/WEBP/JPG).',
      defaultExportExt: 'png',
    };
  }
  if (ext === 'svg') {
    return {
      extension: ext,
      formatLabel: 'SVG Vector',
      family: 'image',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: true, edit: true, create: true, convert: true, export: true },
      limitationNote: 'Edit raw SVG XML markup or rasterize via the Image Editor.',
      defaultExportExt: 'svg',
    };
  }
  if (['heic', 'heif', 'tiff', 'tif', 'ico', 'psd', 'raw', 'dng', 'cr2', 'nef', 'arw'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: ext.toUpperCase() + ' Image',
      family: 'image',
      supportTier: ext === 'psd' ? 'View Only' : 'Convert',
      flags: { view: true, annotate: false, edit: false, create: false, convert: true, export: true },
      limitationNote:
        ext === 'psd'
          ? 'Layered Photoshop PSD editing is not native in browser; export flattened PNG/JPG or use Open With.'
          : 'Specialized image format: preview or export a converted PNG/JPG/WebP copy.',
      conversionWarning: `Exporting saves a converted standard image (PNG/JPG/WebP) instead of native ${ext.toUpperCase()}.`,
      defaultExportExt: 'png',
    };
  }

  // PDF
  if (ext === 'pdf' || mimeType === 'application/pdf') {
    return {
      extension: 'pdf',
      formatLabel: 'PDF Document',
      family: 'pdf',
      supportTier: 'Annotate',
      flags: { view: true, annotate: true, edit: false, create: false, convert: false, export: true },
      limitationNote:
        'Supports viewing, search, annotations, text stamps, signatures, and page management (rotate/reorder/delete/extract). Direct reflow editing of existing PDF paragraphs is not supported.',
      defaultExportExt: 'pdf',
    };
  }

  // Documents
  if (ext === 'docx') {
    return {
      extension: ext,
      formatLabel: 'Word Document (.docx)',
      family: 'document',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: false, edit: true, create: true, convert: true, export: true },
      limitationNote: 'Edits paragraphs, headings, lists, and text structure; complex Word macros/SmartArt may simplify on save.',
      defaultExportExt: 'docx',
    };
  }
  if (['doc', 'odt', 'rtf'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: `${ext.toUpperCase()} Document`,
      family: 'document',
      supportTier: 'Convert',
      flags: { view: true, annotate: false, edit: true, create: false, convert: true, export: true },
      limitationNote: `Legacy/alternate document format (.${ext}). Editing exports as modern .docx.`,
      conversionWarning: `Saving converts this .${ext} document into .docx format. Legacy formatting or macros may change.`,
      defaultExportExt: 'docx',
    };
  }

  // Spreadsheets
  if (['xlsx', 'xlsm', 'ods'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: 'Spreadsheet (.xlsx)',
      family: 'spreadsheet',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: false, edit: true, create: true, convert: true, export: true },
      limitationNote: 'Supports multi-sheet editing, row/column operations, sorting, and core formulas (SUM, AVERAGE, MIN, MAX, COUNT, arithmetic).',
      defaultExportExt: 'xlsx',
    };
  }
  if (ext === 'xls') {
    return {
      extension: ext,
      formatLabel: 'Legacy Excel (.xls)',
      family: 'spreadsheet',
      supportTier: 'Convert',
      flags: { view: true, annotate: false, edit: true, create: false, convert: true, export: true },
      limitationNote: 'Legacy binary Excel (.xls). Saving converts to modern .xlsx.',
      conversionWarning: 'Saving converts legacy .xls into .xlsx format.',
      defaultExportExt: 'xlsx',
    };
  }
  if (ext === 'csv' || ext === 'tsv') {
    return {
      extension: ext,
      formatLabel: ext.toUpperCase() + ' Table',
      family: 'spreadsheet',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: false, edit: true, create: true, convert: true, export: true },
      conversionWarning: 'CSV stores a single plain-text table without formulas, styling, or multiple sheets.',
      defaultExportExt: ext,
    };
  }

  // Presentations
  if (ext === 'pptx' || ext === 'odp' || ext === 'ppt') {
    return {
      extension: ext,
      formatLabel: ext === 'pptx' ? 'PowerPoint (.pptx)' : `${ext.toUpperCase()} Deck`,
      family: 'presentation',
      supportTier: ext === 'pptx' ? 'Partial Edit' : 'Convert',
      flags: { view: true, annotate: false, edit: true, create: true, convert: true, export: true },
      limitationNote: 'Supports editing slide titles, body text, speaker notes, duplicating, reordering, and slideshow preview.',
      conversionWarning:
        'Saving rebuilds slide XML cleanly; complex animations, embedded media, themes, and macros are not preserved.',
      defaultExportExt: 'pptx',
    };
  }

  // MIDI (must come before generic audio!)
  if (ext === 'mid' || ext === 'midi' || mimeType === 'audio/midi') {
    return {
      extension: ext || 'mid',
      formatLabel: 'MIDI Sequence',
      family: 'midi',
      supportTier: 'View Only',
      flags: { view: true, annotate: false, edit: false, create: false, convert: false, export: false },
      limitationNote: 'Displays parsed MIDI header, tracks, tempo, and note events. Use an external DAW or synthesizer via Open With for playback/editing.',
    };
  }

  // Audio
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'amr'].includes(ext) || mimeType.startsWith('audio/')) {
    return {
      extension: ext || 'audio',
      formatLabel: (ext || 'Audio').toUpperCase() + ' Audio',
      family: 'audio',
      supportTier: 'Partial Edit',
      flags: { view: true, annotate: false, edit: true, create: false, convert: true, export: true },
      limitationNote: 'Supports waveform preview, trimming, gain/normalize, fade in/out, and WAV export.',
      conversionWarning: ext !== 'wav' ? `Trimmed/processed audio exports as uncompressed .wav (original .${ext} stays intact when saving as copy).` : undefined,
      defaultExportExt: 'wav',
    };
  }

  // Video
  if (['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v', '3gp'].includes(ext) || mimeType.startsWith('video/')) {
    return {
      extension: ext || 'video',
      formatLabel: (ext || 'Video').toUpperCase() + ' Video',
      family: 'video',
      supportTier: 'View Only',
      flags: { view: true, annotate: false, edit: false, create: false, convert: false, export: true },
      limitationNote: 'Supports playback, speed controls, seek, and saving PNG frame snapshots. Full video transcoding/trimming requires an external editor.',
      defaultExportExt: 'png',
    };
  }

  // Archives
  if (ext === 'zip' || ext === 'jar' || ext === 'apk') {
    return {
      extension: ext,
      formatLabel: ext.toUpperCase() + ' Archive',
      family: 'archive',
      supportTier: ext === 'zip' ? 'Full Edit' : 'Extract Only',
      flags: {
        view: true,
        annotate: false,
        edit: ext === 'zip',
        create: ext === 'zip',
        convert: false,
        export: true,
      },
      limitationNote:
        ext === 'zip'
          ? 'Browse entries, verify integrity, extract safely, rename or remove entries.'
          : 'Inspect and safely extract contents. Repackaging signed APK/JAR binaries requires signing tools.',
    };
  }
  if (['tar', 'tar.gz', 'gz', 'tgz', 'rar', '7z', 'bz2', 'xz'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: ext.toUpperCase() + ' Archive',
      family: 'archive',
      supportTier: 'Extract Only',
      flags: { view: true, annotate: false, edit: false, create: ext === 'tar' || ext === 'tar.gz', convert: false, export: true },
      limitationNote: 'Inspect and safely extract entries (in-place entry modification is supported for .zip archives).',
    };
  }

  // Specialized formats
  if (['ttf', 'otf', 'woff', 'woff2'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: ext.toUpperCase() + ' Font',
      family: 'font',
      supportTier: 'View Only',
      flags: { view: true, annotate: false, edit: false, create: false, convert: false, export: false },
      limitationNote: 'Live glyph & specimen preview only. Font outline editing is not supported.',
    };
  }
  if (['obj', 'stl', 'ply', 'gltf', 'glb', 'fbx', 'dxf'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: ext.toUpperCase() + ' 3D / CAD',
      family: 'model3d',
      supportTier: 'View Only',
      flags: { view: true, annotate: false, edit: false, create: false, convert: false, export: false },
      limitationNote: 'Interactive 3D wireframe preview & mesh statistics (View Only).',
    };
  }
  if (['db', 'sqlite', 'sqlite3'].includes(ext)) {
    return {
      extension: ext,
      formatLabel: 'SQLite Database',
      family: 'database',
      supportTier: 'View Only',
      flags: { view: true, annotate: false, edit: false, create: false, convert: false, export: false },
      limitationNote: 'Read-only SQLite header and schema inspector.',
    };
  }
  if (ext === 'ics') {
    return {
      extension: ext,
      formatLabel: 'iCalendar (.ics)',
      family: 'calendar',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: false, edit: true, create: true, convert: false, export: true },
      defaultExportExt: 'ics',
    };
  }
  if (ext === 'vcf') {
    return {
      extension: ext,
      formatLabel: 'vCard Contact (.vcf)',
      family: 'contact',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: false, edit: true, create: true, convert: false, export: true },
      defaultExportExt: 'vcf',
    };
  }
  if (ext === 'epub') {
    return {
      extension: ext,
      formatLabel: 'EPUB eBook',
      family: 'ebook',
      supportTier: 'View Only',
      flags: { view: true, annotate: false, edit: false, create: false, convert: false, export: false },
      limitationNote: 'Read-only chapter reader.',
    };
  }

  // Code / Text / Config
  if (CODE_TEXT_EXTS.has(ext) || mimeType.startsWith('text/') || lower.startsWith('.env') || lower === 'dockerfile' || lower === 'makefile') {
    return {
      extension: ext || 'txt',
      formatLabel: ext ? `${ext.toUpperCase()} Text` : 'Plain Text',
      family: 'code',
      supportTier: 'Full Edit',
      flags: { view: true, annotate: false, edit: true, create: true, convert: false, export: true },
      sensitiveByDefault: sensitive,
      defaultExportExt: ext || 'txt',
    };
  }

  // Fallback Binary / Unknown
  return {
    extension: ext || 'bin',
    formatLabel: ext ? `${ext.toUpperCase()} Binary` : 'Binary File',
    family: 'binary',
    supportTier: 'View Only',
    flags: { view: true, annotate: false, edit: false, create: false, convert: false, export: false },
    limitationNote: 'Hex/Binary inspector. Unknown formats can be viewed safely or opened in another app via Open With.',
  };
}

export function detectFileWithSignature(
  filename: string,
  claimedMime = '',
  bytes?: Uint8Array
): FileDetectionReport {
  const capability = getCapabilityForFile(filename, claimedMime);
  const magic: MagicSignatureResult = bytes
    ? detectMagicSignature(bytes)
    : { detectedExt: null, detectedMime: null, formatLabel: null, confidence: 'none' };

  let signatureMismatch = false;
  let mismatchWarning: string | null = null;
  if (magic.detectedExt && magic.confidence === 'magic' && capability.extension) {
    if (!isSignatureCompatibleWithExt(capability.extension, magic.detectedExt)) {
      signatureMismatch = true;
      mismatchWarning = `File extension is .${capability.extension}, but binary header matches ${magic.formatLabel} (.${magic.detectedExt}).`;
    }
  }

  return {
    extension: capability.extension,
    claimedMime: claimedMime || magic.detectedMime || 'application/octet-stream',
    magic,
    signatureMismatch,
    mismatchWarning,
    capability,
    isSensitiveConfig: isSensitiveConfigFile(filename),
  };
}

export function buildSmartCopyPath(originalPath: string, overrideExt?: string): string {
  const clean = (originalPath || '').replace(/^\/+|\/+$/g, '');
  const slashIdx = clean.lastIndexOf('/');
  const parent = slashIdx >= 0 ? clean.slice(0, slashIdx) : '';
  const name = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;

  const lower = name.toLowerCase();
  const doubleExt = ['.tar.gz', '.tar.bz2', '.tar.xz'].find((e) => lower.endsWith(e));
  let base = name;
  let ext = '';
  if (doubleExt) {
    base = name.slice(0, name.length - doubleExt.length);
    ext = name.slice(name.length - doubleExt.length);
  } else {
    const dotIdx = name.lastIndexOf('.');
    if (dotIdx > 0 && dotIdx < name.length - 1) {
      base = name.slice(0, dotIdx);
      ext = name.slice(dotIdx);
    }
  }

  const finalExt = overrideExt
    ? overrideExt.startsWith('.')
      ? overrideExt
      : `.${overrideExt}`
    : ext;
  const copyName = `${base}_edited${finalExt}`;
  return parent ? `${parent}/${copyName}` : copyName;
}

/* ==================== Safe Local Draft Recovery ==================== */

const DRAFT_PREFIX = 'zmanager_editor_draft_v1::';
const MAX_DRAFT_CHARS = 1_500_000;

export interface EditorDraftRecord {
  path: string;
  updatedAt: number;
  content: string;
}

export function saveEditorDraft(filePath: string, content: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (content.length > MAX_DRAFT_CHARS) return;
  try {
    const rec: EditorDraftRecord = { path: filePath, updatedAt: Date.now(), content };
    window.localStorage.setItem(`${DRAFT_PREFIX}${filePath}`, JSON.stringify(rec));
  } catch {
    // Ignore storage quota errors for optional drafts
  }
}

export function loadEditorDraft(filePath: string): EditorDraftRecord | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${filePath}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EditorDraftRecord>;
    if (typeof parsed.content === 'string' && typeof parsed.updatedAt === 'number') {
      return { path: filePath, updatedAt: parsed.updatedAt, content: parsed.content };
    }
  } catch {
    // Ignore malformed draft
  }
  return null;
}

export function clearEditorDraft(filePath: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}${filePath}`);
  } catch {
    // Ignore
  }
}
