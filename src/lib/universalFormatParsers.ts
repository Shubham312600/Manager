import JSZip from 'jszip';

export type FormatCategory =
  | 'document'
  | 'pdf'
  | 'spreadsheet'
  | 'presentation'
  | 'image'
  | 'audio'
  | 'video'
  | 'code'
  | 'design'
  | 'ebook'
  | 'archive'
  | 'database'
  | 'calendar_contact'
  | 'config'
  | 'model3d'
  | 'cad'
  | 'font'
  | 'binary';

export interface FormatDefinition {
  ext: string;
  label: string;
  category: FormatCategory;
  editorMode:
    | 'document'
    | 'pdf'
    | 'spreadsheet'
    | 'presentation'
    | 'image'
    | 'audio'
    | 'video'
    | 'code'
    | 'ebook'
    | 'archive'
    | 'database'
    | 'structured'
    | 'model3d'
    | 'cad'
    | 'font'
    | 'design_binary';
}

const FORMAT_DEFS: FormatDefinition[] = [
  // 1. Document Files
  { ext: 'docx', label: 'Microsoft Word Document', category: 'document', editorMode: 'document' },
  { ext: 'doc', label: 'Word 97-2003 Document', category: 'document', editorMode: 'document' },
  { ext: 'odt', label: 'OpenDocument Text', category: 'document', editorMode: 'document' },
  { ext: 'rtf', label: 'Rich Text Format', category: 'document', editorMode: 'document' },
  { ext: 'txt', label: 'Plain Text', category: 'document', editorMode: 'code' },
  { ext: 'md', label: 'Markdown Document', category: 'document', editorMode: 'code' },
  { ext: 'html', label: 'HTML Document', category: 'document', editorMode: 'code' },
  { ext: 'htm', label: 'HTML Document', category: 'document', editorMode: 'code' },
  { ext: 'xml', label: 'XML Document', category: 'document', editorMode: 'code' },
  { ext: 'tex', label: 'LaTeX Document', category: 'document', editorMode: 'code' },

  // 2. PDF Files
  { ext: 'pdf', label: 'Portable Document Format', category: 'pdf', editorMode: 'pdf' },

  // 3. Spreadsheet Files
  { ext: 'xlsx', label: 'Microsoft Excel Workbook', category: 'spreadsheet', editorMode: 'spreadsheet' },
  { ext: 'xls', label: 'Excel 97-2003 Workbook', category: 'spreadsheet', editorMode: 'spreadsheet' },
  { ext: 'xlsm', label: 'Excel Macro-Enabled Workbook', category: 'spreadsheet', editorMode: 'spreadsheet' },
  { ext: 'ods', label: 'OpenDocument Spreadsheet', category: 'spreadsheet', editorMode: 'spreadsheet' },
  { ext: 'csv', label: 'Comma-Separated Values', category: 'spreadsheet', editorMode: 'spreadsheet' },
  { ext: 'tsv', label: 'Tab-Separated Values', category: 'spreadsheet', editorMode: 'spreadsheet' },
  { ext: 'xltx', label: 'Excel Template', category: 'spreadsheet', editorMode: 'spreadsheet' },
  { ext: 'xlsb', label: 'Excel Binary Workbook', category: 'spreadsheet', editorMode: 'spreadsheet' },

  // 4. Presentation Files
  { ext: 'pptx', label: 'Microsoft PowerPoint', category: 'presentation', editorMode: 'presentation' },
  { ext: 'ppt', label: 'PowerPoint 97-2003', category: 'presentation', editorMode: 'presentation' },
  { ext: 'pptm', label: 'PowerPoint Macro-Enabled', category: 'presentation', editorMode: 'presentation' },
  { ext: 'odp', label: 'OpenDocument Presentation', category: 'presentation', editorMode: 'presentation' },
  { ext: 'ppsx', label: 'PowerPoint Show', category: 'presentation', editorMode: 'presentation' },
  { ext: 'potx', label: 'PowerPoint Template', category: 'presentation', editorMode: 'presentation' },

  // 5. Image Files
  { ext: 'jpg', label: 'JPEG Image', category: 'image', editorMode: 'image' },
  { ext: 'jpeg', label: 'JPEG Image', category: 'image', editorMode: 'image' },
  { ext: 'jfif', label: 'JPEG Image', category: 'image', editorMode: 'image' },
  { ext: 'png', label: 'PNG Image', category: 'image', editorMode: 'image' },
  { ext: 'webp', label: 'WebP Image', category: 'image', editorMode: 'image' },
  { ext: 'gif', label: 'GIF Image', category: 'image', editorMode: 'image' },
  { ext: 'bmp', label: 'Bitmap Image', category: 'image', editorMode: 'image' },
  { ext: 'ico', label: 'Icon Image', category: 'image', editorMode: 'image' },
  { ext: 'avif', label: 'AVIF Image', category: 'image', editorMode: 'image' },
  { ext: 'svg', label: 'Scalable Vector Graphics', category: 'image', editorMode: 'image' },
  { ext: 'tiff', label: 'TIFF Image', category: 'image', editorMode: 'design_binary' },
  { ext: 'tif', label: 'TIFF Image', category: 'image', editorMode: 'design_binary' },
  { ext: 'heic', label: 'HEIC Image', category: 'image', editorMode: 'image' },
  { ext: 'heif', label: 'HEIF Image', category: 'image', editorMode: 'image' },
  { ext: 'raw', label: 'Camera RAW Image', category: 'image', editorMode: 'design_binary' },
  { ext: 'dng', label: 'Digital Negative', category: 'image', editorMode: 'design_binary' },

  // 6. Audio Files
  { ext: 'mp3', label: 'MP3 Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'wav', label: 'WAV Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'aac', label: 'AAC Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'm4a', label: 'MPEG-4 Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'flac', label: 'FLAC Lossless Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'ogg', label: 'Ogg Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'opus', label: 'Opus Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'aiff', label: 'AIFF Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'wma', label: 'Windows Media Audio', category: 'audio', editorMode: 'audio' },
  { ext: 'mid', label: 'MIDI Sequence', category: 'audio', editorMode: 'audio' },
  { ext: 'midi', label: 'MIDI Sequence', category: 'audio', editorMode: 'audio' },

  // 7. Video Files
  { ext: 'mp4', label: 'MPEG-4 Video', category: 'video', editorMode: 'video' },
  { ext: 'mov', label: 'QuickTime Video', category: 'video', editorMode: 'video' },
  { ext: 'mkv', label: 'Matroska Video', category: 'video', editorMode: 'video' },
  { ext: 'avi', label: 'AVI Video', category: 'video', editorMode: 'video' },
  { ext: 'webm', label: 'WebM Video', category: 'video', editorMode: 'video' },
  { ext: '3gp', label: '3GPP Video', category: 'video', editorMode: 'video' },
  { ext: 'mpeg', label: 'MPEG Video', category: 'video', editorMode: 'video' },
  { ext: 'mpg', label: 'MPEG Video', category: 'video', editorMode: 'video' },
  { ext: 'm4v', label: 'MPEG-4 Video', category: 'video', editorMode: 'video' },
  { ext: 'wmv', label: 'Windows Media Video', category: 'video', editorMode: 'video' },
  { ext: 'flv', label: 'Flash Video', category: 'video', editorMode: 'video' },

  // 8. Code & Programming
  { ext: 'py', label: 'Python Script', category: 'code', editorMode: 'code' },
  { ext: 'java', label: 'Java Source', category: 'code', editorMode: 'code' },
  { ext: 'kt', label: 'Kotlin Source', category: 'code', editorMode: 'code' },
  { ext: 'js', label: 'JavaScript', category: 'code', editorMode: 'code' },
  { ext: 'jsx', label: 'React JSX', category: 'code', editorMode: 'code' },
  { ext: 'ts', label: 'TypeScript', category: 'code', editorMode: 'code' },
  { ext: 'tsx', label: 'React TSX', category: 'code', editorMode: 'code' },
  { ext: 'c', label: 'C Source', category: 'code', editorMode: 'code' },
  { ext: 'h', label: 'C/C++ Header', category: 'code', editorMode: 'code' },
  { ext: 'cpp', label: 'C++ Source', category: 'code', editorMode: 'code' },
  { ext: 'cs', label: 'C# Source', category: 'code', editorMode: 'code' },
  { ext: 'css', label: 'CSS Stylesheet', category: 'code', editorMode: 'code' },
  { ext: 'php', label: 'PHP Script', category: 'code', editorMode: 'code' },
  { ext: 'json', label: 'JSON Data', category: 'code', editorMode: 'code' },
  { ext: 'yaml', label: 'YAML Config', category: 'code', editorMode: 'code' },
  { ext: 'yml', label: 'YAML Config', category: 'code', editorMode: 'code' },
  { ext: 'sql', label: 'SQL Script', category: 'code', editorMode: 'code' },
  { ext: 'dart', label: 'Dart Source', category: 'code', editorMode: 'code' },
  { ext: 'sh', label: 'Shell Script', category: 'code', editorMode: 'code' },
  { ext: 'swift', label: 'Swift Source', category: 'code', editorMode: 'code' },
  { ext: 'rs', label: 'Rust Source', category: 'code', editorMode: 'code' },
  { ext: 'go', label: 'Go Source', category: 'code', editorMode: 'code' },
  { ext: 'rb', label: 'Ruby Script', category: 'code', editorMode: 'code' },
  { ext: 'gradle', label: 'Gradle Build Script', category: 'code', editorMode: 'code' },
  { ext: 'properties', label: 'Properties File', category: 'code', editorMode: 'code' },
  { ext: 'log', label: 'Log File', category: 'code', editorMode: 'code' },

  // 9. Design & Publishing
  { ext: 'psd', label: 'Adobe Photoshop Document', category: 'design', editorMode: 'design_binary' },
  { ext: 'ai', label: 'Adobe Illustrator Artwork', category: 'design', editorMode: 'design_binary' },
  { ext: 'indd', label: 'Adobe InDesign Document', category: 'design', editorMode: 'design_binary' },
  { ext: 'cdr', label: 'CorelDRAW Document', category: 'design', editorMode: 'design_binary' },
  { ext: 'sketch', label: 'Sketch Document', category: 'design', editorMode: 'design_binary' },
  { ext: 'afdesign', label: 'Affinity Designer', category: 'design', editorMode: 'design_binary' },
  { ext: 'afphoto', label: 'Affinity Photo', category: 'design', editorMode: 'design_binary' },
  { ext: 'xcf', label: 'GIMP Image', category: 'design', editorMode: 'design_binary' },

  // 10. Other Formats: E-books, Archives, Databases, Calendar/Contacts, Config, 3D, CAD, Fonts
  { ext: 'epub', label: 'EPUB E-Book', category: 'ebook', editorMode: 'ebook' },
  { ext: 'mobi', label: 'Mobipocket E-Book', category: 'ebook', editorMode: 'design_binary' },
  { ext: 'azw3', label: 'Kindle Format 8 E-Book', category: 'ebook', editorMode: 'design_binary' },

  { ext: 'zip', label: 'ZIP Archive', category: 'archive', editorMode: 'archive' },
  { ext: 'rar', label: 'RAR Archive', category: 'archive', editorMode: 'design_binary' },
  { ext: '7z', label: '7-Zip Archive', category: 'archive', editorMode: 'archive' },
  { ext: 'tar', label: 'TAR Archive', category: 'archive', editorMode: 'archive' },
  { ext: 'gz', label: 'Gzip Archive', category: 'archive', editorMode: 'archive' },
  { ext: 'tgz', label: 'TAR Gzip Archive', category: 'archive', editorMode: 'archive' },

  { ext: 'db', label: 'SQLite Database', category: 'database', editorMode: 'database' },
  { ext: 'sqlite', label: 'SQLite Database', category: 'database', editorMode: 'database' },
  { ext: 'sqlite3', label: 'SQLite 3 Database', category: 'database', editorMode: 'database' },

  { ext: 'ics', label: 'iCalendar File', category: 'calendar_contact', editorMode: 'structured' },
  { ext: 'vcf', label: 'vCard Contact', category: 'calendar_contact', editorMode: 'structured' },

  { ext: 'ini', label: 'INI Configuration', category: 'config', editorMode: 'structured' },
  { ext: 'conf', label: 'Configuration File', category: 'config', editorMode: 'structured' },
  { ext: 'cfg', label: 'Configuration File', category: 'config', editorMode: 'structured' },
  { ext: 'env', label: 'Environment Variables', category: 'config', editorMode: 'structured' },

  { ext: 'obj', label: 'Wavefront 3D Object', category: 'model3d', editorMode: 'model3d' },
  { ext: 'stl', label: 'Stereolithography 3D Model', category: 'model3d', editorMode: 'model3d' },
  { ext: 'fbx', label: 'Filmbox 3D Model', category: 'model3d', editorMode: 'design_binary' },
  { ext: 'gltf', label: 'glTF 3D Scene', category: 'model3d', editorMode: 'model3d' },
  { ext: 'glb', label: 'Binary glTF 3D Model', category: 'model3d', editorMode: 'design_binary' },

  { ext: 'dxf', label: 'AutoCAD DXF Drawing', category: 'cad', editorMode: 'cad' },
  { ext: 'dwg', label: 'AutoCAD DWG Drawing', category: 'cad', editorMode: 'design_binary' },

  { ext: 'ttf', label: 'TrueType Font', category: 'font', editorMode: 'font' },
  { ext: 'otf', label: 'OpenType Font', category: 'font', editorMode: 'font' },
  { ext: 'woff', label: 'Web Open Font Format', category: 'font', editorMode: 'font' },
  { ext: 'woff2', label: 'WOFF2 Font', category: 'font', editorMode: 'font' },
];

