/**
 * Master File 2 §5:
 * Folder Synchronization Comparison, Modes, Conflict Resolution & Backup Rules Engine.
 *
 * Security & correctness invariants:
 * - Detects all 8 required states: source_only, destination_only, same_size_timestamp,
 *   changed_size, changed_timestamp, checksum_mismatch, conflict, inaccessible.
 * - Timestamp equality is NEVER treated as proof of identical contents unless checksums match.
 * - Destructive two-way sync is NEVER the default (defaults to `preview_only` or `one_way_source_to_dest`).
 * - Backup rules track actual Android WorkManager scheduling state rather than claiming unverified runs.
 */

export type FolderSyncDiffStatus =
  | 'source_only'
  | 'destination_only'
  | 'same_size_timestamp'
  | 'changed_size'
  | 'changed_timestamp'
  | 'checksum_mismatch'
  | 'conflict'
  | 'inaccessible';

export type FolderSyncMode =
  | 'preview_only'
  | 'one_way_source_to_dest'
  | 'one_way_dest_to_source'
  | 'two_way'
  | 'selected_items';

export type FolderSyncConflictResolution =
  | 'keep_source'
  | 'keep_destination'
  | 'keep_both'
  | 'compare'
  | 'skip'
  | 'cancel';

export interface SyncFileSnapshot {
  relativePath: string;
  size: number;
  modifiedAt: number;
  sha256?: string;
  accessible?: boolean;
  inaccessibleReason?: string;
}

export interface FolderSyncDiffEntry {
  relativePath: string;
  status: FolderSyncDiffStatus;
  source?: SyncFileSnapshot;
  destination?: SyncFileSnapshot;
  /** True ONLY when both sides have matching SHA-256 checksums. */
  verifiedIdentical: boolean;
  requiresChecksumForProof: boolean;
  reason: string;
}

export interface FolderSyncComparisonReport {
  entries: FolderSyncDiffEntry[];
  counts: Record<FolderSyncDiffStatus, number>;
  timestampToleranceMs: number;
}

export interface PlannedSyncAction {
  relativePath: string;
  action: 'copy_to_dest' | 'copy_to_source' | 'keep_both' | 'skip' | 'needs_compare' | 'abort';
  reason: string;
}

export interface BackupRuleConfig {
  id: string;
  name: string;
  sourceFolders: string[];
  destinationProviderId: string;
  destinationAccountId: string | null;
  destinationPath: string;
  scheduleMinutes: number; // 0 = manual only
  requiresUnmeteredNetwork: boolean;
  requiresBatteryNotLow: boolean;
  requiresCharging: boolean;
  includeGlobs: string[];
  excludeGlobs: string[];
  retentionCount: number;
  lastSuccessfulRunAt: number | null;
  schedulerState: 'manual_only' | 'enqueued' | 'running' | 'deferred' | 'cancelled' | 'failed' | 'unsupported';
  createdAt: number;
}

export const DEFAULT_SYNC_MODE: FolderSyncMode = 'preview_only';

