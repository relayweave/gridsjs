import { attempt } from "./guard.js"
import type { AnimationOptions, GridSettings } from "./types.js"

const DEFAULTS: Required<AnimationOptions> = {
  duration: 200,
  easing: "cubic-bezier(0.2, 0, 0, 1)",
}
/** Tells our animations apart from everyone else's. */
const ID = "relayweave-grids"

/**
 * Slide an element in from an offset, in pixels.
 *
 * With `stack`, each slide adds its own decaying offset, so an interrupted
 * animation continues from wherever it visually is without measuring anything.
 */
export function slideFrom(
  element: HTMLElement,
  offset: { readonly x: number; readonly y: number },
  animate: GridSettings["animate"] = true,
  { stack = false } = {},
): void {
  if (!animate || Math.hypot(offset.x, offset.y) < 1) return
  const view = element.ownerDocument.defaultView

  if (view?.matchMedia("(prefers-reduced-motion: reduce)").matches) return
  const keyframes = { translate: [`${offset.x}px ${offset.y}px`, "0px 0px"] }
  const timing: KeyframeAnimationOptions = {
    ...DEFAULTS,
    ...(typeof animate === "object" ? animate : {}),
    id: ID,
    composite: stack ? "add" : "replace",
  }

  // An easing the browser does not know must not stop anything from moving.
  attempt(() => element.animate(keyframes, timing), undefined)
}

/** Stop our own slides, leaving the element where it belongs. */
export function stopSliding(element: HTMLElement): void {
  for (const animation of element.getAnimations?.() ?? []) {
    if (animation.id === ID) animation.cancel()
  }
}
