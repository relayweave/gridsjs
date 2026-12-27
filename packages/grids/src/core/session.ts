import { rowCount, sameRect, withRect } from "../layout/geometry.js"
import { constrain, sameItem, whole } from "../layout/parse.js"
import type { GridItem, ItemInput, Items, Rect } from "../layout/types.js"
import { newId } from "./id.js"
import type { Room } from "./operations.js"
import type { Session, SessionKind } from "./types.js"

/** What a session needs from the grid that owns it. */
export interface SessionHost<T> extends Room<T> {
  get(id: string): GridItem<T> | undefined
  /** Put a preview on screen. */
  show(session: LayoutSession<T>): void
  finish(
    session: LayoutSession<T>,
    outcome: Outcome<T>,
  ): GridItem<T> | undefined
}

export type Outcome<T> =
  | { readonly type: "cancel" }
  | { readonly type: "commit"; readonly from: Session<T> | undefined }
  | {
      readonly type: "merge"
      readonly targetId: string
      readonly merged: ItemInput<T>
      readonly from: Session<T> | undefined
    }

const SIDES = ["x", "y", "w", "h"] as const

/**
 * Holds only what the user asked for: a target, or being withdrawn. The preview is
 * derived from that and the committed layout whenever either changed, so it can
 * never be out of date.
 */
export class LayoutSession<T> implements Session<T> {
  readonly kind: SessionKind
  /** The item is not part of the committed layout yet. */
  readonly foreign: boolean
  /** Its id in the preview. Private for foreign items, so that it cannot clash. */
  readonly previewId: string
  readonly host: SessionHost<T>
  readonly #abort = new AbortController()
  #item: GridItem<T>
  /** Only what the user asked for. Everything else follows the item. */
  #wanted: Partial<Rect> = {}
  /** An item from outside has no place until someone points at one. */
  #aimed: boolean
  #withdrawn: "no" | "open" | "closed" = "no"
  #over = false
  /** What the view was computed from, to know when that has to happen again. */
  #basis: Room<T> | undefined
  #view: Items<T>
  /** Whether the item is in the view. */
  #present: boolean
  /** Whether what was asked for could be done. */
  #possible = true

  constructor(
    host: SessionHost<T>,
    kind: SessionKind,
    item: GridItem<T>,
    foreign: boolean,
  ) {
    this.host = host
    this.kind = kind
    this.foreign = foreign
    this.previewId = foreign ? newId() : item.id
    this.#item = item
    this.#aimed = !foreign
    this.#view = host.items
    this.#present = !foreign
  }

