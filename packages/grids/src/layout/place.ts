import { Occupancy } from "./occupancy.js"
import { withRect } from "./geometry.js"
import {
  GridError,
  parseColumns,
  parseItem,
  type ParsedItem,
  sameItem,
} from "./parse.js"
import type { GridItem, ItemInput, Items } from "./types.js"

/** Give every unplaced item the first free spot, in list order. */
export function placeAll<T>(
  parsed: readonly ParsedItem<T>[],
  columns: number,
): Items<T> {
  if (parsed.every((entry) => entry.placed)) {
    return parsed.map((entry) => entry.item)
  }

  const taken = new Occupancy(
    columns,
    parsed.filter((entry) => entry.placed).map((entry) => entry.item),
  )

  return parsed.map(({ item, placed }) => {
    if (placed) return item
    const spot = taken.findSpace(item.w, item.h)

    taken.fill(spot)

    return withRect(item, spot)
  })
}

/**
 * Parse a whole list. Items matching one in `current` by id inherit its geometry
 * where the input leaves it out, and keep its identity when nothing differs.
 */
export function parseItems<T>(
  inputs: readonly ItemInput<T>[],
  columns: number,
  current: Items<T> = [],
): Items<T> {
  parseColumns(columns)
  const known = new Map(current.map((item) => [item.id, item]))
  const seen = new Set<string>()
  const parsed = inputs.map((input) => {
    const existing = known.get(input.id)
    const result = parseItem(input, columns, existing)

    if (seen.has(input.id)) {
      throw new GridError(`duplicate item id "${input.id}"`)
    }

    seen.add(input.id)

    return existing && sameItem(existing, result.item)
      ? { item: existing, placed: true }
      : result
  })

  return placeAll(parsed, columns)
}

/**
 * Reuse the previous object for every item that is equal to it, and the previous
 * array when that covers all of them in the same order.
 */
export function keepIdentity<T>(previous: Items<T>, next: Items<T>): Items<T> {
  if (next === previous) return previous
  const known = new Map(previous.map((item) => [item.id, item]))
  const kept = next.map((item): GridItem<T> => {
    const old = known.get(item.id)

    return old && sameItem(old, item) ? old : item
  })
  const same =
    previous.length === kept.length &&
    kept.every((item, index) => item === previous[index])

  return same ? previous : kept
}
