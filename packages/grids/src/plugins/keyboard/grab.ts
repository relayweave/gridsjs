import { rowCount } from "../../layout/geometry.js"
import type { Grid, Session } from "../../core/types.js"
import type { GridItem, Rect } from "../../layout/types.js"

export type Axis = "x" | "y"

/** An arrow key: the axis it works along, and which way. */
export type Arrow = readonly [axis: Axis, step: number]

export const ARROWS: Readonly<Record<string, Arrow>> = {
  ArrowLeft: ["x", -1],
  ArrowRight: ["x", 1],
  ArrowUp: ["y", -1],
  ArrowDown: ["y", 1],
}

const SIZE = { x: "w", y: "h" } as const
const SIDES = ["x", "y", "w", "h"] as const

/**
 * Arrow-key control of one picked-up item. Targets accumulate like a pointer's
 * would, and a press travels until the layout visibly changes, so it always does
 * something when anything is possible.
 */
export class Grab<T> {
  readonly session: Session<T>
  readonly surface: HTMLElement
  readonly #grid: Grid<T>
  #target: Rect
  #seen: GridItem<T>

  constructor(grid: Grid<T>, session: Session<T>, surface: HTMLElement) {
    this.#grid = grid
    this.session = session
    this.surface = surface
    this.#seen = session.item
    this.#target = session.item
  }

  move([axis, step]: Arrow): boolean {
    return this.session.item.draggable !== false && this.#step(axis, step)
  }

  resize([axis, step]: Arrow): boolean {
    return this.session.item.resizable !== false && this.#step(SIZE[axis], step)
  }

  #step(edge: keyof Rect, step: number): boolean {
    const { session } = this
    const from = this.#synced()
    // Past the last occupied row nothing can change any more, however tall the
    // grid is made to look.
    const reach =
      edge === "x" || edge === "w" ? this.#grid.columns : this.#rows() + 1

    for (let travelled = 1; travelled <= reach; travelled++) {
      const change: Partial<Rect> = { [edge]: from[edge] + step * travelled }

      if (session.preview(change)) {
        this.#target = { ...from, ...change }

        return true
      }
    }

    // The session keeps every target it was given, seen or not.
    session.preview({ [edge]: from[edge] })

    return false
  }

  /** The target, with whatever someone else changed in the item since. */
  #synced(): Rect {
    const { item } = this.session
    const seen = this.#seen
    const target = { ...this.#target }

    if (item !== seen) {
      for (const side of SIDES) {
        if (item[side] !== seen[side]) target[side] = item[side]
      }

      this.#seen = item
      this.#target = target
    }

    return target
  }

  #rows(): number {
    return rowCount(this.#grid.items)
  }
}
