import { attempt, report } from "../../core/guard.js"
import { noop } from "./noop.js"

export interface Point {
  readonly x: number
  readonly y: number
}

export interface GestureHandlers {
  /** At most once per frame. Return `true` to be called again next frame. */
  move(point: Point): boolean
  drop(point: Point): void
  /** Also called after a `drop` that failed, so it has to be safe to repeat. */
  cancel(): void
}

export interface GestureOptions {
  readonly event: PointerEvent
  /** Receives pointer capture, so it must outlive the gesture. */
  readonly surface: HTMLElement
  /** Pixels a mouse must travel before the gesture starts. */
  readonly threshold: number
  /** Milliseconds a finger must rest first; earlier movement scrolls instead. */
  readonly hold: number
  readonly start: () => GestureHandlers | undefined
}

/** How long after letting go a click can still be the one this gesture made. */
const CLICK_WINDOW = 100

const swallow = (event: Event): void => {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * One press-move-release, for mouse, pen and touch alike.
 *
 * Moves are coalesced into animation frames. Escape, losing the pointer, hiding
 * the page and a button released out of sight all cancel. Whatever goes wrong,
 * `drop` or `cancel` runs exactly once, so whoever started has something to
 * clean up in. Returns a function that cancels the gesture.
 */
export function trackGesture(options: GestureOptions): () => void {
  return new Tracking(options).cancel
}

class Tracking {
  readonly #down: PointerEvent
  readonly #surface: HTMLElement
  readonly #document: Document
  readonly #options: GestureOptions
  readonly #listeners = new AbortController()
  readonly #restore: () => void
  /** Whether a finger has to rest before this becomes a drag. */
  readonly #waits: boolean
  #point: Point
  #handlers: GestureHandlers | undefined
  #frame = 0
  #holdTimer: ReturnType<typeof setTimeout> | undefined

  constructor(options: GestureOptions) {
    const { event, surface, hold } = options
    const touch = event.pointerType === "touch"

    this.#options = options
    this.#down = event
    this.#surface = surface
    this.#document = surface.ownerDocument
    this.#waits = touch && hold > 0
    this.#restore = touch ? noop : stopSelecting(this.#document)
    this.#point = { x: event.clientX, y: event.clientY }
    this.#listen()

    if (this.#waits) this.#holdTimer = setTimeout(this.#begin, hold)
  }

  get #pointerId(): number {
    return this.#down.pointerId
  }

  /** Stop, wherever the gesture is up to; whoever began it is told. */
  cancel = (): void => {
    const active = this.#handlers

    this.#handlers = undefined
    this.#finish()

    if (active) attempt(() => active.cancel(), undefined)
  }

  #finish(): void {
    const { signal } = this.#listeners

    if (signal.aborted) return
    clearTimeout(this.#holdTimer)
    cancelAnimationFrame(this.#frame)
    this.#listeners.abort()
    this.#restore()

    if (this.#surface.hasPointerCapture?.(this.#pointerId)) {
      this.#surface.releasePointerCapture(this.#pointerId)
    }
  }

  #schedule = (): void => {
    if (this.#frame === 0 && !this.#listeners.signal.aborted) {
      this.#frame = requestAnimationFrame(this.#step)
    }
  }

  #step = (): void => {
    this.#frame = 0

    if (!this.#surface.isConnected) return this.cancel()

    try {
      if (this.#handlers?.move(this.#point)) this.#schedule()
    } catch (error) {
      report(error)
      this.cancel()
    }
  }

  #begin = (): void => {
    this.#surface.setPointerCapture?.(this.#pointerId)

    try {
      this.#handlers = this.#options.start()
    } catch (error) {
      report(error)
    }

    if (!this.#handlers) return this.#finish()
    stopClick(this.#document, this.#pointerId)
    this.#schedule()
  }

  #travelled(): number {
    const { clientX, clientY } = this.#down

    return Math.hypot(this.#point.x - clientX, this.#point.y - clientY)
  }

  #onMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.#pointerId) return

    // The release happened where we could not see it.
    if ((event.buttons & 1) === 0) return this.cancel()
    this.#point = { x: event.clientX, y: event.clientY }

    if (this.#handlers) this.#schedule()
    else if (this.#waits) {
      // Moved before the hold elapsed: this is a scroll, leave it alone.
      if (this.#travelled() > 8) this.#finish()
    } else if (this.#travelled() >= this.#options.threshold) this.#begin()
  }

  #onUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.#pointerId) return
    const active = this.#handlers
    const point = { x: event.clientX, y: event.clientY }

    this.#handlers = undefined
    this.#finish()

    if (!active) return

    try {
      active.move(point)
      active.drop(point)
    } catch (error) {
      report(error)
      attempt(() => active.cancel(), undefined)
    }
  }

  #listen(): void {
    const { signal } = this.#listeners
    const document = this.#document
    const capture = { capture: true, signal }
    const own = (event: PointerEvent): boolean =>
      event.pointerId === this.#pointerId
    const active = (event: Event): void => {
      if (this.#handlers && event.cancelable) event.preventDefault()
    }

    document.addEventListener("pointermove", this.#onMove, { signal })
    document.addEventListener("pointerup", this.#onUp, capture)
    document.addEventListener(
      "pointercancel",
      (event) => own(event) && this.cancel(),
      capture,
    )
    document.addEventListener(
      "keydown",
      (event) => {
        if (!this.#handlers || event.key !== "Escape") return
        swallow(event)
        this.cancel()
      },
      capture,
    )
    document.addEventListener(
      "visibilitychange",
      () => document.hidden && this.cancel(),
      { signal },
    )
    document.defaultView?.addEventListener("blur", this.cancel, { signal })
    this.#surface.addEventListener(
      "lostpointercapture",
      (event) => {
        // Captures it let go of on the way here are not what we mean.
        if (event.target === this.#surface && own(event) && this.#handlers) {
          this.cancel()
        }
      },
      { signal },
    )
    // A page scrolling under a still pointer changes what is beneath it.
    document.addEventListener(
      "scroll",
      () => this.#handlers && this.#schedule(),
      { ...capture, passive: true },
    )
    document.addEventListener("selectstart", active, { signal })
    document.addEventListener("contextmenu", active, { signal })
    document.addEventListener("touchmove", active, { passive: false, signal })
    // Images and links would otherwise start a native drag.
    document.addEventListener("dragstart", swallow, { signal })
  }
}

/**
 * A press on text would start selecting it before the pointer has gone far
 * enough to drag, and keep doing so while it drags. Returns how to undo that.
 */
function stopSelecting(document: Document): () => void {
  const { style } = document.documentElement
  const names = ["user-select", "-webkit-user-select"]
  const before = names.map((name) => style.getPropertyValue(name))

  for (const name of names) style.setProperty(name, "none")

  return () =>
    names.forEach((name, index) => style.setProperty(name, before[index]!))
}

/**
 * Swallow the click that lets go of this gesture, however it ended, and only
 * that one: clicks made by code, or after another press, are not ours.
 */
function stopClick(document: Document, pointerId: number): void {
  const guard = new AbortController()
  const capture = { capture: true, signal: guard.signal }

  document.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerId === pointerId) {
        setTimeout(() => guard.abort(), CLICK_WINDOW)
      }
    },
    capture,
  )
  document.addEventListener(
    "pointercancel",
    (event) => event.pointerId === pointerId && guard.abort(),
    capture,
  )
  document.addEventListener("pointerdown", () => guard.abort(), capture)
  document.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return
      swallow(event)
      guard.abort()
    },
    capture,
  )
}
