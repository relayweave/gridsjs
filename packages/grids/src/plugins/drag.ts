import type { Grid, GridPlugin } from "../core/types.js"
import type { GridItem, ItemInput, NewItem } from "../layout/types.js"
import { fly, type Targets } from "./pointer/flight.js"
import { gridTarget } from "./pointer/grid-target.js"
import { keepWhile } from "./pointer/keep.js"
import { settleFrom } from "./pointer/lift.js"
import { noop } from "./pointer/noop.js"
import {
  below,
  claim,
  CONTROLS,
  isClaimed,
  onControl,
  restFor,
} from "./pointer/press.js"

export interface DragOptions<T = unknown> {
  /** Selector for the part of an item that starts a drag. Default: all of it. */
  handle?: string
  /**
   * Selector for controls that never start a drag. Default: fields, buttons,
   * sliders, media controls and editable text. Links, labels and summaries can
   * start one, since a click that did not drag still reaches them.
   */
  ignore?: string
  /** Pixels before a mouse press becomes a drag. Default 4. */
  threshold?: number
  /** Milliseconds a finger rests before dragging, so swipes scroll. Default 220. */
  hold?: number
  /** Only make room once the pointer has rested this long, in milliseconds. */
  pause?: number
  /**
   * Let go over no grid and no drop zone: go back (default), or be removed. An
   * item pulled down from its own grid is only outside once it is entirely below
   * it, so that rows can be added at the end. One that a grid refuses is never
   * outside: it always goes back.
   */
  outside?: "return" | "remove"
  /** Key that swaps width and height mid-drag, e.g. `"r"`. */
  rotateKey?: string
  /** May this item enter this grid? `from` is absent for palette items. */
  accept?(item: NewItem<T>, to: Grid<T>, from?: Grid<T>): boolean
  /**
   * Resting on the middle of another item merges the two. Return what replaces
   * the target, or `undefined` to refuse. See `nestItems` in `/nested`.
   */
  combine?(
    target: ItemInput<T>,
    dragged: ItemInput<T>,
  ): ItemInput<T> | undefined
}

/**
 * Grids given the same drag plugin instance exchange items. Give each grid its
 * own `drag()` to keep them separate.
 */
export interface DragPlugin<T = unknown> extends GridPlugin<T> {
  readonly options: Readonly<DragOptions<T>>
  /** Everything items can currently be dropped on. */
  readonly targets: Targets<T>
}

/** Move items with mouse, pen or touch. */
export function drag<T = unknown>(options: DragOptions<T> = {}): DragPlugin<T> {
  const targets: Targets<T> = new Map()

  return {
    name: "drag",
    options,
    targets,
    setup(grid, hooks) {
      const { element } = grid
      const target = gridTarget(grid, options)
      let cancel: () => void = noop

      const press = (event: PointerEvent): void => {
        const grab = grabbed(grid, event, options)

        if (!grab) return
        const { item, path } = grab
        const surface = grid.elementOf(item.id)!

        claim(event)
        cancel()
        cancel = fly<T>({
          event,
          surface: element,
          targets,
          threshold: options.threshold ?? 4,
          hold: restFor(path, surface, options.hold ?? 220),
          rotateKey: options.rotateKey,
          start() {
            // The press was a while ago: the item may be gone, or replaced.
            const current = grid.get(item.id)
            const same = grid.elementOf(item.id) === surface

            if (!same || !surface.isConnected) return undefined

            if (current?.draggable === false) return undefined
            const session = grid.begin("drag", item.id)

            if (!session) return undefined
            keepWhile(
              grid,
              session,
              (now) => now.draggable !== false,
              () => cancel(),
            )

            return {
              cargo: {
                get item() {
                  return session.item
                },
                from: { grid, session },
              },
              element: surface,
            }
          },
          where({ from }, at, dropping) {
            const { session } = from!
            const removing = at === "outside" && options.outside === "remove"

            if (!dropping) surface.toggleAttribute("data-rg-leaving", removing)

            if (removing) {
              session.withdraw(true)

              if (dropping) session.commit()
            } else if (dropping) session.cancel()
            else if (at !== "inside") {
              const { x, y, w, h } = session.item

              session.preview({ x, y, w, h })
            }
          },
          end(box, accepted) {
            surface.removeAttribute("data-rg-leaving")
            const back = accepted ? undefined : grid.elementOf(item.id)

            if (back) settleFrom(back, box, grid.options.animate)
          },
        })
      }

      targets.set(element, target)
      element.toggleAttribute("data-draggable", !options.handle)
      element.addEventListener("pointerdown", press)
      // iOS only lets a touch be claimed later if this exists beforehand.
      element.addEventListener("touchmove", noop, { passive: false })
      hooks.onItem((item, itemElement) => {
        const mark = (fixed: boolean): void =>
          void itemElement.toggleAttribute("data-fixed", fixed)

        mark(item.draggable === false)

        return {
          update: (next) => mark(next.draggable === false),
          destroy: () => mark(false),
        }
      })

      return () => {
        cancel()
        targets.delete(element)
        element.removeAttribute("data-draggable")
        element.removeEventListener("pointerdown", press)
        element.removeEventListener("touchmove", noop)
      }
    },
  }
}

/** The item a press should drag, and what it went through to get there. */
function grabbed<T>(
  grid: Grid<T>,
  event: PointerEvent,
  { handle, ignore = CONTROLS }: DragOptions<T>,
): { item: GridItem<T>; path: Element[] } | undefined {
  if (
    event.button !== 0 ||
    !event.isPrimary ||
    grid.options.readonly ||
    isClaimed(event)
  ) {
    return undefined
  }

  const item = grid.itemFrom(event.target as Node)

  if (!item || item.draggable === false) return undefined
  const path = below(event, grid.elementOf(item.id)!)
  // An item of a nested grid belongs to that grid, a grip to `resize`.
  const foreign = path.some(
    (node) =>
      node.classList.contains("rg-item") ||
      node.hasAttribute("data-grid-resize"),
  )

  if (foreign || onControl(path, ignore)) return undefined

  return !handle || path.some((node) => node.matches(handle))
    ? { item, path }
    : undefined
}
