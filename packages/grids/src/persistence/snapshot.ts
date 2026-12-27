import { MAX_ROW } from "../layout/parse.js"
import type {
  ColumnLayouts,
  GridItem,
  GridSnapshot,
  ItemInput,
  NestedLayout,
  PrintOptions,
  Rect,
} from "../layout/types.js"
import { type Checked, validate, type Validator } from "./validator.js"

export interface SnapshotIssue {
  /**
   * - `version`: written by a newer release than this one.
   * - `shape`: not a snapshot, or a field has the wrong type.
   * - `limit`: well-formed, but larger than this parser accepts.
   * - `data`: an item's `data` was rejected by your validator.
   */
  readonly kind: "version" | "shape" | "limit" | "data"
  /** Where, for example `items[2].grid.items[0].w`. */
  readonly path: string
  readonly message: string
}

export type SnapshotResult<T> =
  | { readonly ok: true; readonly snapshot: GridSnapshot<T> }
  | { readonly ok: false; readonly issue: SnapshotIssue }

export interface ParseOptions<T> {
  /** Checks each item's `data`. Without it, `data` stays `unknown`. */
  readonly data?: Validator<T>
  /** Items accepted in total, nested ones included. Default 5000. */
  readonly maxItems?: number | undefined
}

/** Bounds that keep a hostile payload from exhausting memory. */
const LIMITS = {
  columns: 256,
  rows: MAX_ROW,
  /** All heights of one layout together, since they may end up in one stack. */
  stack: 100_000,
  depth: 16,
  items: 5000,
  /** Positions remembered for other column counts, per item. */
  layouts: 10,
}

class Rejection extends Error {
  constructor(readonly issue: SnapshotIssue) {
    super(issue.message)
  }
}

function reject(
  kind: SnapshotIssue["kind"],
  path: string,
  message: string,
): never {
  throw new Rejection({ kind, path, message })
}

type Fields = Readonly<Record<string, unknown>>

function record(value: unknown, path: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    reject("shape", path, "expected an object")
  }

  return value as Fields
}

function list(value: unknown, path: string): readonly unknown[] {
  // A copy without holes, which would slip past every check.
  return Array.isArray(value)
    ? Array.from(value as unknown[])
    : reject("shape", path, "expected a list")
}

function whole(
  value: unknown,
  path: string,
  low: number,
  high: number,
): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return reject("shape", path, "expected a whole number")
  }

  if (value < low) reject("shape", path, `expected at least ${low}`)

  return value <= high
    ? value
    : reject("limit", path, `expected at most ${high}`)
}

function columnCount(value: unknown, path: string): number {
  return whole(value, path, 1, LIMITS.columns)
}

function flag(value: unknown, path: string): boolean {
  return typeof value === "boolean"
    ? value
    : reject("shape", path, "expected true or false")
}

/** A cell count, rounded and brought within bounds rather than refused. */
function cells(
  value: unknown,
  path: string,
  low: number,
  high: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return reject("shape", path, "expected a number")
  }

  return Math.min(high, Math.max(low, Math.round(value)))
}

const column = (value: unknown, path: string): number =>
  cells(value, path, 0, LIMITS.columns)
const row = (value: unknown, path: string): number =>
  cells(value, path, 0, LIMITS.rows)
const width = (value: unknown, path: string): number =>
  cells(value, path, 1, LIMITS.columns)
const height = (value: unknown, path: string): number =>
  cells(value, path, 1, LIMITS.rows)

/** Loading fits this to the grid; here it only has to be safe to work with. */
function rectangle(fields: Fields, path: string): Rect {
  return {
    x: column(fields["x"], `${path}.x`),
    y: row(fields["y"], `${path}.y`),
    w: width(fields["w"], `${path}.w`),
    h: height(fields["h"], `${path}.h`),
  }
}

type Tall = Pick<ItemInput, "h" | "minH">

/** Refuse what would pile up into an absurdly tall grid. */
function checkStack(rects: readonly Tall[], path: string): void {
  const total = rects.reduce(
    (sum, { h = 1, minH = 1 }) => sum + Math.max(h, minH),
    0,
  )

  if (total > LIMITS.stack) reject("limit", path, "too tall")
}

function rectangles(
  entries: readonly (readonly [id: string, rect: unknown])[],
  path: string,
  items: ReadonlyMap<string, Tall>,
): Readonly<Record<string, Rect>> {
  const rects = entries.map(([id, rect]) => {
    const at = `${path}[${JSON.stringify(id)}]`

    return [id, rectangle(record(rect, at), at)] as const
  })

  checkStack(
    rects.map(([id, { h }]) => ({ ...items.get(id), h })),
    path,
  )

  return Object.fromEntries(rects)
}

/** Copy the named fields that are present, each through its own reader. */
function present<K extends string, V>(
  fields: Fields,
  path: string,
  names: readonly K[],
  read: (value: unknown, path: string) => V,
): Partial<Record<K, V>> {
  const entries = names
    .filter((name) => fields[name] !== undefined)
    .map((name) => [name, read(fields[name], `${path}.${name}`)])

  return Object.fromEntries(entries) as Partial<Record<K, V>>
}

function printOptions(value: unknown, path: string): PrintOptions {
  const fields = record(value, path)
  const orientation = fields["orientation"]

  if (
    orientation !== undefined &&
    orientation !== "portrait" &&
    orientation !== "landscape"
  ) {
    reject("shape", `${path}.orientation`, "expected portrait or landscape")
  }

  return {
    ...present(fields, path, ["hide", "breakBefore", "breakInside"], flag),
    ...(orientation ? { orientation } : {}),
  }
}

