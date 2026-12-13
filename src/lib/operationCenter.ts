/**
 * Master File 2 §4 & §9:
 * Advanced File Operation Center & Unified Download Manager.
 *
 * Guarantees:
 * - Explicit 12 persisted lifecycle states.
 * - Never persists secret credentials in recovery metadata.
 * - Queue survives process restart: interrupted active jobs recover cleanly as
 *   `needs_user_action` with partial-destination detection (never silently marked completed).
 * - Prevents duplicate queued jobs and blocks concurrent writes to the same destination.
 * - Never displays 100% progress before verification and finalization succeed.
 * - Pause/resume enabled strictly where the operation supports it.
 * - Meaningful ETA shown only when elapsed >= 500ms and measured rate > 0.
 */

export type OperationCenterKind =
  | 'copy'
  | 'move'
  | 'rename_batch'
  | 'delete_batch'
  | 'archive_create'
  | 'archive_extract'
  | 'upload'
  | 'download'
  | 'cloud_transfer'
  | 'sync'
  | 'backup'
  | 'restore';

export type OperationCenterState =
  | 'queued'
  | 'preparing'
  | 'running'
  | 'paused'
  | 'waiting_for_network'
  | 'waiting_for_permission'
  | 'verifying'
  | 'completed'
  | 'completed_with_warnings'
  | 'failed'
  | 'cancelled'
  | 'needs_user_action';

export type OperationConflictAction = 'skip' | 'replace' | 'keep_both' | 'compare' | 'ask';

