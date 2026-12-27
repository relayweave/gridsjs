import type { Grid, GridPlugin } from "../core/types.js"
import type { ItemInput, SnapshotInput } from "../layout/types.js"
import { Autosave } from "./autosave.js"
import type { DraftStorage } from "./draft.js"
import type { LayoutError, LayoutStore } from "./store.js"

export interface PersistOptions<T = unknown, M = unknown> {
  readonly store: LayoutStore<T, M>
  /** Names this layout. Put the owner in it: `"user/42/home"`. */
  readonly key: string
  /** Stored next to the layout, until the remote has metadata of its own. */
  readonly meta?: M | undefined
  /**
   * The layout to show when nothing is stored yet: a snapshot, or items written
   * for the grid's own column count. Default: what the grid was created with.
   */
  readonly initial?: SnapshotInput<T> | readonly ItemInput<T>[] | undefined
  /** Quiet time before saving, in milliseconds. Default 1000. */
  readonly debounce?: number | undefined
  /** Longest a change waits while others keep arriving. Default 10000. */
  readonly maxWait?: number | undefined
  /** Where unsaved changes are kept. Default `localStorage`; `false` for nowhere. */
  readonly drafts?: DraftStorage | false | undefined
  /**
   * When both this device and the remote changed:
   * - `"ask"` (default) stops saving until you call `overwrite` or `reload`.
   * - `"local"` overwrites the remote.
   * - `"remote"` drops the local changes.
   */
  readonly onConflict?: "ask" | "local" | "remote" | undefined
  /** Every failure, including ones that will be retried. */
  readonly onError?: ((error: unknown) => void) | undefined
}

export type PersistenceState<M = unknown> = {
  /** Metadata as last loaded or set. */
  readonly meta: M | undefined
  /** This device has changes the remote may not have. */
  readonly unsaved: boolean
} & (
  | {
      /**
       * - `idle`: not attached to a grid.
       * - `loading`: reading the stored layout; the grid is inert meanwhile.
       * - `pending`: waiting for changes to settle.
       * - `saving`: a request is in flight.
       * - `saved`: nothing left to do.
       */
      readonly status: "idle" | "loading" | "pending" | "saving" | "saved"
      readonly error?: undefined
    }
  | {
      /** `conflict` waits for a decision; `failed` retries when that can help. */
      readonly status: "failed" | "conflict"
      readonly error: LayoutError
    }
)

/**
 * Keeps one grid in step with one stored layout. Use it as a plugin, or as the
 * `persistence` prop of a framework component. It does nothing until attached.
 */
export interface Persistence<T = unknown, M = unknown> extends GridPlugin<T> {
  readonly key: string
  /** Attach to a grid. Returns a function that saves what is left and detaches. */
  connect(grid: Grid<T>): () => void
  /** Immutable: a new object whenever something changed. */
  readonly state: PersistenceState<M>
  subscribe(listener: () => void): () => void
  readonly setMeta: (meta: M) => void
  /** Save now if anything changed. Failures are in the returned state. */
  flush(): Promise<PersistenceState<M>>
  /** Drop local changes and show what is stored. */
  reload(): Promise<PersistenceState<M>>
  /** Save the layout on screen over whatever is stored. */
  overwrite(): Promise<PersistenceState<M>>
}

/** Load a grid's layout when it appears, and save it as people rearrange it. */
export function persist<T = unknown, M = unknown>(
  options: PersistOptions<T, M>,
): Persistence<T, M> {
  return new Autosave(options)
}
