/**
 * Pure, deterministic batch file renamer planner.
 * Computes exact preview targets, detects invalid characters & collisions,
 * preserves extensions unless opted out, and builds an undo map.
 */

export interface BatchRenameOptions {
  prefix: string;
  suffix: string;
  findText: string;
  replaceText: string;
  useRegex: boolean;
  caseSensitive: boolean;
  numberingEnabled: boolean;
  startNumber: number;
  numberPadding: number;
  numberPosition: 'prefix' | 'suffix';
  numberSeparator: string;
  caseTransform: 'none' | 'lower' | 'upper' | 'title' | 'snake' | 'kebab';
  preserveExtension: boolean;
  trimWhitespace?: boolean;
  collapseSpaces?: boolean;
  timestampMode?: 'none' | 'prefix_date' | 'suffix_date';
  /** Safe non-executing template: {name}, {ext}, {n}, {YYYY}, {MM}, {DD}, {HH}, {mm} */
  customPattern?: string;
}

export interface BatchRenamePreviewItem {
  originalPath: string;
  parentPath: string;
  originalName: string;
  newName: string;
  newPath: string;
  changed: boolean;
  conflict: string | null;
}

export interface BatchRenamePlan {
  items: BatchRenamePreviewItem[];
  changedCount: number;
  conflictCount: number;
  regexError: string | null;
}

export const DEFAULT_BATCH_RENAME_OPTIONS: BatchRenameOptions = {
  prefix: '',
  suffix: '',
  findText: '',
  replaceText: '',
  useRegex: false,
  caseSensitive: false,
  numberingEnabled: false,
  startNumber: 1,
  numberPadding: 3,
  numberPosition: 'suffix',
  numberSeparator: '_',
  caseTransform: 'none',
  preserveExtension: true,
  trimWhitespace: false,
  collapseSpaces: false,
  timestampMode: 'none',
  customPattern: '',
};

const INVALID_FILENAME_RE = /[<>:"/\\|?*\x00-\x1f\x7f]/;
const RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const TIMESTAMP_TOKEN_RE = /\{(YYYY|MM|DD|HH|mm)\}/;

function formatTimestampParts(modifiedAt?: number): {
  YYYY: string;
  MM: string;
  DD: string;
  HH: string;
  mm: string;
} | null {
  if (typeof modifiedAt !== 'number' || !Number.isFinite(modifiedAt) || modifiedAt <= 0) {
    return null;
  }
  const d = new Date(modifiedAt);
  if (Number.isNaN(d.getTime())) return null;
  return {
    YYYY: String(d.getFullYear()),
    MM: String(d.getMonth() + 1).padStart(2, '0'),
    DD: String(d.getDate()).padStart(2, '0'),
    HH: String(d.getHours()).padStart(2, '0'),
    mm: String(d.getMinutes()).padStart(2, '0'),
  };
}

function splitNameAndExt(filename: string, isDirectory: boolean): { base: string; ext: string } {
  if (isDirectory) return { base: filename, ext: '' };
  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0) return { base: filename, ext: '' };
  return { base: filename.slice(0, lastDot), ext: filename.slice(lastDot) };
}

