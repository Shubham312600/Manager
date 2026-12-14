import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { INTERNAL_ROOT } from './storageService';
import {
  SECURE_VAULT_DIR,
  deleteVaultItem,
  listVaultItems,
  lockFileIntoVault,
  recoverVaultItems,
  unlockVaultFile,
} from './toolsService';
import { redactSensitiveForLogs } from './security';

const VAULT_DIR = SECURE_VAULT_DIR;

test('Transactional Secure Vault preserves original file and rolls back partial ciphertext on verification or index write failure', async () => {
  const folderRel = `__vault_tx_test_${Date.now()}`;
  const folderAbs = path.join(INTERNAL_ROOT, folderRel);
  const srcRel = `${folderRel}/important_secret.txt`;
  const srcAbs = path.join(INTERNAL_ROOT, srcRel);
  await fs.mkdir(folderAbs, { recursive: true });
  await fs.writeFile(srcAbs, 'never-lose-this-data', 'utf8');

  try {
    const beforeItems = await listVaultItems();

    // 1. Simulated ciphertext verification failure with removeOriginal=true -> original MUST survive & no orphaned blob
    await assert.rejects(
      () =>
        lockFileIntoVault(srcRel, 'StrongPass123!', 'Tx Fail 1', true, {
          failOnCiphertextVerify: true,
        }),
      /Simulated ciphertext verification failure/i
    );
    assert.equal(await fs.readFile(srcAbs, 'utf8'), 'never-lose-this-data');

    // 2. Simulated index write failure with removeOriginal=true -> original MUST survive & blob rolled back
    await assert.rejects(
      () =>
        lockFileIntoVault(srcRel, 'StrongPass123!', 'Tx Fail 2', true, {
          failOnIndexWrite: true,
        }),
      /Simulated vault index persistence failure/i
    );
    assert.equal(await fs.readFile(srcAbs, 'utf8'), 'never-lose-this-data');

    const afterFailures = await listVaultItems();
    assert.equal(afterFailures.length, beforeItems.length);
  } finally {
    await fs.rm(folderAbs, { recursive: true, force: true });
  }
});

test('Secure Vault supports recovery scan for orphaned blobs, temp cleanup, and conflict-safe non-overwriting unlock', async () => {
  const folderRel = `__vault_recover_test_${Date.now()}`;
  const folderAbs = path.join(INTERNAL_ROOT, folderRel);
  const srcRel = `${folderRel}/contract.txt`;
  const srcAbs = path.join(INTERNAL_ROOT, srcRel);
  await fs.mkdir(folderAbs, { recursive: true });
  await fs.writeFile(srcAbs, 'signed-contract-payload-v1', 'utf8');

  let lockedId: string | null = null;
  const staleTmpPath = path.join(VAULT_DIR, `vault_stale_${Date.now()}.tmp`);

  try {
    // Lock file without removing original
    const record = await lockFileIntoVault(srcRel, 'VaultPass#2026', 'Contract', false);
    lockedId = record.id;
    assert.ok(record.ciphertextSha256 && record.ciphertextSha256.length === 64);
    assert.ok(record.originalSha256 && record.originalSha256.length === 64);

    // Simulate index corruption/loss by removing this record from index file while keeping the .zmenc blob on disk
    const indexPath = path.join(VAULT_DIR, 'vault-index.json');
    const existingIndex = JSON.parse(await fs.readFile(indexPath, 'utf8')) as Array<{ id: string }>;
    const stripped = existingIndex.filter((item) => item.id !== lockedId);
    await fs.writeFile(indexPath, JSON.stringify(stripped, null, 2), 'utf8');

    // Plant a stale .tmp artifact in the vault directory
    await fs.writeFile(staleTmpPath, 'partial-garbage', 'utf8');

    // Run recovery scan
    const recovery = await recoverVaultItems();
    assert.ok(recovery.recoveredCount >= 1, 'Expected orphaned .zmenc blob to be recovered into index');
    assert.ok(recovery.cleanedTempCount >= 1, 'Expected stale .tmp artifact to be cleaned up');
    assert.ok(recovery.items.some((item) => item.id === lockedId), 'Recovered index must contain the locked item');

    const tmpExists = await fs
      .stat(staleTmpPath)
      .then(() => true)
      .catch(() => false);
    assert.equal(tmpExists, false);

    // Modify existing file at destination to verify conflict policies
    await fs.writeFile(srcAbs, 'modified-existing-file', 'utf8');

    // conflictPolicy: 'fail' rejects overwriting existing file
    await assert.rejects(
      () => unlockVaultFile(lockedId!, 'VaultPass#2026', folderRel, false, 'fail'),
      /already exists/i
    );
    assert.equal(await fs.readFile(srcAbs, 'utf8'), 'modified-existing-file');

    // conflictPolicy: 'rename' restores safely without overwriting existing file
    const renamed = await unlockVaultFile(lockedId!, 'VaultPass#2026', folderRel, false, 'rename');
    assert.notEqual(renamed.restoredPath, srcRel);
    assert.equal(await fs.readFile(srcAbs, 'utf8'), 'modified-existing-file');
    assert.equal(
      await fs.readFile(path.join(INTERNAL_ROOT, renamed.restoredPath), 'utf8'),
      'signed-contract-payload-v1'
    );

    // conflictPolicy: 'overwrite' explicitly replaces destination
    const overwritten = await unlockVaultFile(lockedId!, 'VaultPass#2026', folderRel, false, 'overwrite');
    assert.equal(overwritten.restoredPath, srcRel);
    assert.equal(await fs.readFile(srcAbs, 'utf8'), 'signed-contract-payload-v1');
  } finally {
    if (lockedId) {
      await deleteVaultItem(lockedId, true).catch(() => {});
    }
    await fs.rm(staleTmpPath, { force: true }).catch(() => {});
    await fs.rm(folderAbs, { recursive: true, force: true });
  }
});

test('redactSensitiveForLogs scrubs Basic auth headers, Bearer tokens, and query tokens', () => {
  const sample =
    'Header Basic dXNlcjpzZWNyZXQ= and Bearer eyJhbGciOiJIUzI1NiJ9 https://nas.local/download?file=a.txt&token=supersecret123&auth=xyz987';
  const scrubbed = redactSensitiveForLogs(sample);
  assert.doesNotMatch(scrubbed, /dXNlcjpzZWNyZXQ/);
  assert.doesNotMatch(scrubbed, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(scrubbed, /supersecret123/);
  assert.doesNotMatch(scrubbed, /xyz987/);
  assert.match(scrubbed, /Basic \[REDACTED\]/);
  assert.match(scrubbed, /Bearer \[REDACTED\]/);
  assert.match(scrubbed, /token=\[REDACTED\]/);
});
