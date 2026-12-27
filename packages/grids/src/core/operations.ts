import { replaceAt, rowCount, sameRect, withRect } from "../layout/geometry.js"
import { Occupancy } from "../layout/occupancy.js"
import { parseItem, sameItem } from "../layout/parse.js"
import type {
  GridItem,
  ItemInput,
  ItemPatch,
  Items,
  Packer,
} from "../layout/types.js"
import { newId } from "./id.js"

/** A layout and the rules it lives by. Each operation returns the layout after it. */
export interface Room<T> {
  readonly items: Items<T>
  readonly columns: number
  readonly packing: Packer
  /** Rows a single change may fill, given what is there already. */
  readonly rowLimit: number
}

const within = <T>(
  items: Items<T> | undefined,
  { rowLimit }: Room<T>,
): Items<T> | undefined =>
  items && rowCount(items) <= rowLimit ? items : undefined

/** The layout with one more item, or `undefined` when it cannot fit. */
export function withNew<T>(
  room: Room<T>,
  input: ItemInput<T>,
): Items<T> | undefined {
  const { items, columns, packing } = room
  const { item, placed } = parseItem(input, columns)
  const spot = placed
    ? item
    : new Occupancy(columns, items).findSpace(item.w, item.h)
  const target = withRect(item, spot)
  const placement = { index: items.length, target, kind: "place" } as const

  return within(packing.move([...items, target], placement, columns), room)
}

export function without<T>(
  { items, columns, packing }: Room<T>,
  id: string,
): Items<T> {
  return packing.settle(
    items.filter((item) => item.id !== id),
    columns,
  )
}

/** The layout with one item changed, or `undefined` when that does not fit. */
export function patched<T>(
  room: Room<T>,
  current: GridItem<T>,
  patch: ItemPatch<T>,
): Items<T> | undefined {
  const { items, columns, packing } = room
  const input = { ...current, ...patch, id: current.id }
  const { item } = parseItem(input, columns, current)

  if (sameItem(current, item)) return items
  const index = items.indexOf(current)
  const changed = replaceAt(items, index, withRect(item, current))

  if (sameRect(current, item)) return packing.settle(changed, columns)
  const moved = item.x !== current.x || item.y !== current.y
  const placement = {
    index,
    target: item,
    origin: current,
    kind: moved ? "place" : "resize",
  } as const

  return within(packing.move(changed, placement, columns), room)
}

export interface Merge<T> {
  /** The item that disappears into the target. */
  readonly draggedId: string
  readonly targetId: string
  readonly merged: ItemInput<T>
}

/** The layout with two items replaced by one. */
export function withMerged<T>(
  room: Room<T>,
  { draggedId, targetId, merged }: Merge<T>,
):
  | {
      readonly items: Items<T>
      readonly id: string
      readonly heirs: ReadonlyMap<string, string>
    }
  | undefined {
  const { columns, packing } = room
  const others = room.items.filter((item) => item.id !== draggedId)
  const index = others.findIndex((item) => item.id === targetId)
  const origin = others[index]

  if (!origin) return undefined
  const taken = others.some((item, i) => i !== index && item.id === merged.id)
  const id = taken ? newId() : merged.id
  const { item } = parseItem({ ...merged, id }, columns, origin)
  const items = within(
    packing.move(
      replaceAt(others, index, withRect(item, origin)),
      { index, target: item, origin, kind: "place" },
      columns,
    ),
    room,
  )

  return items && { items, id, heirs: new Map([[id, targetId]]) }
}
