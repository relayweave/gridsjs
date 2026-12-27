import { createGrid } from "../core/grid.js"
import { attempt } from "../core/guard.js"
import { changedSettings } from "../core/settings.js"
import { columnsOf } from "../core/state.js"
import type {
  ChangeOptions,
  Grid,
  GridChange,
  GridPlugin,
  GridSettings,
  GridSnapshot,
  Transfer,
} from "../core/types.js"
import type { ItemInput, Items } from "../layout/types.js"
import {
  arrangeAt,
  complete,
  describes,
  placedAs,
  same,
  sameInputs,
} from "./lists.js"
import type { Outlets } from "./outlets.js"
import { noted, settle } from "./transfers.js"

/** What the adapter asks of a persistence: to attach to a grid, and let go. */
export interface Attachable<T = unknown> {
  connect(grid: Grid<T>): () => void
}

interface Attachment<T> {
  to(next: Attachable<T> | undefined): void
  release(): void
}

/**
 * Keeps one persistence attached. A new one attaches only after the old one let
 * go, and after every other grid that changed in the same pass did too, so two
 * grids can swap theirs, and a grid can be replaced by one that reuses its
 * persistence.
 */
function attachment<T>(grid: Grid<T>): Attachment<T> {
  let current: Attachable<T> | undefined
  let release: (() => void) | undefined
  let turn = 0

  return {
    to(next) {
      if (next === current) return
      release?.()
      release = undefined
      current = next
      const mine = ++turn

      if (!next) return
      queueMicrotask(() => {
        if (mine === turn) {
          release = attempt(() => next.connect(grid), undefined)
        }
      })
    },
    release() {
      turn++
      release?.()
      release = undefined
    },
  }
}

/** A component's props, in the shape every adapter shares. */
export interface GridProps<T = unknown> {
  readonly settings: GridSettings
  /**
   * The owner's list, written for `settings.columns` wide. Leave out when the
   * grid owns its layout.
   */
  readonly items?: readonly ItemInput<T>[] | undefined
  /** Where a persisted layout is kept. */
  readonly persistence?: Attachable<T> | undefined
}

export interface ConnectOptions<T = unknown> extends GridProps<T> {
  /** What a grid that owns its layout starts with. */
  readonly initial?: readonly ItemInput<T>[] | undefined
  readonly plugins?: readonly GridPlugin<T>[] | undefined
  readonly outlets: Pick<Outlets<T, unknown>, "render" | "hold">
  /** The layout the owner should hold now. */
  readonly emit: (items: Items<T>, change?: GridChange<T>) => void
}

export interface GridConnection<T = unknown> {
  readonly grid: Grid<T>
  /** Apply the owner's props, all at once. Safe to repeat. */
  update(props: GridProps<T>): void
  destroy(): void
}

/**
 * Two-way binding between one grid and the state around it.
 *
 * The owner's list is written for `columns` wide, whatever the grid shows: while
 * `responsive` shows fewer columns the owner still sees the full-width layout,
 * so a phone can never overwrite a desktop arrangement.
 *
 * It knows three things: what the owner last held (`owned`), what the grid was
 * like then (`baseline`), and whether it has told the owner something and is
 * waiting for an answer. The answer is the owner's next list: the
 * one told is accepted, the old one means refused and the grid goes back to the
 * baseline, anything else is a new list of the owner's own.
 */
class Binding<T> implements GridConnection<T> {
  readonly grid: Grid<T>
  /** Marks our own changes in the grid's events. */
  readonly #origin: ChangeOptions = { origin: {} }
  readonly #emit: ConnectOptions<T>["emit"]
  readonly #outlets: ConnectOptions<T>["outlets"]
  readonly #stop: () => void
  readonly #attachment: Attachment<T>
  #settings: GridSettings
  #columns: number
  #controlled: boolean
  /** The owner's list as it last gave it, next to what the grid made of it. */
  #input: readonly ItemInput<T>[] | undefined
  #owned: Items<T> = []
  #baseline: GridSnapshot<T>
  #waiting: (() => void) | undefined
  /** Items that moved between grids while the owner has not answered. */
  #transfers = new Set<Transfer>()

  constructor(element: HTMLElement, options: ConnectOptions<T>) {
    const { items, initial = [], settings, plugins, outlets } = options
    const start = items ?? initial

    this.#emit = options.emit
    this.#outlets = outlets
    this.#settings = settings
    this.#columns = columnsOf(settings)
    this.#controlled = items !== undefined
    this.#input = items
    this.grid = createGrid<T>(element, {
      ...settings,
      items: start,
      render: outlets.render,
      ...(plugins ? { plugins } : {}),
    })
    this.#baseline = this.grid.save()
    this.#stop = this.grid.on("change", (change) => this.#heard(change))
    this.#attachment = attachment(this.grid)

    try {
      this.#finish(start)
    } catch (error) {
      this.destroy()

      throw error
    }

    this.#attachment.to(options.persistence)
  }

