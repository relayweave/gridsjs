import { rowCount } from "../layout/geometry.js"
import { holdsFocus } from "./keyboard/focus.js"
import type { Grid, Session } from "../core/types.js"
import type { GridItem, ItemInput, Rect } from "../layout/types.js"

/**
 * Moves that need no dragging, for menus, buttons and keyboard shortcuts.
 *
 * - Within one grid, `grid.update(id, { x, y, w, h })` moves and resizes.
 * - From a palette, `grid.add(item)`; into a bin, `grid.remove(id)`.
 * - Between grids, and into a group: {@link moveTo} and {@link combine}.
 *
 * They do not look at `draggable`, which guides people rather than code. A
 * readonly grid refuses them all the same.
 */

interface Trip<T> {
  readonly arriving: Session<T>
  /** Absent when the item stays in its grid. */
  readonly leaving: Session<T> | undefined
}

/**
 * Run `land` with both ends of the journey open and leave nothing open after,
 * whatever happens. Focus follows the item: arriving elsewhere replaces the
 * element that had it.
 */
function carry<T>(
  from: Grid<T>,
  id: string,
  to: Grid<T>,
  land: (trip: Trip<T>) => GridItem<T> | undefined,
): GridItem<T> | undefined {
  const item = from.get(id)
  const home = from.begin("keyboard", id)

  if (!item || !home) return undefined
  const stays = from === to
  const arriving = stays ? home : to.begin("keyboard", item)
  const source = from.elementOf(id)
  const focused = source && holdsFocus(source)

  try {
    const landed =
      arriving && land({ arriving, leaving: stays ? undefined : home })

    if (landed && focused) to.elementOf(landed.id)?.focus()

    return landed
  } finally {
    arriving?.cancel()
    home.cancel()
  }
}

function asksForChange(item: Rect, target: Partial<Rect>): boolean {
  return (Object.keys(target) as (keyof Rect)[]).some(
    (side) => target[side] !== undefined && target[side] !== item[side],
  )
}

/**
 * Move an item to another grid, or to another place in its own. Without `at` it
 * joins the bottom of another grid, and stays where it is in its own. Returns the
 * item as it landed (its id changes if the other grid already has one like it),
 * or `undefined`, with nothing changed, when there is no room or either grid is
 * readonly or busy.
 *
 * @example
 * menu.onSelect((target) => moveTo(board, "chart", target.grid))
 */
export function moveTo<T>(
  from: Grid<T>,
  id: string,
  to: Grid<T>,
  at?: Partial<Rect>,
): GridItem<T> | undefined {
  return carry(from, id, to, ({ arriving, leaving }) => {
    const target = at ?? (leaving && { x: 0, y: rowCount(to.items) })
    const moved = !target || arriving.preview(target)

    // At home, an unchanged layout is only a success if nothing else was asked.
    if (!moved && !leaving && asksForChange(arriving.item, target)) {
      return undefined
    }

    return arriving.commit(leaving)
  })
}

/**
 * Combine an item with another one, in the same grid or another, the way
 * resting one on another does while dragging. `merge` returns what replaces
 * `targetId`, or `undefined` to refuse, as `combine` does for `drag()`; see
 * `nestItems` in `/nested`. Returns the merged item, or `undefined` with nothing
 * changed.
 *
 * @example
 * combine(board, "chart", board, "notes", nestItems)
 */
export function combine<T>(
  from: Grid<T>,
  id: string,
  to: Grid<T>,
  targetId: string,
  merge: (
    target: ItemInput<T>,
    dragged: ItemInput<T>,
  ) => ItemInput<T> | undefined,
): GridItem<T> | undefined {
  return carry(from, id, to, ({ arriving, leaving }) => {
    const target = to.get(targetId)
    // Whatever the item became while the sessions began.
    const merged = target && merge(target, (leaving ?? arriving).item)

    return merged ? arriving.merge(targetId, merged, leaving) : undefined
  })
}