/** Walks one untrusted snapshot, copying only what it recognises. */
class SnapshotReader<T> {
  readonly #data: Validator<T> | undefined
  #budget: number
  #positions: number

  constructor({ data, maxItems = LIMITS.items }: ParseOptions<T>) {
    this.#data = data
    this.#budget = maxItems
    this.#positions = maxItems * LIMITS.layouts
  }

  snapshot(value: unknown): GridSnapshot<T> {
    const fields = record(value, "")
    const { version } = fields

    if (version !== 1) {
      reject(
        typeof version === "number" ? "version" : "shape",
        "version",
        typeof version === "number"
          ? `version ${version} is not supported`
          : "expected a version number",
      )
    }

    const columns = columnCount(fields["columns"], "columns")
    const items = this.#entries(fields["items"], "items", (entry, path) => ({
      ...this.#item(entry, path, 0),
      ...rectangle(entry, path),
    }))

    return {
      version: 1,
      columns,
      items,
      layouts: this.#layouts(fields["layouts"], "layouts", items),
    }
  }

  /** A list of objects with unique ids, counted against the budget. */
  #entries<I extends { readonly id: string; readonly h?: number }>(
    value: unknown,
    path: string,
    read: (fields: Fields, path: string) => I,
  ): readonly I[] {
    const entries = list(value, path)

    this.#budget -= entries.length

    if (this.#budget < 0) reject("limit", path, "too many items")
    const seen = new Set<string>()

    const items = entries.map((entry, index) => {
      const at = `${path}[${index}]`
      const item = read(record(entry, at), at)

      if (seen.has(item.id)) reject("shape", `${at}.id`, "expected unique ids")
      seen.add(item.id)

      return item
    })

    checkStack(items, path)

    return items
  }

  /** Everything about an item except where it is. */
  #item(
    fields: Fields,
    path: string,
    depth: number,
  ): Omit<GridItem<T>, keyof Rect> {
    const { id, autoHeight, grid, print, data } = fields
    const cap = typeof autoHeight === "boolean" ? flag : height

    if (typeof id !== "string" || id === "") {
      return reject("shape", `${path}.id`, "expected a non-empty string")
    }

    return {
      id,
      ...present(fields, path, ["minW", "maxW"], width),
      ...present(fields, path, ["minH", "maxH"], height),
      ...present(fields, path, ["locked", "draggable", "resizable"], flag),
      ...present<"autoHeight", boolean | number>(
        fields,
        path,
        ["autoHeight"],
        cap,
      ),
      ...(print === undefined
        ? {}
        : { print: printOptions(print, `${path}.print`) }),
      ...(grid === undefined
        ? {}
        : { grid: this.#nested(grid, `${path}.grid`, depth + 1) }),
      ...(data === undefined
        ? {}
        : { data: this.#payload(data, `${path}.data`) }),
    }
  }

  #nested(value: unknown, path: string, depth: number): NestedLayout<T> {
    if (depth > LIMITS.depth) reject("limit", path, "nested too deeply")
    const fields = record(value, path)
    const { columns, layouts } = fields
    const setting =
      columns === undefined || columns === "inherit"
        ? columns
        : columnCount(columns, `${path}.columns`)

    // Hand-written nested items may still be waiting for a position.
    const items = this.#entries(
      fields["items"],
      `${path}.items`,
      (entry, at) => ({
        ...this.#item(entry, at, depth),
        ...present(entry, at, ["x"], column),
        ...present(entry, at, ["y"], row),
        ...present(entry, at, ["w"], width),
        ...present(entry, at, ["h"], height),
      }),
    )

    return {
      ...(setting === undefined ? {} : { columns: setting }),
      ...present(fields, path, ["arrangedAt"], columnCount),
      items,
      ...(layouts === undefined
        ? {}
        : { layouts: this.#layouts(layouts, `${path}.layouts`, items) }),
    }
  }

  #layouts(
    value: unknown,
    path: string,
    items: readonly ItemInput<T>[],
  ): ColumnLayouts {
    const byId = new Map(items.map((item) => [item.id, item]))
    const counts = Object.entries(record(value, path))

    if (counts.length > LIMITS.columns)
      reject("limit", path, "too many layouts")

    return Object.fromEntries(
      counts.map(([key, geometry]) => {
        const at = `${path}[${JSON.stringify(key)}]`
        const columns = columnCount(Number(key), at)
        const rects = Object.entries(record(geometry, at))

        this.#positions -= rects.length

        if (this.#positions < 0) reject("limit", at, "too many positions")

        return [columns, rectangles(rects, at, byId)]
      }),
    )
  }

  #payload(value: unknown, path: string): T {
    // `Checked` only allows this when the caller's item type is `unknown`.
    if (!this.#data) return value as T
    const result = validate(this.#data, value)

    return result.ok ? result.value : reject("data", path, result.message)
  }
}

/** {@link parseSnapshot} for callers that have already settled what `T` is. */
export function readSnapshot<T>(
  input: unknown,
  options: ParseOptions<T>,
): SnapshotResult<T> {
  try {
    return { ok: true, snapshot: new SnapshotReader(options).snapshot(input) }
  } catch (error) {
    if (error instanceof Rejection) return { ok: false, issue: error.issue }

    throw error
  }
}

/**
 * Read a snapshot from anywhere: a server, storage, a file, a user.
 *
 * The result is built field by field from what was recognised, so unknown fields
 * never get through. Item `data` is only as trustworthy as your validator.
 */
export function parseSnapshot<T = unknown>(
  input: unknown,
  ...[options]: unknown extends T
    ? [options?: ParseOptions<T>]
    : [options: ParseOptions<T> & Checked<NoInfer<T>>]
): SnapshotResult<T> {
  return readSnapshot<T>(input, options ?? {})
}
