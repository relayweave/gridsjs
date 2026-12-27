import type { Grid } from "../../core/types.js"
import type { GridItem } from "../../layout/types.js"
import type { Flight } from "./flight.js"
import type { Point } from "./gesture.js"
import { composedParent } from "./hit.js"

/** How long the pointer rests on an item before dropping would merge with it. */
const COMBINE_DELAY = 350

/** The item of `grid` that an element is part of, even from inside a component. */
function itemAt<T>(
  grid: Grid<T>,
  element: Element | undefined,
): GridItem<T> | undefined {
  for (let node = element ?? null; node; node = composedParent(node)) {
    const item = grid.itemFrom(node)

    if (item) return item
  }

  return undefined
}

function inMiddle(element: HTMLElement, { x, y }: Point): boolean {
  const { left, top, width, height } = element.getBoundingClientRect()

  return (
    Math.abs(x - left - width / 2) < width / 4 &&
    Math.abs(y - top - height / 2) < height / 4
  )
}

/** Watches for the pointer resting on the middle of another item. */
export function mergeHover<T>(grid: Grid<T>, flight: Flight) {
  let candidate: string | undefined
  let armed: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const mark = (id: string, on: boolean): void =>
    void grid.elementOf(id)?.toggleAttribute("data-rg-combine", on)

  const stop = (): void => {
    clearTimeout(timer)

    if (candidate !== undefined) mark(candidate, false)
    candidate = undefined
    armed = undefined
  }

  return {
    /** The id of the item that dropping now would merge with. */
    get armed() {
      return armed
    },
    stop,
    /** `true` while the layout should hold still for a possible merge. */
    track(pointer: Point): boolean {
      const under = itemAt(grid, flight.at(pointer)[0])
      const element = under && grid.elementOf(under.id)

      if (!under || !element || !inMiddle(element, pointer)) {
        stop()

        return false
      }

      if (candidate === under.id) return true
      stop()
      candidate = under.id
      timer = setTimeout(() => {
        armed = under.id
        mark(under.id, true)
      }, COMBINE_DELAY)

      return true
    },
  }
}
