import { sameRect } from "./geometry.js"
import type { GridItem, ItemInput, NestedLayout, Rect } from "./types.js"

/** A caller mistake: malformed geometry, duplicate ids, unknown columns. */
export class GridError extends Error {
  override readonly name = "GridError"
}

/**
 * The tallest position or height an item can have. Far beyond any dashboard, and
 * low enough that a stray number cannot exhaust memory.
 */
export const MAX_ROW = 10_000

type SizeLimits = Pick<GridItem, "minW" | "maxW" | "minH" | "maxH">

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(value, high))

/**
 * Bring a rectangle inside the grid and the item's own size limits. Minimums win
 * over maximums, and the grid's width wins over both.
 */
export function constrain(
  rect: Rect,
  limits: SizeLimits,
  columns: number,
): Rect {
  const w = clamp(
    clamp(rect.w, limits.minW ?? 1, limits.maxW ?? columns),
    1,
    columns,
  )
  const h = clamp(
    clamp(rect.h, limits.minH ?? 1, limits.maxH ?? MAX_ROW),
    1,
    MAX_ROW,
  )

  return {
    x: clamp(rect.x, 0, columns - w),
    y: clamp(rect.y, 0, MAX_ROW),
    w,
    h,
  }
}

export function whole(value: number, field: string, id: string): number {
  if (!Number.isFinite(value)) {
    throw new GridError(`item "${id}": ${field} must be a finite number`)
  }

  return Math.round(value)
}

export function parseColumns(columns: number): number {
  if (!Number.isInteger(columns) || columns < 1) {
    throw new GridError(`columns must be a positive integer, got ${columns}`)
  }

  return columns
}

const LIMITS = ["minW", "maxW", "minH", "maxH"] as const

/** The input itself when its size limits are sound, else a corrected copy. */
function withSoundLimits<T>(input: ItemInput<T>): ItemInput<T> {
  let sound: { -readonly [K in keyof ItemInput<T>]: ItemInput<T>[K] } = input

  for (const name of LIMITS) {
    const value = input[name]

    if (value === undefined) continue
    // No limit at all, and unlike infinity that survives being stored as JSON.
    const none = value === Infinity && name.startsWith("max")
    const limit = none ? undefined : Math.max(1, whole(value, name, input.id))

    if (limit === value) continue
    sound = { ...sound }

    if (limit === undefined) delete sound[name]
    else sound[name] = limit
  }

  return sound
}

/** Checked layouts, by object and by the width they are taken to be written for. */
const checkedTrees = new WeakMap<object, Map<number, NestedLayout<never>>>()

/**
 * Check a nested layout as a whole before anything is built from it, and note the
 * width it was written for. Remembered per object, so the same layout always
 * gives the same result.
 */
function parseTree<T>(
  grid: NestedLayout<T>,
  width: number,
  owner: string,
): NestedLayout<T> {
  const { columns = "inherit", arrangedAt } = grid
  const at = parseColumns(
    arrangedAt ?? (columns === "inherit" ? width : columns),
  )
  const known = checkedTrees.get(grid)?.get(at)

  if (known) return known as NestedLayout<T>
  const seen = new Set<string>()
  const items = grid.items.map((child) => {
    if (seen.has(child.id)) {
      throw new GridError(`duplicate item id "${child.id}" in "${owner}"`)
    }

    seen.add(child.id)

    for (const side of ["x", "y", "w", "h"] as const) {
      const value = child[side]

      if (value !== undefined) whole(value, side, child.id)
    }

    return withSoundTraits(child, columnsOr(child.w, 1))
  })
  const same = items.every((child, index) => child === grid.items[index])
  const checked =
    same && arrangedAt === at
      ? grid
      : { ...grid, arrangedAt: at, items: same ? grid.items : items }

  for (const each of [grid, checked]) {
    const byWidth = checkedTrees.get(each) ?? new Map()

    checkedTrees.set(each, byWidth.set(at, checked as NestedLayout<never>))
  }

  return checked
}

const columnsOr = (width: number | undefined, fallback: number): number =>
  width !== undefined && Number.isFinite(width)
    ? Math.max(1, Math.round(width))
    : fallback

function withSoundTraits<T>(input: ItemInput<T>, width: number): ItemInput<T> {
  const { id } = input

  if (typeof id !== "string" || id === "") {
    throw new GridError("every item needs a non-empty string id")
  }

  const sound = withSoundLimits(input)

  if (!sound.grid) return sound
  const grid = parseTree(sound.grid, width, id)

  return grid === sound.grid ? sound : { ...sound, grid }
}

export interface ParsedItem<T> {
  readonly item: GridItem<T>
  /** `false` when the item still needs a position. */
  readonly placed: boolean
}

/**
 * Turn caller input into a valid item. Geometry the caller leaves out falls back
 * to `current` (the item already using that id). Canonical input is returned
 * as is, so identity comparisons keep working downstream.
 */
export function parseItem<T>(
  raw: ItemInput<T>,
  columns: number,
  current?: Rect,
): ParsedItem<T> {
  const input = withSoundTraits(raw, columnsOr(raw.w ?? current?.w, 1))
  const { id } = input
  const x = input.x ?? current?.x
  const y = input.y ?? current?.y
  const rect = constrain(
    {
      x: whole(x ?? 0, "x", id),
      y: whole(y ?? 0, "y", id),
      w: whole(input.w ?? current?.w ?? 1, "w", id),
      h: whole(input.h ?? current?.h ?? 1, "h", id),
    },
    input,
    columns,
  )

  return {
    item: sameRect(input, rect)
      ? (input as GridItem<T>)
      : { ...input, ...rect },
    placed: x !== undefined && y !== undefined,
  }
}

const PLACE: ReadonlySet<string> = new Set(["x", "y", "w", "h"])

/** Equal in everything except where they are. */
export function sameTraits<T>(a: GridItem<T>, b: GridItem<T>): boolean {
  if (a === b) return true

  for (const key in { ...a, ...b }) {
    const name = key as keyof GridItem

    if (!PLACE.has(key) && a[name] !== b[name]) return false
  }

  return true
}

/** Field-by-field equality; `data` and `grid` compare by reference. */
export function sameItem<T>(a: GridItem<T>, b: GridItem<T>): boolean {
  return a === b || (sameRect(a, b) && sameTraits(a, b))
}
