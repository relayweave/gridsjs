import type { GridItem, ItemInput } from "../layout/types.js"
import type { Size } from "./column-memory.js"
import { columnsOf, relayoutOf, type State } from "./state.js"

export interface Newcomers<T> {
  /** The inputs, with new items at the size they get on this screen. */
  readonly inputs: readonly ItemInput<T>[]
  /** The size each new item asked for. */
  readonly sizes: ReadonlyMap<string, Size>
}

const isPlaced = ({ x, y }: ItemInput): boolean =>
  x !== undefined && y !== undefined

/**
 * Sizes are written for the widest layout. On a screen that shows a narrower one
 * derived from it, a new item gets the size that would be derived for it too, or
 * it would change size the next time that happens.
 */
export function newcomers<T>(
  { items, options, memory }: State<T>,
  inputs: readonly ItemInput<T>[],
): Newcomers<T> {
  const known = new Set(items.map((item) => item.id))
  const added = inputs.filter(({ id }) => !known.has(id))
  const sizes = new Map(added.map(({ id, w = 1, h = 1 }) => [id, { w, h }]))
  const columns = columnsOf(options)
  const literal =
    !memory.derived || memory.widest(0) <= columns || added.some(isPlaced)

  if (added.length === 0 || literal) return { inputs, sizes }
  const fresh = added.map((input): GridItem<T> => {
    const { w = 1, h = 1 } = input

    return { ...input, x: 0, y: 0, w, h }
  })
  const here = memory
    .with(fresh.map((item) => ({ item, size: item })))
    .project([...items, ...fresh], {
      from: columns,
      to: columns,
      relayout: relayoutOf(options),
    })
  const derived = new Map(here.map(({ id, w, h }) => [id, { w, h }]))

  return {
    inputs: inputs.map((input) =>
      sizes.has(input.id) ? { ...input, ...derived.get(input.id) } : input,
    ),
    sizes,
  }
}