export const FORMAT_CATALOG_MAP = new Map<string, FormatDefinition>(
  FORMAT_DEFS.map((d) => [d.ext, d])
);

export function getFormatDefinition(extOrName: string): FormatDefinition {
  const cleaned = extOrName.trim().toLowerCase();
  const ext = cleaned.includes('.') ? cleaned.split('.').pop() || '' : cleaned;
  return (
    FORMAT_CATALOG_MAP.get(ext) || {
      ext: ext || 'bin',
      label: ext ? `.${ext.toUpperCase()} File` : 'Binary File',
      category: 'binary',
      editorMode: 'design_binary',
    }
  );
}

/* ==================== XML Utilities ==================== */

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    })
    .replace(/&#(\d+);/g, (match, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/* ==================== DOCX (Word) Parser & Saver ==================== */

export async function parseDocxBytes(bytes: Uint8Array): Promise<string[]> {
  const zip = await JSZip.loadAsync(bytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid DOCX archive: missing word/document.xml');
  }
  const xml = await docFile.async('string');
  const paragraphs: string[] = [];
  const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let match: RegExpExecArray | null;
  while ((match = pRegex.exec(xml)) !== null) {
    const pInner = match[1];
    const parts: string[] = [];
    const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(pInner)) !== null) {
      if (tMatch[0].startsWith('<w:tab')) {
        parts.push('\t');
      } else if (tMatch[0].startsWith('<w:br')) {
        parts.push('\n');
      } else {
        parts.push(unescapeXml(tMatch[1] || ''));
      }
    }
    paragraphs.push(parts.join(''));
  }
  return paragraphs.length > 0 ? paragraphs : [''];
}