function applyCaseTransform(input: string, mode: BatchRenameOptions['caseTransform']): string {
  switch (mode) {
    case 'lower':
      return input.toLowerCase();
    case 'upper':
      return input.toUpperCase();
    case 'title':
      return input.replace(
        /(^|[\s\-_/(\["'])([a-zA-Z])([a-zA-Z']*)/g,
        (_, pre: string, a: string, b: string) => pre + a.toUpperCase() + b.toLowerCase()
      );
    case 'snake':
      return input
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/[\s\-]+/g, '_')
        .toLowerCase();
    case 'kebab':
      return input
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase();
    default:
      return input;
  }
}

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

export function planBatchRename(
  entries: Array<{ path: string; name: string; isDirectory?: boolean; modifiedAt?: number }>,
  options: BatchRenameOptions,
  existingSiblingNames: Set<string> = new Set()
): BatchRenamePlan {
  let regex: RegExp | null = null;
  if (options.findText) {
    try {
      const pattern = options.useRegex
        ? options.findText
        : options.findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      regex = new RegExp(pattern, options.caseSensitive ? 'g' : 'gi');
    } catch (err) {
      return {
        items: entries.map((e) => {
          const parentPath = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '';
          return {
            originalPath: e.path,
            parentPath,
            originalName: e.name,
            newName: e.name,
            newPath: e.path,
            changed: false,
            conflict: 'Invalid regular expression',
          };
        }),
        changedCount: 0,
        conflictCount: entries.length,
        regexError: err instanceof Error ? err.message : 'Invalid regular expression',
      };
    }
  }

  const selectedOriginalPaths = new Set(entries.map((e) => e.path.toLowerCase()));
  const targetCounter = new Map<string, number>();
  const customPattern = (options.customPattern || '').trim();
  const timestampMode = options.timestampMode || 'none';
  const needsTimestamp =
    timestampMode !== 'none' ||
    TIMESTAMP_TOKEN_RE.test(customPattern) ||
    TIMESTAMP_TOKEN_RE.test(options.prefix) ||
    TIMESTAMP_TOKEN_RE.test(options.suffix);

  const draft = entries.map((entry, idx) => {
    const isDir = Boolean(entry.isDirectory);
    const parentPath = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
    const { base, ext } = options.preserveExtension
      ? splitNameAndExt(entry.name, isDir)
      : { base: entry.name, ext: '' };

    let missingTimestampError: string | null = null;
    const tsParts = formatTimestampParts(entry.modifiedAt);
    if (needsTimestamp && !tsParts) {
      missingTimestampError =
        'File has no valid modification timestamp; timestamp token cannot be applied without fabricating dates.';
    }

    const replaceTsTokens = (str: string): string => {
      if (!tsParts) return str;
      return str
        .replace(/\{YYYY\}/g, tsParts.YYYY)
        .replace(/\{MM\}/g, tsParts.MM)
        .replace(/\{DD\}/g, tsParts.DD)
        .replace(/\{HH\}/g, tsParts.HH)
        .replace(/\{mm\}/g, tsParts.mm);
    };

    let nextBase = base;
    if (regex) {
      nextBase = nextBase.replace(regex, options.replaceText);
    }
    if (options.collapseSpaces) {
      nextBase = nextBase.replace(/\s+/g, ' ');
    }
    if (options.trimWhitespace) {
      nextBase = nextBase.trim();
    }
    nextBase = applyCaseTransform(nextBase, options.caseTransform);

    const numStr = String(Math.max(0, Math.floor(options.startNumber)) + idx).padStart(
      Math.max(1, Math.min(8, Math.floor(options.numberPadding))),
      '0'
    );

    const sep = options.numberSeparator ?? '_';
    if (options.numberingEnabled && !customPattern) {
      if (options.numberPosition === 'prefix') {
        nextBase = `${numStr}${sep}${nextBase}`;
      } else {
        nextBase = `${nextBase}${sep}${numStr}`;
      }
    }

    if (tsParts && timestampMode === 'prefix_date') {
      nextBase = `${tsParts.YYYY}-${tsParts.MM}-${tsParts.DD}_${nextBase}`;
    } else if (tsParts && timestampMode === 'suffix_date') {
      nextBase = `${nextBase}_${tsParts.YYYY}-${tsParts.MM}-${tsParts.DD}`;
    }

    let finalName: string;
    if (customPattern) {
      // Strictly non-executing literal token substitution
      const cleanExt = ext.startsWith('.') ? ext.slice(1) : ext;
      let expanded = customPattern
        .replace(/\{name\}/g, nextBase)
        .replace(/\{ext\}/g, cleanExt)
        .replace(/\{n\}/g, numStr);
      expanded = replaceTsTokens(expanded);
      finalName = options.preserveExtension && !customPattern.includes('{ext}')
        ? `${expanded}${ext}`
        : expanded;
    } else {
      const resolvedPrefix = replaceTsTokens(options.prefix);
      const resolvedSuffix = replaceTsTokens(options.suffix);
      finalName = `${resolvedPrefix}${nextBase}${resolvedSuffix}${ext}`;
    }

    if (options.collapseSpaces) {
      finalName = finalName.replace(/\s+/g, ' ');
    }
    finalName = finalName.trim();

    const newPath = parentPath ? `${parentPath}/${finalName}` : finalName;

    const key = newPath.toLowerCase();
    targetCounter.set(key, (targetCounter.get(key) || 0) + 1);

    return {
      originalPath: entry.path,
      parentPath,
      originalName: entry.name,
      newName: finalName,
      newPath,
      changed: finalName !== entry.name,
      missingTimestampError,
    };
  });

  let changedCount = 0;
  let conflictCount = 0;

  const items: BatchRenamePreviewItem[] = draft.map((row) => {
    let conflict: string | null = row.missingTimestampError;
    if (!conflict) {
      if (!row.newName || row.newName === '.' || row.newName === '..') {
        conflict = 'Resulting filename cannot be empty or reserved (. / ..).';
      } else if (INVALID_FILENAME_RE.test(row.newName) || row.newName.endsWith('.')) {
        conflict = 'Filename contains invalid characters (< > : " / \\ | ? *) or ends with a dot.';
      } else if (RESERVED_DEVICE_NAME_RE.test(row.newName)) {
        conflict = `Filename "${row.newName}" uses a reserved OS device name.`;
      } else if (utf8ByteLength(row.newName) > 255) {
        conflict = 'Resulting filename exceeds the 255-byte filesystem limit.';
      } else if ((targetCounter.get(row.newPath.toLowerCase()) || 0) > 1) {
        conflict = `Duplicate target name "${row.newName}" within batch (case-insensitive collision).`;
      } else if (
        row.changed &&
        existingSiblingNames.has(row.newName.toLowerCase()) &&
        !selectedOriginalPaths.has(row.newPath.toLowerCase())
      ) {
        conflict = `Target "${row.newName}" already exists in this folder.`;
      }
    }

    if (row.changed) changedCount++;
    if (conflict) conflictCount++;

    return {
      originalPath: row.originalPath,
      parentPath: row.parentPath,
      originalName: row.originalName,
      newName: row.newName,
      newPath: row.newPath,
      changed: row.changed,
      conflict,
    };
  });

  return {
    items,
    changedCount,
    conflictCount,
    regexError: null,
  };
}
