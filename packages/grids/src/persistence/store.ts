import { GridError } from "../layout/parse.js"
import type { GridSnapshot } from "../layout/types.js"
import { encode, fingerprint } from "./encode.js"
import { readSnapshot } from "./snapshot.js"
import { type Checked, validate, type Validator } from "./validator.js"

/** What is stored under one key: a layout, and whatever you attach to it. */
export interface LayoutRecord<T = unknown, M = unknown> {
  readonly snapshot: GridSnapshot<T>
  readonly meta?: M
}

/** A validated record, with a name for its content. */
export interface CheckedRecord<T = unknown, M = unknown> {
  readonly record: LayoutRecord<T, M>
  /** Equal for equal content, whatever the remote added or reordered. */
  readonly digest: string
}

/** A record as it came back from the remote, already validated. */
export interface StoredLayout<T = unknown, M = unknown> extends CheckedRecord<
  T,
  M
> {
  /** The remote's name for this version, if it has one. */
  readonly revision?: string
}

export interface RemoteContext {
  readonly signal: AbortSignal
}

export interface SaveContext extends RemoteContext {
  /**
   * What the remote held when this change was made: a revision, or `null` for
   * nothing at all. Throw a `conflict` {@link LayoutError} when that is no longer
   * so. `undefined` means save regardless.
   */
  readonly revision: string | null | undefined
  /** The page is going away: use a request that outlives it. */
  readonly keepalive: boolean
}

/** Where layouts live. Implement this for any API; see `httpRemote` for one. */
export interface LayoutRemote {
  /**
   * Names the place a key points to, so that unsaved work for another remote with
   * the same keys is never mistaken for this one's.
   */
  address?(key: string): string
  /** `undefined` when nothing is stored. `record` is validated for you. */
  load(
    key: string,
    context: RemoteContext,
  ): Promise<
    { readonly record: unknown; readonly revision?: string } | undefined
  >
  save(
    key: string,
    record: LayoutRecord,
    context: SaveContext,
  ): Promise<{ readonly revision?: string } | void>
}

export type LayoutErrorKind =
  /** The remote could not be reached, or failed. */
  | "unavailable"
  /** The remote understood and said no. Retrying will not help. */
  | "refused"
  /** Someone else saved a newer version. */
  | "conflict"
  /** Not a layout this version can read, or could read back. */
  | "invalid"

export class LayoutError extends GridError {
  readonly kind: LayoutErrorKind

  constructor(kind: LayoutErrorKind, message: string, cause?: unknown) {
    super(message, { cause })
    this.kind = kind
  }
}

export interface LayoutStoreOptions<T, M> {
  readonly remote: LayoutRemote
  /** Checks each item's `data` on the way in. */
  readonly data?: Validator<T>
  /** Checks stored metadata. Without it, `meta` stays `unknown`. */
  readonly meta?: Validator<M>
  /** Milliseconds before a request counts as failed. Default 15000. */
  readonly timeout?: number | undefined
}

/** Claiming a type for stored metadata takes a validator that proves it. */
type CheckedMeta<M> = unknown extends M
  ? unknown
  : { readonly meta: Validator<M> }

export interface LayoutStore<T = unknown, M = unknown> {
  /** Rejects with a {@link LayoutError}. */
  load(
    key: string,
    context?: { readonly signal?: AbortSignal | undefined },
  ): Promise<StoredLayout<T, M> | undefined>
  // Properties, so that a store of charts does not pass for a store of anything.
  /** Refuses what it could not read back. Rejects with a {@link LayoutError}. */
  readonly save: (
    key: string,
    record: LayoutRecord<T, M>,
    context?: Partial<SaveContext>,
  ) => Promise<{ readonly revision?: string }>
  /** Validate a record from anywhere. Throws an `invalid` {@link LayoutError}. */
  parse(record: unknown): CheckedRecord<T, M>
  /** Validate a record as it would come back after saving it. */
  readonly prepare: (record: LayoutRecord<T, M>) => CheckedRecord<T, M>
  /** See {@link LayoutRemote.address}. */
  address(key: string): string
}

