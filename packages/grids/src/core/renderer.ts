import { readingOrder } from "../layout/geometry.js"
import { sameTraits } from "../layout/parse.js"
import type { GridItem, Items, Rect } from "../layout/types.js"
import type { LayoutDiff } from "./diff.js"
import { attempt } from "./guard.js"
import { toHandle } from "./handle.js"
import { slideFrom } from "./motion.js"
import { moveNode } from "./move-node.js"
import type {
  ContentHandle,
  ContentRenderer,
  Grid,
  GridMetrics,
  PluginHooks,
} from "./types.js"

type Attach<T> = Parameters<PluginHooks<T>["onItem"]>[0]
type Decorator<T> = Parameters<PluginHooks<T>["decorate"]>[0]

/** Everything on screen for one item. */
export interface ItemRecord<T> {
  /** What its cell shows. */
  item: GridItem<T>
  /** What its content was last told. Lags behind `item` during previews. */
  rendered: GridItem<T>
  readonly element: HTMLElement
  content: HTMLElement
  handle: ContentHandle<T>
  attachments: ContentHandle<T>[]
}

export interface SyncOptions {
  /** Cell geometry before and after this change, for animating between them. */
  readonly from: GridMetrics
  readonly to: GridMetrics
  /** Leave this item's cell alone: the user is holding it. */
  readonly held?: string | undefined
  /** Update this item without animating: its plugin does that. */
  readonly still?: string | undefined
  /** Only move cells; content hears about it once the layout is committed. */
  readonly preview?: boolean
}

const CELL = ["x", "y", "w", "h"] as const

/** Setting a property to its current value still restyles, so skip those. */
function writeCell(element: HTMLElement, rect: Rect, previous?: Rect): void {
  for (const name of CELL) {
    if (previous?.[name] !== rect[name]) {
      element.style.setProperty(`--rg-${name}`, String(rect[name]))
    }
  }
}

/**
 * Projects a layout onto DOM. Touches only the items whose identity changed, and
 * never reads layout: movement is animated from cell deltas.
 *
 * Renderers and plugins are other people's code. One that throws is reported and
 * leaves its own item incomplete, never the grid.
 */
export class Renderer<T> {
  readonly #grid: Grid<T>
  readonly #records = new Map<string, ItemRecord<T>>()
  readonly #attach: Attach<T>[] = []
  readonly #base: ContentRenderer<T>
  /** Plugins that wrap content, by name. */
  readonly #wrappers = new Set<string>()
  #render: ContentRenderer<T>
  #destroyed = false
  #placeholder: HTMLElement | undefined

  constructor(grid: Grid<T>, render: ContentRenderer<T> | undefined) {
    this.#grid = grid
    this.#base = render ?? (() => {})
    this.#render = this.#base
  }

