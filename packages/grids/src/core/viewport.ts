import { GridError } from "../layout/parse.js"
import { SteadyWidth } from "./steady.js"
import type { Gap, GridMetrics, Length, RowHeight } from "./types.js"

export interface ViewportSettings {
  readonly columns: number
  readonly rowHeight: RowHeight
  readonly gap: Gap
}

export function css(length: Length): string {
  if (typeof length === "number") return `${length}px`

  if (length.includes("%")) {
    throw new GridError(`"${length}": percentages are not supported here`)
  }

  return length
}

/** The number itself, or what the browser computed for a CSS length. */
const pixels = (length: Length, resolved: string): number =>
  typeof length === "number" ? length : Number.parseFloat(resolved) || 0

const splitGap = (gap: Gap): { row: Length; column: Length } =>
  typeof gap === "object" ? gap : { row: gap, column: gap }

/**
 * Owns cell geometry: resolves it to pixels, publishes those to CSS as custom
 * properties, and hands the same numbers to pointer maths.
 *
 * What is observed is a probe with no height of its own, never the container, so
 * our own height writes cannot re-trigger the observer. Inside it, one box is as
 * wide as a gap and as tall as a row, which notices units like `rem` or `vh`
 * changing their meaning.
 */
export class Viewport {
  readonly #container: HTMLElement
  readonly #probe: HTMLElement
  readonly #cell: HTMLElement
  readonly #space: HTMLElement
  readonly #observer: ResizeObserver
  readonly #steady = new SteadyWidth()
  #settings: ViewportSettings
  #rows = 0
  #metrics: GridMetrics | undefined

  constructor(
    container: HTMLElement,
    settings: ViewportSettings,
    onChange: () => void,
  ) {
    const document = container.ownerDocument
    const Observer = document.defaultView?.ResizeObserver ?? ResizeObserver

    this.#container = container
    this.#settings = settings
    this.#probe = document.createElement("div")
    this.#probe.className = "rg-probe"
    this.#probe.ariaHidden = "true"
    this.#cell = document.createElement("div")
    this.#space = document.createElement("div")
    this.#probe.append(this.#cell, this.#space)
    this.configure(settings)
    container.append(this.#probe)
    container.toggleAttribute("data-live", true)
    this.#observer = new Observer(() => {
      const before = this.#metrics

      if (this.measure() !== before) onChange()
    })

    for (const box of [this.#probe, this.#cell, this.#space]) {
      this.#observer.observe(box)
    }
  }

  get metrics(): GridMetrics {
    return this.#metrics ?? this.measure()
  }

  /** Asked for each time: nothing tells us when an ancestor's `dir` changes. */
  get rtl(): boolean {
    return getComputedStyle(this.#container).direction === "rtl"
  }

  /** Throws for lengths we cannot use, before anything was changed. */
  static check({ gap, rowHeight }: ViewportSettings): void {
    const { row, column } = splitGap(gap)

    for (const length of [row, column, rowHeight]) css(length)
  }

  configure(settings: ViewportSettings): void {
    const { columns, gap, rowHeight } = settings
    const { row, column } = splitGap(gap)
    const fluid = rowHeight === "square" || rowHeight === "fill"

    const cell = `width: ${css(column)}; height: ${fluid ? "0px" : css(rowHeight)}`
    const space = `width: 0; height: ${css(row)}`

    this.#settings = settings
    this.#cell.style.cssText = `position: absolute; ${cell}`
    this.#space.style.cssText = `position: absolute; ${space}`
    this.#container.style.setProperty("--rg-columns", String(columns))
    this.#container.toggleAttribute("data-fill", rowHeight === "fill")
    this.#metrics = undefined
  }

  setRows(rows: number): void {
    if (rows === this.#rows) return
    this.#rows = rows
    this.#container.style.setProperty("--rg-rows", String(rows))

    if (this.#settings.rowHeight === "fill") this.#metrics = undefined
  }

  /** Re-read geometry. Keeps the same object when nothing moved. */
  measure(): GridMetrics {
    // Destroyed: whatever was true last. Never write to an element we gave back.
    if (this.#published && !this.#probe.parentNode) return this.#published
    const { columns, gap, rowHeight } = this.#settings
    const { row, column } = splitGap(gap)
    const cell = getComputedStyle(this.#cell)
    const width = this.#probe.offsetWidth
    const columnGap = pixels(column, cell.width)
    const rowGap = pixels(row, getComputedStyle(this.#space).height)
    const columnPitch = (width + columnGap) / columns
    const height = this.#rowHeight(columnGap, rowGap, () =>
      pixels(rowHeight, cell.height),
    )
    const next: GridMetrics = {
      width,
      columnWidth: Math.max(0, columnPitch - columnGap),
      rowHeight: height,
      columnGap,
      rowGap,
      columnPitch,
      rowPitch: height + rowGap,
      rtl: this.rtl,
    }
    const last = this.#published

    if (
      last &&
      (Object.keys(next) as (keyof GridMetrics)[]).every(
        (key) => last[key] === next[key],
      )
    ) {
      this.#metrics = last

      return last
    }

    this.#metrics = next
    this.#published = next
    const { style } = this.#container

    style.setProperty("--rg-column-gap", `${columnGap}px`)
    style.setProperty("--rg-row-gap", `${rowGap}px`)
    style.setProperty("--rg-row-height", `${height}px`)

    return next
  }

  destroy(): void {
    this.#observer.disconnect()
    this.#probe.remove()
    this.#container.removeAttribute("data-live")
    this.#container.removeAttribute("data-fill")

    for (const name of [
      "columns",
      "rows",
      "column-gap",
      "row-gap",
      "row-height",
    ]) {
      this.#container.style.removeProperty(`--rg-${name}`)
    }
  }

  /** What CSS currently holds. */
  #published: GridMetrics | undefined

  #rowHeight(columnGap: number, rowGap: number, fixed: () => number): number {
    const { columns, rowHeight } = this.#settings

    if (rowHeight === "square") {
      const width = this.#steady.next(this.#probe.offsetWidth)

      return Math.max(0, (width + columnGap) / columns - columnGap)
    }

    if (rowHeight !== "fill") return fixed()
    const rows = Math.max(1, this.#rows)

    return Math.max(0, (this.#probe.offsetHeight + rowGap) / rows - rowGap)
  }
}
