import { anchorsOf, clearAnchors, separateLocked } from "./anchors.js"
import { exchange } from "./exchange.js"
import {
  hitsLocked,
  overlaps,
  readingOrder,
  replaceAt,
  withRect,
} from "./geometry.js"
import type { GridItem, Items, Packer, Placement, Rect } from "./types.js"

/** The bottom edge of everything placed so far, per column. */
export class Skyline {
  readonly #bottoms: number[]

  constructor(columns: number) {
    this.#bottoms = Array.from({ length: columns }, () => 0)
  }

  under(item: Rect): number {
    let y = 0

    for (let x = item.x; x < item.x + item.w; x++) {
      y = Math.max(y, this.#bottoms[x]!)
    }

    return y
  }

  add(item: Rect): void {
    const bottom = item.y + item.h

    for (let x = item.x; x < item.x + item.w; x++) {
      this.#bottoms[x] = Math.max(this.#bottoms[x]!, bottom)
    }
  }
}

/** Drop items upwards one at a time, in `sequence` order. O(n · width). */
function stack<T>(
  items: Items<T>,
  columns: number,
  sequence: readonly number[],
): Items<T> {
  const skyline = new Skyline(columns)
  const anchors = anchorsOf(items)
  let next: GridItem<T>[] | undefined

  for (const index of sequence) {
    const item = items[index]!
    const y = item.locked
      ? item.y
      : clearAnchors(item, skyline.under(item), anchors)
    const placed = y === item.y ? item : withRect(item, { ...item, y })

    skyline.add(placed)

    if (placed !== item) (next ??= items.slice())[index] = placed
  }

  return next ?? items
}

/** Does `other` stay above the moving item, or get pushed below it? */
function staysAbove(other: Rect, { kind, target, origin }: Placement): boolean {
  if (kind === "place") return false

  if (origin && kind === "resize") return other.y + other.h <= origin.y
  const centre = other.y + other.h / 2

  if (!origin) return target.y >= centre
  const sharesColumns =
    origin.x < other.x + other.w && other.x < origin.x + origin.w

  if (sharesColumns && origin.y + origin.h <= other.y) {
    return target.y + target.h >= centre
  }

  return target.y > centre
}

/**
 * Stacking order with the moving item slotted in: neighbours it has passed come
 * first, neighbours it is pushing come after.
 */
function sequenceAround<T>(items: Items<T>, placement: Placement): number[] {
  const { index, target } = placement
  const above = new Set<number>()
  const pushed = new Set<number>()
  let row = target.y

  for (let i = 0; i < items.length; i++) {
    const other = items[i]!

    if (i === index || !overlaps(target, other)) continue

    if (staysAbove(other, placement)) {
      above.add(i)
      row = Math.max(row, other.y)
    } else pushed.add(i)
  }

  const key = (i: number): number => {
    if (i === index) return row

    return pushed.has(i) ? Math.max(row, items[i]!.y) : items[i]!.y
  }

  const tier = (i: number): number => {
    if (i === index) return 1

    return above.has(i) ? 0 : 2
  }

  return readingOrder(items).toSorted(
    (a, b) => key(a) - key(b) || tier(a) - tier(b),
  )
}

/** Items fall upwards until they rest on something. The default. */
export const gravity: Packer = {
  settle(items, columns) {
    const apart = separateLocked(items)

    return stack(apart, columns, readingOrder(apart))
  },

  move(items, placement, columns) {
    if (placement.kind === "move") {
      const traded = exchange(items, placement, { stacked: true })

      if (traded) return gravity.settle(traded, columns)
    }

    const { index, target, kind } = placement
    const item = items[index]!
    // Locked items cannot share cells, and an edge being pulled stops at one.
    const blocked = item.locked || kind === "resize"

    if (blocked && hitsLocked(items, placement)) return undefined
    const next = replaceAt(items, index, withRect(item, target))

    return stack(next, columns, sequenceAround(next, placement))
  },
}
