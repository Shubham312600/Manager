import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAutoSort,
  applyCustomGroups,
  applyManualOrder,
  preservePositionOnRename,
  reconcileManualOrderOnDelete,
  reorderItemIds,
} from './manualOrdering';
import type { CustomGroup, ManualOrderRecord, StorageItem } from '../types/fileManager';

function makeItem(id: string, isDirectory: boolean, size = 100, createdAt = 1000): StorageItem {
  return {
    id,
    name: id.split('/').pop() || id,
    path: id,
    parentId: '',
    storageProviderId: 'local_internal',
    accountId: null,
    isDirectory,
    size,
    modifiedAt: createdAt + 50,
    createdAt,
    extension: isDirectory ? '' : (id.split('.').pop() || ''),
    mimeType: isDirectory ? 'inode/directory' : 'text/plain',
    isHidden: false,
    isReadOnly: false,
    syncState: 'local',
  };
}

function makeOrder(childItemId: string, orderIndex: number, groupId: string | null = null): ManualOrderRecord {
  return {
    id: `ord-${childItemId}`,
    storageProviderId: 'local_internal',
    accountId: null,
    parentFolderId: '',
    childItemId,
    orderIndex,
    groupId,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

test('manual ordering mixes files and folders freely and never auto-sorts', () => {
  const items = [
    makeItem('AlphaFolder', true, 0, 100),
    makeItem('notes.txt', false, 50, 200),
    makeItem('ZetaFolder', true, 0, 300),
    makeItem('budget.csv', false, 200, 400),
  ];

  // Saved manual order puts a file first, then a folder, then a file, then a folder
  const order = [
    makeOrder('notes.txt', 0),
    makeOrder('ZetaFolder', 1),
    makeOrder('budget.csv', 2),
    makeOrder('AlphaFolder', 3),
  ];

  const ordered = applyManualOrder(items, order);
  assert.deepEqual(
    ordered.map((i) => i.id),
    ['notes.txt', 'ZetaFolder', 'budget.csv', 'AlphaFolder']
  );
});

test('reorderItemIds moves first to last and last to first with contiguous indices', () => {
  const movedFirstToLast = reorderItemIds(['a', 'b', 'c', 'd'], 0, 3);
  assert.deepEqual(movedFirstToLast, [
    { childItemId: 'b', orderIndex: 0 },
    { childItemId: 'c', orderIndex: 1 },
    { childItemId: 'd', orderIndex: 2 },
    { childItemId: 'a', orderIndex: 3 },
  ]);

  const movedLastToFirst = reorderItemIds(['b', 'c', 'd', 'a'], 3, 0);
  assert.deepEqual(movedLastToFirst, [
    { childItemId: 'a', orderIndex: 0 },
    { childItemId: 'b', orderIndex: 1 },
    { childItemId: 'c', orderIndex: 2 },
    { childItemId: 'd', orderIndex: 3 },
  ]);
});

test('adding new unknown items appends deterministically without disturbing existing order', () => {
  const items = [
    makeItem('a_new.txt', false, 10, 5000),
    makeItem('second.txt', false, 10, 200),
    makeItem('first.txt', false, 10, 300),
    makeItem('b_new.txt', false, 10, 4000),
  ];
  const savedOrder = [makeOrder('first.txt', 0), makeOrder('second.txt', 1)];

  const result = applyManualOrder(items, savedOrder);
  assert.deepEqual(
    result.map((i) => i.id),
    ['first.txt', 'second.txt', 'b_new.txt', 'a_new.txt']
  );
});

test('renaming an item preserves its exact position', () => {
  const order = [makeOrder('first.txt', 0), makeOrder('middle.txt', 1), makeOrder('last.txt', 2)];
  const updated = preservePositionOnRename(order, 'middle.txt', 'aaa_renamed.txt');
  const items = [
    makeItem('last.txt', false),
    makeItem('aaa_renamed.txt', false),
    makeItem('first.txt', false),
  ];
  const result = applyManualOrder(items, updated);
  assert.deepEqual(
    result.map((i) => i.id),
    ['first.txt', 'aaa_renamed.txt', 'last.txt']
  );
});

test('external deletion reconciles stale rows without disturbing surviving relative order', () => {
  const order = [
    makeOrder('a.txt', 0),
    makeOrder('deleted.txt', 1),
    makeOrder('b.txt', 2),
    makeOrder('c.txt', 3),
  ];
  const reconciled = reconcileManualOrderOnDelete(order, new Set(['a.txt', 'b.txt', 'c.txt']));
  assert.deepEqual(
    reconciled.map((r) => ({ id: r.childItemId, idx: r.orderIndex })),
    [
      { id: 'a.txt', idx: 0 },
      { id: 'b.txt', idx: 1 },
      { id: 'c.txt', idx: 2 },
    ]
  );
});

test('switching to auto sort does not mutate manual order and returning restores manual order', () => {
  const items = [
    makeItem('zebra.txt', false, 500, 100),
    makeItem('apple.txt', false, 10, 200),
    makeItem('mango.txt', false, 200, 300),
  ];
  const savedOrder = [
    makeOrder('zebra.txt', 0),
    makeOrder('mango.txt', 1),
    makeOrder('apple.txt', 2),
  ];

  const autoSorted = applyAutoSort(items, 'name', 'asc');
  assert.deepEqual(
    autoSorted.map((i) => i.id),
    ['apple.txt', 'mango.txt', 'zebra.txt']
  );

  // Returning to manual mode restores exact saved order
  const restored = applyManualOrder(items, savedOrder);
  assert.deepEqual(
    restored.map((i) => i.id),
    ['zebra.txt', 'mango.txt', 'apple.txt']
  );
});

test('custom grouping preserves user group order and manual ordering within groups', () => {
  const groups: CustomGroup[] = [
    {
      id: 'g2',
      storageProviderId: 'local_internal',
      accountId: null,
      parentFolderId: '',
      name: 'Secondary',
      color: '#10b981',
      orderIndex: 1,
      collapsed: false,
      createdAt: 100,
      updatedAt: 100,
    },
    {
      id: 'g1',
      storageProviderId: 'local_internal',
      accountId: null,
      parentFolderId: '',
      name: 'Priority',
      color: '#3b82f6',
      orderIndex: 0,
      collapsed: false,
      createdAt: 100,
      updatedAt: 100,
    },
  ];

  const items = [
    makeItem('a.txt', false),
    makeItem('b.txt', false),
    makeItem('c.txt', false),
    makeItem('d.txt', false),
  ];
  const order = [
    makeOrder('b.txt', 0, 'g1'),
    makeOrder('a.txt', 1, 'g1'),
    makeOrder('c.txt', 2, 'g2'),
  ];

  const grouped = applyCustomGroups(items, groups, order);
  assert.equal(grouped.length, 3);
  assert.equal(grouped[0].group?.name, 'Priority');
  assert.deepEqual(
    grouped[0].items.map((i) => i.id),
    ['b.txt', 'a.txt']
  );
  assert.equal(grouped[1].group?.name, 'Secondary');
  assert.deepEqual(
    grouped[1].items.map((i) => i.id),
    ['c.txt']
  );
  assert.equal(grouped[2].group, null);
  assert.deepEqual(
    grouped[2].items.map((i) => i.id),
    ['d.txt']
  );
});
