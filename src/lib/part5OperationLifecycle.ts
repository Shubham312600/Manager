/**
 * Shared Part 5 Tool Operation Lifecycle & Cache Invalidation Controller.
 *
 * Implements the standard 10-step operation model:
 * 1. Validate inputs & provider permissions
 * 2. Compute dry-run / preview when destructive
 * 3. Require explicit user confirmation for destructive changes
 * 4. Emit stable operation ID and initial queued/running state
 * 5. Stream progress and support cooperative AbortController cancellation
 * 6. Write outputs to temporary staging locations before replacing targets
 * 7. Verify output integrity before completing destructive moves/writes
 * 8. Clean up temporary artifacts on success, failure, and cancellation
 * 9. Record per-item outcomes (completed / partially_completed / failed / cancelled)
 * 10. Invalidate affected caches and notify active views
 */

import type { OperationItemOutcome, OperationStatus } from '../types/fileManager';

export interface Part5OperationSnapshot {
  operationId: string;
  toolId: string;
  title: string;
  status: OperationStatus;
  stage: string;
  completedItems: number;
  totalItems: number;
  processedBytes: number;
  totalBytes: number;
  progressPercent: number;
  startedAt: number;
  updatedAt: number;
  completedAt: number | null;
  outcomes: OperationItemOutcome[];
  errorMessage: string | null;
  cancellable: boolean;
}

export type Part5OperationListener = (snapshot: Part5OperationSnapshot) => void;

export class Part5OperationHandle {
  readonly operationId: string;
  readonly controller: AbortController;
  private snapshot: Part5OperationSnapshot;
  private listeners = new Set<Part5OperationListener>();
  private cleanupCallbacks: Array<() => void | Promise<void>> = [];
  private finalized = false;

