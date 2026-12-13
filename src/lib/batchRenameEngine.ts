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
};

const INVALID_FILENAME_RE = /[<>:"/\\|?*\x00-\x1f\x7f]/;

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

export function planBatchRename(
  entries: Array<{ path: string; name: string; isDirectory?: boolean }>,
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

  const selectedOriginalPaths = new Set(entries.map((e) => e.path));
  const targetCounter = new Map<string, number>();

  const draft = entries.map((entry, idx) => {
    const isDir = Boolean(entry.isDirectory);
    const parentPath = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
    const { base, ext } = options.preserveExtension
      ? splitNameAndExt(entry.name, isDir)
      : { base: entry.name, ext: '' };

    let nextBase = base;
    if (regex) {
      nextBase = nextBase.replace(regex, options.replaceText);
    }
    nextBase = applyCaseTransform(nextBase, options.caseTransform);

    const numStr = options.numberingEnabled
      ? String(Math.max(0, Math.floor(options.startNumber)) + idx).padStart(
          Math.max(1, Math.min(8, Math.floor(options.numberPadding))),
          '0'
        )
      : '';

    const sep = options.numberSeparator ?? '_';
    if (options.numberingEnabled) {
      if (options.numberPosition === 'prefix') {
        nextBase = `${numStr}${sep}${nextBase}`;
      } else {
        nextBase = `${nextBase}${sep}${numStr}`;
      }
    }

    const finalName = `${options.prefix}${nextBase}${options.suffix}${ext}`.trim();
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
    };
  });

  let changedCount = 0;
  let conflictCount = 0;

  const items: BatchRenamePreviewItem[] = draft.map((row) => {
    let conflict: string | null = null;
    if (!row.newName || row.newName === '.' || row.newName === '..') {
      conflict = 'Resulting filename cannot be empty or reserved (. / ..).';
    } else if (INVALID_FILENAME_RE.test(row.newName) || row.newName.endsWith('.')) {
      conflict = 'Filename contains invalid characters (< > : " / \\ | ? *) or ends with a dot.';
    } else if ((targetCounter.get(row.newPath.toLowerCase()) || 0) > 1) {
      conflict = `Duplicate target name "${row.newName}" within batch.`;
    } else if (
      row.changed &&
      existingSiblingNames.has(row.newName.toLowerCase()) &&
      !selectedOriginalPaths.has(row.newPath)
    ) {
      conflict = `Target "${row.newName}" already exists in this folder.`;
    }

    if (row.changed) changedCount++;
    if (conflict) conflictCount++;

    return {
      ...row,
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