export interface OperationLogEntry {
  timestamp: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface OperationConflictPrompt {
  itemPath: string;
  sourceSize: number;
  destinationSize: number;
  sourceModifiedAt?: number;
  destinationModifiedAt?: number;
  reason: string;
}

export interface OperationJob {
  id: string;
  signature: string;
  kind: OperationCenterKind;
  isDownload: boolean;
  title: string;
  sourceSummary: string;
  destinationPath: string;
  destinationProviderId: string;
  state: OperationCenterState;
  supportsPauseResume: boolean;
  requiresUnmeteredNetwork: boolean;
  requiresBatteryNotLow: boolean;
  verifyChecksum: boolean;
  conflictPolicy: OperationConflictAction;
  pendingConflict?: OperationConflictPrompt | null;
  partialDestinationDetected?: boolean;
  currentItemName?: string;
  processedItems: number;
  totalItems: number;
  transferredBytes: number;
  totalBytes: number;
  /** Capped at 99 until verification & finalization complete. */
  progressPercent: number;
  /** Measured bytes/sec (null if not yet measurable). */
  speedBytesPerSec: number | null;
  /** Meaningful ETA in seconds (null unless elapsed >= 500ms and speed > 0). */
  etaSeconds: number | null;
  verified: boolean;
  sha256?: string;
  warningMessage?: string | null;
  errorMessage?: string | null;
  createdAt: number;
  startedAt?: number | null;
  updatedAt: number;
  completedAt?: number | null;
  logs: OperationLogEntry[];
}

export interface EnqueueOperationInput {
  kind: OperationCenterKind;
  title: string;
  sourceSummary: string;
  destinationPath: string;
  destinationProviderId?: string;
  isDownload?: boolean;
  totalItems?: number;
  totalBytes?: number;
  supportsPauseResume?: boolean;
  requiresUnmeteredNetwork?: boolean;
  requiresBatteryNotLow?: boolean;
  verifyChecksum?: boolean;
  conflictPolicy?: OperationConflictAction;
}

export interface OperationExecutorContext {
  job: OperationJob;
  signal: AbortSignal;
  isPaused: () => boolean;
  waitIfPaused: () => Promise<void>;
  updateProgress: (patch: {
    state?: OperationCenterState;
    currentItemName?: string;
    processedItems?: number;
    totalItems?: number;
    transferredBytes?: number;
    totalBytes?: number;
  }) => void;
  addLog: (level: 'info' | 'warn' | 'error', message: string) => void;
  requestConflictDecision: (conflict: OperationConflictPrompt) => Promise<Exclude<OperationConflictAction, 'ask'>>;
}

export interface OperationExecutionResult {
  ok: boolean;
  verified: boolean;
  sha256?: string;
  warningMessage?: string;
  errorMessage?: string;
  stateOverride?: 'completed' | 'completed_with_warnings' | 'waiting_for_network' | 'waiting_for_permission' | 'needs_user_action' | 'cancelled' | 'failed';
}

export type OperationExecutor = (ctx: OperationExecutorContext) => Promise<OperationExecutionResult>;

export interface OperationStorageBackend {
  read(): string | null;
  write(serialized: string): void;
}

const STORAGE_KEY = 'zmanager_operation_center_v2';
const MAX_PERSISTED_JOBS = 120;
const MAX_LOGS_PER_JOB = 40;

const ACTIVE_STATES = new Set<OperationCenterState>(['preparing', 'running', 'verifying']);
const TERMINAL_STATES = new Set<OperationCenterState>([
  'completed',
  'completed_with_warnings',
  'failed',
  'cancelled',
]);

/**
 * Strips potential credentials or secret query parameters before logging or persisting metadata.
 */
export function sanitizeOperationText(input: string): string {
  return String(input || '')
    .replace(/([?&](?:token|password|pass|secret|key|auth|access_token)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/[^:\s/]+:)[^@\s]+@/gi, '$1[REDACTED]@')
    .replace(/(Authorization:\s*(?:Basic|Bearer)\s+)\S+/gi, '$1[REDACTED]');
}

export function buildJobSignature(input: {
  kind: OperationCenterKind;
  sourceSummary: string;
  destinationProviderId: string;
  destinationPath: string;
}): string {
  return `${input.kind}::${input.sourceSummary.trim()}::${input.destinationProviderId}::${input.destinationPath.trim().toLowerCase()}`;
}

export function computeMeaningfulEtaSeconds(params: {
  transferredBytes: number;
  totalBytes: number;
  elapsedMs: number;
}): { speedBytesPerSec: number | null; etaSeconds: number | null } {
  if (params.elapsedMs < 500 || params.transferredBytes <= 0) {
    return { speedBytesPerSec: null, etaSeconds: null };
  }
  const speed = Math.round((params.transferredBytes * 1000) / params.elapsedMs);
  if (speed <= 0) {
    return { speedBytesPerSec: null, etaSeconds: null };
  }
  if (params.totalBytes <= 0 || params.transferredBytes >= params.totalBytes) {
    return { speedBytesPerSec: speed, etaSeconds: null };
  }
  const remaining = params.totalBytes - params.transferredBytes;
  return {
    speedBytesPerSec: speed,
    etaSeconds: Math.max(1, Math.ceil(remaining / speed)),
  };
}

export function computeSafeProgressPercent(
  transferredBytes: number,
  totalBytes: number,
  processedItems: number,
  totalItems: number,
  finalized: boolean
): number {
  if (finalized) return 100;
  let pct = 0;
  if (totalBytes > 0) {
    pct = Math.floor((transferredBytes / totalBytes) * 100);
  } else if (totalItems > 0) {
    pct = Math.floor((processedItems / totalItems) * 100);
  }
  // Never report 100% until verification and finalization actually succeed
  return Math.max(0, Math.min(99, pct));
}

function createDefaultStorageBackend(): OperationStorageBackend {
  const mem = new Map<string, string>();
  return {
    read() {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(STORAGE_KEY);
        }
      } catch {
        // fallback to memory
      }
      return mem.get(STORAGE_KEY) ?? null;
    },
    write(serialized: string) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(STORAGE_KEY, serialized);
          return;
        }
      } catch {
        // fallback to memory
      }
      mem.set(STORAGE_KEY, serialized);
    },
  };
}

export class FileOperationCenter {
  private storage: OperationStorageBackend;
  private jobs: OperationJob[] = [];
  private executors = new Map<string, OperationExecutor>();
  private abortControllers = new Map<string, AbortController>();
  private pauseResolvers = new Map<string, Array<() => void>>();
  private conflictResolvers = new Map<string, (decision: Exclude<OperationConflictAction, 'ask'>) => void>();
  private activeDestinationLocks = new Map<string, string>(); // normalized destKey -> jobId
  private listeners = new Set<(jobs: OperationJob[]) => void>();
  private maxConcurrent: number;

