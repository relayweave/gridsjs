import {
  type CheckedRecord,
  LayoutError,
  type LayoutRecord,
  type LayoutStore,
} from "./store.js"

/** Anything shaped like `localStorage`. */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/**
 * The remote versions some local work may safely replace, by digest; `null` is
 * "nothing stored". A save we never got an answer to is one of them too, since it
 * may have arrived. Empty when the work was made without ever seeing the remote.
 */
export type Bases = readonly (string | null)[]

/** Changes the remote may not have yet. */
export interface Draft<T, M> extends CheckedRecord<T, M> {
  readonly bases: Bases
}

function browserStorage(): DraftStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    // Blocked by the browser's privacy settings.
    return undefined
  }
}

const readBases = (value: unknown): Bases =>
  Array.isArray(value)
    ? value.filter((base) => base === null || typeof base === "string")
    : []

const fromNewerRelease = (error: unknown): boolean =>
  error instanceof LayoutError &&
  (error.cause as { kind?: unknown } | undefined)?.kind === "version"

/**
 * Keeps unsaved changes on this device, so a crash, a closed tab or a day offline
 * loses nothing. When storage is full, blocked or turned off, they are kept for
 * as long as the page lives.
 */
export class DraftBox<T, M> {
  readonly #store: LayoutStore<T, M>
  readonly #storage: DraftStorage | undefined
  readonly #name: string
  readonly #onError: (error: unknown) => void
  /** Our unsaved work. Outlives a storage that is full or turned off. */
  #own: string | undefined
  /** What we know to be in storage from us. Anything else is another tab's. */
  #stored: string | undefined
  /** Work of a newer release is in our place, and keeps it. */
  #occupied = false

  constructor(
    store: LayoutStore<T, M>,
    key: string,
    storage: DraftStorage | false | undefined,
    onError: (error: unknown) => void,
  ) {
    this.#store = store
    this.#storage =
      storage === false ? undefined : (storage ?? browserStorage())
    this.#name = `relayweave-grids:${store.address(key)}`
    this.#onError = onError
  }

  read(): Draft<T, M> | undefined {
    const text =
      this.#own ?? this.#try((storage) => storage.getItem(this.#name))

    if (!text) return undefined

    try {
      const { bases, record } = JSON.parse(text) as Record<string, unknown>
      const draft = { ...this.#store.parse(record), bases: readBases(bases) }

      this.#own = text
      this.#stored = text

      return draft
    } catch (error) {
      this.#onError(error)

      // After going back to an older release, leave it for the newer one.
      if (fromNewerRelease(error)) this.#occupied = true
      else {
        this.#stored = text
        this.clear()
      }

      return undefined
    }
  }

  /** Take over whatever is stored, to have it cleared unread. */
  claim(): void {
    this.#stored ??=
      this.#try((storage) => storage.getItem(this.#name)) ?? undefined
  }

  write(record: LayoutRecord<T, M>, bases: Bases): void {
    let text: string

    try {
      text = JSON.stringify({ bases, record })
    } catch {
      // Not plain data. Saving fails for the same reason, and says so.
      return
    }

    if (text === this.#own) return
    this.#own = text

    if (this.#occupied) return
    this.#try((storage) => {
      storage.setItem(this.#name, text)
      this.#stored = text
    })
  }

  clear(): void {
    const stored = this.#stored

    this.#own = undefined
    this.#stored = undefined

    if (stored === undefined) return
    this.#try((storage) => {
      if (storage.getItem(this.#name) === stored) {
        storage.removeItem(this.#name)
      }
    })
  }

  #try<R>(run: (storage: DraftStorage) => R): R | undefined {
    if (!this.#storage) return undefined

    try {
      return run(this.#storage)
    } catch (error) {
      this.#onError(error)

      return undefined
    }
  }
}
