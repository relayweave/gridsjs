import { attempt } from "../core/guard.js"
import { toHandle } from "../core/handle.js"
import type {
  ContentHandle,
  ContentRenderer,
  Grid,
  GridPlugin,
} from "../core/types.js"
import type { GridItem } from "../layout/types.js"
import { viewOf } from "./view.js"

export interface LazyOptions {
  /** How far outside the viewport to start rendering. Default `"200px"`. */
  margin?: string
  /** Also destroy content that scrolls away, keeping only the shell. */
  unmount?: boolean
}

/** Set on an item's content while only its shell is there, for sizing to heed. */
export const UNLOADED = "data-rg-unloaded"

/** One item's content, as the print events see it. */
interface Slot {
  show(): void
  /** Back to following the viewport. */
  follow(): void
}

/**
 * Whether a document is being printed. Paper has no viewport, so whatever will be
 * printed must be there already. One per document, for as long as the document
 * lives, so that no grid's coming or going can leave it wrong.
 */
class Printing {
  readonly #listeners = new Set<(on: boolean) => void>()
  #on: boolean

  constructor(view: Window) {
    const query = view.matchMedia("print")

    this.#on = query.matches
    view.addEventListener("beforeprint", () => this.#set(true))
    view.addEventListener("afterprint", () => this.#set(false))
    query.addEventListener("change", (event) => this.#set(event.matches))
  }

  get on(): boolean {
    return this.#on
  }

  subscribe(listener: (on: boolean) => void): () => void {
    this.#listeners.add(listener)

    return () => void this.#listeners.delete(listener)
  }

  #set(on: boolean): void {
    if (on === this.#on) return
    this.#on = on

    for (const listener of this.#listeners) listener(on)
  }
}

const printings = new WeakMap<Document, Printing>()

function printingOf(element: Element): Printing {
  const { ownerDocument } = element
  let printing = printings.get(ownerDocument)

  if (!printing) {
    printing = new Printing(viewOf(element))
    printings.set(ownerDocument, printing)
  }

  return printing
}

/** Watches the viewport for every item of one grid, and the printer for the page. */
class Viewing {
  readonly #observer: IntersectionObserver
  readonly #printing: Printing
  readonly #views = new WeakMap<Element, (inView: boolean) => void>()
  readonly #slots = new Set<Slot>()
  readonly #unsubscribe: () => void

  constructor(grid: Grid, margin: string) {
    const { IntersectionObserver } = viewOf(grid.element)
    // Where available, the margin also reaches into scrollers inside the page,
    // which `rootMargin` alone does not.
    const init: IntersectionObserverInit & { scrollMargin?: string } = {
      rootMargin: margin,
      ...("scrollMargin" in IntersectionObserver.prototype
        ? { scrollMargin: margin }
        : {}),
    }

    this.#observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        this.#views.get(target)?.(isIntersecting)
      }
    }, init)
    this.#printing = printingOf(grid.element)
    this.#unsubscribe = this.#printing.subscribe((on) => {
      for (const slot of this.#slots) {
        if (on) slot.show()
        else slot.follow()
      }
    })
  }

  get printing(): boolean {
    return this.#printing.on
  }

  add(slot: Slot, content: Element, onView: (inView: boolean) => void): void {
    this.#slots.add(slot)
    this.#views.set(content, onView)
    this.#observer.observe(content)
  }

  remove(slot: Slot, content: Element): void {
    this.#slots.delete(slot)
    this.#views.delete(content)
    this.#observer.unobserve(content)
  }

  /** Report where `content` is now, even if it was reported before. */
  observe(content: Element): void {
    this.#observer.unobserve(content)
    this.#observer.observe(content)
  }

  unobserve(content: Element): void {
    this.#observer.unobserve(content)
  }

  destroy(): void {
    this.#observer.disconnect()
    this.#unsubscribe()
  }
}

/** One item's content: a shell until it is near enough to be worth rendering. */
class LazyContent<T> implements ContentHandle<T>, Slot {
  readonly #viewing: Viewing
  readonly #unmount: boolean
  readonly #render: ContentRenderer<T>
  readonly #content: HTMLElement
  #item: GridItem<T>
  #owner: Grid<T>
  #shown: ContentHandle<T> | undefined
  #mount: HTMLElement | undefined
  #destroyed = false

  constructor(
    viewing: Viewing,
    unmount: boolean,
    render: ContentRenderer<T>,
    item: GridItem<T>,
    content: HTMLElement,
    owner: Grid<T>,
  ) {
    this.#viewing = viewing
    this.#unmount = unmount
    this.#render = render
    this.#item = item
    this.#content = content
    this.#owner = owner
    content.setAttribute(UNLOADED, "")
    viewing.add(this, content, (inView) => this.#seen(inView))

    if (viewing.printing) this.show()
  }

  show(): void {
    if (this.#shown || this.#destroyed) return
    // Its own element, so hiding never touches nodes a framework owns.
    const mount = this.#content.ownerDocument.createElement("div")

    mount.style.display = "contents"
    this.#mount = mount
    this.#content.append(mount)
    this.#content.removeAttribute(UNLOADED)
    const shown = attempt(
      () => toHandle(this.#render(this.#item, mount, this.#owner)),
      {},
    )

    // The renderer may have removed its own item while it was drawing.
    if (this.#destroyed) attempt(() => shown.destroy?.(), undefined)
    else this.#shown = shown
  }

  follow(): void {
    if (this.#shown && !this.#unmount) this.#viewing.unobserve(this.#content)
    else this.#viewing.observe(this.#content)
  }

  update(item: GridItem<T>, grid: Grid<T>): void | false {
    this.#item = item

    // Moved to a grid we do not watch for: it stays, rather than depending on a
    // viewport observer that may go away with the one it came from.
    if (grid !== this.#owner) {
      this.#owner = grid
      this.#viewing.remove(this, this.#content)
      this.show()
    }

    return this.#shown?.update?.(item, grid)
  }

  destroy(): void {
    this.#destroyed = true
    this.#viewing.remove(this, this.#content)
    this.#shown?.destroy?.()
  }

  #seen(inView: boolean): void {
    if (inView) this.show()
    else if (this.#unmount && !this.#viewing.printing) this.#hide()

    if (this.#shown && !this.#unmount) this.#viewing.unobserve(this.#content)
  }

  #hide(): void {
    const shown = this.#shown

    if (!shown) return
    this.#content.setAttribute(UNLOADED, "")
    this.#shown = undefined
    this.#mount?.remove()
    this.#mount = undefined
    attempt(() => shown.destroy?.(), undefined)
  }
}

/** Render an item's content only once it comes near the viewport. */
export function lazy<T = unknown>(options: LazyOptions = {}): GridPlugin<T> {
  const { margin = "200px", unmount = false } = options

  return {
    name: "lazy",
    setup(grid, hooks) {
      const viewing = new Viewing(grid, margin)

      hooks.decorate(
        (next) => (item, content) =>
          new LazyContent(viewing, unmount, next, item, content, grid),
      )

      return () => viewing.destroy()
    },
  }
}
