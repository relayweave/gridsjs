import { separateLocked } from "./anchors.js"
import { hitsLocked, readingOrder, replaceAt, withRect } from "./geometry.js"
import { Occupancy } from "./occupancy.js"
import type { GridItem, Items, Packer, Placement } from "./types.js"

type Fill = "ordered" | "dense"

function reflow<T>(
  items: Items<T>,
  columns: number,
  sequence: readonly number[],
  fill: Fill,
): Items<T> {
  const taken = new Occupancy(
    columns,
    items.filter((item) => item.locked),
  )
  let next: GridItem<T>[] | undefined
  let cursor = { x: 0, y: 0 }

  for (const index of sequence) {
    const item = items[index]!

    if (item.locked) continue
    const spot = taken.findSpace(item.w, item.h, cursor.x, cursor.y)

    taken.fill(spot)

    if (fill === "ordered") cursor = spot
    const placed = withRect(item, spot)

    if (placed !== item) (next ??= items.slice())[index] = placed
  }

  return next ?? items
}

/** Reading order with the moving item re-inserted where it is being dropped. */
function insertionOrder<T>(
  items: Items<T>,
  { index, target, origin }: Placement,
): number[] {
  const order = readingOrder(items)
  const from = order.indexOf(index)
  const rest = order.filter((i) => i !== index)
  // What counts is the middle of the top edge, so that a wide item can reach
  // every slot of a row its own width keeps its corner out of.
  const middle = target.x + target.w / 2
  const under = rest.findIndex((i) => {
    const { x, y, w, h } = items[i]!

    return x <= middle && middle < x + w && y <= target.y && target.y < y + h
  })

  if (under >= 0) {
    // Moving forwards lands after the item underneath, backwards lands before.
    rest.splice(origin && under >= from ? under + 1 : under, 0, index)

    return rest
  }

  const next = rest.findIndex((i) => {
    const item = items[i]!

    return item.y > target.y || (item.y === target.y && item.x > middle)
  })

  rest.splice(next < 0 ? rest.length : next, 0, index)

  return rest
}

/**
 * Move items into earlier gaps, one at a time, until none is left that fits.
 * Every move is strictly earlier, so this ends, and a finished layout is stable.
 */
function fillGaps<T>(items: Items<T>, columns: number): Items<T> {
  const taken = new Occupancy(columns, items)
  let current = items

  for (let moved = true; moved;) {
    moved = false

    for (const index of readingOrder(current)) {
      const item = current[index]!

      if (item.locked) continue
      taken.clear(item)
      const spot = taken.findSpace(item.w, item.h)

      taken.fill(spot)

      if (spot.x === item.x && spot.y === item.y) continue
      current = replaceAt(current, index, withRect(item, spot))
      moved = true
    }
  }

  return current
}

function isOverlapFree(items: Items, columns: number): boolean {
  const taken = new Occupancy(columns)

  return items.every((item) => {
    const free = taken.isFree(item)

    taken.fill(item)

    return free
  })
}

function arrange<T>(
  items: Items<T>,
  columns: number,
  sequence: readonly number[],
  fill: Fill,
): Items<T> {
  const flowed = reflow(items, columns, sequence, fill)

  return fill === "dense" ? fillGaps(flowed, columns) : flowed
}

function flowPacker(fill: Fill): Packer {
  return {
    settle(items, columns) {
      const apart = separateLocked(items)

      return fill === "dense" && isOverlapFree(apart, columns)
        ? fillGaps(apart, columns)
        : arrange(apart, columns, readingOrder(apart), fill)
    },

    move(items, placement, columns) {
      const { index, target, kind } = placement
      const item = items[index]!

      if (item.locked) {
        // Stays exactly where it is put; everything else flows around it.
        return hitsLocked(items, placement)
          ? undefined
          : arrange(
              replaceAt(items, index, withRect(item, target)),
              columns,
              readingOrder(items),
              fill,
            )
      }

      if (kind === "resize") {
        const resized = withRect(item, { ...item, w: target.w, h: target.h })

        return arrange(
          replaceAt(items, index, resized),
          columns,
          readingOrder(items),
          fill,
        )
      }

      return arrange(
        replaceAt(items, index, withRect(item, target)),
        columns,
        insertionOrder(items, placement),
        fill,
      )
    },
  }
}

/** A re-orderable list that wraps: order is always preserved. */
export const flow: Packer = flowPacker("ordered")

/** Like {@link flow}, but later items may jump back to fill gaps. */
export const dense: Packer = flowPacker("dense")
