import type { ChangeSource, Grid } from "../core/types.js"
import { GridError } from "../layout/parse.js"
import type { GridSnapshot, ItemInput, SnapshotInput } from "../layout/types.js"

export interface DeskEvents {
  /** Someone rearranged the layout. */
  changed(): void
  /** An owner put its own layout back, which is not worth a save by itself. */
  reverted(): void
  /** The page may be about to go away. */
  leaving(): void
  online(): void
}

/** Changes nobody made on purpose; they are saved along with the next real one. */
const PASSIVE: ReadonlySet<ChangeSource> = new Set(["columns", "content"])

/** What a grid looked like before any stored layout was put into it. */
const pristine = new WeakMap<object, GridSnapshot<unknown>>()
const taken = new WeakSet<object>()

/** One grid while a stored layout is attached to it. */
export class Desk<T> {
  readonly #grid: Grid<T>
  readonly #left = new AbortController()
  readonly #wasInert: boolean
  readonly #stop: () => void
  /**
   * The grid shows its stored layout, rather than whatever it was created with.
   * Until then nothing in it may be mistaken for work to save.
   */
  live = false

  constructor(grid: Grid<T>, events: DeskEvents) {
    if (taken.has(grid)) {
      throw new GridError("this grid already has a persistence attached")
    }

    taken.add(grid)

    if (!pristine.has(grid)) pristine.set(grid, grid.save())
    this.#grid = grid
    this.#wasInert = grid.element.inert
    this.#stop = grid.on("change", ({ source, origin }) => {
      if (!this.live || origin === this) return

      if (source === "revert") events.reverted()
      else if (!PASSIVE.has(source)) events.changed()
    })
    const { signal } = this
    const document = grid.element.ownerDocument
    const window = document.defaultView

    window?.addEventListener("online", () => events.online(), { signal })
    window?.addEventListener("pagehide", () => events.leaving(), { signal })
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") events.leaving()
      },
      { signal },
    )
  }

  /** Aborted when the layout is detached from the grid. */
  get signal(): AbortSignal {
    return this.#left.signal
  }

  get snapshot(): GridSnapshot<T> {
    return this.#grid.save()
  }

  /** Edits made now would be replaced the moment the stored layout arrives. */
  hold(still: boolean): void {
    this.#grid.element.inert = still || this.#wasInert
  }

  show(layout: SnapshotInput<T>): void {
    this.#grid.load(layout, { origin: this })
    this.live = true
  }

  /** Nothing is stored: start from the given layout, or from the grid's own. */
  showInitial(initial?: SnapshotInput<T> | readonly ItemInput<T>[]): void {
    const original = pristine.get(this.#grid) as GridSnapshot<T>

    if (!initial) this.show(original)
    else if ("items" in initial) this.show(initial)
    // A list is written for the grid's own columns, not for today's screen.
    else this.show({ ...original, items: initial, layouts: {} })
  }

  leave(): void {
    this.#stop()
    this.#left.abort()
    this.hold(false)
    taken.delete(this.#grid)
  }
}
