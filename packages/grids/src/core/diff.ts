import type { Items } from "../layout/types.js"
import type { GridChange } from "./types.js"

export type LayoutDiff<T> = Pick<GridChange<T>, "added" | "removed" | "updated">

/** What changed between two layouts. Unchanged items are the same object. */
export function diff<T>(previous: Items<T>, next: Items<T>): LayoutDiff<T> {
  if (previous === next) return { added: [], removed: [], updated: [] }
  const left = new Map(previous.map((item) => [item.id, item]))
  const added = []
  const updated = []

  for (const item of next) {
    const old = left.get(item.id)

    left.delete(item.id)

    if (!old) added.push(item)
    else if (old !== item) updated.push({ item, previous: old })
  }

  return { added, removed: [...left.values()], updated }
}