function buildWordBodyXml(paragraphs: string[]): string {
  const safeParagraphs = paragraphs.length > 0 ? paragraphs : [''];
  return safeParagraphs
    .map((p) => {
      const lines = p.split('\n');
      const runs = lines
        .map(
          (line, idx) =>
            `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escapeXml(line)}</w:t>`
        )
        .join('');
      return `<w:p><w:r>${runs}</w:r></w:p>`;
    })
    .join('');
}

export async function buildDocxBytes(
  paragraphs: string[],
  existingBytes?: Uint8Array | null
): Promise<Uint8Array> {
  const bodyContent = buildWordBodyXml(paragraphs);
  if (existingBytes && existingBytes.byteLength > 0) {
    try {
      const zip = await JSZip.loadAsync(existingBytes);
      const docFile = zip.file('word/document.xml');
      if (docFile) {
        const originalXml = await docFile.async('string');
        const sectPrMatch = originalXml.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/);
        const sectPr = sectPrMatch ? sectPrMatch[0] : '';
        const updatedXml = originalXml.replace(
          /<w:body>[\s\S]*?<\/w:body>/,
          `<w:body>${bodyContent}${sectPr}</w:body>`
        );
        zip.file('word/document.xml', updatedXml);
        return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
      }
    } catch {
      // Fall through to build fresh valid DOCX
    }
  }

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyContent}<w:sectPr/></w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/* ==================== ODT (OpenDocument Text) Parser & Saver ==================== */

export async function parseOdtBytes(bytes: Uint8Array): Promise<string[]> {
  const zip = await JSZip.loadAsync(bytes);
  const contentFile = zip.file('content.xml');
  if (!contentFile) {
    throw new Error('Invalid ODT archive: missing content.xml');
  }
  const xml = await contentFile.async('string');
  const paragraphs: string[] = [];
  const regex = /<text:(?:p|h)\b[^>]*>([\s\S]*?)<\/text:(?:p|h)>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    const plain = unescapeXml(match[1].replace(/<[^>]+>/g, ''));
    paragraphs.push(plain);
  }
  return paragraphs.length > 0 ? paragraphs : [''];
}

