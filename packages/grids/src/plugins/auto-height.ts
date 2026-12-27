import type { Grid, GridPlugin } from "../core/types.js"
import type { GridItem } from "../layout/types.js"
import { UNLOADED } from "./lazy.js"
import { viewOf } from "./view.js"

/** Layout works in 1/64 of a pixel, so that is the noise to ignore. */
const TOLERANCE = 1 / 32

const contentOf = (element: HTMLElement): HTMLElement | undefined =>
  element.querySelector<HTMLElement>(":scope > .rg-content") ?? undefined

/**
 * What takes up room in `parent`: its children, looking through wrappers that
 * have no box of their own, such as the one `lazy` renders into.
 */
function boxesOf(view: Window, parent: Element): Element[] {
  return [...parent.children].flatMap((child) =>
    view.getComputedStyle(child).display === "contents"
      ? boxesOf(view, child)
      : [child],
  )
}

/** What the plugin knows about one of its items. */
interface Tracked {
  readonly element: HTMLElement
  readonly stop: () => void
}

interface Measurable {
  readonly id: string
  readonly entry: Tracked
  readonly content: HTMLElement
}

/**
 * Natural height of content that is normally stretched to its cell. Fractions
 * count: whole pixels would round a row up or down at random.
 */
function naturalHeights(
  view: Window,
  measurable: readonly Measurable[],
): number[] {
  // All writes, then all reads, then all writes: one layout for the whole batch.
  // A style sheet does the freeing, so what the page set itself stays in force.
  for (const { entry } of measurable) {
    entry.element.toggleAttribute("data-rg-measuring", true)
  }

  const heights = measurable.map(({ content }) =>
    Number.parseFloat(view.getComputedStyle(content).height),
  )

  for (const { entry } of measurable) {
    entry.element.toggleAttribute("data-rg-measuring", false)
  }

  return heights
}

function rowsFor<T>(grid: Grid<T>, item: GridItem<T>, height: number): number {
  const { rowGap, rowPitch } = grid.metrics
  const rows = Math.max(1, Math.ceil((height - TOLERANCE + rowGap) / rowPitch))
  const cap = typeof item.autoHeight === "number" ? item.autoHeight : Infinity

  return Math.min(rows, cap)
}

/** Keeps the height of every `autoHeight` item of one grid in step with its content. */
class Heights<T> {
  readonly #grid: Grid<T>
  readonly #tracked = new Map<string, Tracked>()
  readonly #pending = new Set<string>()
  /** Marks this plugin's own changes, so it need not look at its own work. */
  readonly #origin = {}
  /** Content elements that have had a height, so that having none now means something. */
  readonly #seen = new WeakSet<HTMLElement>()
  readonly #view: Window & typeof globalThis
  readonly #stops: (() => void)[]
  #frame = 0

  constructor(grid: Grid<T>) {
    const { fonts } = grid.element.ownerDocument
    const again = (): void => this.measureAll()

    this.#grid = grid
    this.#view = viewOf(grid.element)
    // Caps, constraints, rows, free room and an interaction's end all decide what
    // fits, and a font that arrives later changes how text wraps.
    fonts.addEventListener("loadingdone", again)
    this.#stops = [
      grid.on("change", (change) => {
        if (change.origin !== this.#origin) this.measureAll()
      }),
      grid.on("metrics", again),
      grid.on("settings", again),
      grid.on("end", again),
      () => fonts.removeEventListener("loadingdone", again),
    ]
  }

