import type { Grid, GridPlugin, Session } from "../core/types.js"
import type { GridItem, Rect } from "../layout/types.js"
import { autoScroll, scrollParents } from "./pointer/auto-scroll.js"
import { type GestureHandlers, trackGesture } from "./pointer/gesture.js"
import { keepWhile } from "./pointer/keep.js"
import { noop } from "./pointer/noop.js"
import { below, claim, isClaimed } from "./pointer/press.js"

export type ResizeHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw"

export interface ResizeOptions {
  /**
   * Which handles to add. Default `["se"]`. Pass `[]` and put
   * `data-grid-resize="se"` on your own element to use a custom one.
   *
   * Items whose height follows their content (`autoHeight`) only change width,
   * so they have no `"n"` or `"s"` handle.
   */
  handles?: readonly ResizeHandle[]
}

const DIRECTIONS = new Set(["n", "ne", "e", "se", "s", "sw", "w", "nw"])

/** Which edges follow the pointer, in writing-direction terms. */
interface Edges {
  readonly start: boolean
  readonly end: boolean
  readonly top: boolean
  readonly bottom: boolean
}

function edgesOf(handle: string, rtl: boolean, tall: boolean): Edges {
  const west = handle.endsWith("w")
  const east = handle.endsWith("e")

  return {
    start: rtl ? east : west,
    end: rtl ? west : east,
    top: tall && handle.startsWith("n"),
    bottom: tall && handle.startsWith("s"),
  }
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(value, high))

/** The item's size limits for one axis, in cells. */
function stretch(
  start: number,
  size: number,
  delta: number,
  edges: { readonly near: boolean; readonly far: boolean },
  limits: { readonly min: number; readonly max: number; readonly end: number },
): { start: number; size: number } {
  if (edges.near) {
    const end = start + size
    const next = clamp(size - delta, limits.min, Math.min(limits.max, end))

    return { start: end - next, size: next }
  }

  if (!edges.far) return { start, size }

  return {
    start,
    size: clamp(
      size + delta,
      limits.min,
      Math.min(limits.max, limits.end - start),
    ),
  }
}

/** Fractional cell rectangle for a pointer that travelled `dx`, `dy` cells. */
function resizeRect(
  item: GridItem,
  edges: Edges,
  delta: { readonly x: number; readonly y: number },
  end: { readonly columns: number; readonly rows: number },
): Rect {
  const across = stretch(
    item.x,
    item.w,
    delta.x,
    { near: edges.start, far: edges.end },
    { min: item.minW ?? 1, max: item.maxW ?? Infinity, end: end.columns },
  )
  const down = stretch(
    item.y,
    item.h,
    delta.y,
    { near: edges.top, far: edges.bottom },
    { min: item.minH ?? 1, max: item.maxH ?? Infinity, end: end.rows },
  )

  return { x: across.start, w: across.size, y: down.start, h: down.size }
}

const round = ({ x, y, w, h }: Rect): Rect => ({
  x: Math.round(x),
  y: Math.round(y),
  w: Math.round(x + w) - Math.round(x),
  h: Math.round(y + h) - Math.round(y),
})

/** Follow the pointer smoothly while the placeholder snaps to cells. */
function resizeWith<T>(
  grid: Grid<T>,
  session: Session<T>,
  element: HTMLElement,
  handle: string,
  origin: { readonly x: number; readonly y: number },
): GestureHandlers {
  // Content owns the height of an item that follows it.
  const edges = edgesOf(handle, grid.metrics.rtl, !session.item.autoHeight)
  const from = grid.locate(origin.x, origin.y)
  const scrollers = scrollParents(grid.element)
  const { style } = element
  const finish = (): void => {
    element.removeAttribute("data-rg-resizing")
    style.insetInlineStart = ""
    style.insetBlockStart = ""
    style.width = ""
    style.height = ""
  }

  element.toggleAttribute("data-rg-resizing", true)

  return {
    move(point) {
      const { columnPitch, columnGap, rowPitch, rowGap } = grid.metrics
      const at = grid.locate(point.x, point.y)
      const rect = resizeRect(
        session.item,
        edges,
        { x: at.x - from.x, y: at.y - from.y },
        { columns: grid.columns, rows: grid.options.maxRows ?? Infinity },
      )

      style.insetInlineStart = `${rect.x * columnPitch}px`
      style.insetBlockStart = `${rect.y * rowPitch}px`
      style.width = `${rect.w * columnPitch - columnGap}px`
      style.height = `${rect.h * rowPitch - rowGap}px`
      session.preview(round(rect))

      return autoScroll(point, scrollers)
    },
    drop() {
      finish()
      session.commit()
    },
    cancel() {
      finish()
      session.cancel()
    },
  }
}