export async function buildOdtBytes(
  paragraphs: string[],
  existingBytes?: Uint8Array | null
): Promise<Uint8Array> {
  const bodyXml = (paragraphs.length > 0 ? paragraphs : [''])
    .map((p) => `<text:p>${escapeXml(p)}</text:p>`)
    .join('');

  if (existingBytes && existingBytes.byteLength > 0) {
    try {
      const zip = await JSZip.loadAsync(existingBytes);
      const contentFile = zip.file('content.xml');
      if (contentFile) {
        const xml = await contentFile.async('string');
        const updated = xml.replace(
          /<office:text>[\s\S]*?<\/office:text>/,
          `<office:text>${bodyXml}</office:text>`
        );
        zip.file('content.xml', updated);
        return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
      }
    } catch {
      // Build fresh ODT
    }
  }

  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  zip.file(
    'META-INF/manifest.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`
  );
  zip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body><office:text>${bodyXml}</office:text></office:body>
</office:document-content>`
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/* ==================== RTF Parser & Saver ==================== */

export function parseRtfToText(rtf: string): string {
  if (!rtf.trim().startsWith('{\\rtf')) {
    return rtf;
  }
  let text = rtf
    .replace(/\r?\n/g, '')
    .replace(/\\(?:fonttbl|colortbl|stylesheet|info|pict)\b[\s\S]*?\}/g, '')
    .replace(/\\par[d]? ?/g, '\n')
    .replace(/\\line\b ?/g, '\n')
    .replace(/\\tab\b ?/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, num) => {
      const code = parseInt(num, 10);
      return String.fromCharCode(code < 0 ? code + 65536 : code);
    })
    .replace(/\\([\\{}])/g, '$1')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '');
  text = text.replace(/^\n+/, '');
  return text.trimEnd();
}

export function buildRtfFromText(text: string): string {
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\t/g, '\\tab ')
    .replace(/\r?\n/g, '\\par\n')
    .replace(/[^\x20-\x7E\n]/g, (ch) => {
      const code = ch.charCodeAt(0);
      return `\\u${code}?`;
    });
  return `{\\rtf1\\ansi\\deff0\n{\\fonttbl{\\f0 Helvetica;}}\n\\fs22 ${escaped}\n}`;
}

/* ==================== PPTX & ODP Presentation Parser & Saver ==================== */

export interface EditableSlide {
  index: number;
  title: string;
  bullets: string[];
  path?: string;
}

export async function parsePptxBytes(bytes: Uint8Array): Promise<EditableSlide[]> {
  const zip = await JSZip.loadAsync(bytes);
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const numB = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return numA - numB;
    });

  const slides: EditableSlide[] = [];
  for (let i = 0; i < slidePaths.length; i++) {
    const sp = slidePaths[i];
    const xml = await zip.file(sp)!.async('string');
    const paragraphs: string[] = [];
    const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = pRegex.exec(xml)) !== null) {
      const texts: string[] = [];
      const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tRegex.exec(pMatch[1])) !== null) {
        texts.push(unescapeXml(tMatch[1]));
      }
      const line = texts.join('').trim();
      if (line) paragraphs.push(line);
    }
    slides.push({
      index: i + 1,
      title: paragraphs[0] || `Slide ${i + 1}`,
      bullets: paragraphs.slice(1),
      path: sp,
    });
  }

  return slides.length > 0 ? slides : [{ index: 1, title: 'Untitled Slide', bullets: [''] }];
}

function buildSlideXml(slide: EditableSlide): string {
  const titleXml = `<a:p><a:r><a:rPr lang="en-US" sz="3600" b="1"/><a:t>${escapeXml(
    slide.title
  )}</a:t></a:r></a:p>`;
  const bodyParagraphs = (slide.bullets.length > 0 ? slide.bullets : [''])
    .map(
      (b) =>
        `<a:p><a:r><a:rPr lang="en-US" sz="2000"/><a:t>${escapeXml(b)}</a:t></a:r></a:p>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="1143000"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/>${titleXml}</p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="1828800"/><a:ext cx="8229600" cy="4572000"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/>${bodyParagraphs}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

export async function buildPptxBytes(slides: EditableSlide[]): Promise<Uint8Array> {
  const safeSlides = slides.length > 0 ? slides : [{ index: 1, title: 'Slide 1', bullets: [] }];
  const zip = new JSZip();

  const slideOverrides = safeSlides
    .map(
      (_, i) =>
        `  <Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join('\n');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
${slideOverrides}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );

  const presRels = safeSlides
    .map(
      (_, i) =>
        `  <Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    )
    .join('\n');

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${presRels}
</Relationships>`
  );

  const sldIds = safeSlides
    .map((_, i) => `    <p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`)
    .join('\n');

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>
${sldIds}
  </p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000" type="screen4x3"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`
  );

  safeSlides.forEach((slide, i) => {
    zip.file(`ppt/slides/slide${i + 1}.xml`, buildSlideXml(slide));
  });

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function parseOdpBytes(bytes: Uint8Array): Promise<EditableSlide[]> {
  const zip = await JSZip.loadAsync(bytes);
  const contentFile = zip.file('content.xml');
  if (!contentFile) throw new Error('Invalid ODP archive: missing content.xml');
  const xml = await contentFile.async('string');
  const slides: EditableSlide[] = [];
  const pageRegex = /<draw:page\b[^>]*>([\s\S]*?)<\/draw:page>/g;
  let match: RegExpExecArray | null;
  while ((match = pageRegex.exec(xml)) !== null) {
    const lines: string[] = [];
    const pRegex = /<text:p\b[^>]*>([\s\S]*?)<\/text:p>/g;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = pRegex.exec(match[1])) !== null) {
      const cleaned = unescapeXml(pMatch[1].replace(/<[^>]+>/g, '')).trim();
      if (cleaned) lines.push(cleaned);
    }
    slides.push({
      index: slides.length + 1,
      title: lines[0] || `Slide ${slides.length + 1}`,
      bullets: lines.slice(1),
    });
  }
  return slides.length > 0 ? slides : [{ index: 1, title: 'Slide 1', bullets: [] }];
}