  update({ settings, items: list, persistence }: GridProps<T>): void {
    const changed = changedSettings(this.#settings, settings)
    const waiting = this.#waiting !== undefined
    const unchanged =
      list === this.#input ||
      (list !== undefined &&
        this.#input !== undefined &&
        sameInputs(list, this.#input))

    // First, or the old layout would be saved with the new one's items.
    this.#attachment.to(persistence)

    if (!changed && !waiting && unchanged) return
    const answered = this.#transfers
    const to = columnsOf(settings)
    const controlled = this.#controlled

    this.#controlled = list !== undefined

    try {
      const judged =
        list && waiting && to === this.#columns && this.#judge(list)

      if (!judged || changed) this.#apply(list, changed, to)
    } catch (error) {
      // Nothing is taken on until the grid has accepted all of it.
      this.#controlled = controlled

      throw error
    }

    this.#settings = settings

    if (list) settle(this.grid, answered, list)
  }

  destroy(): void {
    this.#attachment.release()
    this.#waiting?.()
    this.#stop()
    this.grid.destroy()
  }

  #heard(change: GridChange<T>): void {
    noted(change)

    if (change.origin === this.#origin.origin || change.source === "columns") {
      return
    }

    const now = this.grid.itemsFor(this.#columns)

    // Only another column count changed: the owner has nothing to decide.
    if (!this.#waiting && same(now, this.#owned)) {
      this.#baseline = this.grid.save()

      return
    }

    if (change.transfer && this.#controlled)
      this.#transfers.add(change.transfer)
    this.#send(now, change)
  }

  /** Tell the owner, and keep what outlets show until it answers. */
  #send(items: Items<T>, change?: GridChange<T>): void {
    if (this.#controlled) this.#waiting ??= this.#outlets.hold()
    else this.#agree(items)

    this.#emit(items, change)
  }

  #agree(items: Items<T>): void {
    this.#owned = items
    this.#baseline = this.grid.save()
    this.#transfers = new Set()
    this.#waiting?.()
    this.#waiting = undefined
  }

  /**
   * Whether `list` answers what we told the owner, and if so, acts on it. An
   * unchanged list is a refusal, whatever settling made of what it said.
   */
  #judge(list: readonly ItemInput<T>[]): boolean {
    const request = complete(list, this.#owned)
    const now = this.grid.itemsFor(this.#columns)

    if (same(request, now)) {
      this.#input = list
      this.#agree(now)
    } else if (this.#input && sameInputs(list, this.#input)) {
      this.grid.load(this.#baseline, { ...this.#origin, source: "revert" })
      this.#agree(this.#owned)
    } else return false

    return true
  }

  #apply(
    list: readonly ItemInput<T>[] | undefined,
    changed: GridSettings | undefined,
    to: number,
  ): void {
    const from = this.#columns

    this.grid.batch(() => {
      this.#configure(changed)
      this.#place(list, from, to)
    })
    this.#columns = to

    if (list) this.#input = list
    this.#finish(list ?? this.#owned)
  }

  /** Settings; the column count only while the grid shows the owner's. */
  #configure(changed: GridSettings | undefined): void {
    if (!changed) return
    const follows = this.grid.columns === this.#columns
    const settings = follows
      ? changed
      : Object.fromEntries(
          Object.entries(changed).filter(([name]) => name !== "columns"),
        )

    if (Object.keys(settings).length > 0) {
      this.grid.configure(settings, this.#origin)
    }
  }

  #place(
    list: readonly ItemInput<T>[] | undefined,
    from: number,
    to: number,
  ): void {
    const { grid } = this

    if (!list && to === from) return
    const base = to === from ? this.#owned : grid.itemsFor(to)
    let request = list ? complete(list, base) : base

    // An owner that only changed `columns` still describes the old arrangement:
    // rescale it, and keep everything else it says.
    if (list && to !== from) {
      const old = complete(list, this.#owned)

      if (describes(old, this.#owned)) request = placedAs(list, base)
    }

    // A new column count is one the owner writes for, which has to be remembered
    // as such, even while it is the one on screen.
    if (to !== from) arrangeAt(grid, request, to, this.#origin, from)
    else if (grid.columns === to) grid.setItems(request, this.#origin)
    else arrangeAt(grid, request, to, this.#origin)
  }

  /** Take the grid as the owner's layout, and tell the owner if it differs. */
  #finish(list: readonly ItemInput<T>[]): void {
    const got = this.grid.itemsFor(this.#columns)
    const known = describes(list, got)

    if (!this.#waiting && known && same(got, this.#owned)) return
    this.#agree(got)

    if (!known) this.#send(got)
  }
}

/** The whole life of a grid inside a component: create, follow props, destroy. */
export function connectGrid<T>(
  element: HTMLElement,
  options: ConnectOptions<T>,
): GridConnection<T> {
  return new Binding(element, options)
}