const asLayoutError = (error: unknown): LayoutError => {
  if (error instanceof LayoutError) return error
  const message = error instanceof Error ? error.message : String(error)

  return new LayoutError("unavailable", message, error)
}

/** These would name a different address once a URL is built from them. */
function checkKey(key: string): void {
  if (key === "" || key === "." || key === "..") {
    throw new LayoutError("refused", `"${key}" cannot be used as a key`)
  }
}

/** Settle with the request, or as soon as time is up even if it ignores us. */
async function within<R>(
  timeout: number,
  signal: AbortSignal | undefined,
  request: (signal: AbortSignal) => Promise<R>,
): Promise<R> {
  const deadline = AbortSignal.timeout(timeout)
  const limit = signal ? AbortSignal.any([signal, deadline]) : deadline

  try {
    limit.throwIfAborted()
    const stopped = new Promise<never>((_resolve, fail) => {
      limit.addEventListener("abort", () => fail(limit.reason as Error), {
        once: true,
      })
    })

    return await Promise.race([request(limit), stopped])
  } catch (error) {
    throw asLayoutError(error)
  }
}

const invalid = (
  where: string,
  message: string,
  cause?: unknown,
): LayoutError =>
  new LayoutError("invalid", `stored layout: ${where}: ${message}`, cause)

/** Typed, validated loading and saving on top of a {@link LayoutRemote}. */
export function createLayoutStore<T = unknown, M = unknown>(
  options: LayoutStoreOptions<T, M> &
    Checked<NoInfer<T>> &
    CheckedMeta<NoInfer<M>>,
): LayoutStore<T, M> {
  const { remote, data, meta, timeout = 15_000 } = options

  const readMeta = (value: unknown): M => {
    // `CheckedMeta` only allows this when the caller's type is `unknown`.
    if (!meta) return value as M
    const checked = validate(meta, value)

    if (!checked.ok) throw invalid("meta", checked.message)

    return checked.value
  }

  const parse = (input: unknown): CheckedRecord<T, M> => {
    if (typeof input !== "object" || input === null) {
      throw invalid("record", "expected an object")
    }

    const fields = input as Record<string, unknown>
    const result = readSnapshot<T>(fields["snapshot"], data ? { data } : {})

    if (!result.ok) {
      const { path, message } = result.issue

      throw invalid(`snapshot.${path}`, message, result.issue)
    }

    const record: LayoutRecord<T, M> = {
      snapshot: result.snapshot,
      ...(fields["meta"] === undefined
        ? {}
        : { meta: readMeta(fields["meta"]) }),
    }

    try {
      return { record, digest: fingerprint(encode(record)) }
    } catch (error) {
      // Data nested thousands of levels deep, for one.
      throw invalid("record", "cannot be encoded", error)
    }
  }

  /** Records that went through `prepare`, and need not do so again to be saved. */
  const prepared = new WeakSet<LayoutRecord<T, M>>()
  const prepare = (record: LayoutRecord<T, M>): CheckedRecord<T, M> => {
    let copy: unknown

    try {
      copy = JSON.parse(JSON.stringify(record))
    } catch (error) {
      throw invalid("record", "is not plain data", error)
    }

    const checked = parse(copy)

    prepared.add(record)

    return checked
  }

  return {
    parse,
    prepare,
    address: (key) => remote.address?.(key) ?? key,
    async load(key, { signal } = {}) {
      checkKey(key)
      const found = await within(timeout, signal, (limit) =>
        remote.load(key, { signal: limit }),
      )

      if (!found) return undefined
      const { record, revision } = found

      return {
        ...parse(record),
        ...(revision === undefined ? {} : { revision }),
      }
    },
    async save(key, record, { signal, revision, keepalive = false } = {}) {
      checkKey(key)

      if (!prepared.has(record)) prepare(record)
      const saved = await within(timeout, signal, (limit) =>
        remote.save(key, record, { signal: limit, keepalive, revision }),
      )

      return saved ?? {}
    },
  }
}
