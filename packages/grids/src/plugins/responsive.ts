import { SteadyWidth } from "../core/steady.js"
import type { GridPlugin } from "../core/types.js"
import { GridError } from "../layout/parse.js"
import type { Relayout } from "../layout/types.js"
import { viewOf } from "./view.js"

export type ResponsiveOptions = (
  | {
      /** Columns by minimum width in pixels: `{ 0: 1, 640: 6, 1024: 12 }`. */
      breakpoints: Readonly<Record<number, number>>
    }
  | {
      /** Aim for columns about this wide, in pixels. */
      columnWidth: number
      /** Default 12. */
      maxColumns?: number
    }
) & {
  /** Measure the grid (default) or the browser window. */
  measure?: "grid" | "window"
  /** Overrides the grid's `relayout`. */
  relayout?: Relayout
}

function columnsFor(options: ResponsiveOptions, width: number): number {
  if ("columnWidth" in options) {
    const { columnWidth, maxColumns = 12 } = options

    return Math.min(maxColumns, Math.max(1, Math.round(width / columnWidth)))
  }

  const steps = Object.entries(options.breakpoints)
    .map(([from, columns]) => ({ from: Number(from), columns }))
    .toSorted((a, b) => a.from - b.from)
  const match = steps.findLast((step) => step.from <= width) ?? steps[0]

  return match?.columns ?? 1
}

/** Grids that already have a controller: two would undo each other for ever. */
const controlled = new WeakSet<object>()

/**
 * Change the column count with the available width. The plugin owns `columns`:
 * if something else sets it, the width puts it back, so a grid takes at most one.
 */
export function responsive<T = unknown>(
  options: ResponsiveOptions,
): GridPlugin<T> {
  const { measure = "grid", relayout } = options

  return {
    name: "responsive",
    // A nested grid follows its parent item's width, not its own breakpoints.
    inherit: false,
    setup(grid) {
      if (controlled.has(grid)) {
        throw new GridError("a grid can have only one responsive plugin")
      }

      controlled.add(grid)
      const view = viewOf(grid.element)
      // A scrollbar that comes and goes with the columns changes the width, which
      // changes the columns. Measuring the window has no such loop.
      const steady = new SteadyWidth()
      const apply = (): void => {
        const measured =
          measure === "window" ? view.innerWidth : grid.metrics.width

        // Not laid out yet (hidden tab, detached): there is nothing to match.
        if (measured === 0) return
        const width = measure === "grid" ? steady.next(measured) : measured
        const columns = columnsFor(options, width)

        if (columns !== grid.columns) grid.configure({ columns })
      }

      if (relayout) grid.configure({ relayout })
      apply()
      const stops = [grid.on("settings", apply)]

      if (measure === "grid") stops.push(grid.on("metrics", apply))
      else view.addEventListener("resize", apply)

      return () => {
        controlled.delete(grid)

        for (const stop of stops) stop()
        view.removeEventListener("resize", apply)
      }
    },
  }
}
