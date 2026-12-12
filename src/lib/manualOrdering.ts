import type {
  AutoSortField,
  CustomGroup,
  ManualOrderRecord,
  SortDirection,
  StorageItem,
} from '../types/fileManager';

export interface GroupedStorageItems {
  group: CustomGroup | null; // null = Ungrouped
  items: StorageItem[];
}

/**
 * Applies application-managed manual ordering without altering filesystem names
 * or relying on filesystem enumeration order for ordered entries.
 *
 * Rules (Spec §7.4):
 * - Known ordered items appear strictly by ascending `orderIndex`.
 * - Files and folders may be freely mixed.
 * - Unknown new items are appended deterministically (createdAt asc, then id asc)
 *   without disturbing the relative order of existing ordered items.
 */
export function applyManualOrder(
  items: StorageItem[],
  orderRecords: ManualOrderRecord[]
): StorageItem[] {
  const indexById = new Map<string, number>();
  const groupById = new Map<string, string | null>();

  for (const rec of orderRecords) {
    indexById.set(rec.childItemId, rec.orderIndex);
    groupById.set(rec.childItemId, rec.groupId ?? null);
  }

  const known: Array<{ item: StorageItem; orderIndex: number }> = [];
  const unknown: StorageItem[] = [];

  for (const rawItem of items) {
    const item: StorageItem = {
      ...rawItem,
      groupId: groupById.get(rawItem.id) ?? rawItem.groupId ?? null,
    };
    const idx = indexById.get(item.id);
    if (idx !== undefined) {
      known.push({ item, orderIndex: idx });
    } else {
      unknown.push(item);
    }
  }

  known.sort((a, b) => {
    if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
    return a.item.id.localeCompare(b.item.id);
  });

  // Deterministic append policy for new/unknown items
  unknown.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  });

  return [...known.map((k) => k.item), ...unknown];
}

/**
 * Moves an item from `fromIndex` to `toIndex` and returns normalized contiguous
 * `{ childItemId, orderIndex }` pairs.
 */
export function reorderItemIds(
  currentOrderedIds: string[],
  fromIndex: number,
  toIndex: number
): Array<{ childItemId: string; orderIndex: number }> {
  if (
    fromIndex < 0 ||
    fromIndex >= currentOrderedIds.length ||
    toIndex < 0 ||
    toIndex >= currentOrderedIds.length ||
    fromIndex === toIndex
  ) {
    return currentOrderedIds.map((childItemId, orderIndex) => ({
      childItemId,
      orderIndex,
    }));
  }

  const next = [...currentOrderedIds];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);

  return next.map((childItemId, orderIndex) => ({
    childItemId,
    orderIndex,
  }));
}

/**
 * Automatic sorting mode (Spec §7.2). Pure projection that never mutates saved
 * manual order records.
 */
export function applyAutoSort(
  items: StorageItem[],
  field: AutoSortField,
  direction: SortDirection,
  foldersFirst = true
): StorageItem[] {
  const dir = direction === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    if (foldersFirst && a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }

    let cmp = 0;
    switch (field) {
      case 'name':
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        break;
      case 'modifiedAt':
        cmp = a.modifiedAt - b.modifiedAt;
        break;
      case 'createdAt':
        cmp = a.createdAt - b.createdAt;
        break;
      case 'size':
        cmp = a.size - b.size;
        break;
      case 'type': {
        const extA = a.isDirectory ? '0_folder' : a.extension.toLowerCase();
        const extB = b.isDirectory ? '0_folder' : b.extension.toLowerCase();
        cmp = extA.localeCompare(extB);
        if (cmp === 0) {
          cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        }
        break;
      }
    }

    if (cmp !== 0) return cmp * dir;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Custom Grouping mode (Spec §7.2): user-defined groups in user-defined order,
 * with manual ordering preserved inside each group.
 */
export function applyCustomGroups(
  items: StorageItem[],
  groups: CustomGroup[],
  orderRecords: ManualOrderRecord[]
): GroupedStorageItems[] {
  const manuallyOrdered = applyManualOrder(items, orderRecords);
  const sortedGroups = [...groups].sort((a, b) => a.orderIndex - b.orderIndex);
  const validGroupIds = new Set(sortedGroups.map((g) => g.id));

  const buckets = new Map<string, StorageItem[]>();
  for (const g of sortedGroups) {
    buckets.set(g.id, []);
  }
  const ungrouped: StorageItem[] = [];

  for (const item of manuallyOrdered) {
    if (item.groupId && validGroupIds.has(item.groupId)) {
      buckets.get(item.groupId)!.push(item);
    } else {
      ungrouped.push(item);
    }
  }

  const result: GroupedStorageItems[] = sortedGroups.map((group) => ({
    group,
    items: buckets.get(group.id) ?? [],
  }));

  if (ungrouped.length > 0 || result.length === 0) {
    result.push({ group: null, items: ungrouped });
  }

  return result;
}

/**
 * Reconciles stale manual-order entries after external deletion without disturbing
 * the relative order of surviving items.
 */
export function reconcileManualOrderOnDelete(
  orderRecords: ManualOrderRecord[],
  survivingItemIds: Set<string>
): ManualOrderRecord[] {
  return [...orderRecords]
    .filter((r) => survivingItemIds.has(r.childItemId))
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((rec, idx) => ({
      ...rec,
      orderIndex: idx,
    }));
}

/**
 * Preserves an item's exact position when renamed.
 */
export function preservePositionOnRename(
  orderRecords: ManualOrderRecord[],
  oldItemId: string,
  newItemId: string,
  now = Date.now()
): ManualOrderRecord[] {
  return orderRecords.map((rec) =>
    rec.childItemId === oldItemId
      ? { ...rec, childItemId: newItemId, updatedAt: now }
      : rec
  );
}
