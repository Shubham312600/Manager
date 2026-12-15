/**
 * Pure Text, Code, Document, Binary Signature & Hex Inspector Engine.
 * Zero external dependencies, safe against XSS (structured AST for Markdown),
 * and bounded for large files.
 */

/* ==================== JSON ==================== */

export interface JsonResult {
  ok: boolean;
  output: string;
  error?: string;
  stats?: { keys: number; depth: number; bytes: number };
}

function measureJsonTree(value: unknown, depth = 0): { keys: number; depth: number } {
  if (value === null || typeof value !== 'object') return { keys: 0, depth };
  if (Array.isArray(value)) {
    let keys = 0;
    let maxD = depth;
    for (const item of value) {
      const sub = measureJsonTree(item, depth + 1);
      keys += sub.keys;
      if (sub.depth > maxD) maxD = sub.depth;
    }
    return { keys, depth: maxD };
  }
  const entries = Object.entries(value as Record<string, unknown>);
  let keys = entries.length;
  let maxD = depth;
  for (const [, v] of entries) {
    const sub = measureJsonTree(v, depth + 1);
    keys += sub.keys;
    if (sub.depth > maxD) maxD = sub.depth;
  }
  return { keys, depth: maxD };
}

export function formatOrMinifyJson(input: string, mode: 'format' | 'minify' | 'validate', indent = 2): JsonResult {
  if (!input.trim()) {
    return { ok: false, output: '', error: 'Input is empty.' };
  }
  try {
    const parsed = JSON.parse(input);
    const output = mode === 'minify' ? JSON.stringify(parsed) : JSON.stringify(parsed, null, indent);
    const tree = measureJsonTree(parsed);
    return {
      ok: true,
      output,
      stats: {
        keys: tree.keys,
        depth: tree.depth,
        bytes: new TextEncoder().encode(output).length,
      },
    };
  } catch (err) {
    return {
      ok: false,
      output: '',
      error: err instanceof Error ? err.message : 'Invalid JSON',
    };
  }
}

/* ==================== XML ==================== */

export interface XmlValidationResult {
  ok: boolean;
  formatted: string;
  error?: string;
  tagCount: number;
}

