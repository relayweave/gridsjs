import type { ChangeOptions, Grid } from "../core/types.js"
import { sameRect } from "../layout/geometry.js"
import { gravity } from "../layout/gravity.js"
import { sameItem } from "../layout/parse.js"
import { parseItems } from "../layout/place.js"
import type { GridItem, ItemInput, Items, Rect } from "../layout/types.js"
import { sameFields } from "./copy.js"

export const sameInputs = (
  a: readonly object[],
  b: readonly object[],
): boolean =>
  a === b || (a.length === b.length && a.every((x, i) => sameFields(x, b[i]!)))

/** Field for field, in order. An input missing geometry is never the same. */
export function same<T>(a: readonly ItemInput<T>[], b: Items<T>): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((item, i) => sameItem(item as GridItem<T>, b[i]!)))
  )
}

/** The grid keeps exactly what the owner wrote, down to where it put things. */
export function describes<T>(
  inputs: readonly ItemInput<T>[],
  items: Items<T>,
): boolean {
  return (
    inputs.length === items.length &&
    inputs.every(
      (input, index) =>
        input.id === items[index]!.id && sameRect(input, items[index]!),
    )
  )
}

const whole = ({ x, y, w, h }: ItemInput): boolean =>
  x !== undefined && y !== undefined && w !== undefined && h !== undefined

/** Fill in geometry the owner leaves to the grid, as `known` has it. */
export function complete<T>(
  inputs: readonly ItemInput<T>[],
  known: Items<T>,
): readonly ItemInput<T>[] {
  if (inputs.every(whole)) return inputs
  const byId = new Map(known.map((item) => [item.id, item]))

  return inputs.map((input) => {
    const last = byId.get(input.id)

    if (!last || whole(input)) return input
    const { x = last.x, y = last.y, w = last.w, h = last.h } = input

    return { ...input, x, y, w, h }
  })
}

/** The owner's items, placed as `base` has them. */
export function placedAs<T>(
  inputs: readonly ItemInput<T>[],
  base: Items<T>,
): readonly ItemInput<T>[] {
  const byId = new Map(base.map((item) => [item.id, item]))

  return inputs.map((input) => {
    const there = byId.get(input.id)

    return there
      ? { ...input, x: there.x, y: there.y, w: there.w, h: there.h }
      : input
  })
}

/**
 * Write the arrangement at `columns`, whatever the grid shows, leaving what it
 * remembers for other counts alone, except for `forget`.
 */
export function arrangeAt<T>(
  grid: Grid<T>,
  inputs: readonly ItemInput<T>[],
  columns: number,
  options: ChangeOptions,
  forget?: number,
): void {
  const packing = grid.options.packing ?? gravity
  const known = grid.itemsFor(columns)
  const items = packing.settle(parseItems(inputs, columns, known), columns)

  if (same(items, known) && forget === undefined) return
  const { columns: widest, items: widestItems, layouts } = grid.save()
  const alive = new Set(items.map((item) => item.id))
  // Only rectangles of items that are still here: a removed one must not come
  // back with its old size if its id is used again.
  const rects = (entries: Iterable<[string, Rect]>): Record<string, Rect> =>
    Object.fromEntries(
      [...entries]
        .filter(([id]) => alive.has(id))
        .map(([id, { x, y, w, h }]) => [id, { x, y, w, h }]),
    )
  const remembered: [string, Record<string, Rect>][] = [
    ...Object.entries(layouts).map(
      ([count, rect]): [string, Record<string, Rect>] => [
        count,
        rects(Object.entries(rect)),
      ],
    ),
    [String(widest), rects(widestItems.map((item) => [item.id, item]))],
  ]

  grid.load(
    {
      version: 1,
      columns,
      items,
      layouts: Object.fromEntries(
        remembered.filter(([count]) => Number(count) !== forget),
      ),
    },
    options,
  )
}