export async function buildOdpBytes(slides: EditableSlide[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.presentation', { compression: 'STORE' });
  zip.file(
    'META-INF/manifest.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`
  );
  const pagesXml = (slides.length > 0 ? slides : [{ index: 1, title: 'Slide 1', bullets: [] }])
    .map((s, idx) => {
      const bulletsXml = s.bullets.map((b) => `<text:p>${escapeXml(b)}</text:p>`).join('');
      return `<draw:page draw:name="page${idx + 1}"><draw:frame><draw:text-box><text:p>${escapeXml(
        s.title
      )}</text:p>${bulletsXml}</draw:text-box></draw:frame></draw:page>`;
    })
    .join('');

  zip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
  <office:body><office:presentation>${pagesXml}</office:presentation></office:body>
</office:document-content>`
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/* ==================== EPUB Reader & Chapter Editor ==================== */

export interface EpubChapter {
  id: string;
  path: string;
  title: string;
  html: string;
}

export async function parseEpubBytes(bytes: Uint8Array): Promise<EpubChapter[]> {
  const zip = await JSZip.loadAsync(bytes);
  const htmlPaths = Object.keys(zip.files)
    .filter((p) => /\.(xhtml|html|htm)$/i.test(p) && !zip.files[p].dir)
    .sort();

  const chapters: EpubChapter[] = [];
  for (let i = 0; i < htmlPaths.length; i++) {
    const p = htmlPaths[i];
    const html = await zip.file(p)!.async('string');
    const titleMatch = html.match(/<(?:title|h1|h2)\b[^>]*>([\s\S]*?)<\/(?:title|h1|h2)>/i);
    const title = titleMatch
      ? unescapeXml(titleMatch[1].replace(/<[^>]+>/g, '')).trim() || `Chapter ${i + 1}`
      : p.split('/').pop() || `Chapter ${i + 1}`;
    chapters.push({ id: `ch_${i}`, path: p, title, html });
  }
  return chapters;
}

export async function updateEpubChapterBytes(
  existingBytes: Uint8Array,
  chapters: EpubChapter[]
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(existingBytes);
  for (const ch of chapters) {
    zip.file(ch.path, ch.html);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/* ==================== Structured Config / Calendar / vCard Parsers ==================== */

export interface ConfigEntry {
  section: string;
  key: string;
  value: string;
}

export function parseKeyValueConfig(text: string): ConfigEntry[] {
  const entries: ConfigEntry[] = [];
  let currentSection = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      continue;
    }
    const eqIdx = line.indexOf('=');
    const colonIdx = eqIdx === -1 ? line.indexOf(':') : -1;
    const sepIdx = eqIdx !== -1 ? eqIdx : colonIdx;
    if (sepIdx > 0) {
      const key = line.slice(0, sepIdx).trim();
      const value = line.slice(sepIdx + 1).trim();
      entries.push({ section: currentSection, key, value });
    }
  }
  return entries;
}

export function serializeKeyValueConfig(entries: ConfigEntry[]): string {
  const grouped = new Map<string, ConfigEntry[]>();
  for (const e of entries) {
    if (!e.key.trim()) continue;
    const sec = e.section.trim();
    if (!grouped.has(sec)) grouped.set(sec, []);
    grouped.get(sec)!.push(e);
  }
  const lines: string[] = [];
  for (const [sec, items] of grouped.entries()) {
    if (sec) lines.push(`[${sec}]`);
    for (const item of items) {
      lines.push(`${item.key.trim()}=${item.value}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

export interface VCardData {
  fullName: string;
  org: string;
  title: string;
  phone: string;
  email: string;
  note: string;
}

export function parseVCard(text: string): VCardData {
  const get = (prefix: string) => {
    const line = text
      .split(/\r?\n/)
      .find((l) => l.toUpperCase().startsWith(prefix.toUpperCase()));
    if (!line) return '';
    const idx = line.indexOf(':');
    return idx >= 0 ? line.slice(idx + 1).trim() : '';
  };
  return {
    fullName: get('FN') || get('N').replace(/;/g, ' ').trim(),
    org: get('ORG'),
    title: get('TITLE'),
    phone: get('TEL'),
    email: get('EMAIL'),
    note: get('NOTE'),
  };
}

export function serializeVCard(v: VCardData): string {
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${v.fullName}`,
    v.org ? `ORG:${v.org}` : '',
    v.title ? `TITLE:${v.title}` : '',
    v.phone ? `TEL;TYPE=CELL:${v.phone}` : '',
    v.email ? `EMAIL:${v.email}` : '',
    v.note ? `NOTE:${v.note}` : '',
    'END:VCARD',
  ].filter(Boolean);
  return lines.join('\r\n') + '\r\n';
}

export interface ICalEventData {
  summary: string;
  dtstart: string;
  dtend: string;
  location: string;
  description: string;
}

export function parseICalendar(text: string): ICalEventData {
  const get = (field: string) => {
    const line = text
      .split(/\r?\n/)
      .find((l) => new RegExp(`^${field}(?:;[^:]*)?:`, 'i').test(l));
    if (!line) return '';
    const idx = line.indexOf(':');
    return idx >= 0 ? line.slice(idx + 1).trim() : '';
  };
  return {
    summary: get('SUMMARY'),
    dtstart: get('DTSTART'),
    dtend: get('DTEND'),
    location: get('LOCATION'),
    description: get('DESCRIPTION').replace(/\\n/g, '\n'),
  };
}

export function serializeICalendar(ev: ICalEventData): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ZManager//EN',
    'BEGIN:VEVENT',
    `SUMMARY:${ev.summary}`,
    ev.dtstart ? `DTSTART:${ev.dtstart}` : '',
    ev.dtend ? `DTEND:${ev.dtend}` : '',
    ev.location ? `LOCATION:${ev.location}` : '',
    ev.description ? `DESCRIPTION:${ev.description.replace(/\n/g, '\\n')}` : '',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);
  return lines.join('\r\n') + '\r\n';
}

/* ==================== 3D Model (OBJ / STL) & CAD (DXF) Parsers ==================== */

export interface Mesh3D {
  vertices: Array<[number, number, number]>;
  faces: Array<[number, number, number]>;
}

export function parseObjMesh(text: string): Mesh3D {
  const vertices: Array<[number, number, number]> = [];
  const faces: Array<[number, number, number]> = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v' && parts.length >= 4) {
      const x = parseFloat(parts[1]);
      const y = parseFloat(parts[2]);
      const z = parseFloat(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        vertices.push([x, y, z]);
      }
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const idxs = parts
        .slice(1)
        .map((token) => {
          const raw = parseInt(token.split('/')[0], 10);
          if (!Number.isFinite(raw)) return -1;
          return raw < 0 ? vertices.length + raw : raw - 1;
        })
        .filter((i) => i >= 0 && i < vertices.length);
      for (let i = 1; i + 1 < idxs.length; i++) {
        faces.push([idxs[0], idxs[i], idxs[i + 1]]);
      }
    }
  }
  return { vertices, faces };
}

export function parseStlMesh(bytes: Uint8Array): Mesh3D {
  const MAX_STL_TRIANGLES = 100_000;
  const vertices: Array<[number, number, number]> = [];
  const faces: Array<[number, number, number]> = [];
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 256));
  const isAscii =
    headText.trimStart().startsWith('solid') &&
    (headText.includes('facet') || headText.includes('vertex'));

  if (isAscii) {
    const fullText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const vRegex = /vertex\s+([-+eE0-9.]+)\s+([-+eE0-9.]+)\s+([-+eE0-9.]+)/g;
    let m: RegExpExecArray | null;
    const triBuf: Array<[number, number, number]> = [];
    while ((m = vRegex.exec(fullText)) !== null && faces.length < MAX_STL_TRIANGLES) {
      const x = parseFloat(m[1]);
      const y = parseFloat(m[2]);
      const z = parseFloat(m[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        triBuf.push([x, y, z]);
        if (triBuf.length === 3) {
          const base = vertices.length;
          vertices.push(triBuf[0], triBuf[1], triBuf[2]);
          faces.push([base, base + 1, base + 2]);
          triBuf.length = 0;
        }
      }
    }
    return { vertices, faces };
  }

  // Binary STL (80-byte header + uint32 triangle count + 50 bytes per triangle)
  if (bytes.byteLength >= 84) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = Math.min(dv.getUint32(80, true), MAX_STL_TRIANGLES);
    let offset = 84;
    for (let i = 0; i < triCount && offset + 50 <= bytes.byteLength; i++) {
      // Skip 12-byte normal
      offset += 12;
      const tri: Array<[number, number, number]> = [];
      let valid = true;
      for (let k = 0; k < 3; k++) {
        const x = dv.getFloat32(offset, true);
        const y = dv.getFloat32(offset + 4, true);
        const z = dv.getFloat32(offset + 8, true);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          valid = false;
        } else {
          tri.push([x, y, z]);
        }
        offset += 12;
      }
      if (valid && tri.length === 3) {
        const base = vertices.length;
        vertices.push(tri[0], tri[1], tri[2]);
        faces.push([base, base + 1, base + 2]);
      }
      offset += 2; // attribute byte count
    }
  }
  return { vertices, faces };
}

export type DxfEntity =
  | { type: 'LINE'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'CIRCLE'; cx: number; cy: number; r: number };

export function parseDxfEntities(text: string): DxfEntity[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const entities: DxfEntity[] = [];
  let i = 0;
  while (i + 1 < lines.length) {
    const code = lines[i];
    const value = lines[i + 1];
    if (code === '0' && (value === 'LINE' || value === 'CIRCLE')) {
      const entityType = value;
      i += 2;
      const props: Record<string, number> = {};
      while (i + 1 < lines.length && lines[i] !== '0') {
        const c = lines[i];
        const v = parseFloat(lines[i + 1]);
        if (Number.isFinite(v)) props[c] = v;
        i += 2;
      }
      if (entityType === 'LINE') {
        entities.push({
          type: 'LINE',
          x1: props['10'] || 0,
          y1: props['20'] || 0,
          x2: props['11'] || 0,
          y2: props['21'] || 0,
        });
      } else if (entityType === 'CIRCLE') {
        entities.push({
          type: 'CIRCLE',
          cx: props['10'] || 0,
          cy: props['20'] || 0,
          r: Math.abs(props['40'] || 1),
        });
      }
      continue;
    }
    i += 2;
  }
  return entities;
}

/* ==================== Binary Header Inspectors (PSD, SQLite, DWG, Fonts, Hex) ==================== */

export interface BinaryInspectionReport {
  signatureHex: string;
  detectedType: string;
  metadata: Array<{ label: string; value: string }>;
  extractedTables?: Array<{ name: string; sql: string }>;
  extractedStrings: string[];
}

export function inspectBinaryFile(bytes: Uint8Array, ext: string): BinaryInspectionReport {
  const head = bytes.subarray(0, Math.min(16, bytes.length));
  const signatureHex = Array.from(head)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
  const metadata: Array<{ label: string; value: string }> = [
    { label: 'Byte Length', value: `${bytes.byteLength.toLocaleString()} bytes` },
    { label: 'Magic Bytes', value: signatureHex || '(empty)' },
  ];

  let detectedType = getFormatDefinition(ext).label;
  let extractedTables: Array<{ name: string; sql: string }> | undefined;

  const asciiHead = new TextDecoder('ascii', { fatal: false }).decode(head);

  // Adobe Photoshop PSD header
  if (asciiHead.startsWith('8BPS') && bytes.byteLength >= 26) {
    detectedType = 'Adobe Photoshop Document (8BPS)';
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = dv.getUint16(4, false);
    const channels = dv.getUint16(12, false);
    const height = dv.getUint32(14, false);
    const width = dv.getUint32(18, false);
    const depth = dv.getUint16(22, false);
    const colorMode = dv.getUint16(24, false);
    const colorModes: Record<number, string> = {
      0: 'Bitmap',
      1: 'Grayscale',
      2: 'Indexed',
      3: 'RGB',
      4: 'CMYK',
      7: 'Multichannel',
      8: 'Duotone',
      9: 'Lab',
    };
    metadata.push(
      { label: 'Format Version', value: version === 2 ? 'PSB (Large)' : 'PSD v1' },
      { label: 'Dimensions', value: `${width} × ${height} px` },
      { label: 'Channels', value: String(channels) },
      { label: 'Bit Depth', value: `${depth}-bit per channel` },
      { label: 'Color Mode', value: colorModes[colorMode] || `Mode ${colorMode}` }
    );
  }
  // SQLite 3 Database header + schema extraction
  else if (asciiHead.startsWith('SQLite format 3') && bytes.byteLength >= 100) {
    detectedType = 'SQLite 3 Relational Database';
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rawPageSize = dv.getUint16(16, false);
    const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
    const changeCounter = dv.getUint32(24, false);
    const pageCount = dv.getUint32(28, false);
    const textEncCode = dv.getUint32(56, false);
    const encName =
      textEncCode === 1 ? 'UTF-8' : textEncCode === 2 ? 'UTF-16le' : textEncCode === 3 ? 'UTF-16be' : 'Unknown';
    metadata.push(
      { label: 'Page Size', value: `${pageSize} bytes` },
      { label: 'Page Count', value: String(pageCount) },
      { label: 'Text Encoding', value: encName },
      { label: 'Change Counter', value: String(changeCounter) }
    );

    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(
      bytes.subarray(0, Math.min(bytes.byteLength, 512 * 1024))
    );
    const tableMatches = decoded.match(/CREATE\s+TABLE\s+[^\x00-\x08\x0B-\x1F;]+/gi) || [];
    extractedTables = tableMatches.slice(0, 60).map((sql, idx) => {
      const nameMatch = sql.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`\[]?([A-Za-z0-9_]+)["`\]]?/i);
      return {
        name: nameMatch?.[1] || `table_${idx + 1}`,
        sql: sql.replace(/[^\x20-\x7E\r\n\t]/g, '').trim(),
      };
    });
    metadata.push({ label: 'Detected Tables', value: String(extractedTables.length) });
  }
  // AutoCAD DWG
  else if (/^AC10\d\d/.test(asciiHead)) {
    detectedType = `AutoCAD DWG (${asciiHead.slice(0, 6)})`;
    metadata.push({ label: 'DWG Release Code', value: asciiHead.slice(0, 6) });
  }
  // ZIP-based container (Sketch, DOCX, APK, JAR, etc.)
  else if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    metadata.push({ label: 'Container Type', value: 'ZIP / Open Packaging Container (PK)' });
  }
  // GIMP XCF
  else if (asciiHead.startsWith('gimp xcf')) {
    detectedType = 'GIMP XCF Image';
    metadata.push({ label: 'Header', value: asciiHead.slice(0, 14).trim() });
  }
  // PDF / AI
  else if (asciiHead.startsWith('%PDF-')) {
    detectedType = ext === 'ai' ? 'Adobe Illustrator (PDF-compatible)' : 'PDF Document';
    metadata.push({ label: 'PDF Version', value: asciiHead.slice(5, 8) });
  }

  // Extract printable ASCII strings (useful for inspecting binary docs/design/db files)
  const extractedStrings: string[] = [];
  let current = '';
  const limit = Math.min(bytes.byteLength, 128 * 1024);
  for (let i = 0; i < limit && extractedStrings.length < 80; i++) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      current += String.fromCharCode(b);
    } else {
      if (current.length >= 6) {
        extractedStrings.push(current.slice(0, 160));
      }
      current = '';
    }
  }
  if (current.length >= 6 && extractedStrings.length < 80) {
    extractedStrings.push(current.slice(0, 160));
  }

  return {
    signatureHex,
    detectedType,
    metadata,
    extractedTables,
    extractedStrings,
  };
}

