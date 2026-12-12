import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLineDiff } from './diffEngine';

test('identical texts produce zero additions and zero removals', () => {
  const diff = computeLineDiff('line 1\nline 2\nline 3', 'line 1\nline 2\nline 3');
  assert.equal(diff.addedCount, 0);
  assert.equal(diff.removedCount, 0);
  assert.equal(diff.unchangedCount, 3);
});

test('detects line additions, removals, and modifications accurately', () => {
  const left = 'alpha\nbeta\ngamma';
  const right = 'alpha\nbeta-updated\ngamma\ndelta';
  const diff = computeLineDiff(left, right);

  assert.equal(diff.unchangedCount, 2);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.addedCount, 2);

  const removed = diff.lines.filter((l) => l.type === 'removed').map((l) => l.content);
  const added = diff.lines.filter((l) => l.type === 'added').map((l) => l.content);
  assert.deepEqual(removed, ['beta']);
  assert.deepEqual(added, ['beta-updated', 'delta']);
});
