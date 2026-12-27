import type { Grid, Session } from "../../core/types.js"
import type { GridItem } from "../../layout/types.js"

/**
 * Stop a gesture as soon as its item no longer allows it, or its session has
 * ended for any reason: removal, a read-only grid, destruction.
 */
export function keepWhile<T>(
  grid: Grid<T>,
  session: Session<T>,
  allowed: (item: GridItem<T>) => boolean,
  stop: () => void,
): void {
  const unlisten = grid.on("change", () => {
    if (!allowed(session.item)) stop()
  })

  session.signal.addEventListener(
    "abort",
    () => {
      unlisten()
      stop()
    },
    { once: true },
  )
}