export function formatHexRows(
  bytes: Uint8Array,
  offset = 0,
  rowCount = 64
): Array<{ offsetHex: string; hexBytes: string[]; ascii: string }> {
  const rows: Array<{ offsetHex: string; hexBytes: string[]; ascii: string }> = [];
  const start = Math.max(0, Math.floor(offset / 16) * 16);
  for (let r = 0; r < rowCount; r++) {
    const rowStart = start + r * 16;
    if (rowStart >= bytes.byteLength) break;
    const hexBytes: string[] = [];
    let ascii = '';
    for (let c = 0; c < 16; c++) {
      if (rowStart + c < bytes.byteLength) {
        const b = bytes[rowStart + c];
        hexBytes.push(b.toString(16).padStart(2, '0').toUpperCase());
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      }
    }
    rows.push({
      offsetHex: rowStart.toString(16).padStart(8, '0').toUpperCase(),
      hexBytes,
      ascii,
    });
  }
  return rows;
}

/* ==================== WAV Audio Encoder (for Audio Trimming & Export) ==================== */

export function encodePcmToWav(
  channels: Float32Array[],
  sampleRate: number
): Uint8Array {
  const numChannels = Math.max(1, channels.length);
  const numFrames = channels[0]?.length || 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] || 0));
      view.setInt16(pos, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      pos += 2;
    }
  }
  return new Uint8Array(buffer);
}

