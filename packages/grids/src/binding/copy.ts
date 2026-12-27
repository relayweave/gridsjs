import type { ItemInput, NestedLayout } from "../layout/types.js"

export function sameFields(a: object, b: object): boolean {
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)

  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => left[key] === right[key])
  )
}

function copyLayout<T>(
  layout: NestedLayout<T>,
  old: NestedLayout<T> | undefined,
): NestedLayout<T> {
  const copy = { ...layout, items: copyItems(layout.items, old?.items) }

  return old && sameFields(old, copy) ? old : copy
}

function copyItem<T>(
  item: ItemInput<T>,
  old: ItemInput<T> | undefined,
): ItemInput<T> {
  const copy = {
    ...item,
    ...(item.grid ? { grid: copyLayout(item.grid, old?.grid) } : {}),
  }

  return old && sameFields(old, copy) ? old : copy
}

/**
 * Plain copies of an owner's items, nested layouts included, so that the item
 * objects the grid holds and the ones the owner mutates are never the same.
 * `data` stays as the owner has it, reactive proxy or not. Anything equal to the
 * copy in `previous` is that copy, and the whole list is `previous` when nothing
 * differs, so unchanged parts keep their identity. Keep the copies you take in
 * and the ones you hand out apart: `previous` is only ever your own side's.
 */
export function copyItems<T>(
  list: readonly ItemInput<T>[],
  previous: readonly ItemInput<T>[] = [],
): readonly ItemInput<T>[] {
  const before = new Map(previous.map((item) => [item.id, item]))
  const copies = list.map((item) => copyItem(item, before.get(item.id)))
  const unchanged =
    copies.length === previous.length &&
    copies.every((copy, index) => copy === previous[index])

  return unchanged ? previous : copies
}
