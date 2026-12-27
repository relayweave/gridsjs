import { overlaps, readingOrder, withRect } from "./geometry.js"
import type { GridItem, Items, Rect } from "./types.js"

/**
 * Lowest row at or below `y` where `item` clears every anchor. `anchors` must be
 * sorted by row: the search only moves down, so one pass is enough.
 */
export function clearAnchors(
  item: Rect,
  y: number,
  anchors: readonly Rect[],
): number {
  let row = y

  for (const anchor of anchors) {
    if (overlaps({ x: item.x, y: row, w: item.w, h: item.h }, anchor)) {
      row = anchor.y + anchor.h
    }
  }

  return row
}

/** The rectangles that nothing may move, top to bottom. */
export function anchorsOf(items: Items, pinned = -1): readonly Rect[] {
  return items
    .filter((item, index) => item.locked || index === pinned)
    .toSorted((a, b) => a.y - b.y)
}

/**
 * Locked items hold their place against everything but each other. Fewer columns
 * can bring two of them together; the lower one then gives way, downwards.
 */
export function separateLocked<T>(items: Items<T>): Items<T> {
  const settled: Rect[] = []
  let next: GridItem<T>[] | undefined

  for (const index of readingOrder(items)) {
    const item = items[index]!

    if (!item.locked) continue
    const y = clearAnchors(item, item.y, settled)
    const placed = y === item.y ? item : withRect(item, { ...item, y })
    const after = settled.findLastIndex((rect) => rect.y <= placed.y)

    settled.splice(after + 1, 0, placed)

    if (placed !== item) (next ??= items.slice())[index] = placed
  }

  return next ?? items
}
