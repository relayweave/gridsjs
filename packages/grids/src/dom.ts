import { newId } from "./core/id.js"
import type { ContentRenderer } from "./core/types.js"
import { GridError, MAX_ROW } from "./layout/parse.js"
import type { ItemInput } from "./layout/types.js"

/** Names of the numbers, with the least each may be. */
const NUMBERS = {
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  minW: 1,
  maxW: 1,
  minH: 1,
  maxH: 1,
} as const
const attribute = (name: string): string =>
  `data-grid-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

/** A whole number within what a grid can hold, or an error naming the culprit. */
function whole(id: string, name: string, text: string, least: number): number {
  const value = /^\s*[+-]?\d+\s*$/.test(text) ? Number(text) : Number.NaN

  if (!(value >= least && value <= MAX_ROW)) {
    throw new GridError(
      `"${id}": ${attribute(name)}="${text}" must be a whole number from ${least} to ${MAX_ROW}`,
    )
  }

  return value
}

function readItem(element: HTMLElement): ItemInput {
  const id = element.dataset["gridItem"] || element.id || newId()
  const numbers = Object.entries(NUMBERS).flatMap(([name, least]) => {
    const text = element.getAttribute(attribute(name))

    return text === null ? [] : [[name, whole(id, name, text, least)] as const]
  })

  return {
    id,
    ...Object.fromEntries(numbers),
    ...(element.hasAttribute("data-grid-locked") ? { locked: true } : {}),
  }
}

/** Every authored section, checked as a whole before anything is touched. */
function readItems(
  container: HTMLElement,
): { item: ItemInput; element: HTMLElement }[] {
  const seen = new Set<string>()

  return [
    ...container.querySelectorAll<HTMLElement>(":scope > [data-grid-item]"),
  ].map((element) => {
    const item = readItem(element)

    if (seen.has(item.id)) throw new GridError(`duplicate item id "${item.id}"`)
    seen.add(item.id)

    return { item, element }
  })
}

/**
 * Start a grid from server-rendered or hand-written markup:
 *
 * ```html
 * <div id="board">
 *   <section data-grid-item="sales" data-grid-w="4" data-grid-h="2">…</section>
 * </div>
 * ```
 *
 * ```ts
 * createGrid(board, { ...fromDOM(board), columns: 12 })
 * ```
 *
 * The authored elements are moved into the grid, not copied, so listeners and
 * state survive. Malformed attributes throw a `GridError` and leave the markup
 * as it was.
 */
export function fromDOM(container: HTMLElement): {
  items: ItemInput[]
  render: ContentRenderer
} {
  const read = readItems(container)
  const authored = new Map(read.map(({ item, element }) => [item.id, element]))

  for (const { element } of read) element.remove()

  return {
    items: read.map(({ item }) => item),
    render(item, content) {
      const element = authored.get(item.id)

      if (element) content.append(element)
    },
  }
}
