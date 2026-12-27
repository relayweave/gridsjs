import type { GridItem, Items, Placement, Rect } from "./types.js"

export function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  )
}

export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)

  return w > 0 && h > 0 ? w * h : 0
}

export function sameRect(a: Partial<Rect>, b: Partial<Rect>): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

/** Number of rows a layout occupies. */
export function rowCount(items: readonly Rect[]): number {
  let rows = 0

  for (const item of items) rows = Math.max(rows, item.y + item.h)

  return rows
}

/** Indices sorted top-to-bottom, then start-to-end. */
export function readingOrder(items: readonly Rect[]): number[] {
  return items
    .map((_, index) => index)
    .toSorted((a, b) => {
      const p = items[a]!
      const q = items[b]!

      return p.y - q.y || p.x - q.x || a - b
    })
}

/** Copy of `item` at `rect`, or `item` itself when it is already there. */
export function withRect<T>(item: GridItem<T>, rect: Rect): GridItem<T> {
  return sameRect(item, rect)
    ? item
    : { ...item, x: rect.x, y: rect.y, w: rect.w, h: rect.h }
}

/** `items` with one entry swapped, or `items` itself when nothing changed. */
export function replaceAt<T>(
  items: Items<T>,
  index: number,
  item: GridItem<T>,
): Items<T> {
  return items[index] === item ? items : items.with(index, item)
}

/** Would the moving item land on a locked one? */
export function hitsLocked(
  items: Items,
  { index, target }: Placement,
): boolean {
  return items.some(
    (other, i) => i !== index && other.locked && overlaps(other, target),
  )
}