export function compareFolderSnapshots(
  sourceFiles: SyncFileSnapshot[],
  destFiles: SyncFileSnapshot[],
  options: {
    timestampToleranceMs?: number;
    lastSyncedAt?: number | null;
  } = {}
): FolderSyncComparisonReport {
  const tolerance = Math.max(0, options.timestampToleranceMs ?? 2000);
  const lastSyncedAt = options.lastSyncedAt ?? null;
  const srcMap = new Map<string, SyncFileSnapshot>();
  const dstMap = new Map<string, SyncFileSnapshot>();

  for (const s of sourceFiles) {
    srcMap.set(s.relativePath.replace(/^\/+/, ''), s);
  }
  for (const d of destFiles) {
    dstMap.set(d.relativePath.replace(/^\/+/, ''), d);
  }

  const allPaths = Array.from(new Set([...srcMap.keys(), ...dstMap.keys()])).sort((a, b) =>
    a.localeCompare(b)
  );

  const counts: Record<FolderSyncDiffStatus, number> = {
    source_only: 0,
    destination_only: 0,
    same_size_timestamp: 0,
    changed_size: 0,
    changed_timestamp: 0,
    checksum_mismatch: 0,
    conflict: 0,
    inaccessible: 0,
  };

  const entries: FolderSyncDiffEntry[] = [];

  for (const rel of allPaths) {
    const src = srcMap.get(rel);
    const dst = dstMap.get(rel);

    if (src?.accessible === false || dst?.accessible === false) {
      const reason =
        src?.inaccessibleReason ||
        dst?.inaccessibleReason ||
        'Item could not be read due to revoked permission or disconnected storage.';
      counts.inaccessible++;
      entries.push({
        relativePath: rel,
        status: 'inaccessible',
        source: src,
        destination: dst,
        verifiedIdentical: false,
        requiresChecksumForProof: false,
        reason,
      });
      continue;
    }

    if (src && !dst) {
      counts.source_only++;
      entries.push({
        relativePath: rel,
        status: 'source_only',
        source: src,
        verifiedIdentical: false,
        requiresChecksumForProof: false,
        reason: 'Present only in source folder.',
      });
      continue;
    }

    if (!src && dst) {
      counts.destination_only++;
      entries.push({
        relativePath: rel,
        status: 'destination_only',
        destination: dst,
        verifiedIdentical: false,
        requiresChecksumForProof: false,
        reason: 'Present only in destination folder.',
      });
      continue;
    }

    if (!src || !dst) continue;

    const sameSize = src.size === dst.size;
    const sameTimestamp = Math.abs(src.modifiedAt - dst.modifiedAt) <= tolerance;
    const hasBothChecksums = Boolean(src.sha256 && dst.sha256);
    const checksumsMatch = hasBothChecksums && src.sha256!.toLowerCase() === dst.sha256!.toLowerCase();

    if (hasBothChecksums && !checksumsMatch) {
      // If both changed since last sync, mark explicit conflict; otherwise checksum_mismatch
      const bothModifiedSinceSync =
        lastSyncedAt !== null && src.modifiedAt > lastSyncedAt && dst.modifiedAt > lastSyncedAt;
      if (bothModifiedSinceSync) {
        counts.conflict++;
        entries.push({
          relativePath: rel,
          status: 'conflict',
          source: src,
          destination: dst,
          verifiedIdentical: false,
          requiresChecksumForProof: false,
          reason: 'Both source and destination changed since the last sync with differing SHA-256 checksums.',
        });
      } else {
        counts.checksum_mismatch++;
        entries.push({
          relativePath: rel,
          status: 'checksum_mismatch',
          source: src,
          destination: dst,
          verifiedIdentical: false,
          requiresChecksumForProof: false,
          reason: sameSize && sameTimestamp
            ? 'Size and timestamp match, but SHA-256 checksums differ (content changed).'
            : 'SHA-256 checksums differ between source and destination.',
        });
      }
      continue;
    }

    // Both modified after last sync without matching checksums -> conflict
    if (
      !checksumsMatch &&
      lastSyncedAt !== null &&
      src.modifiedAt > lastSyncedAt &&
      dst.modifiedAt > lastSyncedAt &&
      (!sameSize || !sameTimestamp)
    ) {
      counts.conflict++;
      entries.push({
        relativePath: rel,
        status: 'conflict',
        source: src,
        destination: dst,
        verifiedIdentical: false,
        requiresChecksumForProof: !hasBothChecksums,
        reason: 'Both source and destination were modified after the last sync.',
      });
      continue;
    }

    if (!sameSize) {
      counts.changed_size++;
      entries.push({
        relativePath: rel,
        status: 'changed_size',
        source: src,
        destination: dst,
        verifiedIdentical: false,
        requiresChecksumForProof: !hasBothChecksums,
        reason: `File size differs (source ${src.size} B vs destination ${dst.size} B).`,
      });
      continue;
    }

    if (!sameTimestamp) {
      counts.changed_timestamp++;
      entries.push({
        relativePath: rel,
        status: 'changed_timestamp',
        source: src,
        destination: dst,
        verifiedIdentical: checksumsMatch,
        requiresChecksumForProof: !hasBothChecksums,
        reason: checksumsMatch
          ? 'Timestamps differ, but SHA-256 checksums match.'
          : 'Timestamps differ (same size; run checksum verification to confirm whether content changed).',
      });
      continue;
    }

    // Same size & timestamp
    counts.same_size_timestamp++;
    entries.push({
      relativePath: rel,
      status: 'same_size_timestamp',
      source: src,
      destination: dst,
      verifiedIdentical: checksumsMatch,
      requiresChecksumForProof: !hasBothChecksums,
      reason: checksumsMatch
        ? 'Verified identical (size, timestamp, and SHA-256 checksum match).'
        : 'Same size and timestamp (checksum not verified; timestamp equality alone does not prove identical contents).',
    });
  }

  return {
    entries,
    counts,
    timestampToleranceMs: tolerance,
  };
}

/**
 * Generates an explicit, non-destructive execution plan for any of the 5 sync modes.
 */
