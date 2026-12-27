import { sameRect } from "../layout/geometry.js"
import { gravity } from "../layout/gravity.js"
import { GridError, parseColumns } from "../layout/parse.js"
import { keepIdentity } from "../layout/place.js"
import { scaleColumns } from "../layout/relayout.js"
import type { Items, Packer, Relayout } from "../layout/types.js"
import type { ColumnMemory, Size } from "./column-memory.js"
import { diff } from "./diff.js"
import type {
  ChangeSource,
  GridOptions,
  GridSettings,
  Transfer,
} from "./types.js"

const DEFAULT_COLUMNS = 12

/** Refuse settings nothing sensible can be made of, before they do any harm. */
export function checkSettings(settings: GridSettings): void {
  columnsOf(settings)

  for (const name of ["minRows", "maxRows"] as const) {
    const rows = settings[name] ?? 0

    if (rows < 0 || (rows !== Infinity && !Number.isInteger(rows))) {
      throw new GridError(`${name} must be a whole number, got ${rows}`)
    }
  }
}

/**
 * Everything an operation can change, as one immutable value. An operation works
 * out the next state in full before the grid takes it on, and undoing one is
 * putting the previous state back.
 */
export interface State<T> {
  readonly items: Items<T>
  readonly options: GridOptions<T>
  readonly memory: ColumnMemory
}

export const columnsOf = ({ columns }: GridSettings): number =>
  parseColumns(columns ?? DEFAULT_COLUMNS)

export const packingOf = ({ packing }: GridSettings): Packer =>
  packing ?? gravity

export const relayoutOf = ({ relayout }: GridSettings): Relayout =>
  relayout ?? scaleColumns

export interface Arrangement {
  /** Someone chose these positions, rather than them following from something. */
  readonly deliberate: boolean
  /** The size new items asked for, where the current layout had no room for it. */
  readonly sizes?: ReadonlyMap<string, Size>
  /** Items taking the place of another, by id. */
  readonly heirs?: ReadonlyMap<string, string>
}

/** The state with another layout, remembered at every column count. */
export function withItems<T>(
  state: State<T>,
  items: Items<T>,
  { deliberate, sizes, heirs }: Arrangement,
): State<T> {
  const next = keepIdentity(state.items, items)

  if (next === state.items) return state
  let { memory } = state

  if (!memory.empty) {
    const { added, removed, updated } = diff(state.items, next)
    const moved =
      added.length > 0 ||
      updated.some(({ item, previous }) => !sameRect(item, previous))

    // A new item in a layout wider than any arranged one has nowhere else to keep
    // its size.
    const widest = columnsOf(state.options) > memory.widest(0)
    const chosen = deliberate ? moved : added.length > 0 && widest

    memory = memory
      .with(
        added.map((item) => ({
          item,
          size: sizes?.get(item.id) ?? item,
          heirOf: heirs?.get(item.id),
        })),
      )
      .without(removed.map((item) => item.id))

    if (chosen) memory = memory.arranged()
  }

  return { ...state, items: next, memory }
}

/** Changes that follow from something else, rather than from someone arranging. */
const PASSIVE: ReadonlySet<ChangeSource> = new Set([
  "columns",
  "content",
  "load",
  "revert",
])

export const isPassive = (source: ChangeSource): boolean => PASSIVE.has(source)

/** Why the state is changing, for the `change` event. */
export interface Cause {
  readonly source: ChangeSource
  readonly origin?: unknown
  readonly transfer?: Transfer | undefined
  /** Announce it even when the visible layout stays the same. */
  readonly always?: boolean
}

/** One cause for a whole batch: the first deliberate one, else the last. */
export function joinCauses(first: Cause | undefined, second: Cause): Cause {
  if (!first) return second
  const always = first.always === true || second.always === true
  const main = isPassive(first.source) ? second : first
  const { origin, ...anonymous } = main

  return first.origin === second.origin
    ? { ...anonymous, origin, always }
    : { ...anonymous, always }
}