export function formatAndValidateXml(input: string, indentSize = 2): XmlValidationResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, formatted: '', error: 'XML input is empty.', tagCount: 0 };
  }

  // Structural tag stack validator (handles comments, CDATA, processing instructions, self-closing tags)
  const stack: string[] = [];
  let tagCount = 0;
  let i = 0;
  const len = trimmed.length;
  const tokens: Array<{ kind: 'open' | 'close' | 'self' | 'pi' | 'comment' | 'cdata' | 'text'; raw: string; name?: string }> = [];

  while (i < len) {
    if (trimmed[i] === '<') {
      if (trimmed.startsWith('<!--', i)) {
        const end = trimmed.indexOf('-->', i + 4);
        if (end === -1) return { ok: false, formatted: '', error: 'Unclosed XML comment (<!--).', tagCount };
        tokens.push({ kind: 'comment', raw: trimmed.slice(i, end + 3) });
        i = end + 3;
      } else if (trimmed.startsWith('<![CDATA[', i)) {
        const end = trimmed.indexOf(']]>', i + 9);
        if (end === -1) return { ok: false, formatted: '', error: 'Unclosed CDATA section.', tagCount };
        tokens.push({ kind: 'cdata', raw: trimmed.slice(i, end + 3) });
        i = end + 3;
      } else if (trimmed.startsWith('<?', i)) {
        const end = trimmed.indexOf('?>', i + 2);
        if (end === -1) return { ok: false, formatted: '', error: 'Unclosed processing instruction (<? ... ?>).', tagCount };
        tokens.push({ kind: 'pi', raw: trimmed.slice(i, end + 2) });
        i = end + 2;
      } else if (trimmed.startsWith('<!', i)) {
        const end = trimmed.indexOf('>', i + 2);
        if (end === -1) return { ok: false, formatted: '', error: 'Unclosed XML declaration.', tagCount };
        tokens.push({ kind: 'pi', raw: trimmed.slice(i, end + 1) });
        i = end + 1;
      } else {
        // Scan for closing '>' while respecting quoted attribute values
        let end = -1;
        let quoteChar: string | null = null;
        for (let scan = i + 1; scan < len; scan++) {
          const ch = trimmed[scan];
          if (quoteChar) {
            if (ch === quoteChar) quoteChar = null;
          } else if (ch === '"' || ch === "'") {
            quoteChar = ch;
          } else if (ch === '>') {
            end = scan;
            break;
          }
        }
        if (end === -1) return { ok: false, formatted: '', error: 'Unclosed XML tag "<".', tagCount };
        const raw = trimmed.slice(i, end + 1);
        const inner = raw.slice(1, -1).trim();
        if (inner.startsWith('/')) {
          const name = inner.slice(1).trim();
          const expected = stack.pop();
          if (expected !== name) {
            return {
              ok: false,
              formatted: '',
              error: `Mismatched closing tag </${name}> (expected ${expected ? `</${expected}>` : 'none'}).`,
              tagCount,
            };
          }
          tokens.push({ kind: 'close', raw: `</${name}>`, name });
        } else if (inner.endsWith('/')) {
          const name = inner.slice(0, -1).trim().split(/\s+/)[0];
          if (!name || !/^[A-Za-z_:][\w:.-]*$/.test(name)) {
            return { ok: false, formatted: '', error: `Invalid self-closing XML tag name "${name || ''}".`, tagCount };
          }
          tagCount++;
          tokens.push({ kind: 'self', raw, name });
        } else {
          const name = inner.split(/\s+/)[0];
          if (!name || !/^[A-Za-z_:][\w:.-]*$/.test(name)) {
            return { ok: false, formatted: '', error: `Invalid XML tag name "${name || ''}".`, tagCount };
          }
          tagCount++;
          stack.push(name);
          tokens.push({ kind: 'open', raw, name });
        }
        i = end + 1;
      }
    } else {
      const nextTag = trimmed.indexOf('<', i);
      const rawText = nextTag === -1 ? trimmed.slice(i) : trimmed.slice(i, nextTag);
      if (rawText.trim()) {
        tokens.push({ kind: 'text', raw: rawText.trim() });
      }
      i = nextTag === -1 ? len : nextTag;
    }
  }

  if (stack.length > 0) {
    return {
      ok: false,
      formatted: '',
      error: `Unclosed XML tag(s): ${stack.map((s) => `<${s}>`).join(', ')}.`,
      tagCount,
    };
  }
  if (tagCount === 0) {
    return { ok: false, formatted: '', error: 'No XML elements found.', tagCount: 0 };
  }

  const lines: string[] = [];
  let depth = 0;
  const pad = (d: number) => ' '.repeat(Math.max(0, d) * indentSize);

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    const next = tokens[idx + 1];
    const afterNext = tokens[idx + 2];

    // Keep short <tag>text</tag> on one line
    if (tok.kind === 'open' && next?.kind === 'text' && afterNext?.kind === 'close' && afterNext.name === tok.name) {
      lines.push(`${pad(depth)}${tok.raw}${next.raw}${afterNext.raw}`);
      idx += 2;
      continue;
    }

    if (tok.kind === 'close') {
      depth = Math.max(0, depth - 1);
      lines.push(`${pad(depth)}${tok.raw}`);
    } else if (tok.kind === 'open') {
      lines.push(`${pad(depth)}${tok.raw}`);
      depth++;
    } else {
      lines.push(`${pad(depth)}${tok.raw}`);
    }
  }

  return { ok: true, formatted: lines.join('\n'), tagCount };
}

/* ==================== CSV ==================== */

