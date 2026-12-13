import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMeaningfulEtaSeconds,
  computeSafeProgressPercent,
  FileOperationCenter,
  sanitizeOperationText,
  type OperationCenterState,
  type OperationStorageBackend,
} from './operationCenter';

function createMemoryBackend(): OperationStorageBackend & { raw: string | null } {
  const backend = {
    raw: null as string | null,
    read() {
      return backend.raw;
    },
    write(serialized: string) {
      backend.raw = serialized;
    },
  };
  return backend;
}

test('sanitizeOperationText strips passwords, bearer tokens, and secret query parameters', () => {
  assert.equal(
    sanitizeOperationText('https://alice:SuperSecret123@files.example.com/dl?token=abc123&password=xyz'),
    'https://alice:[REDACTED]@files.example.com/dl?token=[REDACTED]&password=[REDACTED]'
  );
  assert.equal(
    sanitizeOperationText('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9'),
    'Authorization: Bearer [REDACTED]'
  );
});

test('computeSafeProgressPercent caps at 99% until finalized', () => {
  assert.equal(computeSafeProgressPercent(1000, 1000, 1, 1, false), 99);
  assert.equal(computeSafeProgressPercent(1000, 1000, 1, 1, true), 100);
  assert.equal(computeSafeProgressPercent(500, 1000, 0, 1, false), 50);
  assert.equal(computeSafeProgressPercent(0, 0, 3, 3, false), 99);
});

test('computeMeaningfulEtaSeconds returns null below 500ms or zero speed and computes positive ETA otherwise', () => {
  assert.deepEqual(
    computeMeaningfulEtaSeconds({ transferredBytes: 5000, totalBytes: 10000, elapsedMs: 250 }),
    { speedBytesPerSec: null, etaSeconds: null }
  );
  const measured = computeMeaningfulEtaSeconds({
    transferredBytes: 1000,
    totalBytes: 5000,
    elapsedMs: 1000,
  });
  assert.equal(measured.speedBytesPerSec, 1000);
  assert.equal(measured.etaSeconds, 4);
});

test('restart recovery marks mid-flight jobs as needs_user_action with partialDestinationDetected', () => {
  const backend = createMemoryBackend();
  const activeStates: OperationCenterState[] = ['preparing', 'running', 'verifying'];
  backend.write(
    JSON.stringify(
      activeStates.map((state, idx) => ({
        id: `job_${idx}`,
        signature: `copy::src${idx}::local_internal::dst${idx}`,
        kind: 'copy',
        isDownload: false,
        title: `Job ${idx}`,
        sourceSummary: `src${idx}`,
        destinationPath: `dst${idx}`,
        destinationProviderId: 'local_internal',
        state,
        supportsPauseResume: false,
        requiresUnmeteredNetwork: false,
        requiresBatteryNotLow: false,
        verifyChecksum: true,
        conflictPolicy: 'ask',
        processedItems: 0,
        totalItems: 1,
        transferredBytes: 512,
        totalBytes: 1024,
        progressPercent: 100, // Even if stale 100 was stored, recovery must cap <= 99
        speedBytesPerSec: 1000,
        etaSeconds: 1,
        verified: false,
        createdAt: Date.now() - 5000,
        updatedAt: Date.now() - 1000,
        logs: [],
      }))
    )
  );

  const recoveredCenter = new FileOperationCenter({ storage: backend });
  const jobs = recoveredCenter.getJobs();
  assert.equal(jobs.length, 3);
  for (const job of jobs) {
    assert.equal(job.state, 'needs_user_action');
    assert.equal(job.partialDestinationDetected, true);
    assert.equal(job.verified, false);
    assert.ok(job.progressPercent <= 99);
    assert.equal(job.speedBytesPerSec, null);
    assert.equal(job.etaSeconds, null);
  }
});