interface Grip<T> {
  readonly item: GridItem<T>
  readonly element: HTMLElement
  readonly handle: string
}

/** The grip a press landed on, with its item, unless it is not ours to handle. */
function gripped<T>(grid: Grid<T>, event: PointerEvent): Grip<T> | undefined {
  if (event.button !== 0 || !event.isPrimary || isClaimed(event)) {
    return undefined
  }

  const grip = below(event, grid.element).find((node) =>
    node.hasAttribute("data-grid-resize"),
  )
  const handle = grip?.getAttribute("data-grid-resize")
  const item = grip && grid.itemFrom(grip)
  const element = item && grid.elementOf(item.id)

  if (!element || !handle || !DIRECTIONS.has(handle)) return undefined
  // A grip of a nested grid's item belongs to that grid.
  const nested = below(event, element).some((node) =>
    node.classList.contains("rg-item"),
  )

  return nested || !allowed(item, handle)
    ? undefined
    : { item, element, handle }
}

/** Start resizing, if the item still is what the press was on. */
function begin<T>(
  grid: Grid<T>,
  { item, element, handle }: Grip<T>,
  origin: { readonly x: number; readonly y: number },
  stop: () => void,
): GestureHandlers | undefined {
  const now = grid.get(item.id)

  // The press was a moment ago: the item may be gone, or replaced.
  if (grid.elementOf(item.id) !== element || !now || !allowed(now, handle)) {
    return undefined
  }

  const session = grid.begin("resize", item.id)

  if (!session) return undefined
  keepWhile(grid, session, (each) => allowed(each, handle), stop)

  return resizeWith(grid, session, element, handle, origin)
}

/** Resize items by dragging their edges and corners. */
export function resize<T = unknown>(
  options: ResizeOptions = {},
): GridPlugin<T> {
  const { handles = ["se"] } = options

  return {
    name: "resize",
    setup(grid, hooks) {
      let cancel: () => void = noop

      const press = (event: PointerEvent): void => {
        const grab = gripped(grid, event)

        if (!grab) return
        claim(event)
        cancel()
        cancel = trackGesture({
          event,
          surface: grid.element,
          threshold: 2,
          hold: 0,
          start: () =>
            begin(grid, grab, { x: event.clientX, y: event.clientY }, () =>
              cancel(),
            ),
        })
      }

      grid.element.addEventListener("pointerdown", press)
      hooks.onItem((item, element) => {
        let shown: readonly ResizeHandle[] = []
        let grips: HTMLElement[] = []
        const sync = (next: GridItem<T>): void => {
          const wanted = handlesFor(next, handles)

          if (
            wanted.length === shown.length &&
            wanted.every((handle, index) => handle === shown[index])
          ) {
            return
          }

          for (const grip of grips) grip.remove()
          shown = wanted
          grips = wanted.map((handle) => createGrip(element, handle))
        }

        sync(item)

        return {
          update: sync,
          destroy() {
            for (const grip of grips) grip.remove()
            grips = []
            shown = []
          },
        }
      })

      return () => {
        cancel()
        grid.element.removeEventListener("pointerdown", press)
      }
    },
  }
}

/** Content decides how tall an item that follows it is. */
const isVertical = (handle: string): boolean => handle === "n" || handle === "s"

/** The handles an item gets: none when fixed, no vertical ones with auto height. */
function handlesFor(
  item: GridItem,
  handles: readonly ResizeHandle[],
): readonly ResizeHandle[] {
  if (item.resizable === false) return []

  return item.autoHeight ? handles.filter((each) => !isVertical(each)) : handles
}

/** May this handle resize the item right now? */
const allowed = (item: GridItem, handle: string): boolean =>
  item.resizable !== false && !(item.autoHeight && isVertical(handle))

function createGrip(element: HTMLElement, handle: ResizeHandle): HTMLElement {
  const grip = element.ownerDocument.createElement("div")

  grip.className = "rg-handle"
  grip.dataset["gridResize"] = handle
  element.append(grip)

  return grip
}
