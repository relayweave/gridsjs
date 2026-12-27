import { anchorsOf, clearAnchors, separateLocked } from "./anchors.js"
import { exchange } from "./exchange.js"
import { hitsLocked, readingOrder, replaceAt, withRect } from "./geometry.js"
import { Skyline } from "./gravity.js"
import type { GridItem, Items, Packer } from "./types.js"

/**
 * Push items down just far enough to clear `pinned`, the locked items and each
 * other. Anything not in the way keeps its place.
 */
function pushDown<T>(items: Items<T>, columns: number, pinned = -1): Items<T> {
  const skyline = new Skyline(columns)
  const fixed = (index: number): boolean =>
    index === pinned || items[index]!.locked === true
  const anchors = anchorsOf(items, pinned)
  let next: GridItem<T>[] | undefined

  for (const index of readingOrder(items)) {
    if (fixed(index)) continue
    const item = items[index]!
    const lowest = Math.max(item.y, skyline.under(item))
    const y = clearAnchors(item, lowest, anchors)
    const placed = y === item.y ? item : withRect(item, { ...item, y })

    skyline.add(placed)

    if (placed !== item) (next ??= items.slice())[index] = placed
  }

  return next ?? items
}

/** No gravity: items stay where they are put and only move when collided with. */
export const free: Packer = {
  settle: (items, columns) => pushDown(separateLocked(items), columns),

  move(items, placement, columns) {
    const { index, target, kind } = placement

    if (hitsLocked(items, placement)) return undefined

    if (kind === "move") {
      const traded = exchange(items, placement)

      if (traded) return traded
    }

    const next = replaceAt(items, index, withRect(items[index]!, target))

    return pushDown(next, columns, index)
  },
}
