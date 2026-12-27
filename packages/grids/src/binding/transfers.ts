import { attempt } from "../core/guard.js"
import type { Grid, GridChange, Transfer } from "../core/types.js"
import type { ItemInput } from "../layout/types.js"

/** Whether `grid` is `outer`, or nested anywhere inside it. */
function within(grid: Grid | undefined, outer: Grid): boolean {
  for (let each = grid; each; each = each.parent)
    if (each === outer) return true

  return false
}

/** The id an item got on arriving, which can differ from the one it left with. */
const landed = new WeakMap<Transfer, string>()
/** Transfers whose other side has been put right already. */
const undone = new WeakSet<Transfer>()

export function noted({ transfer, added }: GridChange): void {
  if (transfer && added.length === 1) landed.set(transfer, added[0]!.id)
}

const idOf = (transfer: Transfer): string =>
  landed.get(transfer) ?? transfer.item.id

/** Whether the owner's list holds an item, at any depth. */
const holds = (list: readonly ItemInput[], id: string): boolean =>
  list.some(
    (item) => item.id === id || (item.grid && holds(item.grid.items, id)),
  )

function putBack({ from, item, index }: Transfer): void {
  if (from.get(item.id)) return
  const items = [...from.items]

  items.splice(Math.min(index, items.length), 0, item)
  attempt(() => from.setItems(items, { source: "revert" }), false)
}

function takeOut(transfer: Transfer): void {
  const { to } = transfer
  const id = idOf(transfer)

  if (!to.get(id)) return
  const items = to.items.filter((item) => item.id !== id)

  attempt(() => to.setItems(items, { source: "revert" }), false)
}

/**
 * The owner of `mine` answered with `list`. A transfer between two owners is one
 * decision: when the answer does not match what happened to this side, the other
 * side is put back, once, wherever the other owner stands. If both sides are
 * ours, our own baseline has already settled it.
 */
export function settle(
  mine: Grid,
  transfers: Iterable<Transfer>,
  list: readonly ItemInput[],
): void {
  for (const transfer of transfers) {
    const arrived = within(transfer.to, mine)

    if (arrived === within(transfer.from, mine) || undone.has(transfer))
      continue
    const has = holds(list, arrived ? idOf(transfer) : transfer.item.id)

    if (has === arrived) continue
    undone.add(transfer)

    if (arrived) putBack(transfer)
    else takeOut(transfer)
  }
}
