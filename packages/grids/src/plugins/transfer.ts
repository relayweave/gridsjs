import { attempt, report } from "../core/guard.js"
import type { Grid } from "../core/types.js"
import type { NewItem } from "../layout/types.js"
import type { DragPlugin } from "./drag.js"
import { fly } from "./pointer/flight.js"
import { hold, pictureOf } from "./pointer/ghost.js"
import { noop } from "./pointer/noop.js"
import {
  below,
  claim,
  CONTROLS,
  isClaimed,
  onControl,
  restFor,
} from "./pointer/press.js"

export interface DragSourceOptions<T = unknown> {
  /** The item to create. Called at the start of each drag. */
  item(): NewItem<T>
  /**
   * What follows the pointer. Default: a copy of the source element, without ids
   * or form names so that it cannot disturb the original.
   */
  ghost?(item: NewItem<T>): HTMLElement
}

/**
 * Drag new items out of a palette into any grid sharing `plugin`. Fields and
 * buttons inside the palette keep working, as the plugin's `ignore` says.
 * Returns a function that detaches the source.
 */
export function dragSource<T>(
  plugin: DragPlugin<T>,
  element: HTMLElement,
  options: DragSourceOptions<T>,
): () => void {
  let cancel: () => void = noop

  const press = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary || isClaimed(event)) return
    const path = below(event, element)

    if (onControl(path, plugin.options.ignore ?? CONTROLS)) return
    let holder: HTMLElement | undefined

    // Taken here, so that an item this palette sits in does not drag as well.
    claim(event)
    cancel()
    cancel = fly<T>({
      event,
      surface: element,
      targets: plugin.targets,
      threshold: plugin.options.threshold ?? 4,
      hold: restFor(path, element, plugin.options.hold ?? 220),
      rotateKey: plugin.options.rotateKey,
      start() {
        const item = attempt(options.item, undefined)
        const picture =
          item &&
          attempt(() => options.ghost?.(item) ?? pictureOf(element), undefined)

        if (!item || !picture) return undefined
        holder = hold(element, picture)

        return { cargo: { item }, element: holder, source: element }
      },
      end: () => holder?.remove(),
    })
  }

  element.addEventListener("pointerdown", press)
  element.addEventListener("touchmove", noop, { passive: false })

  return () => {
    cancel()
    element.removeEventListener("pointerdown", press)
    element.removeEventListener("touchmove", noop)
  }
}

export interface DropZoneOptions<T = unknown> {
  accept?(item: NewItem<T>, from?: Grid<T>): boolean
  /**
   * The item has already left its grid. One straight from a palette is just what
   * its source described, so it may lack an id or size. If this throws, the error
   * is reported and an item from a grid is put back.
   */
  onDrop(item: NewItem<T>, from?: Grid<T>): void
}

/**
 * Accept items somewhere that is not a grid: a bin, a tray, another app region.
 * Carries `data-rg-over` while an acceptable item hovers.
 */
export function dropZone<T>(
  plugin: DragPlugin<T>,
  element: HTMLElement,
  options: DropZoneOptions<T>,
): () => void {
  const mark = (over: boolean): void =>
    void element.toggleAttribute("data-rg-over", over)

  plugin.targets.set(element, {
    element,
    accepts: ({ item, from }) =>
      attempt(() => options.accept?.(item, from?.grid) ?? true, false),
    enter(cargo) {
      mark(true)

      return {
        move: noop,
        leave: () => mark(false),
        drop() {
          const { item, from } = cargo

          const before = from?.grid.items

          mark(false)
          from?.session.withdraw(true)
          from?.session.commit()

          try {
            options.onDrop(item, from?.grid)
          } catch (error) {
            report(error)

            // Exactly as it was, even where there would be no room to add it.
            if (before) from?.grid.setItems(before)
          }

          return true
        },
      }
    },
  })

  return () => {
    mark(false)
    plugin.targets.delete(element)
  }
}