  get item(): GridItem<T> {
    return this.foreign
      ? this.#item
      : (this.host.get(this.#item.id) ?? this.#item)
  }

  /** What an item from outside is like now, if it changed on the way. */
  set item(item: GridItem<T>) {
    this.#item = item
    this.#basis = undefined
  }

  get signal(): AbortSignal {
    return this.#abort.signal
  }

  get over(): boolean {
    return this.#over
  }

  get view(): Items<T> {
    this.#derive()

    return this.#view
  }

  get rect(): Rect | undefined {
    this.#derive()

    return this.#present ? this.#placed() : undefined
  }

  preview(target: Partial<Rect>): boolean {
    if (this.#over) return false
    const before = this.view
    const wasPresent = this.#present
    const previous = [this.#wanted, this.#aimed] as const

    this.#wanted = this.#ask(target)
    this.#aimed = true
    this.#withdrawn = "no"
    this.#basis = undefined
    this.#derive()

    if (!this.#possible) {
      // Stay where it last fitted, or where it came from.
      ;[this.#wanted, this.#aimed] = previous
      this.#basis = undefined
      this.#derive()
    }

    if (this.#view === before && this.#present === wasPresent) return false
    this.host.show(this)

    return true
  }

  withdraw(close: boolean): void {
    const mode = close ? "closed" : "open"

    if (this.#over || this.#withdrawn === mode) return
    this.#derive()
    this.#withdrawn = mode
    this.#basis = undefined
    this.host.show(this)
  }

  commit(from?: Session<T>): GridItem<T> | undefined {
    return this.#finish({ type: "commit", from })
  }

  merge(
    targetId: string,
    merged: ItemInput<T>,
    from?: Session<T>,
  ): GridItem<T> | undefined {
    return this.#finish({ type: "merge", targetId, merged, from })
  }

  cancel(): void {
    this.#finish({ type: "cancel" })
  }

  /** From here on it does nothing; the grid has let go of it. */
  end(): void {
    this.#over = true
  }

  /** Tell whoever is listening, once the grid is in its final state. */
  close(): void {
    this.#abort.abort()
  }

  #finish(outcome: Outcome<T>): GridItem<T> | undefined {
    return this.#over ? undefined : this.host.finish(this, outcome)
  }

  #placed(): GridItem<T> | undefined {
    return this.#view.find((item) => item.id === this.previewId)
  }

  /** Bring the view up to date with the grid. Cheap when nothing changed. */
  #derive(): void {
    const { items, columns, packing, rowLimit } = this.host
    const basis = this.#basis

    if (
      this.#over ||
      (basis?.items === items &&
        basis.columns === columns &&
        basis.packing === packing &&
        basis.rowLimit === rowLimit)
    ) {
      return
    }

    this.#basis = { items, columns, packing, rowLimit }
    this.#item = this.item
    const arranged = this.#arrange()

    this.#possible = arranged !== undefined
    const view = arranged ?? items

    this.#view = reuse(this.#view, view)
    this.#present = this.#withdrawn === "no" && this.#includes(view)
  }

  /** What the user asks for by now. Sides left as they are keep following. */
  #ask(target: Partial<Rect>): Partial<Rect> {
    const wanted: { -readonly [K in keyof Rect]?: Rect[K] } = {
      ...this.#wanted,
    }

    for (const side of SIDES) {
      const value = target[side]

      if (value === undefined) continue
      const cells = whole(value, side, this.#item.id)

      if (cells === this.#item[side] && !this.foreign) delete wanted[side]
      else wanted[side] = cells
    }

    return wanted
  }

  /** The layout as it should be now, or `undefined` when that cannot be. */
  #arrange(): Items<T> | undefined {
    const { items, columns, packing } = this.host

    if (this.#withdrawn === "closed") {
      const rest = items.filter((item) => item.id !== this.previewId)

      return packing.settle(rest, columns)
    }

    const aimless = this.#withdrawn === "open" || !this.#aimed

    return aimless
      ? items
      : this.#place(this.#fit({ ...this.#item, ...this.#wanted }))
  }

  #includes(view: Items<T>): boolean {
    return view.some((item) => item.id === this.previewId)
  }

  /** The nearest place the grid has for it. */
  #fit({ x, y, w, h }: Rect): Rect {
    const { columns, rowLimit } = this.host
    const item = this.#item

    // Growing stops at the edge of the grid. It never pushes the item back.
    if (this.kind !== "drag" && !this.foreign) {
      if (x === item.x) w = Math.min(w, columns - x)

      if (y === item.y) h = Math.min(h, rowLimit - y)
    }

    const fitted = constrain({ x, y, w, h }, item, columns)

    return {
      ...fitted,
      y: Math.max(0, Math.min(fitted.y, rowLimit - fitted.h)),
    }
  }

  #place(target: Rect): Items<T> | undefined {
    const { items, columns, packing, rowLimit } = this.host
    const found = items.findIndex((item) => item.id === this.previewId)
    const origin = items[found]

    // Back where it started: the untouched layout, not a recomputed one.
    if (origin && sameRect(origin, target)) return items
    const visitor = { ...withRect(this.#item, target), id: this.previewId }

    // Removed from the grid while a batch is still running.
    if (!origin && !this.foreign) return undefined
    const view = packing.move(
      origin ? items : [...items, visitor],
      {
        index: origin ? found : items.length,
        target,
        kind: this.#placementKind(origin, target),
        ...(origin ? { origin } : {}),
      },
      columns,
    )

    return view && rowCount(view) <= rowLimit ? view : undefined
  }

  /** The keyboard can move and resize in one go; only a pure resize keeps order. */
  #placementKind(origin: Rect | undefined, target: Rect): "move" | "resize" {
    if (this.kind === "resize") return "resize"
    const stayed = origin && origin.x === target.x && origin.y === target.y

    return stayed ? "resize" : "move"
  }
}

/**
 * Keep the previous preview's object for every item that did not change since,
 * so a frame only touches what actually moved.
 */
function reuse<T>(previous: Items<T>, next: Items<T>): Items<T> {
  let same = previous.length === next.length
  const kept = next.map((item, index) => {
    const old = previous[index]

    if (old && sameItem(old, item)) return old
    same = false

    return item
  })

  return same ? previous : kept
}