export function parseCsvRows(input: string, delimiter = ','): string[][] {
  if (!input.trim()) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && input[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

export function serializeCsvRows(rows: string[][], delimiter = ','): string {
  return rows
    .map((r) =>
      r
        .map((val) => {
          const s = String(val ?? '');
          if (s.includes(delimiter) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
            return `"${s.replace(/"/g, '""')}"`;
          }
          return s;
        })
        .join(delimiter)
    )
    .join('\n');
}

/* ==================== Safe Markdown AST ==================== */

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; lang: string; code: string }
  | { type: 'quote'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'hr' };

export function parseMarkdownSafe(input: string): MarkdownBlock[] {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // closing fence
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      blocks.push({
        type: 'heading',
        level: hMatch[1].length as 1 | 2 | 3 | 4,
        text: hMatch[2].trim(),
      });
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }
    if (line.trim().startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', text: qLines.join(' ') });
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      const matcher = ordered ? /^\s*\d+\.\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
      while (i < lines.length && matcher.test(lines[i])) {
        const m = lines[i].match(matcher);
        if (m) items.push(m[1].trim());
        i++;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i])
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'paragraph', text: pLines.join(' ') });
  }
  return blocks;
}

/* ==================== Regex Tester ==================== */

export interface RegexMatchInfo {
  match: string;
  index: number;
  groups: string[];
}

export interface RegexTestResult {
  ok: boolean;
  error?: string;
  matches: RegexMatchInfo[];
  replacedText?: string;
}

export function testRegexPattern(
  pattern: string,
  flags: string,
  sampleText: string,
  replacement?: string
): RegexTestResult {
  if (!pattern) return { ok: true, matches: [], replacedText: sampleText };
  if (pattern.length > 250) {
    return { ok: false, error: 'Regex pattern is too long (maximum 250 characters).', matches: [] };
  }
  if (/(\([^)]*[+*][^)]*\)[+*?{])/.test(pattern)) {
    return {
      ok: false,
      error: 'Unsafe nested quantifiers detected in regex pattern.',
      matches: [],
    };
  }
  try {
    const cleanFlags = Array.from(new Set(flags.replace(/[^gimsuy]/g, '').split(''))).join('');
    const re = new RegExp(pattern, cleanFlags);
    const matches: RegexMatchInfo[] = [];

    if (cleanFlags.includes('g')) {
      let m: RegExpExecArray | null;
      let guard = 0;
      while ((m = re.exec(sampleText)) !== null && guard < 1000) {
        guard++;
        matches.push({
          match: m[0],
          index: m.index,
          groups: m.slice(1).map((g) => g ?? ''),
        });
        if (m[0].length === 0) re.lastIndex++;
      }
    } else {
      const m = re.exec(sampleText);
      if (m) {
        matches.push({
          match: m[0],
          index: m.index,
          groups: m.slice(1).map((g) => g ?? ''),
        });
      }
    }

    const replacedText =
      replacement !== undefined
        ? sampleText.replace(new RegExp(pattern, cleanFlags), replacement)
        : undefined;

    return { ok: true, matches, replacedText };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid regex pattern',
      matches: [],
    };
  }
}

/* ==================== Encoders & Decoders ==================== */

export function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function decodeBase64Utf8(input: string): string {
  const cleaned = input.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function encodeHtmlEntities(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] || ch);
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (match, num: string) => {
      const cp = Number(num);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex: string) => {
      const cp = parseInt(hex, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/* ==================== Text Stats, Line Sorter, Dedupe, Case & Diff ==================== */

export interface TextMetrics {
  characters: number;
  charactersNoSpaces: number;
  words: number;
  lines: number;
  sentences: number;
  bytesUtf8: number;
  readingTimeMinutes: number;
}

export function analyzeTextMetrics(input: string): TextMetrics {
  const characters = input.length;
  const charactersNoSpaces = input.replace(/\s/g, '').length;
  const words = input.trim() ? input.trim().split(/\s+/).length : 0;
  const lines = input.length === 0 ? 0 : input.replace(/\r\n/g, '\n').split('\n').length;
  const sentences = input.trim() ? input.split(/[.!?]+/).filter((s) => s.trim().length > 0).length : 0;
  const bytesUtf8 = new TextEncoder().encode(input).length;
  const readingTimeMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
  return { characters, charactersNoSpaces, words, lines, sentences, bytesUtf8, readingTimeMinutes };
}

export function sortLines(
  input: string,
  mode: 'asc' | 'desc' | 'length_asc' | 'length_desc' | 'numeric'
): string {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const sorted = [...lines];
  if (mode === 'asc') sorted.sort((a, b) => a.localeCompare(b));
  else if (mode === 'desc') sorted.sort((a, b) => b.localeCompare(a));
  else if (mode === 'length_asc') sorted.sort((a, b) => a.length - b.length || a.localeCompare(b));
  else if (mode === 'length_desc') sorted.sort((a, b) => b.length - a.length || a.localeCompare(b));
  else if (mode === 'numeric') {
    sorted.sort((a, b) => {
      const na = parseFloat(a);
      const nb = parseFloat(b);
      if (Number.isNaN(na) && Number.isNaN(nb)) return a.localeCompare(b);
      if (Number.isNaN(na)) return 1;
      if (Number.isNaN(nb)) return -1;
      return na - nb;
    });
  }
  return sorted.join('\n');
}

export function removeDuplicateLines(input: string, caseSensitive = true): { output: string; removedCount: number } {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const line of lines) {
    const key = caseSensitive ? line : line.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      kept.push(line);
    }
  }
  return { output: kept.join('\n'), removedCount: lines.length - kept.length };
}

