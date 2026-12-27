import { withRect } from "./geometry.js"
import { flow } from "./flow.js"
import { constrain } from "./parse.js"
import type { Relayout } from "./types.js"

/** Scale positions and widths by the column ratio. The default. */
export const scaleColumns: Relayout = (items, from, to) => {
  const ratio = to / from

  return items.map((item) => {
    const w = Math.max(1, Math.round(item.w * ratio))
    const rect = { ...item, x: Math.round(item.x * ratio), w }

    return withRect(item, constrain(rect, item, to))
  })
}

/** Scale positions but keep widths, unless an item no longer fits. */
export const moveColumns: Relayout = (items, from, to) =>
  items.map((item) => {
    const rect = { ...item, x: Math.round((item.x * to) / from) }

    return withRect(item, constrain(rect, item, to))
  })

/** Keep everything where it is, clamped to the new width. */
export const clampColumns: Relayout = (items, _from, to) =>
  items.map((item) => withRect(item, constrain(item, item, to)))

/** Keep widths and reading order; wrap like text. */
export const reflowColumns: Relayout = (items, from, to) => {
  // Order comes from the old positions, so only locked items are moved inside.
  const fitted = items.map((item) => {
    const fit = constrain(item, item, to)

    return withRect(item, item.locked ? fit : { ...fit, x: item.x })
  })

  return flow.settle(fitted, to)
}
