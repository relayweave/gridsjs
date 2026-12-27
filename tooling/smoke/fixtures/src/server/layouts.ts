// A Node service that validates stored layouts. Its project has Node's typings
// and no DOM library, so nothing it imports may need a browser type.
import { gravity, rowCount, type GridItem } from "@relayweave/grids/layout"
import {
  createLayoutStore,
  parseSnapshot,
  type SnapshotResult,
} from "@relayweave/grids/store"

interface Chart {
  title: string
}

const isChart = (value: unknown): Chart => {
  if (typeof value === "object" && value !== null && "title" in value) {
    return value as Chart
  }

  throw new Error("not a chart")
}

export function accept(body: unknown): number {
  const result: SnapshotResult<Chart> = parseSnapshot(body, { data: isChart })
  const items: readonly GridItem<Chart>[] = result.ok
    ? gravity.settle(result.snapshot.items, result.snapshot.columns)
    : []

  return rowCount(items)
}

export const store = createLayoutStore<Chart>({
  remote: {
    address: (key) => key,
    load: () => Promise.resolve(undefined),
    save: () => Promise.resolve({}),
  },
  data: isChart,
})
