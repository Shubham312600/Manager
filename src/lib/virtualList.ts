/**
 * Pure, zero-dependency windowed virtualization math for large file directories.
 * Supports both list mode (1 column) and multi-column grid mode while keeping
 * DOM node count bounded even for 10,000+ item folders.
 */

export const VIRTUALIZATION_THRESHOLD = 100;

export interface VirtualWindowInput {
  totalItems: number;
  columns: number;
  rowHeightPx: number;
  scrollTopPx: number;
  viewportHeightPx: number;
  overscanRows?: number;
}

export interface VirtualWindowRange {
  virtualized: boolean;
  totalRows: number;
  startRow: number;
  endRow: number;
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  totalHeightPx: number;
}

export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindowRange {
  const totalItems = Math.max(0, Math.floor(input.totalItems));
  const columns = Math.max(1, Math.floor(input.columns));
  const rowHeightPx = Math.max(1, Math.floor(input.rowHeightPx));
  const totalRows = Math.ceil(totalItems / columns);
  const totalHeightPx = totalRows * rowHeightPx;

  if (totalItems < VIRTUALIZATION_THRESHOLD || input.viewportHeightPx <= 0) {
    return {
      virtualized: false,
      totalRows,
      startRow: 0,
      endRow: totalRows,
      startIndex: 0,
      endIndex: totalItems,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeightPx,
    };
  }

  const overscan = Math.max(0, Math.floor(input.overscanRows ?? 4));
  const maxScroll = Math.max(0, totalHeightPx - input.viewportHeightPx);
  const clampedScrollTop = Math.max(0, Math.min(input.scrollTopPx, maxScroll));

  const firstVisibleRow = Math.floor(clampedScrollTop / rowHeightPx);
  const visibleRowCount = Math.ceil(input.viewportHeightPx / rowHeightPx);
  const startRow = Math.max(0, firstVisibleRow - overscan);
  const endRow = Math.min(totalRows, firstVisibleRow + visibleRowCount + overscan);

  const startIndex = Math.min(totalItems, startRow * columns);
  const endIndex = Math.min(totalItems, endRow * columns);
  const topSpacerPx = startRow * rowHeightPx;
  const bottomSpacerPx = Math.max(0, (totalRows - endRow) * rowHeightPx);

  return {
    virtualized: true,
    totalRows,
    startRow,
    endRow,
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    totalHeightPx,
  };
}
