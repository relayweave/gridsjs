import { attempt } from "../../core/guard.js"
import type { Grid, Session } from "../../core/types.js"
import type { GridItem, ItemInput, Rect } from "../../layout/types.js"
import type { DragOptions } from "../drag.js"
import type { Cargo, DropTarget, Flight, Hover } from "./flight.js"
import type { Point } from "./gesture.js"
import { settleFrom } from "./lift.js"
import { mergeHover } from "./merge-hover.js"
import { noop } from "./noop.js"

/** Lets a grid receive items: its own while they move, and others' on entry. */
export function gridTarget<T>(
  grid: Grid<T>,
  options: DragOptions<T>,
): DropTarget<T> {
  return {
    element: grid.element,
    accepts({ item, from }) {
      if (from?.grid === grid) return true

      if (grid.options.readonly) return false

      return attempt(
        () => options.accept?.(item, grid, from?.grid) ?? true,
        false,
      )
    },
    enter(cargo, flight) {
      const home = cargo.from?.grid === grid
      const session = home
        ? cargo.from!.session
        : grid.begin("drag", cargo.item)

      return session && hoverGrid(grid, session, cargo, flight, options)
    },
    hold() {
      const { element } = grid
      const height = getComputedStyle(element).height

      // Rows that share a fixed height cannot grow, and are already frozen.
      if (grid.options.rowHeight === "fill" || !height.endsWith("px")) {
        return noop
      }

      // A grid that grows or shrinks under the pointer moves every target below
      // it, and the pointer with them.
      const before = element.style.height

      element.style.height = height

      return () => {
        element.style.height = before
      }
    },
  }
}

/** Turning swaps width and height, which only some items may do. */
function canTurn(item: GridItem, columns: number): boolean {
  const { w, h, minW = 1, maxW = Infinity, minH = 1, maxH = Infinity } = item

  return (
    item.resizable !== false &&
    h >= minW &&
    h <= Math.min(maxW, columns) &&
    w >= minH &&
    w <= maxH
  )
}

function hoverGrid<T>(
  grid: Grid<T>,
  session: Session<T>,
  cargo: Cargo<T>,
  flight: Flight,
  options: DragOptions<T>,
): Hover<T> {
  const home = cargo.from?.grid === grid
  const delay = options.pause ?? (options.combine ? 200 : 0)
  const merger = options.combine && mergeHover(grid, flight)
  let shown: Point | undefined
  let pending: { cell: Point; timer: ReturnType<typeof setTimeout> } | undefined
  // Size is only the user's to change once they have turned the item.
  let touched = flight.turned

  const shape = (): Partial<Rect> => {
    if (!touched) return {}
    const { item } = session

    return flight.turned && canTurn(item, grid.columns)
      ? { w: item.h, h: item.w }
      : { w: item.w, h: item.h }
  }

  const show = (cell: Point | undefined): void => {
    shown = cell
    session.preview({ ...cell, ...shape() })
  }

  const unschedule = (): void => {
    if (pending) clearTimeout(pending.timer)
    pending = undefined
  }

  const stop = (): void => {
    unschedule()
    merger?.stop()
  }

  /** The item as the user is now carrying it, edits and all. */
  const dragged = (): ItemInput<T> => ({
    ...(cargo.from ? {} : session.item),
    ...cargo.item,
    id: session.item.id,
  })

  const merge = (id: string, from: Session<T> | undefined) => {
    const target = grid.get(id)
    const merged =
      target && attempt(() => options.combine!(target, dragged()), undefined)

    return merged && session.merge(target.id, merged, from)
  }

  // Coming back to a grid it was lifted from must show the item at once.
  if (home) show(undefined)

  return {
    signal: session.signal,
    move(box, pointer) {
      if (merger?.track(pointer)) return unschedule()
      const at = grid.locate(grid.metrics.rtl ? box.right : box.left, box.top)
      const next = { x: Math.round(at.x), y: Math.round(at.y) }
      const last = pending?.cell ?? shown

      // A new foreign item has to appear before anything can pause it.
      if (delay === 0 || !session.rect) {
        unschedule()
        show(next)
      } else if (last?.x !== next.x || last.y !== next.y) {
        unschedule()
        pending = {
          cell: next,
          timer: setTimeout(() => {
            pending = undefined
            show(next)
          }, delay),
        }
      }
    },
    rotate() {
      const cell = pending?.cell ?? shown

      touched = true
      unschedule()
      show(cell)
    },
    // The layout stays as it is while the pointer is inside a nested target,
    // which could otherwise be moved away from under it; only the placeholder,
    // which would point at the wrong place, is hidden.
    pause() {
      stop()
      grid.element.toggleAttribute("data-rg-held", true)
    },
    resume: () => grid.element.removeAttribute("data-rg-held"),
    leave(next) {
      stop()
      grid.element.removeAttribute("data-rg-held")

      if (!home) session.cancel()
      else if (next) session.withdraw(true)
    },
    drop(box) {
      const armed = merger?.armed
      const cell = pending?.cell
      const from = home ? undefined : cargo.from?.session

      stop()

      if (cell) show(cell)
      const landed =
        (armed === undefined ? undefined : merge(armed, from)) ??
        session.commit(from)
      const element = landed && grid.elementOf(landed.id)

      if (element) settleFrom(element, box, grid.options.animate)

      return landed !== undefined
    },
  }
}
