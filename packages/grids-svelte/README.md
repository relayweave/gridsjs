# @relayweave/grids-svelte

Svelte 5 components for [`@relayweave/grids`](https://github.com/relayweave/gridsjs/blob/main/packages/grids/README.md).

```bash
pnpm add @relayweave/grids @relayweave/grids-svelte
```

```svelte
<script lang="ts">
  import { drag } from "@relayweave/grids/drag"
  import { Grid, type ItemInput } from "@relayweave/grids-svelte"
  import "@relayweave/grids/styles.css"
  import ChartCard from "./ChartCard.svelte"

  interface Chart {
    title: string
  }

  const plugins = [drag<Chart>()]
  let items = $state<ItemInput<Chart>[]>([
    { id: "sales", w: 6, h: 3, data: { title: "Sales" } },
    { id: "traffic", w: 6, h: 3, data: { title: "Traffic" } },
  ])
</script>

<Grid bind:items rowHeight={80} {plugins}>
  {#snippet item({ data })}
    {#if data}<ChartCard {...data} />{/if}
  {/snippet}
</Grid>
```

`ChartCard.svelte` is yours: here, `let { title }: { title: string } = $props()`.

- Every grid option except `render` is a prop. `bind:grid` gives you the grid.
- The grid also reports changes of its own to `bind:items`: places for items you
  left without `x` or `y`, or a stored layout. Leave those out of an undo history:
  `onchange` tells them apart, by its `source` or by not being called.
- Both `$state` and `$state.raw` lists work. With `$state`, editing `data` in place
  re-renders the widget, but it is not a change the grid, and so persistence,
  sees: replace the item to have it saved. Pushing to a nested layout's `items`
  is seen.
- Use `bind:items`. Without `bind:`, changes people make stay inside the grid. A
  binding that starts out `undefined` is filled in as soon as there is a layout.
- The `item` snippet gets `(item, grid)`, so a widget can `grid.remove(item.id)`
  itself.
- `class` and `style` go on an element around the grid.
- `items` always describe the layout at the `columns` you set. While
  `responsive()` shows fewer, you keep getting the full-width layout, so a phone
  cannot overwrite a desktop arrangement. Changing `columns` rescales the layout
  you gave and tells you the result; it does not change how many columns a
  responsive grid shows.
- `plugins` is read once, on mount.
- Wrap grids in `<GridGroup>` with one shared `item` snippet to keep a widget's
  state when it is dragged from one to another.
- Server rendering outputs the empty grid at its final height when `rowHeight` is
  fixed. Items render in the browser.

## Saving layouts

```svelte
<script lang="ts">
  import {
    createLayoutStore,
    httpRemote,
    persist,
  } from "@relayweave/grids/persistence"
  import {
    Grid,
    type ItemInput,
    persistenceState,
  } from "@relayweave/grids-svelte"
  import ChartCard from "./ChartCard.svelte"

  interface Chart {
    title: string
  }

  const store = createLayoutStore({
    remote: httpRemote({ url: "/api/layouts/" }),
    data: (value: unknown) => value as Chart,
  })
  let { userId }: { userId: string } = $props()
  let items = $state<ItemInput<Chart>[]>([
    { id: "sales", w: 6, h: 3, data: { title: "Sales" } },
  ])
  const layout = $derived(persist({ store, key: `user/${userId}/home` }))
  const saving = persistenceState(() => layout)
</script>

<Grid bind:items persistence={layout}>
  {#snippet item({ data })}
    {#if data}<ChartCard {...data} />{/if}
  {/snippet}
</Grid>
<output>{saving.current.status}</output>
```

Showing someone else's layout is a different dashboard: wrap this component in
`{#key userId}`, so that neither its state nor its widgets carry over.

```svelte
{#key userId}
  <Dashboard {userId} />
{/key}
```

[Saving layouts](https://github.com/relayweave/gridsjs/blob/main/packages/grids/README.md#saving-layouts) covers the store, metadata,
retries and conflicts. Changing `persistence` without a key opens the other
layout: what is stored under its key, or the grid's starting layout when nothing
is. Whatever was on screen is not copied across.

## Licence

[Apache-2.0](https://github.com/relayweave/gridsjs/blob/main/LICENSE)