test('duplicate-job prevention and destination-lock serialization prevent concurrent corruption', async () => {
  const backend = createMemoryBackend();
  const center = new FileOperationCenter({ storage: backend, maxConcurrent: 4 });

  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((r) => {
    releaseFirst = r;
  });
  const executionOrder: string[] = [];

  const first = center.enqueue(
    {
      kind: 'copy',
      title: 'Copy A',
      sourceSummary: 'a.bin',
      destinationPath: 'Shared/output.bin',
      totalBytes: 100,
    },
    async (ctx) => {
      executionOrder.push('first:start');
      ctx.updateProgress({ state: 'running', transferredBytes: 100, totalBytes: 100 });
      // Progress must stay capped at 99 before returning
      assert.equal(center.getJob(ctx.job.id)?.progressPercent, 99);
      await firstGate;
      executionOrder.push('first:end');
      return { ok: true, verified: true };
    }
  );
  assert.equal(first.ok, true);

  // Exact duplicate job must be rejected
  const dup = center.enqueue({
    kind: 'copy',
    title: 'Copy A Duplicate',
    sourceSummary: 'a.bin',
    destinationPath: 'Shared/output.bin',
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.errorCode, 'DUPLICATE_JOB');

  // Different source writing to the SAME destination path must wait for first job to release lock
  const second = center.enqueue(
    {
      kind: 'copy',
      title: 'Copy B',
      sourceSummary: 'b.bin',
      destinationPath: 'Shared/output.bin',
    },
    async () => {
      executionOrder.push('second:start');
      return { ok: true, verified: true };
    }
  );
  assert.equal(second.ok, true);

  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(executionOrder, ['first:start']);
  assert.equal(center.getJob(second.job!.id)?.state, 'queued');

  releaseFirst();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(executionOrder, ['first:start', 'first:end', 'second:start']);
  assert.equal(center.getJob(first.job!.id)?.progressPercent, 100);
  assert.equal(center.getJob(second.job!.id)?.state, 'completed');
});

test('supports capability-gated pause/resume, conflict resolution, cancel, retry, and downloads', async () => {
  const backend = createMemoryBackend();
  const center = new FileOperationCenter({ storage: backend, maxConcurrent: 2 });

  // Pause rejected when supportsPauseResume is false
  let finishNonPausable!: () => void;
  const nonPausable = center.enqueue(
    {
      kind: 'copy',
      title: 'Non-pausable copy',
      sourceSummary: 'x.txt',
      destinationPath: 'dest/x.txt',
      supportsPauseResume: false,
    },
    async () => {
      await new Promise<void>((r) => {
        finishNonPausable = r;
      });
      return { ok: true, verified: true };
    }
  );
  await new Promise((r) => setTimeout(r, 15));
  const pauseDenied = center.pauseJob(nonPausable.job!.id);
  assert.equal(pauseDenied.ok, false);
  finishNonPausable();

  // Pausable + interactive conflict prompt job
  let resolvedDecision = '';
  let stepAfterPause = false;
  const pausable = center.enqueueDownload({
    title: 'dataset.tar.xz',
    sourceLabel: 'https://example.com/dataset.tar.xz?token=secret',
    destinationPath: 'Downloads/dataset.tar.xz',
    supportsPauseResume: true,
    conflictPolicy: 'ask',
    executor: async (ctx) => {
      ctx.updateProgress({ state: 'running', transferredBytes: 10, totalBytes: 100 });
      await new Promise((r) => setTimeout(r, 25));
      await ctx.waitIfPaused();
      stepAfterPause = true;
      resolvedDecision = await ctx.requestConflictDecision({
        itemPath: 'Downloads/dataset.tar.xz',
        sourceSize: 100,
        destinationSize: 80,
        reason: 'File already exists',
      });
      return { ok: true, verified: true, sha256: 'abc' };
    },
  });
  assert.equal(pausable.ok, true);
  assert.ok(!pausable.job!.sourceSummary.includes('secret'));
  assert.equal(center.getDownloads().length, 1);

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(center.pauseJob(pausable.job!.id).ok, true);
  assert.equal(center.getJob(pausable.job!.id)?.state, 'paused');

  await new Promise((r) => setTimeout(r, 35));
  assert.equal(stepAfterPause, false);

  assert.equal(center.resumeJob(pausable.job!.id).ok, true);
  await new Promise((r) => setTimeout(r, 35));

  const waitingConflict = center.getJob(pausable.job!.id);
  assert.equal(waitingConflict?.state, 'needs_user_action');
  assert.equal(waitingConflict?.pendingConflict?.itemPath, 'Downloads/dataset.tar.xz');

  assert.equal(center.resolveConflict(pausable.job!.id, 'keep_both').ok, true);
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(resolvedDecision, 'keep_both');
  assert.equal(center.getJob(pausable.job!.id)?.state, 'completed');

  // Cancel and retry flow
  let attempts = 0;
  const retryable = center.enqueue(
    {
      kind: 'backup',
      title: 'Backup docs',
      sourceSummary: 'Documents',
      destinationPath: 'Backups/docs',
    },
    async (ctx) => {
      attempts++;
      if (attempts === 1) {
        await new Promise((r) => setTimeout(r, 200));
        if (ctx.signal.aborted) return { ok: false, verified: false, stateOverride: 'cancelled' };
      }
      return { ok: true, verified: true };
    }
  );
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(center.cancelJob(retryable.job!.id).ok, true);
  assert.equal(center.getJob(retryable.job!.id)?.state, 'cancelled');

  assert.equal(center.retryJob(retryable.job!.id).ok, true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(center.getJob(retryable.job!.id)?.state, 'completed');
  assert.equal(attempts, 2);

  assert.ok(center.clearCompleted() >= 3);
  assert.equal(center.getJobs().length, 0);
});