export function buildFolderSyncPlan(params: {
  report: FolderSyncComparisonReport;
  mode: FolderSyncMode;
  selectedPaths?: string[];
  conflictResolutions?: Record<string, FolderSyncConflictResolution>;
  defaultConflictAction?: FolderSyncConflictResolution;
}): { actions: PlannedSyncAction[]; cancelled: boolean } {
  const { report, mode, selectedPaths, conflictResolutions = {}, defaultConflictAction = 'skip' } = params;

  if (mode === 'preview_only') {
    return {
      cancelled: false,
      actions: report.entries.map((e) => ({
        relativePath: e.relativePath,
        action: 'skip',
        reason: `Preview only (${e.status}): no changes applied.`,
      })),
    };
  }

  const selectedSet =
    mode === 'selected_items' && selectedPaths
      ? new Set(selectedPaths.map((p) => p.replace(/^\/+/, '')))
      : null;

  const actions: PlannedSyncAction[] = [];

  for (const entry of report.entries) {
    if (selectedSet && !selectedSet.has(entry.relativePath)) {
      continue;
    }
    if (entry.status === 'inaccessible') {
      actions.push({
        relativePath: entry.relativePath,
        action: 'skip',
        reason: entry.reason,
      });
      continue;
    }
    if (entry.status === 'same_size_timestamp' && entry.verifiedIdentical) {
      actions.push({
        relativePath: entry.relativePath,
        action: 'skip',
        reason: 'Already verified identical.',
      });
      continue;
    }

    if (entry.status === 'source_only') {
      if (mode === 'one_way_dest_to_source') {
        actions.push({
          relativePath: entry.relativePath,
          action: 'skip',
          reason: 'One-way destination-to-source preserves source-only files (non-destructive).',
        });
      } else {
        actions.push({
          relativePath: entry.relativePath,
          action: 'copy_to_dest',
          reason: 'Copy new source file to destination.',
        });
      }
      continue;
    }

    if (entry.status === 'destination_only') {
      if (mode === 'one_way_source_to_dest') {
        actions.push({
          relativePath: entry.relativePath,
          action: 'skip',
          reason: 'One-way source-to-destination preserves destination-only files (non-destructive).',
        });
      } else {
        actions.push({
          relativePath: entry.relativePath,
          action: 'copy_to_source',
          reason: 'Copy new destination file to source.',
        });
      }
      continue;
    }

    // Differences or conflicts
    if (mode === 'one_way_source_to_dest') {
      actions.push({
        relativePath: entry.relativePath,
        action: entry.status === 'same_size_timestamp' ? 'skip' : 'copy_to_dest',
        reason:
          entry.status === 'same_size_timestamp'
            ? 'Skipped (same size and timestamp).'
            : `One-way source-to-destination update (${entry.status}).`,
      });
      continue;
    }

    if (mode === 'one_way_dest_to_source') {
      actions.push({
        relativePath: entry.relativePath,
        action: entry.status === 'same_size_timestamp' ? 'skip' : 'copy_to_source',
        reason:
          entry.status === 'same_size_timestamp'
            ? 'Skipped (same size and timestamp).'
            : `One-way destination-to-source update (${entry.status}).`,
      });
      continue;
    }

    // Two-way or selected_items conflict handling
    if (entry.status === 'same_size_timestamp') {
      actions.push({
        relativePath: entry.relativePath,
        action: 'skip',
        reason: 'Same size and timestamp.',
      });
      continue;
    }

    const choice = conflictResolutions[entry.relativePath] || defaultConflictAction;
    if (choice === 'cancel') {
      return {
        cancelled: true,
        actions: [
          ...actions,
          { relativePath: entry.relativePath, action: 'abort', reason: 'Sync cancelled on conflict.' },
        ],
      };
    }
    if (choice === 'keep_source') {
      actions.push({ relativePath: entry.relativePath, action: 'copy_to_dest', reason: 'Conflict resolved: keep source.' });
    } else if (choice === 'keep_destination') {
      actions.push({ relativePath: entry.relativePath, action: 'copy_to_source', reason: 'Conflict resolved: keep destination.' });
    } else if (choice === 'keep_both') {
      actions.push({ relativePath: entry.relativePath, action: 'keep_both', reason: 'Conflict resolved: keep both copies.' });
    } else if (choice === 'compare') {
      actions.push({ relativePath: entry.relativePath, action: 'needs_compare', reason: 'Awaiting side-by-side comparison.' });
    } else {
      actions.push({ relativePath: entry.relativePath, action: 'skip', reason: 'Conflict skipped by policy.' });
    }
  }

  return { cancelled: false, actions };
}

function simpleGlobToRegex(glob: string): RegExp {
  const escaped = glob
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '.')
    .replace(/::DOUBLE_STAR::/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

export function matchesBackupFilters(
  relativePath: string,
  includeGlobs: string[] = [],
  excludeGlobs: string[] = []
): boolean {
  const clean = relativePath.replace(/^\/+/, '');
  const base = clean.split('/').pop() || clean;

  if (excludeGlobs.length > 0) {
    for (const pat of excludeGlobs) {
      if (!pat.trim()) continue;
      const re = simpleGlobToRegex(pat);
      if (re.test(clean) || re.test(base)) return false;
    }
  }
  if (includeGlobs.length === 0) return true;
  for (const pat of includeGlobs) {
    if (!pat.trim()) continue;
    const re = simpleGlobToRegex(pat);
    if (re.test(clean) || re.test(base)) return true;
  }
  return false;
}

export function selectBackupsToPruneByRetention<T extends { id: string; createdAt: number }>(
  backups: T[],
  retentionCount: number
): T[] {
  const keep = Math.max(1, Math.floor(retentionCount));
  if (backups.length <= keep) return [];
  const sortedNewestFirst = [...backups].sort((a, b) => b.createdAt - a.createdAt);
  return sortedNewestFirst.slice(keep);
}
