import { withRect } from "../layout/geometry.js"
import { Occupancy } from "../layout/occupancy.js"
import { constrain } from "../layout/parse.js"
import { placeAll } from "../layout/place.js"
import type {
  ColumnLayouts,
  GridItem,
  Items,
  Rect,
  Relayout,
} from "../layout/types.js"

type Geometry = ReadonlyMap<string, Rect>

function geometryOf(items: Items): Geometry {
  return new Map(items.map(({ id, x, y, w, h }) => [id, { x, y, w, h }]))
}

/** Items at remembered positions; ones the layout never saw are auto-placed. */
function restore<T>(
  items: Items<T>,
  geometry: Geometry,
  columns: number,
): Items<T> {
  return placeAll(
    items.map((item) => {
      const known = geometry.get(item.id)
      const rect = constrain(known ?? item, item, columns)

      return { item: withRect(item, rect), placed: known !== undefined }
    }),
    columns,
  )
}

export type Size = Pick<Rect, "w" | "h">

interface NewcomerSize {
  readonly item: GridItem
  readonly size: Size
  /** The item it replaces: it takes over that one's place, not a new one. */
  readonly heirOf?: string | undefined
}

export interface ColumnMove {
  readonly from: number
  readonly to: number
  readonly relayout: Relayout
}

/**
 * Remembers the arrangement made at each column count, so shrinking to one
 * column and back is lossless. Computed layouts are not remembered: they are
 * always re-derived from the widest arrangement someone actually made.
 *
 * Immutable: every change gives a new memory, which makes undoing one trivial.
 */
export class ColumnMemory {
  static readonly blank = new ColumnMemory(new Map(), false)
  readonly #layouts: ReadonlyMap<number, Geometry>
  readonly #derived: boolean

  private constructor(
    layouts: ReadonlyMap<number, Geometry>,
    derived: boolean,
  ) {
    this.#layouts = layouts
    this.#derived = derived
  }

  /** A snapshot's arrangements, and nothing else. */
  static of(
    items: Items,
    columns: number,
    layouts: ColumnLayouts,
  ): ColumnMemory {
    const known = new Map<number, Geometry>(
      Object.entries(layouts).map(([count, geometry]) => [
        Number(count),
        new Map(Object.entries(geometry)),
      ]),
    )

    return new ColumnMemory(known.set(columns, geometryOf(items)), false)
  }

  /** Nothing but the current layout, which is not kept here. */
  get empty(): boolean {
    return this.#layouts.size === 0
  }

  /** The current layout was computed, not arranged. */
  get derived(): boolean {
    return this.#derived
  }

  /** The current layout was arranged on purpose, not computed. */
  arranged(): ColumnMemory {
    return this.#derived ? new ColumnMemory(this.#layouts, false) : this
  }

  /** Forget items that are gone, so a later one with the same id starts fresh. */
  without(ids: readonly string[]): ColumnMemory {
    if (ids.length === 0 || this.#layouts.size === 0) return this
    const layouts = new Map(
      [...this.#layouts].map(([count, geometry]) => {
        const kept = new Map(geometry)

        for (const id of ids) kept.delete(id)

        return [count, kept as Geometry] as const
      }),
    )

    return new ColumnMemory(layouts, this.#derived)
  }

  /**
   * Give new items their place in every remembered layout right away, at the size
   * asked for rather than what happens to fit on the current screen.
   */
  with(added: readonly NewcomerSize[]): ColumnMemory {
    if (added.length === 0 || this.#layouts.size === 0) return this
    const layouts = new Map(
      [...this.#layouts].map(([count, geometry]) => {
        const next = new Map(geometry)
        const taken = new Occupancy(count, geometry.values())

        for (const { item, size, heirOf } of added) {
          const place = heirOf === undefined ? undefined : geometry.get(heirOf)
          const w = place?.w ?? Math.round(size.w)
          const h = place ? Math.max(place.h, item.h) : Math.round(size.h)
          const fit = constrain({ x: 0, y: 0, ...place, w, h }, item, count)
          const spot = place ? fit : taken.findSpace(fit.w, fit.h)

          taken.fill(spot)
          next.set(item.id, spot)
        }

        return [count, next as Geometry] as const
      }),
    )

    return new ColumnMemory(layouts, this.#derived)
  }

  /** The memory after switching to another column count. */
  after(items: Items, move: ColumnMove): ColumnMemory {
    const layouts = this.#known(items, move.from)

    return new ColumnMemory(layouts, !layouts.has(move.to))
  }

  /** The layout at another column count: as arranged there, or derived. */
  project<T>(items: Items<T>, { from, to, relayout }: ColumnMove): Items<T> {
    const layouts = this.#known(items, from)
    const saved = layouts.get(to)

    if (saved) return restore(items, saved, to)
    const widest = Math.max(...layouts.keys())
    const source = restore(items, layouts.get(widest)!, widest)

    return relayout(source, widest, to).map((item) =>
      withRect(item, constrain(item, item, to)),
    )
  }

  /** Every arrangement except the widest, which the snapshot's items hold. */
  save(items: Items, columns: number): ColumnLayouts {
    const widest = this.widest(columns)

    return Object.fromEntries(
      [...this.#known(items, columns)]
        .filter(([count]) => count !== widest)
        .map(([count, geometry]) => [count, Object.fromEntries(geometry)]),
    )
  }

  /** The widest column count someone arranged, given the current one. */
  widest(columns: number): number {
    return Math.max(
      ...(this.#derived ? [] : [columns]),
      ...this.#layouts.keys(),
    )
  }

  /** Every remembered layout, including the current one if it was arranged. */
  #known(items: Items, columns: number): Map<number, Geometry> {
    const layouts = new Map(this.#layouts)

    return this.#derived ? layouts : layouts.set(columns, geometryOf(items))
  }
}
