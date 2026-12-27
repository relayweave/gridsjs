# @relayweave/grids-react

React 19 components for [`@relayweave/grids`](https://github.com/relayweave/gridsjs/blob/main/packages/grids/README.md).

```bash
pnpm add @relayweave/grids @relayweave/grids-react
```

```tsx
import { drag } from "@relayweave/grids/drag"
import { Grid, type GridItem, type ItemInput } from "@relayweave/grids-react"
import "@relayweave/grids/styles.css"
import { useState } from "react"

interface Chart {
  readonly title: string
}

const initial: readonly ItemInput<Chart>[] = [
  { id: "sales", w: 6, h: 3, data: { title: "Sales" } },
  { id: "traffic", w: 6, h: 3, data: { title: "Traffic" } },
]

function ChartCard({ title }: Chart) {
  return <article>{title}</article>
}

// Outside the component: plugins are read once, and a stable renderer means only
// the widgets that changed render again.
const plugins = [drag<Chart>()]
const renderChart = (item: GridItem<Chart>) =>
  item.data && <ChartCard {...item.data} />

export function Board() {
  const [items, setItems] = useState(initial)

  return (
    <Grid
      items={items}
      onItemsChange={setItems}
      renderItem={renderChart}
      rowHeight={80}
      plugins={plugins}
    />
  )
}
```

- Every grid option except `render` is a prop. A `ref` gives you the grid itself.
- `items` is controlled. Use `defaultItems` to let the grid keep its own state.
- Answer in the same update. Ignoring `onItemsChange` puts the grid back, and
  answering later counts as ignoring it. For state a server has to
  confirm, take the change at once and put the old list back if the server refuses.
- The grid also reports changes of its own: places for items you left without `x`
  or `y` (then there is no `change`), or a stored layout (`change.source` is
  `"load"`). Leave those out of an undo history.
- `items` always describe the layout at the `columns` you set. While
  `responsive()` shows fewer, you keep getting the full-width layout, so a phone
  cannot overwrite a desktop arrangement. Changing `columns` rescales the layout
  you gave and tells you the result; it does not change how many columns a
  responsive grid shows.
- Nothing re-renders during a drag. Afterwards, only items that changed do, as long
  as `renderItem` keeps its identity. It is only ever asked about items your
  `items` still holds.
- `renderItem` gets `(item, grid)`, so a widget can `grid.remove(item.id)` itself.
- Wrap grids in `<GridGroup renderItem={…}>` to keep a widget's state when it is
  dragged from one to another.
- A grid hidden by Suspense or `<Activity>` keeps its layout and widgets.
- Server rendering outputs the empty grid at its final height when `rowHeight` is
  fixed. Items render in the browser.
- The package is marked `"use client"` for frameworks with server components.

## Saving layouts

```tsx
import {
  createLayoutStore,
  httpRemote,
  persist,
} from "@relayweave/grids/persistence"
import {
  Grid,
  type ItemInput,
  usePersistenceState,
} from "@relayweave/grids-react"
import { useMemo, useState } from "react"

const store = createLayoutStore({
  remote: httpRemote({ url: "/api/layouts/" }),
  data: (value: unknown) => value as Chart,
})

function Dashboard({ userId }: { userId: string }) {
  const layout = useMemo(
    () => persist({ store, key: `user/${userId}/home` }),
    [userId],
  )
  const { status, unsaved } = usePersistenceState(layout)
  const [items, setItems] = useState<readonly ItemInput<Chart>[]>(initial)

  return (
    <>
      <output>{unsaved ? `${status}, unsaved` : status}</output>
      <Grid
        items={items}
        onItemsChange={setItems}
        persistence={layout}
        renderItem={renderChart}
      />
    </>
  )
}

// Showing someone else's layout is a different dashboard: key it, so that
// neither the owner's state nor the widgets carry over.
export function Page({ userId }: { userId: string }) {
  return <Dashboard key={userId} userId={userId} />
}
```

[Saving layouts](https://github.com/relayweave/gridsjs/blob/main/packages/grids/README.md#saving-layouts) covers the store, metadata,
retries and conflicts. Changing `persistence` without a `key` opens the other
layout: what is stored under its key, or the grid's starting layout when nothing
is. Whatever was on screen is not copied across.

## Licence

[Apache-2.0](https://github.com/relayweave/gridsjs/blob/main/LICENSE)