/* ==================== In-App Source Web Project Bundler ==================== */

export interface WebProjectFile {
  path: string;
  content: string;
}

export interface WebBuildResult {
  bundledHtml: string;
  inlinedCssCount: number;
  inlinedJsCount: number;
  warnings: string[];
  outputSizeBytes: number;
}

export function bundleWebProjectToHtml(files: WebProjectFile[]): WebBuildResult {
  const fileMap = new Map<string, string>();
  for (const f of files) {
    const norm = f.path.replace(/^\/+/, '').replace(/^\.\//, '');
    fileMap.set(norm, f.content);
  }

  const entryKey =
    Array.from(fileMap.keys()).find((k) => k.toLowerCase() === 'index.html') ||
    Array.from(fileMap.keys()).find((k) => k.toLowerCase().endsWith('.html'));

  const warnings: string[] = [];
  let inlinedCssCount = 0;
  let inlinedJsCount = 0;

  let html = entryKey
    ? fileMap.get(entryKey) || ''
    : `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Built App</title></head>
<body><div id="app"></div></body>
</html>`;

  if (!entryKey) {
    warnings.push('No index.html found; generated a default HTML shell and injected project styles/scripts.');
  }

  const inlinedFiles = new Set<string>();

  // Inline <link rel="stylesheet" href="...">
  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (fullTag, href: string) => {
      const cleanRef = href.replace(/^\.\//, '').replace(/^\/+/, '');
      const css = fileMap.get(cleanRef);
      if (css !== undefined) {
        inlinedCssCount++;
        inlinedFiles.add(cleanRef);
        return `<style data-source="${escapeXml(cleanRef)}">\n${css}\n</style>`;
      }
      if (!/^https?:\/\//i.test(href)) {
        warnings.push(`Missing stylesheet referenced by HTML: ${href}`);
      }
      return fullTag;
    }
  );

  // Inline <script src="..."></script>
  html = html.replace(
    /<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (fullTag, src: string) => {
      const cleanRef = src.replace(/^\.\//, '').replace(/^\/+/, '');
      const js = fileMap.get(cleanRef);
      if (js !== undefined) {
        inlinedJsCount++;
        inlinedFiles.add(cleanRef);
        const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
        return `<script data-source="${escapeXml(cleanRef)}">\n${safeJs}\n</script>`;
      }
      if (!/^https?:\/\//i.test(src)) {
        warnings.push(`Missing script referenced by HTML: ${src}`);
      }
      return fullTag;
    }
  );

  // If no entry HTML was present, automatically inject project .css and .js files
  if (!entryKey) {
    const extraCss = Array.from(fileMap.entries())
      .filter(([k]) => k.endsWith('.css') && !inlinedFiles.has(k))
      .map(([k, v]) => {
        inlinedCssCount++;
        return `<style data-source="${escapeXml(k)}">\n${v}\n</style>`;
      })
      .join('\n');
    const extraJs = Array.from(fileMap.entries())
      .filter(([k]) => k.endsWith('.js') && !inlinedFiles.has(k))
      .map(([k, v]) => {
        inlinedJsCount++;
        return `<script data-source="${escapeXml(k)}">\n${v.replace(/<\/script>/gi, '<\\/script>')}\n</script>`;
      })
      .join('\n');
    html = html.replace('</head>', `${extraCss}\n</head>`).replace('</body>', `${extraJs}\n</body>`);
  }

  return {
    bundledHtml: html,
    inlinedCssCount,
    inlinedJsCount,
    warnings,
    outputSizeBytes: new TextEncoder().encode(html).byteLength,
  };
}

export const STARTER_WEB_APP_FILES: WebProjectFile[] = [
  {
    path: 'index.html',
    content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>My Mobile Web App</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="shell">
    <h1>Quick Notes App</h1>
    <p class="subtitle">Built and bundled directly inside ZManager.</p>
    <form id="note-form" class="row">
      <input id="note-input" type="text" placeholder="Write a note..." required />
      <button type="submit">Add</button>
    </form>
    <ul id="note-list" class="list"></ul>
  </main>
  <script src="app.js"></script>
</body>
</html>
`,
  },
  {
    path: 'styles.css',
    content: `* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
  background: #0f172a;
  color: #f8fafc;
  padding: 24px;
}
.shell {
  max-width: 480px;
  margin: 0 auto;
  background: #1e293b;
  border: 1px solid #334155;
  border-radius: 16px;
  padding: 20px;
}
h1 { margin: 0 0 6px; font-size: 22px; }
.subtitle { margin: 0 0 16px; color: #94a3b8; font-size: 13px; }
.row { display: flex; gap: 8px; }
input {
  flex: 1;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #475569;
  background: #0f172a;
  color: #f8fafc;
}
button {
  padding: 10px 16px;
  border: 0;
  border-radius: 10px;
  background: #2563eb;
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}
.list { list-style: none; padding: 0; margin: 16px 0 0; display: grid; gap: 8px; }
.list li {
  padding: 10px 12px;
  border-radius: 10px;
  background: #0f172a;
  border: 1px solid #334155;
  font-size: 14px;
}
`,
  },
  {
    path: 'app.js',
    content: `const form = document.getElementById('note-form');
const input = document.getElementById('note-input');
const list = document.getElementById('note-list');

const notes = ['Tap Add to test your live bundled app'];

function render() {
  list.innerHTML = notes.map((n) => '<li>' + n.replace(/</g, '&lt;') + '</li>').join('');
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const value = input.value.trim();
  if (!value) return;
  notes.unshift(value);
  input.value = '';
  render();
});

render();
`,
  },
];