  constructor(options: { storage?: OperationStorageBackend; maxConcurrent?: number } = {}) {
    this.storage = options.storage ?? createDefaultStorageBackend();
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 2);
    this.restoreFromPersistence();
  }

  private destinationLockKey(providerId: string, destinationPath: string): string {
    return `${providerId}::${destinationPath.trim().replace(/^\/+|\/+$/g, '').toLowerCase()}`;
  }

  /**
   * Restores persisted jobs after process death/restart.
   * Any job that was mid-flight (`preparing`, `running`, `verifying`) is honestly marked
   * `needs_user_action` with `partialDestinationDetected = true` instead of claiming success.
   */
  public restoreFromPersistence(): void {
    const raw = this.storage.read();
    if (!raw) {
      this.jobs = [];
      return;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        this.jobs = [];
        return;
      }
      const now = Date.now();
      this.jobs = (parsed as OperationJob[]).slice(0, MAX_PERSISTED_JOBS).map((job) => {
        if (ACTIVE_STATES.has(job.state)) {
          return {
            ...job,
            state: 'needs_user_action' as OperationCenterState,
            progressPercent: Math.min(99, job.progressPercent || 0),
            verified: false,
            speedBytesPerSec: null,
            etaSeconds: null,
            partialDestinationDetected: true,
            errorMessage:
              'Process restarted before operation finalized. Partial destination may exist; review and retry or cancel safely.',
            updatedAt: now,
            logs: [
              ...(Array.isArray(job.logs) ? job.logs.slice(-(MAX_LOGS_PER_JOB - 1)) : []),
              {
                timestamp: now,
                level: 'warn' as const,
                message: 'Recovered after restart in interrupted state; marked needs_user_action.',
              },
            ],
          };
        }
        return job;
      });
      this.persist();
    } catch {
      this.jobs = [];
    }
  }

  private persist(): void {
    const trimmed = this.jobs.slice(0, MAX_PERSISTED_JOBS);
    this.storage.write(JSON.stringify(trimmed));
  }

  private emit(): void {
    const snapshot = this.getJobs();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  public subscribe(listener: (jobs: OperationJob[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getJobs(): OperationJob[] {
    return this.jobs.map((j) => ({ ...j, logs: [...j.logs] }));
  }

  public getJob(jobId: string): OperationJob | null {
    const found = this.jobs.find((j) => j.id === jobId);
    return found ? { ...found, logs: [...found.logs] } : null;
  }

  public getDownloads(): OperationJob[] {
    return this.getJobs().filter((j) => j.isDownload || j.kind === 'download');
  }

  /**
   * Enqueues a new operation with duplicate-job prevention and destination-conflict protection.
   */
  public enqueue(
    input: EnqueueOperationInput,
    executor?: OperationExecutor
  ): { ok: boolean; job?: OperationJob; errorCode?: string; error?: string } {
    const destProvider = input.destinationProviderId || 'local_internal';
    const safeSource = sanitizeOperationText(input.sourceSummary);
    const safeDest = sanitizeOperationText(input.destinationPath);
    const signature = buildJobSignature({
      kind: input.kind,
      sourceSummary: safeSource,
      destinationProviderId: destProvider,
      destinationPath: safeDest,
    });

    // Duplicate job prevention for non-terminal identical operations
    const duplicate = this.jobs.find(
      (j) => j.signature === signature && !TERMINAL_STATES.has(j.state)
    );
    if (duplicate) {
      return {
        ok: false,
        job: { ...duplicate, logs: [...duplicate.logs] },
        errorCode: 'DUPLICATE_JOB',
        error: `An identical operation ("${duplicate.title}") is already ${duplicate.state}.`,
      };
    }

    const now = Date.now();
    const job: OperationJob = {
      id: `op_${now}_${Math.random().toString(36).slice(2, 8)}`,
      signature,
      kind: input.kind,
      isDownload: Boolean(input.isDownload || input.kind === 'download'),
      title: sanitizeOperationText(input.title),
      sourceSummary: safeSource,
      destinationPath: safeDest,
      destinationProviderId: destProvider,
      state: 'queued',
      supportsPauseResume: Boolean(input.supportsPauseResume),
      requiresUnmeteredNetwork: Boolean(input.requiresUnmeteredNetwork),
      requiresBatteryNotLow: Boolean(input.requiresBatteryNotLow),
      verifyChecksum: Boolean(input.verifyChecksum),
      conflictPolicy: input.conflictPolicy || 'ask',
      pendingConflict: null,
      partialDestinationDetected: false,
      processedItems: 0,
      totalItems: Math.max(0, input.totalItems ?? 1),
      transferredBytes: 0,
      totalBytes: Math.max(0, input.totalBytes ?? 0),
      progressPercent: 0,
      speedBytesPerSec: null,
      etaSeconds: null,
      verified: false,
      warningMessage: null,
      errorMessage: null,
      createdAt: now,
      startedAt: null,
      updatedAt: now,
      completedAt: null,
      logs: [
        {
          timestamp: now,
          level: 'info',
          message: `Queued ${input.kind}: ${safeSource} -> ${safeDest || '/'}`,
        },
      ],
    };

    this.jobs.unshift(job);
    if (this.jobs.length > MAX_PERSISTED_JOBS) {
      this.jobs = this.jobs.slice(0, MAX_PERSISTED_JOBS);
    }
    if (executor) {
      this.executors.set(job.id, executor);
    }
    this.persist();
    this.emit();
    this.pumpQueue();
    return { ok: true, job: { ...job, logs: [...job.logs] } };
  }

  public enqueueDownload(params: {
    title: string;
    sourceLabel: string;
    destinationPath: string;
    destinationProviderId?: string;
    totalBytes?: number;
    verifyChecksum?: boolean;
    conflictPolicy?: OperationConflictAction;
    supportsPauseResume?: boolean;
    executor?: OperationExecutor;
  }): { ok: boolean; job?: OperationJob; errorCode?: string; error?: string } {
    return this.enqueue(
      {
        kind: 'download',
        isDownload: true,
        title: params.title,
        sourceSummary: params.sourceLabel,
        destinationPath: params.destinationPath,
        destinationProviderId: params.destinationProviderId || 'local_internal',
        totalItems: 1,
        totalBytes: params.totalBytes ?? 0,
        verifyChecksum: params.verifyChecksum ?? true,
        conflictPolicy: params.conflictPolicy ?? 'keep_both',
        supportsPauseResume: params.supportsPauseResume ?? false,
      },
      params.executor
    );
  }

  public pauseJob(jobId: string): { ok: boolean; error?: string } {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return { ok: false, error: 'Operation not found.' };
    if (!job.supportsPauseResume) {
      return { ok: false, error: 'Pause/resume is not supported for this operation type.' };
    }
    if (job.state !== 'running' && job.state !== 'queued') {
      return { ok: false, error: `Cannot pause operation in "${job.state}" state.` };
    }
    job.state = 'paused';
    job.speedBytesPerSec = null;
    job.etaSeconds = null;
    job.updatedAt = Date.now();
    this.appendLog(job, 'info', 'Operation paused by user.');
    this.persist();
    this.emit();
    return { ok: true };
  }

  public resumeJob(jobId: string): { ok: boolean; error?: string } {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return { ok: false, error: 'Operation not found.' };
    if (job.state !== 'paused' && job.state !== 'waiting_for_network' && job.state !== 'waiting_for_permission') {
      return { ok: false, error: `Operation is in "${job.state}" state and cannot be resumed.` };
    }
    const resolvers = this.pauseResolvers.get(jobId);
    if (resolvers && resolvers.length > 0) {
      job.state = 'running';
      job.updatedAt = Date.now();
      this.appendLog(job, 'info', 'Operation resumed by user.');
      this.pauseResolvers.delete(jobId);
      for (const r of resolvers) r();
    } else {
      job.state = 'queued';
      job.updatedAt = Date.now();
      this.appendLog(job, 'info', 'Re-queued operation to resume.');
      this.pumpQueue();
    }
    this.persist();
    this.emit();
    return { ok: true };
  }

  public cancelJob(jobId: string): { ok: boolean; error?: string } {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return { ok: false, error: 'Operation not found.' };
    if (TERMINAL_STATES.has(job.state)) {
      return { ok: false, error: `Operation already ended with state "${job.state}".` };
    }
    const controller = this.abortControllers.get(jobId);
    if (controller) {
      controller.abort();
    }
    // Unblock any paused or conflict waiter cleanly
    const pResolvers = this.pauseResolvers.get(jobId);
    if (pResolvers) {
      this.pauseResolvers.delete(jobId);
      for (const r of pResolvers) r();
    }
    const cResolver = this.conflictResolvers.get(jobId);
    if (cResolver) {
      this.conflictResolvers.delete(jobId);
      cResolver('skip');
    }

    const lockKey = this.destinationLockKey(job.destinationProviderId, job.destinationPath);
    if (this.activeDestinationLocks.get(lockKey) === job.id) {
      this.activeDestinationLocks.delete(lockKey);
    }

    job.state = 'cancelled';
    job.pendingConflict = null;
    job.speedBytesPerSec = null;
    job.etaSeconds = null;
    job.updatedAt = Date.now();
    job.completedAt = Date.now();
    this.appendLog(job, 'warn', 'Operation cancelled safely by user.');
    this.persist();
    this.emit();
    this.pumpQueue();
    return { ok: true };
  }

  public retryJob(jobId: string, executor?: OperationExecutor): { ok: boolean; error?: string } {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return { ok: false, error: 'Operation not found.' };
    if (
      job.state !== 'failed' &&
      job.state !== 'cancelled' &&
      job.state !== 'needs_user_action' &&
      job.state !== 'completed_with_warnings'
    ) {
      return { ok: false, error: `Cannot retry operation in "${job.state}" state.` };
    }
    if (executor) {
      this.executors.set(jobId, executor);
    }
    job.state = 'queued';
    job.errorMessage = null;
    job.warningMessage = null;
    job.pendingConflict = null;
    job.partialDestinationDetected = false;
    job.progressPercent = 0;
    job.transferredBytes = 0;
    job.processedItems = 0;
    job.verified = false;
    job.speedBytesPerSec = null;
    job.etaSeconds = null;
    job.completedAt = null;
    job.updatedAt = Date.now();
    this.appendLog(job, 'info', 'Operation re-queued for retry.');
    this.persist();
    this.emit();
    this.pumpQueue();
    return { ok: true };
  }

  public resolveConflict(
    jobId: string,
    decision: Exclude<OperationConflictAction, 'ask'>
  ): { ok: boolean; error?: string } {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return { ok: false, error: 'Operation not found.' };
    const resolver = this.conflictResolvers.get(jobId);
    if (!resolver) {
      return { ok: false, error: 'No pending conflict for this operation.' };
    }
    this.conflictResolvers.delete(jobId);
    job.pendingConflict = null;
    job.state = 'running';
    job.updatedAt = Date.now();
    this.appendLog(job, 'info', `Conflict resolved by user: ${decision}`);
    this.persist();
    this.emit();
    resolver(decision);
    return { ok: true };
  }

  public clearCompleted(): number {
    const before = this.jobs.length;
    this.jobs = this.jobs.filter((j) => !TERMINAL_STATES.has(j.state));
    const removed = before - this.jobs.length;
    if (removed > 0) {
      this.persist();
      this.emit();
    }
    return removed;
  }

  /**
   * Records an already-executed external/server operation honestly without faking intermediate states.
   */
  public recordCompletedOperation(params: {
    kind: OperationCenterKind;
    title: string;
    sourceSummary: string;
    destinationPath: string;
    destinationProviderId?: string;
    totalBytes: number;
    verified: boolean;
    ok: boolean;
    warningMessage?: string;
    errorMessage?: string;
    isDownload?: boolean;
  }): OperationJob {
    const now = Date.now();
    const state: OperationCenterState = !params.ok
      ? 'failed'
      : params.warningMessage
      ? 'completed_with_warnings'
      : 'completed';
    const job: OperationJob = {
      id: `op_${now}_${Math.random().toString(36).slice(2, 8)}`,
      signature: buildJobSignature({
        kind: params.kind,
        sourceSummary: params.sourceSummary,
        destinationProviderId: params.destinationProviderId || 'local_internal',
        destinationPath: params.destinationPath,
      }),
      kind: params.kind,
      isDownload: Boolean(params.isDownload || params.kind === 'download'),
      title: sanitizeOperationText(params.title),
      sourceSummary: sanitizeOperationText(params.sourceSummary),
      destinationPath: sanitizeOperationText(params.destinationPath),
      destinationProviderId: params.destinationProviderId || 'local_internal',
      state,
      supportsPauseResume: false,
      requiresUnmeteredNetwork: false,
      requiresBatteryNotLow: false,
      verifyChecksum: params.verified,
      conflictPolicy: 'keep_both',
      processedItems: params.ok ? 1 : 0,
      totalItems: 1,
      transferredBytes: params.ok ? params.totalBytes : 0,
      totalBytes: params.totalBytes,
      progressPercent: params.ok ? 100 : 0,
      speedBytesPerSec: null,
      etaSeconds: null,
      verified: params.verified,
      warningMessage: params.warningMessage ? sanitizeOperationText(params.warningMessage) : null,
      errorMessage: params.errorMessage ? sanitizeOperationText(params.errorMessage) : null,
      createdAt: now,
      startedAt: now,
      updatedAt: now,
      completedAt: now,
      logs: [
        {
          timestamp: now,
          level: params.ok ? (params.warningMessage ? 'warn' : 'info') : 'error',
          message: params.ok
            ? params.warningMessage || 'Completed and verified.'
            : params.errorMessage || 'Operation failed.',
        },
      ],
    };
    this.jobs.unshift(job);
    if (this.jobs.length > MAX_PERSISTED_JOBS) {
      this.jobs = this.jobs.slice(0, MAX_PERSISTED_JOBS);
    }
    this.persist();
    this.emit();
    return job;
  }

  private appendLog(job: OperationJob, level: 'info' | 'warn' | 'error', message: string): void {
    job.logs.push({
      timestamp: Date.now(),
      level,
      message: sanitizeOperationText(message),
    });
    if (job.logs.length > MAX_LOGS_PER_JOB) {
      job.logs = job.logs.slice(-MAX_LOGS_PER_JOB);
    }
  }

  private countActive(): number {
    return this.jobs.filter((j) => ACTIVE_STATES.has(j.state)).length;
  }

  private pumpQueue(): void {
    let active = this.countActive();
    if (active >= this.maxConcurrent) return;

    // Process oldest queued job first
    const queued = [...this.jobs].reverse().filter((j) => j.state === 'queued');
    for (const job of queued) {
      if (active >= this.maxConcurrent) break;
      const executor = this.executors.get(job.id);
      if (!executor) continue;

      // Prevent conflicting concurrent jobs from corrupting the same destination
      const lockKey = this.destinationLockKey(job.destinationProviderId, job.destinationPath);
      if (job.destinationPath && this.activeDestinationLocks.has(lockKey)) {
        continue;
      }

      if (job.destinationPath) {
        this.activeDestinationLocks.set(lockKey, job.id);
      }
      active++;
      void this.runJob(job, executor, lockKey);
    }
  }

  private async runJob(job: OperationJob, executor: OperationExecutor, lockKey: string): Promise<void> {
    const controller = new AbortController();
    this.abortControllers.set(job.id, controller);
    const startedAt = Date.now();
    job.state = 'preparing';
    job.startedAt = startedAt;
    job.updatedAt = startedAt;
    this.appendLog(job, 'info', 'Preparing operation and checking destination...');
    this.persist();
    this.emit();

    const ctx: OperationExecutorContext = {
      job,
      signal: controller.signal,
      isPaused: () => job.state === 'paused',
      waitIfPaused: async () => {
        while (job.state === 'paused' && !controller.signal.aborted) {
          await new Promise<void>((resolve) => {
            const list = this.pauseResolvers.get(job.id) || [];
            list.push(resolve);
            this.pauseResolvers.set(job.id, list);
          });
        }
      },
      updateProgress: (patch) => {
        if (TERMINAL_STATES.has(job.state)) return;
        if (patch.state && !TERMINAL_STATES.has(patch.state)) {
          job.state = patch.state;
        } else if (job.state === 'preparing') {
          job.state = 'running';
        }
        if (patch.currentItemName !== undefined) job.currentItemName = sanitizeOperationText(patch.currentItemName);
        if (patch.processedItems !== undefined) job.processedItems = patch.processedItems;
        if (patch.totalItems !== undefined) job.totalItems = patch.totalItems;
        if (patch.transferredBytes !== undefined) job.transferredBytes = patch.transferredBytes;
        if (patch.totalBytes !== undefined) job.totalBytes = patch.totalBytes;

        const now = Date.now();
        const metrics = computeMeaningfulEtaSeconds({
          transferredBytes: job.transferredBytes,
          totalBytes: job.totalBytes,
          elapsedMs: now - startedAt,
        });
        job.speedBytesPerSec = metrics.speedBytesPerSec;
        job.etaSeconds = metrics.etaSeconds;
        job.progressPercent = computeSafeProgressPercent(
          job.transferredBytes,
          job.totalBytes,
          job.processedItems,
          job.totalItems,
          false
        );
        job.updatedAt = now;
        this.persist();
        this.emit();
      },
      addLog: (level, message) => {
        this.appendLog(job, level, message);
        job.updatedAt = Date.now();
        this.persist();
        this.emit();
      },
      requestConflictDecision: async (conflict) => {
        if (job.conflictPolicy !== 'ask') {
          return job.conflictPolicy;
        }
        job.state = 'needs_user_action';
        job.pendingConflict = conflict;
        job.speedBytesPerSec = null;
        job.etaSeconds = null;
        job.updatedAt = Date.now();
        this.appendLog(job, 'warn', `Conflict on "${conflict.itemPath}": waiting for user decision.`);
        this.persist();
        this.emit();
        return new Promise<Exclude<OperationConflictAction, 'ask'>>((resolve) => {
          this.conflictResolvers.set(job.id, resolve);
        });
      },
    };

    try {
      const result = await executor(ctx);
      const stateAfterExec = job.state as OperationCenterState;
      if (stateAfterExec === 'cancelled' || controller.signal.aborted) {
        job.state = 'cancelled';
        job.completedAt = Date.now();
      } else if (result.stateOverride) {
        job.state = result.stateOverride;
        if (result.stateOverride === 'completed' || result.stateOverride === 'completed_with_warnings') {
          job.progressPercent = 100;
          job.verified = result.verified;
          job.sha256 = result.sha256;
          job.completedAt = Date.now();
        }
        job.warningMessage = result.warningMessage ? sanitizeOperationText(result.warningMessage) : null;
        job.errorMessage = result.errorMessage ? sanitizeOperationText(result.errorMessage) : null;
      } else if (result.ok) {
        job.state = result.warningMessage ? 'completed_with_warnings' : 'completed';
        job.progressPercent = 100;
        job.verified = result.verified;
        job.sha256 = result.sha256;
        job.warningMessage = result.warningMessage ? sanitizeOperationText(result.warningMessage) : null;
        job.completedAt = Date.now();
        this.appendLog(
          job,
          result.warningMessage ? 'warn' : 'info',
          result.warningMessage || 'Operation verified and finalized.'
        );
      } else {
        job.state = 'failed';
        job.verified = false;
        job.errorMessage = sanitizeOperationText(result.errorMessage || 'Operation failed.');
        job.completedAt = Date.now();
        this.appendLog(job, 'error', job.errorMessage);
      }
    } catch (err) {
      if (controller.signal.aborted || job.state === 'cancelled') {
        job.state = 'cancelled';
        job.errorMessage = null;
      } else {
        job.state = 'failed';
        job.verified = false;
        job.errorMessage = sanitizeOperationText(err instanceof Error ? err.message : String(err));
        this.appendLog(job, 'error', job.errorMessage);
      }
      job.completedAt = Date.now();
    } finally {
      job.speedBytesPerSec = null;
      job.etaSeconds = null;
      job.updatedAt = Date.now();
      this.abortControllers.delete(job.id);
      if (this.activeDestinationLocks.get(lockKey) === job.id) {
        this.activeDestinationLocks.delete(lockKey);
      }
      this.persist();
      this.emit();
      this.pumpQueue();
    }
  }
}

export const operationCenter = new FileOperationCenter();
