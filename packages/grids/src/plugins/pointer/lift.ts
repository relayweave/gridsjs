import { slideFrom, stopSliding } from "../../core/motion.js"
import type { GridSettings } from "../../core/types.js"
import { composedParent } from "./hit.js"
import type { Point } from "./gesture.js"

/** An element held above the page by the pointer. */
export interface Lifted {
  readonly element: HTMLElement
  /** Where it was picked up, in viewport pixels. */
  readonly start: { left: number; top: number; width: number }
  /** Where it is now. */
  readonly box: { left: number; top: number }
  moveBy(offset: Point): void
  /** Put it back into normal layout. */
  release(): void
}

const STYLES = ["left", "top", "width", "height", "scale", "translate"] as const

/** The CSS `zoom` in force on an element: every ancestor's multiplies in. */
function zoomOf(element: Element): number {
  let zoom = 1

  for (let node: Element | null = element; node; node = composedParent(node)) {
    const value = getComputedStyle(node).zoom || "1"
    const factor = Number.parseFloat(value) / (value.endsWith("%") ? 100 : 1)

    if (factor > 0) zoom *= factor
  }

  return zoom
}

/**
 * Lift an element into the browser's top layer, over `source` (itself, unless it
 * stands in for something else).
 *
 * It stays where it is in the DOM, so iframes keep running and frameworks keep
 * ownership, while no `overflow`, `z-index` or `transform` on an ancestor can
 * clip or displace it.
 */
export function lift(
  element: HTMLElement,
  source: HTMLElement = element,
): Lifted {
  // What the eye sees, which includes a slide that is still running.
  const { left, top, width, height } = source.getBoundingClientRect()
  const layoutWidth = source.offsetWidth || width
  const layoutHeight = source.offsetHeight || height
  const { style } = element

  stopSliding(element)
  const zoom = zoomOf(element)
  const box = { left, top }

  element.toggleAttribute("data-rg-lifted", true)
  // The top layer keeps zoom but ignores ancestor transforms: carry their scale.
  const scale = width / (layoutWidth * zoom)

  style.left = `${left / zoom}px`
  style.top = `${top / zoom}px`
  style.width = `${layoutWidth}px`
  style.height = `${layoutHeight}px`

  if (Math.abs(scale - 1) > 0.001) style.scale = String(scale)

  const release = (): void => {
    // Dropping the attribute hides the popover too.
    if (element.popover === "manual") element.popover = null
    element.removeAttribute("data-rg-lifted")

    for (const name of STYLES) style[name] = ""
  }

  if (typeof element.showPopover === "function" && element.isConnected) {
    element.popover = "manual"

    try {
      element.showPopover()
    } catch (error) {
      release()

      throw error
    }
  }

  return {
    element,
    start: { left, top, width },
    box,
    moveBy({ x, y }) {
      box.left = left + x
      box.top = top + y
      style.translate = `${x / zoom}px ${y / zoom}px`
    },
    release,
  }
}

/** Animate an element from where it was on screen to where it now sits. */
export function settleFrom(
  element: HTMLElement,
  from: { left: number; top: number },
  animate: GridSettings["animate"],
): void {
  const { left, top, width, height } = element.getBoundingClientRect()
  // Offsets are in the element's own pixels, which zoom and transforms resize.
  const scaleX = width / element.offsetWidth || 1
  const scaleY = height / element.offsetHeight || 1

  slideFrom(
    element,
    { x: (from.left - left) / scaleX, y: (from.top - top) / scaleY },
    animate,
  )
}
