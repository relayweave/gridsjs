import { overlapArea, overlaps, withRect } from "./geometry.js"
import type { GridItem, Items, Placement, Rect } from "./types.js"

/** The neighbour the target covers most, ignoring locked items. */
function mostCovered<T>(items: Items<T>, { index, target }: Placement): number {
  let best = -1
  let bestArea = 0

  for (let i = 0; i < items.length; i++) {
    if (i === index || items[i]!.locked) continue
    const area = overlapArea(target, items[i]!)

    if (area > bestArea) {
      best = i
      bestArea = area
    }
  }

  return best
}

type Trade = "past" | "short" | "none"

/** Two items sharing a row band and touching: has the leading edge passed centre? */
function rowTrade(origin: Rect, target: Rect, other: Rect): Trade {
  if (origin.y !== other.y || origin.h !== other.h) return "none"

  if (Math.abs(target.y - origin.y) * 2 > origin.h) return "none"
  const centre = other.x + other.w / 2

  if (origin.x + origin.w === other.x) {
    return target.x + target.w >= centre ? "past" : "short"
  }

  if (other.x + other.w === origin.x) {
    return target.x <= centre ? "past" : "short"
  }

  return "none"
}

function swapPair<T>(
  items: Items<T>,
  index: number,
  moved: Rect,
  otherIndex: number,
  other: Rect,
): Items<T> {
  const next: GridItem<T>[] = items.slice()

  next[index] = withRect(next[index]!, moved)
  next[otherIndex] = withRect(next[otherIndex]!, other)

  return next
}

/**
 * Trade places with a neighbour instead of pushing it away.
 *
 * Returns `undefined` when no trade applies, and `items` untouched while a
 * same-row neighbour is being approached but not yet passed, which keeps it from
 * jumping down a row and back. `stacked` layouts never swap within a column.
 */
export function exchange<T>(
  items: Items<T>,
  placement: Placement,
  { stacked = false }: { readonly stacked?: boolean } = {},
): Items<T> | undefined {
  const { index, target, origin } = placement

  if (!origin || origin.w !== target.w || origin.h !== target.h) {
    return undefined
  }

  const otherIndex = mostCovered(items, placement)

  if (otherIndex < 0) return undefined
  const other = items[otherIndex]!
  const trade = rowTrade(origin, target, other)

  if (trade === "short") return items

  if (trade === "past") {
    const forward = other.x > origin.x
    const start = Math.min(origin.x, other.x)

    return swapPair(
      items,
      index,
      { ...origin, x: forward ? start + other.w : start },
      otherIndex,
      { ...other, x: forward ? start : start + origin.w },
    )
  }

  // In a stacked column, passing several items means inserting below them.
  if (
    stacked &&
    origin.x < other.x + other.w &&
    other.x < origin.x + origin.w
  ) {
    return undefined
  }

  const sameSize = origin.w === other.w && origin.h === other.h

  if (!sameSize || overlaps(origin, other)) return undefined
  const covered = overlapArea(target, other)
  const size = other.w * other.h

  if (covered * 2 >= size) {
    return swapPair(items, index, other, otherIndex, origin)
  }

  // Between slots of a packed layout, settle for the nearest one. Pushing here
  // would shift whole columns while the pointer merely passes through.
  if (!stacked || covered * 4 < size) return undefined

  return overlapArea(target, origin) >= covered
    ? items
    : swapPair(items, index, other, otherIndex, origin)
}