export function convertTextCase(
  input: string,
  mode: 'upper' | 'lower' | 'title' | 'sentence' | 'camel' | 'pascal' | 'snake' | 'kebab'
): string {
  const words = input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  switch (mode) {
    case 'upper':
      return input.toUpperCase();
    case 'lower':
      return input.toLowerCase();
    case 'title':
      return input.replace(
        /(^|[\s\-_/(\["'])([a-zA-Z])([a-zA-Z']*)/g,
        (_, pre: string, a: string, b: string) => pre + a.toUpperCase() + b.toLowerCase()
      );
    case 'sentence':
      return input
        .toLowerCase()
        .replace(/(^\s*[a-z]|[.!?]\s+[a-z])/g, (m) => m.toUpperCase());
    case 'camel':
      return words
        .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
        .join('');
    case 'pascal':
      return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
    case 'snake':
      return words.map((w) => w.toLowerCase()).join('_');
    case 'kebab':
      return words.map((w) => w.toLowerCase()).join('-');
  }
}

export interface TextDiffRow {
  type: 'unchanged' | 'added' | 'removed';
  leftLine: number | null;
  rightLine: number | null;
  text: string;
}

export function computeLineDiff(leftText: string, rightText: string): {
  rows: TextDiffRow[];
  added: number;
  removed: number;
  unchanged: number;
} {
  const a = leftText === '' ? [] : leftText.replace(/\r\n/g, '\n').split('\n');
  const b = rightText === '' ? [] : rightText.replace(/\r\n/g, '\n').split('\n');
  const m = a.length;
  const n = b.length;

  // Guard LCS table size for very large inputs
  if (m * n > 250_000) {
    const rows: TextDiffRow[] = [];
    const maxLen = Math.max(m, n);
    let added = 0;
    let removed = 0;
    let unchanged = 0;
    for (let i = 0; i < maxLen; i++) {
      if (i < m && i < n && a[i] === b[i]) {
        rows.push({ type: 'unchanged', leftLine: i + 1, rightLine: i + 1, text: a[i] });
        unchanged++;
      } else {
        if (i < m) {
          rows.push({ type: 'removed', leftLine: i + 1, rightLine: null, text: a[i] });
          removed++;
        }
        if (i < n) {
          rows.push({ type: 'added', leftLine: null, rightLine: i + 1, text: b[i] });
          added++;
        }
      }
    }
    return { rows, added, removed, unchanged };
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const rows: TextDiffRow[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({ type: 'unchanged', leftLine: i + 1, rightLine: j + 1, text: a[i] });
      unchanged++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ type: 'removed', leftLine: i + 1, rightLine: null, text: a[i] });
      removed++;
      i++;
    } else {
      rows.push({ type: 'added', leftLine: null, rightLine: j + 1, text: b[j] });
      added++;
      j++;
    }
  }
  while (i < m) {
    rows.push({ type: 'removed', leftLine: i + 1, rightLine: null, text: a[i] });
    removed++;
    i++;
  }
  while (j < n) {
    rows.push({ type: 'added', leftLine: null, rightLine: j + 1, text: b[j] });
    added++;
    j++;
  }
  return { rows, added, removed, unchanged };
}

/* ==================== Magic-Byte File Type Detector & Hex Formatter ==================== */

export interface FileSignatureDetection {
  detectedFormat: string;
  mimeType: string;
  signatureHex: string;
  expectedExtensions: string[];
  actualExtension: string;
  extensionMismatch: boolean;
  isBinary: boolean;
  isExecutableOrScript?: boolean;
  polyglotSuspicion?: string | null;
  note?: string;
}

const MAGIC_SIGNATURES: Array<{
  format: string;
  mime: string;
  exts: string[];
  executable?: boolean;
  match: (b: Uint8Array) => boolean;
}> = [
  { format: 'PNG Image', mime: 'image/png', exts: ['png'], match: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { format: 'JPEG Image', mime: 'image/jpeg', exts: ['jpg', 'jpeg', 'jpe'], match: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { format: 'GIF Image', mime: 'image/gif', exts: ['gif'], match: (b) => b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 },
  { format: 'WebP Image', mime: 'image/webp', exts: ['webp'], match: (b) => b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
  { format: 'BMP Image', mime: 'image/bmp', exts: ['bmp'], match: (b) => b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d },
  { format: 'PDF Document', mime: 'application/pdf', exts: ['pdf'], match: (b) => b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  { format: 'ZManager Encrypted File (AES-256-GCM)', mime: 'application/octet-stream', exts: ['zmenc'], match: (b) => b.length >= 6 && b[0] === 0x5a && b[1] === 0x4d && b[2] === 0x45 && b[3] === 0x4e && b[4] === 0x43 && b[5] === 0x31 },
  { format: 'ZIP / APK / Office Container', mime: 'application/zip', exts: ['zip', 'apk', 'xapk', 'apks', 'jar', 'docx', 'xlsx', 'pptx', 'odt', 'odp', 'epub'], match: (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07) },
  { format: 'GZIP Compressed Data', mime: 'application/gzip', exts: ['gz', 'tgz'], match: (b) => b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b },
  { format: '7-Zip Archive', mime: 'application/x-7z-compressed', exts: ['7z'], match: (b) => b.length >= 6 && b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c },
  { format: 'RAR Archive', mime: 'application/vnd.rar', exts: ['rar'], match: (b) => b.length >= 7 && b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21 && b[4] === 0x1a && b[5] === 0x07 },
  { format: 'POSIX TAR Archive', mime: 'application/x-tar', exts: ['tar'], match: (b) => b.length >= 263 && b[257] === 0x75 && b[258] === 0x73 && b[259] === 0x74 && b[260] === 0x61 && b[261] === 0x72 },
  { format: 'Android Dalvik Executable (DEX)', mime: 'application/vnd.android.dex', exts: ['dex'], executable: true, match: (b) => b.length >= 4 && b[0] === 0x64 && b[1] === 0x65 && b[2] === 0x78 && b[3] === 0x0a },
  { format: 'ELF Executable / Shared Library', mime: 'application/x-elf', exts: ['so', 'elf', 'o', 'bin'], executable: true, match: (b) => b.length >= 4 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46 },
  { format: 'Windows PE / MZ Executable', mime: 'application/vnd.microsoft.portable-executable', exts: ['exe', 'dll', 'sys', 'scr'], executable: true, match: (b) => b.length >= 2 && b[0] === 0x4d && b[1] === 0x5a },
  { format: 'SQLite 3 Database', mime: 'application/vnd.sqlite3', exts: ['sqlite', 'sqlite3', 'db'], match: (b) => b.length >= 16 && new TextDecoder().decode(b.slice(0, 15)) === 'SQLite format 3' },
  { format: 'WAV Audio (RIFF)', mime: 'audio/wav', exts: ['wav'], match: (b) => b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45 },
  { format: 'MP4 / QuickTime Video', mime: 'video/mp4', exts: ['mp4', 'm4v', 'm4a', 'mov'], match: (b) => b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 },
  { format: 'MP3 Audio', mime: 'audio/mpeg', exts: ['mp3'], match: (b) => (b.length >= 3 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  { format: 'OGG Media', mime: 'audio/ogg', exts: ['ogg', 'oga', 'ogv'], match: (b) => b.length >= 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53 },
  { format: 'FLAC Audio', mime: 'audio/flac', exts: ['flac'], match: (b) => b.length >= 4 && b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43 },
  { format: 'WebAssembly Binary', mime: 'application/wasm', exts: ['wasm'], executable: true, match: (b) => b.length >= 4 && b[0] === 0x00 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d },
];

function detectConservativePolyglot(bytes: Uint8Array, primaryFormat: string): string | null {
  if (bytes.length < 16) return null;
  // Check for ZIP local header embedded after image/PDF header (common JPEG+ZIP or GIF+ZIP polyglot)
  if (
    primaryFormat.includes('Image') ||
    primaryFormat.includes('PDF')
  ) {
    for (let i = 8; i + 4 <= Math.min(bytes.length, 65536); i++) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
        return `Embedded ZIP local file header (PK\\x03\\x04) found inside ${primaryFormat} at offset 0x${i.toString(16).toUpperCase()} (possible polyglot/appended archive).`;
      }
    }
    const asciiScan = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 8192)));
    if (/<script[\s>]/i.test(asciiScan)) {
      return `Embedded <script> marker detected inside ${primaryFormat} header window (possible polyglot payload).`;
    }
  }
  return null;
}

export function detectFileSignature(bytes: Uint8Array, filename = ''): FileSignatureDetection {
  const actualExtension = filename.includes('.')
    ? filename.split('.').pop()!.toLowerCase()
    : '';
  const head = bytes.slice(0, Math.min(16, bytes.length));
  const signatureHex = Array.from(head)
    .map((v) => v.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');

  for (const sig of MAGIC_SIGNATURES) {
    if (sig.match(bytes)) {
      const extensionMismatch = Boolean(actualExtension && !sig.exts.includes(actualExtension));
      const polyglotSuspicion = detectConservativePolyglot(bytes, sig.format);
      return {
        detectedFormat: sig.format,
        mimeType: sig.mime,
        signatureHex,
        expectedExtensions: sig.exts,
        actualExtension,
        extensionMismatch,
        isBinary: true,
        isExecutableOrScript: Boolean(sig.executable || actualExtension === 'apk'),
        polyglotSuspicion,
        note: extensionMismatch
          ? `Warning: File extension ".${actualExtension}" does not match detected magic header (${sig.format}).`
          : polyglotSuspicion || undefined,
      };
    }
  }

  // Check if mostly UTF-8 printable text
  let nonPrintable = 0;
  const checkLen = Math.min(bytes.length, 512);
  for (let i = 0; i < checkLen; i++) {
    const c = bytes[i];
    if (c === 0) {
      nonPrintable = checkLen;
      break;
    }
    if (c < 9 || (c > 13 && c < 32)) nonPrintable++;
  }
  const isText = checkLen > 0 && nonPrintable / checkLen < 0.05;
  if (isText) {
    const sample = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 512)).trim();
    const hasShebang = sample.startsWith('#!');
    if (hasShebang) {
      return {
        detectedFormat: 'Executable Script (Shebang #!)',
        mimeType: 'text/x-shellscript',
        signatureHex,
        expectedExtensions: ['sh', 'bash', 'py', 'rb', 'pl', 'js'],
        actualExtension,
        extensionMismatch: Boolean(actualExtension && ['jpg', 'jpeg', 'png', 'pdf', 'mp3', 'mp4'].includes(actualExtension)),
        isBinary: false,
        isExecutableOrScript: true,
        polyglotSuspicion: null,
        note: 'Script begins with #! interpreter directive.',
      };
    }
    if (sample.startsWith('{') || sample.startsWith('[')) {
      return {
        detectedFormat: 'JSON / Structured Text',
        mimeType: 'application/json',
        signatureHex,
        expectedExtensions: ['json', 'txt', 'geojson'],
        actualExtension,
        extensionMismatch: false,
        isBinary: false,
        isExecutableOrScript: false,
        polyglotSuspicion: null,
      };
    }
    if (sample.startsWith('<?xml') || sample.startsWith('<svg') || sample.startsWith('<!DOCTYPE html') || /^<html[\s>]/i.test(sample)) {
      const isHtml = sample.startsWith('<!DOCTYPE html') || /^<html[\s>]/i.test(sample);
      return {
        detectedFormat: isHtml ? 'HTML Document' : 'XML / SVG Document',
        mimeType: isHtml ? 'text/html' : 'application/xml',
        signatureHex,
        expectedExtensions: ['xml', 'svg', 'html', 'htm'],
        actualExtension,
        extensionMismatch: Boolean(actualExtension && ['jpg', 'jpeg', 'png', 'pdf', 'zip', 'mp4'].includes(actualExtension)),
        isBinary: false,
        isExecutableOrScript: /<script[\s>]/i.test(sample),
        polyglotSuspicion: null,
      };
    }
    return {
      detectedFormat: 'Plain UTF-8 Text',
      mimeType: 'text/plain',
      signatureHex,
      expectedExtensions: ['txt', 'md', 'csv', 'log', 'ini', 'env', 'js', 'ts', 'py', 'java', 'css'],
      actualExtension,
      extensionMismatch: false,
      isBinary: false,
      isExecutableOrScript: ['sh', 'bat', 'cmd', 'ps1', 'vbs'].includes(actualExtension),
      polyglotSuspicion: null,
    };
  }

  return {
    detectedFormat: bytes.length === 0 ? 'Empty File (0 bytes)' : 'Unknown Binary Format',
    mimeType: 'application/octet-stream',
    signatureHex,
    expectedExtensions: [],
    actualExtension,
    extensionMismatch: false,
    isBinary: bytes.length > 0,
    isExecutableOrScript: false,
    polyglotSuspicion: null,
    note: bytes.length === 0 ? 'File contains no bytes to classify.' : 'No known magic signature matched.',
  };
}

export interface HexDumpRow {
  offset: string;
  hex: string;
  ascii: string;
}

export function formatHexDump(bytes: Uint8Array, baseOffset = 0, maxBytes = 4096): HexDumpRow[] {
  const limit = Math.min(bytes.length, maxBytes);
  const rows: HexDumpRow[] = [];
  for (let i = 0; i < limit; i += 16) {
    const slice = bytes.slice(i, Math.min(i + 16, limit));
    const offset = (baseOffset + i).toString(16).padStart(8, '0').toUpperCase();
    const hexParts: string[] = [];
    let ascii = '';
    for (let j = 0; j < 16; j++) {
      if (j < slice.length) {
        const b = slice[j];
        hexParts.push(b.toString(16).padStart(2, '0').toUpperCase());
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      } else {
        hexParts.push('  ');
        ascii += ' ';
      }
    }
    rows.push({
      offset,
      hex: `${hexParts.slice(0, 8).join(' ')}  ${hexParts.slice(8).join(' ')}`,
      ascii,
    });
  }
  return rows;
}

export function parseHexSearchQuery(query: string, mode: 'hex' | 'ascii'): Uint8Array {
  const raw = String(query || '');
  if (!raw.trim()) {
    throw new Error('Search query cannot be empty.');
  }
  if (mode === 'ascii') {
    const encoded = new TextEncoder().encode(raw);
    if (encoded.length > 256) {
      throw new Error('ASCII search query is capped at 256 bytes.');
    }
    return encoded;
  }
  const cleaned = raw.replace(/[\s,:-]+/g, '');
  if (cleaned.length === 0 || cleaned.length % 2 !== 0 || !/^[a-fA-F0-9]+$/.test(cleaned)) {
    throw new Error('Hex query must contain an even number of hexadecimal digits (e.g., "50 4B 03 04").');
  }
  if (cleaned.length > 512) {
    throw new Error('Hex search query is capped at 256 bytes.');
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function searchBytesInBuffer(
  haystack: Uint8Array,
  needle: Uint8Array,
  baseOffset = 0,
  maxMatches = 100
): number[] {
  if (needle.length === 0 || haystack.length < needle.length) return [];
  const matches: number[] = [];
  const limit = haystack.length - needle.length;
  for (let i = 0; i <= limit && matches.length < maxMatches; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matches.push(baseOffset + i);
    }
  }
  return matches;
}