  track(id: string, element: HTMLElement): void {
    this.#tracked.set(id, {
      element,
      stop: watch(this.#view, element, () => this.measure(id)),
    })
    this.measure(id)
  }

  untrack(id: string): void {
    this.#tracked.get(id)?.stop()
    this.#tracked.delete(id)
    this.#pending.delete(id)
  }

  has(id: string): boolean {
    return this.#tracked.has(id)
  }

  measure(id: string): void {
    this.#pending.add(id)

    if (this.#frame === 0) {
      this.#frame = this.#view.requestAnimationFrame(() => this.#flush())
    }
  }

  measureAll(): void {
    for (const id of this.#tracked.keys()) this.measure(id)
  }

  destroy(): void {
    this.#view.cancelAnimationFrame(this.#frame)

    for (const stop of this.#stops) stop()
  }

  #flush(): void {
    this.#frame = 0
    const { rowHeight } = this.#grid.options
    // Rows that share out a height cannot also grow to fit content, and what an
    // interaction previews is not what the layout is. Both end with a measure.
    const idle = rowHeight === "fill" || this.#grid.view !== this.#grid.items
    const measurable = idle ? [] : this.#ready()

    this.#pending.clear()

    if (measurable.length === 0 || this.#grid.metrics.rowHeight === 0) return
    const natural = naturalHeights(this.#view, measurable)
    const wanted = new Map<string, number>()

    measurable.forEach(({ id, content }, index) => {
      const height = natural[index]!
      const item = this.#grid.get(id)!

      // Content that has not arrived yet says nothing; content that left does.
      if (!(height > 0) && !this.#seen.has(content)) return

      if (height > 0) this.#seen.add(content)
      const rows = rowsFor(this.#grid, item, height)

      if (rows !== item.h) wanted.set(id, rows)
    })

    if (wanted.size > 0) this.#apply(wanted)
  }

  /** The pending items that can be measured: shown, and with content to size. */
  #ready(): Measurable[] {
    return [...this.#pending].flatMap((id) => {
      const entry = this.#tracked.get(id)
      const content = entry && contentOf(entry.element)
      // Hidden grids have no height to speak of, and a shell has no content.
      const ready =
        this.#grid.get(id)?.autoHeight &&
        content &&
        !content.hasAttribute(UNLOADED) &&
        content.getClientRects().length > 0

      return ready ? [{ id, entry, content }] : []
    })
  }

  #apply(wanted: ReadonlyMap<string, number>): void {
    const change = (id: string, rows: number): number =>
      rows - this.#grid.get(id)!.h
    // Shrinking first frees room that growing items may need.
    const order = [...wanted].toSorted(
      ([a, rowsA], [b, rowsB]) => change(a, rowsA) - change(b, rowsB),
    )

    this.#grid.batch(() => {
      for (const [id, h] of order) {
        this.#grid.update(
          id,
          { h },
          { source: "content", origin: this.#origin },
        )
      }
    })
  }
}

/**
 * Size items with `autoHeight` to their content, in whole rows. Content that
 * outgrows a cap scrolls. Content must be able to define its own height, so
 * avoid `height: 100%` on its root.
 */
export function autoHeight<T = unknown>(): GridPlugin<T> {
  return {
    name: "auto-height",
    setup(grid, hooks) {
      const heights = new Heights(grid)

      hooks.onItem((item, element) => {
        const sync = (next: GridItem<T>): void => {
          const wanted = Boolean(next.autoHeight)

          if (wanted === heights.has(item.id)) return

          if (wanted) heights.track(item.id, element)
          else heights.untrack(item.id)
        }

        sync(item)

        return { update: sync, destroy: () => heights.untrack(item.id) }
      })

      return () => heights.destroy()
    },
  }
}

/**
 * Notice when content may have changed height, without measuring it: its
 * children's boxes and their own style and class, what is added or removed
 * anywhere inside, text, and the content element's own style and class.
 *
 * What cannot be noticed is a change that reaches the content from outside the
 * element and alters no child's box: a style sheet rule that starts to apply, an
 * ancestor's class, or a media query, when the content is plain text. Grid
 * geometry and loading fonts are covered separately.
 */
function watch(
  view: Window & typeof globalThis,
  element: HTMLElement,
  onChange: () => void,
): () => void {
  const sizes = new view.ResizeObserver(onChange)
  const mutations = new view.MutationObserver((records) => {
    if (records.some(changesBoxes)) arm()
    onChange()
  })
  // Apart from `mutations`: a node has one set of options per observer.
  const own = new view.MutationObserver(onChange)

  function arm(): void {
    const content = contentOf(element)

    sizes.disconnect()
    mutations.disconnect()
    own.disconnect()
    // The content element itself may be swapped for another.
    mutations.observe(element, { childList: true })

    if (!content) return
    mutations.observe(content, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    own.observe(content, {
      attributes: true,
      attributeFilter: [UNLOADED, "style", "class"],
    })

    // Content is stretched to its cell, so what counts is what is inside it. A
    // child's own margins change nothing about its box, so its style is watched.
    for (const box of boxesOf(view, content)) {
      sizes.observe(box, { box: "border-box" })
      mutations.observe(box, {
        attributes: true,
        attributeFilter: ["style", "class"],
      })
    }
  }

  /** Does this change which elements have boxes of their own to watch? */
  function changesBoxes({ type, target }: MutationRecord): boolean {
    // Children are only ever added to elements.
    const parent = target as Element

    return (
      type === "childList" &&
      (parent === element ||
        parent === contentOf(element) ||
        view.getComputedStyle(parent).display === "contents")
    )
  }

  arm()

  return () => {
    sizes.disconnect()
    mutations.disconnect()
    own.disconnect()
  }
}
