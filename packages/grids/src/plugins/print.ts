import type { GridPlugin } from "../core/types.js"
import { readingOrder } from "../layout/geometry.js"
import type { GridItem, Items } from "../layout/types.js"

const PAGE = "data-print-orientation-break"

const known = new WeakMap<Items, ReadonlySet<string>>()

/**
 * The items that must start a page: the ones whose paper orientation differs from
 * the item printed before them. Hidden items are not printed, so they take no
 * part; that is why this cannot be left to CSS siblings.
 */
function pageStarts(items: Items): ReadonlySet<string> {
  const cached = known.get(items)

  if (cached) return cached
  const starts = new Set<string>()
  let before: string | undefined

  for (const index of readingOrder(items)) {
    const { id, print: options } = items[index]!

    if (options?.hide) continue

    if (options?.orientation !== before) starts.add(id)
    before = options?.orientation
  }

  known.set(items, starts)

  return starts
}

/**
 * Applies each item's `print` options. Import `@relayweave/grids/print.css` as
 * well; on its own it already lays grids out for paper.
 */
export function print<T = unknown>(): GridPlugin<T> {
  return {
    name: "print",
    setup(grid, hooks) {
      const markPage = (element: HTMLElement, id: string): void => {
        element.toggleAttribute(PAGE, pageStarts(grid.items).has(id))
      }

      hooks.onItem((item, element) => {
        const apply = (next: Pick<GridItem, "print">): void => {
          const { dataset } = element
          const { print: options = {} } = next

          element.toggleAttribute("data-print-hide", options.hide === true)
          element.toggleAttribute(
            "data-print-break",
            options.breakBefore === true,
          )
          element.toggleAttribute(
            "data-print-split",
            options.breakInside === true,
          )

          if (options.orientation) {
            dataset["printOrientation"] = options.orientation
          } else delete dataset["printOrientation"]
        }

        apply(item)
        markPage(element, item.id)

        return {
          update(next) {
            apply(next)
            markPage(element, next.id)
          },
          destroy() {
            apply({})
            element.removeAttribute(PAGE)
          },
        }
      })

      // A neighbour's change can move a page start from one item to another.
      return grid.on("change", () => {
        for (const { id } of grid.items) {
          const element = grid.elementOf(id)

          if (element) markPage(element, id)
        }
      })
    },
  }
}