  /**
   * Can content rendered there live here? It takes the same renderer, and whatever
   * our own plugins wrap content in.
   */
  accepts(other: Renderer<T>): boolean {
    return (
      this.#base === other.#base &&
      [...this.#wrappers].every((name) => other.#wrappers.has(name))
    )
  }

  get(id: string): ItemRecord<T> | undefined {
    return this.#records.get(id)
  }

  /** Bring the DOM in line with `items`. */
  sync(items: Items<T>, options: SyncOptions): void {
    const { held, still, preview = false } = options
    const stale = new Set(this.#records.keys())

    for (const item of items) {
      if (this.#destroyed) return
      stale.delete(item.id)
      const record = this.#records.get(item.id)

      if (!record) {
        this.#mount(item)
        continue
      }

      if (record.item !== item && item.id !== held) {
        this.#move(record, item, item.id === still ? undefined : options)
      }

      if (record.rendered === item) continue

      if (!preview || !sameTraits(record.rendered, item)) {
        this.#refresh(record, item)
      }
    }

    for (const id of stale) if (id !== held) this.#unmount(id)

    if (!preview) this.#order(items)
  }

  /**
   * These changes were taken back after content may have reacted to them, so tell
   * it about the real state even though that looks unchanged.
   */
  doubt({ updated, removed }: LayoutDiff<T>): void {
    const before = [...updated.map(({ previous }) => previous), ...removed]

    for (const item of before) {
      const record = this.#records.get(item.id)

      if (record?.rendered === item) record.rendered = { ...item }
    }
  }

  onItem(attach: Attach<T>): void {
    this.#attach.push(attach)

    for (const record of this.#records.values()) {
      record.attachments.push(
        toHandle(attempt(() => attach(record.item, record.element), undefined)),
      )
    }
  }

  decorate(wrap: Decorator<T>, plugin: string): void {
    this.#wrappers.add(plugin)
    this.#render = wrap(this.#render)

    for (const record of this.#records.values()) this.#rerender(record)
  }

  /** Show where the held item will land. */
  showPlaceholder(rect: Rect | undefined): void {
    if (!rect) {
      this.#placeholder?.remove()
      this.#placeholder = undefined

      return
    }

    if (!this.#placeholder) {
      this.#placeholder = this.#element("rg-placeholder")
      this.#placeholder.ariaHidden = "true"
      this.#grid.element.append(this.#placeholder)
    }

    writeCell(this.#placeholder, rect)
  }

  /** Stop keeping an element, without running anyone's code yet. */
  detach(id: string): ItemRecord<T> | undefined {
    const record = this.#records.get(id)

    this.#records.delete(id)

    return record
  }

  /** Tell the plugins on an element that it is no longer ours. */
  letGo(record: ItemRecord<T>): void {
    for (const attachment of record.attachments.splice(0)) {
      attempt(() => attachment.destroy?.(), undefined)
    }
  }

  /** Take over an element another renderer let go of. */
  adopt(record: ItemRecord<T>, item: GridItem<T>): void {
    const { element } = record

    this.#records.set(item.id, record)
    record.item = item
    element.dataset["gridId"] = item.id
    writeCell(element, item)
    moveNode(this.#grid.element, element, null, { required: true })
    record.attachments = this.#attachAll(item, element)
    this.#refresh(record, item)
  }

  destroy(): void {
    this.#destroyed = true

    for (const id of this.#records.keys()) this.#unmount(id)
    this.showPlaceholder(undefined)
  }

  #element(className: string): HTMLElement {
    const element = this.#grid.element.ownerDocument.createElement("div")

    element.className = className

    return element
  }

  #attachAll(item: GridItem<T>, element: HTMLElement): ContentHandle<T>[] {
    return this.#attach.map((attach) =>
      toHandle(attempt(() => attach(item, element), undefined)),
    )
  }

  #renderInto(item: GridItem<T>, content: HTMLElement): ContentHandle<T> {
    return toHandle(
      attempt(() => this.#render(item, content, this.#grid), undefined),
    )
  }

  #mount(item: GridItem<T>): void {
    const element = this.#element("rg-item")
    const content = this.#element("rg-content")

    element.dataset["gridId"] = item.id
    element.append(content)
    writeCell(element, item)
    const record: ItemRecord<T> = {
      item,
      rendered: item,
      element,
      content,
      handle: {},
      attachments: [],
    }

    this.#records.set(item.id, record)
    this.#grid.element.append(element)
    record.handle = this.#renderInto(item, content)

    // Rendering destroyed the grid, and with it everything known until then.
    if (this.#destroyed) discard(record)
    else record.attachments = this.#attachAll(item, element)
  }

  #move(
    record: ItemRecord<T>,
    item: GridItem<T>,
    glide: Pick<SyncOptions, "from" | "to"> | undefined,
  ): void {
    const { item: previous, element } = record

    record.item = item
    writeCell(element, item, previous)

    if (!glide) return
    const { from, to } = glide
    const inline = previous.x * from.columnPitch - item.x * to.columnPitch
    const offset = {
      x: to.rtl ? -inline : inline,
      y: previous.y * from.rowPitch - item.y * to.rowPitch,
    }

    slideFrom(element, offset, this.#grid.options.animate, { stack: true })
  }

  /** Tell plugins and content about the item's new state. */
  #refresh(record: ItemRecord<T>, item: GridItem<T>): void {
    record.rendered = item

    for (const attachment of record.attachments) {
      attempt(() => attachment.update?.(item, this.#grid), undefined)
    }

    const kept = attempt(
      () => record.handle.update?.(item, this.#grid),
      undefined,
    )

    if (kept === false) this.#rerender(record)
  }

  /** The item's own element stays, so focus and attachments do too. */
  #rerender(record: ItemRecord<T>): void {
    const { rendered: item, content, handle } = record

    if (handle.destroy) attempt(() => handle.destroy?.(), undefined)
    // A fresh element, because a framework may still be unmounting the old one.
    record.content = this.#element("rg-content")
    content.replaceWith(record.content)
    record.handle = this.#renderInto(item, record.content)
  }

  #unmount(id: string): void {
    const record = this.detach(id)

    if (!record) return
    this.letGo(record)
    discard(record)
  }

  /**
   * Keep document order in step with the layout, so that Tab and screen readers
   * follow what people see. Everything is arranged around the item holding focus,
   * which would lose it by being moved.
   */
  #order(items: Items<T>): void {
    const container = this.#grid.element
    const wanted = readingOrder(items)
      .map((index) => this.#records.get(items[index]!.id)?.element)
      .filter((element) => element !== undefined)
    const { activeElement } = container.ownerDocument
    const focused = wanted.findIndex((each) => each.contains(activeElement))
    const pivot = Math.max(0, focused)
    let next = wanted[pivot]
    let previous = next

    for (const element of wanted.slice(0, pivot).toReversed()) {
      if (sibling(next!, "previous") !== element) {
        moveNode(container, element, next!)
      }

      next = element
    }

    for (const element of wanted.slice(pivot + 1)) {
      const following = sibling(previous!, "next")

      if (following !== element) moveNode(container, element, following)
      previous = element
    }
  }
}

/** The nearest item before or after another one, skipping our own helpers. */
function sibling(element: Element, side: "previous" | "next"): Element | null {
  let node: Element | null = element

  do node = node[`${side}ElementSibling`]
  while (node && !node.classList.contains("rg-item"))

  return node
}

/** Destroy an element nobody keeps any more, and whatever it rendered. */
export function discard<T>(record: ItemRecord<T>): void {
  record.element.remove()
  attempt(() => record.handle.destroy?.(), undefined)
}
