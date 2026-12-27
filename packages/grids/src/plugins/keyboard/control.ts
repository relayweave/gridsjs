import type { Grid } from "../../core/types.js"
import type { GridItem, Rect } from "../../layout/types.js"
import { holdsFocus } from "./focus.js"
import { ARROWS, Grab } from "./grab.js"
import type { Abilities, KeyboardMessages } from "./messages.js"

export const abilities = <T>(grid: Grid<T>, item: GridItem<T>): Abilities => {
  const live = grid.options.readonly !== true

  return {
    move: live && item.draggable !== false,
    resize: live && item.resizable !== false,
  }
}

export const canAct = ({ move, resize }: Abilities): boolean => move || resize

/** The item closest to where another one was, if it can take focus. */
function nearest<T>(grid: Grid<T>, gone: Rect): GridItem<T> | undefined {
  const distance = (item: Rect): number =>
    Math.abs(item.x - gone.x) + Math.abs(item.y - gone.y)
  const candidates = grid.items.filter((item) => canAct(abilities(grid, item)))

  return candidates.toSorted((a, b) => distance(a) - distance(b))[0]
}

/** The key handling of one grid: at most one item is picked up at a time. */
export class Control<T> {
  readonly #grid: Grid<T>
  readonly #messages: KeyboardMessages<T>
  readonly #region: HTMLElement
  #grab: Grab<T> | undefined

  constructor(grid: Grid<T>, messages: KeyboardMessages<T>) {
    const document = grid.element.ownerDocument
    const region = document.createElement("div")

    // Inside the grid, so that it stays reachable inside a modal.
    region.className = "rg-announcer"
    region.setAttribute("aria-live", "assertive")
    region.setAttribute("aria-atomic", "true")
    grid.element.append(region)
    this.#grid = grid
    this.#messages = messages
    this.#region = region
  }

  destroy(): void {
    this.#region.remove()
  }

  /** The key press, if it is for an item itself. */
  press = (event: KeyboardEvent): void => {
    const grid = this.#grid
    const item = grid.itemFrom(event.target as Node)
    const surface = item && grid.elementOf(item.id)
    const { ctrlKey, altKey, metaKey, defaultPrevented } = event

    // Never a control, editor or nested item inside it, and never a shortcut
    // that the browser or page claimed.
    if (!item || event.target !== surface) return

    if (defaultPrevented || ctrlKey || altKey || metaKey) return

    if (this.#act(event, item, surface)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  /** Focus leaving a picked up item puts it back. */
  leave = (event: FocusEvent): void => {
    const held = this.#grab

    if (!held || event.target !== held.surface) return

    // Removing the item takes its focus as well: that is no decision to stop.
    if (this.#grid.get(held.session.item.id)) this.#cancel()
  }

  /** Does what the key asks. `false` leaves the key to the page. */
  #act(event: KeyboardEvent, item: GridItem<T>, surface: HTMLElement): boolean {
    if (event.key === " " || event.key === "Enter") {
      const idle = !this.#grab && !canAct(abilities(this.#grid, item))

      if (event.shiftKey || idle) return false

      // Holding the key down must not toggle.
      if (event.repeat) return true

      if (this.#grab) this.#drop(this.#grab)
      else this.#pickUp(item, surface)

      return true
    }

    if (!this.#grab) return false

    if (event.key === "Escape") this.#cancel()
    else if (Object.hasOwn(ARROWS, event.key)) this.#arrow(this.#grab, event)
    else return false

    return true
  }

  #say(text: string): void {
    // A new node each time, so that saying the same thing twice is heard twice.
    this.#region.replaceChildren(
      this.#region.ownerDocument.createTextNode(text),
    )
  }

  #pickUp(item: GridItem<T>, surface: HTMLElement): void {
    const can = abilities(this.#grid, item)
    const session = canAct(can) && this.#grid.begin("keyboard", item.id)

    if (!session) return
    const held = new Grab(this.#grid, session, surface)

    this.#grab = held
    surface.toggleAttribute("data-rg-grabbed", true)
    session.signal.addEventListener("abort", () => this.#interrupted(held))
    this.#say(this.#messages.grabbed(can, item))
  }

  #drop({ session }: Grab<T>): void {
    this.#grab = undefined
    const landed = session.commit()

    this.#say(
      landed
        ? this.#messages.dropped(landed, landed)
        : this.#messages.interrupted(session.item),
    )
  }

  #cancel(): void {
    const { session } = this.#grab!

    this.#grab = undefined
    session.cancel()
    this.#say(this.#messages.cancelled(session.item))
  }

  #arrow(held: Grab<T>, event: KeyboardEvent): void {
    const [axis, step] = ARROWS[event.key]!
    const flip = axis === "x" && this.#grid.metrics.rtl
    const direction = [axis, flip ? -step : step] as const
    const changed = event.shiftKey
      ? held.resize(direction)
      : held.move(direction)
    const { rect, item } = held.session

    this.#say(
      changed && rect
        ? this.#messages.moved(rect, item)
        : this.#messages.blocked(item),
    )
    held.surface.scrollIntoView({ block: "nearest", inline: "nearest" })
  }

  /** Ended by someone else: the item went, or the grid was frozen. */
  #interrupted(held: Grab<T>): void {
    held.surface.removeAttribute("data-rg-grabbed")

    if (this.#grab !== held) return
    this.#grab = undefined
    const { item } = held.session
    const next = !this.#grid.get(item.id) && nearest(this.#grid, item)

    const { activeElement, body } = held.surface.ownerDocument
    const lost = activeElement === null || activeElement === body

    // Where the removed item had focus, its neighbour takes it.
    if (next && (lost || holdsFocus(held.surface))) {
      this.#grid.elementOf(next.id)?.focus()
    }

    this.#say(this.#messages.interrupted(item))
  }
}
