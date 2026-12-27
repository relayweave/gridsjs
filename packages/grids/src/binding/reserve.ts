import { columnsOf } from "../core/state.js"
import type { GridSettings } from "../core/types.js"
import { css } from "../core/viewport.js"
import { rowCount } from "../layout/geometry.js"
import { gravity } from "../layout/gravity.js"
import { parseItems } from "../layout/place.js"
import type { ItemInput } from "../layout/types.js"

/**
 * Styles that hold the grid's height open before it exists, for server
 * rendering. Needs a fixed `rowHeight`; other modes depend on the width.
 */
export function reserveSpace(
  settings: GridSettings,
  items: readonly ItemInput[],
): Record<string, string> {
  const { rowHeight, gap = 10, minRows = 0, packing = gravity } = settings

  if (
    rowHeight === undefined ||
    rowHeight === "square" ||
    rowHeight === "fill"
  ) {
    return {}
  }

  const columns = columnsOf(settings)
  const settled = packing.settle(parseItems(items, columns), columns)
  const rows = Math.max(minRows, rowCount(settled))
  const space = css(typeof gap === "object" ? gap.row : gap)

  return {
    "--rg-reserved": `calc(${rows} * (${css(rowHeight)} + ${space}) - ${space})`,
  }
}
