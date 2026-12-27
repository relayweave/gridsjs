import { attempt, report } from "../core/guard.js"
import type { Grid, GridPlugin, PluginHooks } from "../core/types.js"
import { viewOf } from "./view.js"

export interface DeferOptions {
  /**
   * - `"interaction"` (default): when a pointer, finger or focus first reaches
   *   the grid. Until then the grid is a tab stop, so keyboard users can get
   *   there too.
   * - `"idle"`: once the browser has nothing better to do.
   */
  when?: "interaction" | "idle"
}

const SIGNS = ["pointerenter", "focusin", "touchstart"] as const

function onInteraction(element: HTMLElement, run: () => void): () => void {
  const listeners = new AbortController()
  // Without one, nothing in a grid of plain text could ever receive focus.
  const lend = !element.hasAttribute("tabindex")

  for (const sign of SIGNS) {
    element.addEventListener(sign, run, {
      passive: true,
      signal: listeners.signal,
    })
  }

  if (lend) element.tabIndex = 0

  return () => {
    listeners.abort()

    if (lend) element.removeAttribute("tabindex")
  }
}

function onIdle(element: HTMLElement, run: () => void): () => void {
  const view = viewOf(element)

  if (typeof view.requestIdleCallback === "function") {
    const handle = view.requestIdleCallback(run, { timeout: 2000 })

    return () => view.cancelIdleCallback(handle)
  }

  const timer = view.setTimeout(run, 200)

  return () => view.clearTimeout(timer)
}

/** Is focus on this very element, as its own document or shadow root sees it? */
function isFocused(element: HTMLElement): boolean {
  const root = element.getRootNode()

  return "activeElement" in root && root.activeElement === element
}

/** One grid waiting for the plugin, then running it. */
interface Slot<T> {
  readonly grid: Grid<T>
  readonly hooks: PluginHooks<T>
  alive: boolean
  stopWaiting?: () => void
  cleanup?: (() => void) | void
}

/** Run the plugin on a grid that was waiting for it. */
function install<T>(slot: Slot<T>, plugin: GridPlugin<T>): void {
  const { grid, hooks } = slot
  const { element } = grid
  const focused = isFocused(element)

  slot.stopWaiting?.()
  slot.stopWaiting = undefined

  // Nested grids keep out what asks to be kept out of them.
  if (!slot.alive || (grid.parent && plugin.inherit === false)) return
  const cleanup = attempt(() => plugin.setup(grid, hooks), undefined)

  // Setup may have destroyed the grid, before there was a cleanup to register.
  if (slot.alive) slot.cleanup = cleanup
  else cleanup?.()

  // The tab stop that brought us here is gone: carry on at the first item.
  if (focused && slot.alive) {
    element.querySelector<HTMLElement>(":scope > .rg-item[tabindex]")?.focus()
  }
}

/**
 * Load a plugin in its own chunk, after the grid is on screen:
 *
 * ```ts
 * defer(() => import("@relayweave/grids/drag").then((m) => m.drag()))
 * ```
 *
 * Grids sharing one `defer` share the plugin it loads, and get it together, so a
 * drag target is never missing from the others. A failed load is reported and
 * tried again at the next trigger.
 */
export function defer<T = unknown>(
  load: () => Promise<GridPlugin<T>>,
  { when = "interaction" }: DeferOptions = {},
): GridPlugin<T> {
  const waiting = new Set<Slot<T>>()
  let loaded: GridPlugin<T> | undefined
  let loading = false

  const request = (): void => {
    if (loading) return
    loading = true
    Promise.resolve()
      .then(load)
      .then(
        (plugin) => {
          loaded = plugin
          loading = false

          for (const slot of waiting) {
            waiting.delete(slot)
            install(slot, plugin)
          }
        },
        (error: unknown) => {
          loading = false
          report(error)

          // Idle will not come round again, so wait for someone to turn up.
          if (when !== "idle") return

          for (const slot of waiting) {
            slot.stopWaiting?.()
            slot.stopWaiting = onInteraction(slot.grid.element, request)
          }
        },
      )
  }

  return {
    name: "defer",
    setup(grid, hooks) {
      const slot: Slot<T> = { grid, hooks, alive: true }

      if (loaded) install(slot, loaded)
      else {
        waiting.add(slot)
        slot.stopWaiting =
          when === "idle"
            ? onIdle(grid.element, request)
            : onInteraction(grid.element, request)
      }

      return () => {
        slot.alive = false
        waiting.delete(slot)
        slot.stopWaiting?.()
        slot.cleanup?.()
      }
    },
  }
}
