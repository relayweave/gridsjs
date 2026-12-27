# @relayweave/grids-vue

Vue 3.5 components for [`@relayweave/grids`](https://github.com/relayweave/gridsjs/blob/main/packages/grids/README.md).

```bash
pnpm add @relayweave/grids @relayweave/grids-vue
```

```vue
<script setup lang="ts">
import { drag } from "@relayweave/grids/drag"
import { Grid, type ItemInput } from "@relayweave/grids-vue"
import "@relayweave/grids/styles.css"
import { ref } from "vue"
import ChartCard from "./ChartCard.vue"

interface Chart {
  readonly title: string
}

const plugins = [drag<Chart>()]
const items = ref<ItemInput<Chart>[]>([
  { id: "sales", w: 6, h: 3, data: { title: "Sales" } },
  { id: "traffic", w: 6, h: 3, data: { title: "Traffic" } },
])
</script>

<template>
  <Grid v-model:items="items" :row-height="80" :plugins="plugins">
    <template #item="{ item }">
      <ChartCard v-if="item.data" v-bind="item.data" />
    </template>
  </Grid>
</template>
```

`ChartCard.vue` is yours: here, `defineProps<{ title: string }>()`.

- Every grid option except `render` is a prop. A template ref exposes `.grid`.
- Answer in the same update. Without `v-model:items` the grid puts changes
  back, and accepting them later counts as refusing. For state a server has to
  confirm, take the change at once and put the old list back if the server refuses.
- The grid also reports changes of its own: places for items you left without `x`
  or `y` (then there is no `change`), or a stored layout (`change.source` is
  `"load"`). Leave those out of an undo history.
- Both `ref` and `shallowRef` lists work. In a `ref`, editing `item.data` in place
  re-renders the widget, but it is not a change the grid, and so persistence,
  sees: replace the item to have it saved. Pushing to a nested layout's `items`
  is seen.
- The `#item` slot gets `{ item, grid }`, so a widget can `grid.remove(item.id)`
  itself. It renders in a component of its own per widget, so one that throws
  does not take the grid with it.
- The grid is one `<div>` with the `.rg-grid` element inside: `class`, `style`,
  `v-show`, `<Transition>` and scoped styles apply to the outer one.
- `items` always describe the layout at the `columns` you set. While
  `responsive()` shows fewer, you keep getting the full-width layout, so a phone
  cannot overwrite a desktop arrangement. Changing `columns` rescales the layout
  you gave and tells you the result; it does not change how many columns a
  responsive grid shows.
- `plugins` is read once, on mount.
- Wrap grids in `<GridGroup>` with one shared `#item` slot to keep a widget's
  state when it is dragged from one to another.
- Server rendering outputs the empty grid at its final height when `rowHeight` is
  fixed. Items render in the browser.

## Saving layouts

```vue
<script setup lang="ts">
import {
  createLayoutStore,
  httpRemote,
  persist,
} from "@relayweave/grids/persistence"
import {
  Grid,
  type ItemInput,
  usePersistenceState,
} from "@relayweave/grids-vue"
import { computed, ref } from "vue"
import ChartCard from "./ChartCard.vue"

interface Chart {
  readonly title: string
}

const store = createLayoutStore({
  remote: httpRemote({ url: "/api/layouts/" }),
  data: (value: unknown) => value as Chart,
})
const props = defineProps<{ userId: string }>()
const items = ref<ItemInput<Chart>[]>([
  { id: "sales", w: 6, h: 3, data: { title: "Sales" } },
])
const layout = computed(() =>
  persist({ store, key: `user/${props.userId}/home` }),
)
const state = usePersistenceState(layout)
</script>

<template>
  <Grid v-model:items="items" :persistence="layout">
    <template #item="{ item }">
      <ChartCard v-if="item.data" v-bind="item.data" />
    </template>
  </Grid>
  <output>{{ state.status }}</output>
</template>
```

Showing someone else's layout is a different dashboard: give this component a
`:key` where you use it, so that neither its state nor its widgets carry over.

```vue
<Dashboard :key="userId" :user-id="userId" />
```

[Saving layouts](https://github.com/relayweave/gridsjs/blob/main/packages/grids/README.md#saving-layouts) covers the store, metadata,
retries and conflicts. Changing `persistence` without a `key` opens the other
layout: what is stored under its key, or the grid's starting layout when nothing
is. Whatever was on screen is not copied across.

## Licence

[Apache-2.0](https://github.com/relayweave/gridsjs/blob/main/LICENSE)