  constructor(params: {
    toolId: string;
    title: string;
    totalItems?: number;
    totalBytes?: number;
    cancellable?: boolean;
    operationId?: string;
  }) {
    this.operationId =
      params.operationId ||
      `op_${params.toolId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.controller = new AbortController();
    const now = Date.now();
    this.snapshot = {
      operationId: this.operationId,
      toolId: params.toolId,
      title: params.title,
      status: 'queued',
      stage: 'Queued',
      completedItems: 0,
      totalItems: Math.max(0, params.totalItems ?? 0),
      processedBytes: 0,
      totalBytes: Math.max(0, params.totalBytes ?? 0),
      progressPercent: 0,
      startedAt: now,
      updatedAt: now,
      completedAt: null,
      outcomes: [],
      errorMessage: null,
      cancellable: params.cancellable ?? true,
    };
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  getSnapshot(): Part5OperationSnapshot {
    return {
      ...this.snapshot,
      outcomes: [...this.snapshot.outcomes],
    };
  }

  subscribe(listener: Part5OperationListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  registerCleanup(cb: () => void | Promise<void>): void {
    this.cleanupCallbacks.push(cb);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Ignore subscriber UI errors
      }
    }
  }

  start(stage = 'Running'): void {
    if (this.finalized) return;
    this.snapshot.status = 'running';
    this.snapshot.stage = stage;
    this.snapshot.updatedAt = Date.now();
    this.emit();
  }

  updateProgress(update: {
    stage?: string;
    completedItems?: number;
    totalItems?: number;
    processedBytes?: number;
    totalBytes?: number;
  }): void {
    if (this.finalized) return;
    if (update.stage !== undefined) this.snapshot.stage = update.stage;
    if (update.completedItems !== undefined) this.snapshot.completedItems = update.completedItems;
    if (update.totalItems !== undefined) this.snapshot.totalItems = update.totalItems;
    if (update.processedBytes !== undefined) this.snapshot.processedBytes = update.processedBytes;
    if (update.totalBytes !== undefined) this.snapshot.totalBytes = update.totalBytes;

    const pct =
      this.snapshot.totalBytes > 0
        ? Math.min(100, Math.round((this.snapshot.processedBytes / this.snapshot.totalBytes) * 100))
        : this.snapshot.totalItems > 0
        ? Math.min(100, Math.round((this.snapshot.completedItems / this.snapshot.totalItems) * 100))
        : 0;

    this.snapshot.progressPercent = pct;
    this.snapshot.updatedAt = Date.now();
    this.emit();
  }

  recordOutcome(outcome: OperationItemOutcome): void {
    if (this.finalized) return;
    this.snapshot.outcomes.push(outcome);
    this.snapshot.completedItems = this.snapshot.outcomes.length;
    if (outcome.bytesProcessed) {
      this.snapshot.processedBytes += outcome.bytesProcessed;
    }
    this.snapshot.updatedAt = Date.now();
    this.emit();
  }

  cancel(reason = 'Cancelled by user'): void {
    if (this.finalized) return;
    if (!this.controller.signal.aborted) {
      this.controller.abort(new Error(reason));
    }
  }

  private async runCleanups(): Promise<void> {
    const callbacks = this.cleanupCallbacks.splice(0, this.cleanupCallbacks.length);
    for (const cb of callbacks.reverse()) {
      try {
        await cb();
      } catch {
        // Best-effort temp cleanup must not mask primary operation result
      }
    }
  }

  async finish(options?: {
    mutatedStorage?: boolean;
    mutatedPaths?: string[];
    errorMessage?: string | null;
    stage?: string;
  }): Promise<Part5OperationSnapshot> {
    if (this.finalized) return this.getSnapshot();
    this.finalized = true;
    await this.runCleanups();

    const now = Date.now();
    const hasFailed = this.snapshot.outcomes.some((o) => o.status === 'failed');
    const hasSucceeded = this.snapshot.outcomes.some((o) => o.status === 'succeeded');
    const hasSkipped = this.snapshot.outcomes.some((o) => o.status === 'skipped');

    if (this.controller.signal.aborted) {
      this.snapshot.status = 'cancelled';
      this.snapshot.stage = options?.stage || 'Cancelled';
      this.snapshot.errorMessage = options?.errorMessage || 'Operation cancelled by user.';
    } else if (options?.errorMessage && !hasSucceeded) {
      this.snapshot.status = 'failed';
      this.snapshot.stage = options?.stage || 'Failed';
      this.snapshot.errorMessage = options.errorMessage;
    } else if (hasFailed && hasSucceeded) {
      this.snapshot.status = 'partially_completed';
      this.snapshot.stage = options?.stage || 'Completed with item errors';
      this.snapshot.errorMessage = options?.errorMessage || null;
    } else if (hasFailed && !hasSucceeded) {
      this.snapshot.status = 'failed';
      this.snapshot.stage = options?.stage || 'Failed';
      this.snapshot.errorMessage = options?.errorMessage || 'All items failed.';
    } else if (hasSkipped && !hasSucceeded && this.snapshot.outcomes.length > 0) {
      this.snapshot.status = 'partially_completed';
      this.snapshot.stage = options?.stage || 'Completed with skipped items';
    } else {
      this.snapshot.status = 'completed';
      this.snapshot.stage = options?.stage || 'Completed';
      this.snapshot.progressPercent = 100;
    }

    this.snapshot.updatedAt = now;
    this.snapshot.completedAt = now;
    this.emit();

    if (options?.mutatedStorage) {
      emitStorageMutation({
        sourceToolId: this.snapshot.toolId,
        paths: options.mutatedPaths || [],
      });
    }

    return this.getSnapshot();
  }
}

/* ==================== Shared Cross-Tool Cache / Index Invalidation Bus ==================== */

export interface StorageMutationEvent {
  epoch: number;
  timestamp: number;
  sourceToolId: string;
  paths: string[];
}

type StorageMutationListener = (event: StorageMutationEvent) => void;

let storageMutationEpoch = 1;
const mutationListeners = new Set<StorageMutationListener>();

export function getStorageMutationEpoch(): number {
  return storageMutationEpoch;
}

export function emitStorageMutation(
  input:
    | string
    | {
        sourceToolId: string;
        paths?: string[];
      }
): StorageMutationEvent {
  const params = typeof input === 'string' ? { sourceToolId: input } : input;
  storageMutationEpoch += 1;
  const event: StorageMutationEvent = {
    epoch: storageMutationEpoch,
    timestamp: Date.now(),
    sourceToolId: params.sourceToolId,
    paths: params.paths || [],
  };
  for (const listener of mutationListeners) {
    try {
      listener(event);
    } catch {
      // Ignore subscriber errors
    }
  }
  return event;
}

export function subscribeStorageMutation(listener: StorageMutationListener): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}
