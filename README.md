# Relayweave Grids

<p align="center">
  <strong>Draggable, resizable dashboard layouts for the web.</strong><br />
  A small typed core, and every interaction a separate import.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#react">React</a> ·
  <a href="#vue">Vue</a> ·
  <a href="#svelte">Svelte</a> ·
  <a href="#saving-layouts">Saving layouts</a> ·
  <a href="./packages/grids/README.md">Full guide</a>
</p>

<p align="center">
  <a href="https://github.com/relayweave/gridsjs/actions/workflows/ci.yml"><img src="https://github.com/relayweave/gridsjs/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
  <img src="https://img.shields.io/badge/TypeScript-first-3178C6?logo=typescript&logoColor=white" alt="TypeScript first" />
  <img src="https://img.shields.io/badge/dependencies-0-2EA44F" alt="No runtime dependencies" />
  <img src="https://img.shields.io/badge/core-under_12_kB_gzipped-F59E0B" alt="Core under 12 kB gzipped" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-8A2BE2" alt="Apache-2.0 licence" /></a>
</p>

---

A dashboard grid does a lot: packing, dragging, resizing, touch, keyboards, breakpoints, nesting, saving. Most pages need some of it.

Relayweave Grids keeps the core small and makes everything else a plugin you import by name. The same grid runs in plain TypeScript, React, Vue and Svelte, and your layout is always a plain, immutable list of items.

```text
┌──────────────────────────────────────────────────────────────────────────┐
│  Your app: your widgets, in plain TypeScript, React, Vue or Svelte       │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────────┐
│  Plugins, each its own import                                            │
│  drag · resize · keyboard · responsive · nested · lazy · persistence     │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────────┐
│  Core                                                                    │
│  one grid: committed layout · edit sessions · rendering                  │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────────┐
│  Layout engine                                                           │
│  pure functions over plain objects · no DOM · runs on a server too       │
└──────────────────────────────────────────────────────────────────────────┘
```

> [!NOTE]
> The first npm release is on its way. Until then, [run it from source](#working-on-it).

## Why Relayweave Grids

- 📦 **Pay for what you use**: no runtime dependencies, and size limits that are checked by the test suite.
- 🧩 **At home in your framework**: real React, Vue and Svelte components with controlled state, not a wrapper around a global.
- ⌨️ **Not only for the mouse**: touch and pen, keyboard editing with screen reader announcements, and the same moves as plain functions for menus.
- 📱 **One layout per width**: arrangements at each column count are remembered, so a phone never overwrites the desktop.
- 💾 **Saving built in**: debounced autosave, offline drafts, retries and conflict detection against your own backend.
- 🎨 **Yours to style**: library styles sit in a cascade layer, so your ordinary CSS wins.

## Quick start

```bash
pnpm add @relayweave/grids
```

```ts
import { createGrid } from "@relayweave/grids"
import { drag } from "@relayweave/grids/drag"
import { resize } from "@relayweave/grids/resize"
import "@relayweave/grids/styles.css"

interface Chart {
  readonly title: string
}

const grid = createGrid<Chart>(document.querySelector("#board")!, {
  rowHeight: 80,
  items: [
    { id: "sales", x: 0, y: 0, w: 4, h: 2, data: { title: "Sales" } },
    { id: "traffic", w: 8, h: 2, data: { title: "Traffic" } }, // auto-placed
  ],
  render(item, element) {
    element.textContent = item.data?.title ?? ""
  },
  plugins: [drag(), resize()],
})

grid.on("change", ({ items }) => console.log(items))
```

## Pick your framework

| Package                                                         | For                          | Install alongside   |
| --------------------------------------------------------------- | ---------------------------- | ------------------- |
| [`@relayweave/grids`](./packages/grids/README.md)               | Plain TypeScript, any markup |                     |
| [`@relayweave/grids-react`](./packages/grids-react/README.md)   | React 19                     | `@relayweave/grids` |
| [`@relayweave/grids-vue`](./packages/grids-vue/README.md)       | Vue 3.5                      | `@relayweave/grids` |
| [`@relayweave/grids-svelte`](./packages/grids-svelte/README.md) | Svelte 5                     | `@relayweave/grids` |

### React

```tsx
import { drag } from "@relayweave/grids/drag"
import { Grid, type GridItem, type ItemInput } from "@relayweave/grids-react"
import "@relayweave/grids/styles.css"
import { useState } from "react"

interface Chart {
  readonly title: string
}

const plugins = [drag<Chart>()]
const renderChart = (item: GridItem<Chart>) => (
  <article>{item.data?.title}</article>
)

export function Board({ initial }: { initial: readonly ItemInput<Chart>[] }) {
  const [items, setItems] = useState(initial)

  return (
    <Grid
      items={items}
      onItemsChange={setItems}
      renderItem={renderChart}
      plugins={plugins}
    />
  )
}
```

### Vue

```vue
<script setup lang="ts">
import { drag } from "@relayweave/grids/drag"
import { Grid, type ItemInput } from "@relayweave/grids-vue"
import "@relayweave/grids/styles.css"
import { ref } from "vue"

interface Chart {
  readonly title: string
}

const plugins = [drag<Chart>()]
const items = ref<ItemInput<Chart>[]>([
  { id: "sales", w: 6, h: 3, data: { title: "Sales" } },
])
</script>

<template>
  <Grid v-model:items="items" :plugins="plugins">
    <template #item="{ item }">
      <article>{{ item.data?.title }}</article>
    </template>
  </Grid>
</template>
```

### Svelte

```svelte
<script lang="ts">
  import { drag } from "@relayweave/grids/drag"
  import { Grid, type ItemInput } from "@relayweave/grids-svelte"
  import "@relayweave/grids/styles.css"

  interface Chart {
    title: string
  }

  const plugins = [drag<Chart>()]
  let items = $state<ItemInput<Chart>[]>([
    { id: "sales", w: 6, h: 3, data: { title: "Sales" } },
  ])
</script>

<Grid bind:items {plugins}>
  {#snippet item({ data })}
    <article>{data?.title}</article>
  {/snippet}
</Grid>
```

## Plugins

Each one is its own entry point, so what you do not import never reaches your bundle.

| Import from                        | What it adds                                                |
| ---------------------------------- | ----------------------------------------------------------- |
| 🖐️ `@relayweave/grids/drag`        | Mouse, pen and touch dragging, also between grids           |
| ↔️ `@relayweave/grids/resize`      | Handles on any edge or corner                               |
| ⌨️ `@relayweave/grids/keyboard`    | Moving and resizing with the arrow keys                     |
| 📱 `@relayweave/grids/responsive`  | Column counts from breakpoints or a target width            |
| 🗂️ `@relayweave/grids/nested`      | Grids inside items, and grouping by dropping one on another |
| 💾 `@relayweave/grids/persistence` | Loading and autosaving layouts                              |

The [full guide](./packages/grids/README.md#plugins) covers the rest: palettes and bins, auto height, lazy rendering, printing and loading plugins on demand.

## Saving layouts

```ts
import {
  createLayoutStore,
  httpRemote,
  persist,
} from "@relayweave/grids/persistence"

const store = createLayoutStore({
  remote: httpRemote({ url: "/api/layouts/" }),
  data: chartSchema, // Zod, Valibot, ArkType, or a function that throws
})

createGrid<Chart>(element, {
  plugins: [drag(), persist({ store, key: `user/${user.id}/home` })],
})
```

The stored layout loads when the grid appears, and changes save themselves: one request per burst, none when nothing changed, and unsaved work is recovered after a crash. [Saving layouts](./packages/grids/README.md#saving-layouts) explains conflicts, ownership and using your own backend.

## Working on it

Needs pnpm 11.9 and Node 24.22 or newer in the 24 line, or 26.9 and up.

```bash
pnpm install
pnpm run build
pnpm --filter @relayweave/grids-playground dev   # demos for all four targets
```

Before opening a pull request:

```bash
pnpm run check      # lint, format, types, tests, build, packaging
pnpm run test:e2e   # Chromium, Firefox and WebKit
pnpm run smoke      # installs the packed packages and uses them
```

The first browser run needs `pnpm --filter @relayweave/grids-playground exec playwright install`.

```text
packages/grids/src/
  layout/        Pure functions over plain items. No DOM.
  core/          One grid: committed layout, sessions, rendering.
  plugins/       Everything optional. Each file is its own entry point.
  persistence/   Loading, autosaving and checking stored layouts.
  binding/       What the framework packages share.
packages/grids-{react,vue,svelte}/
examples/playground/   Demos, and the browser tests in e2e/
tooling/               Packaging smoke test, shared TypeScript config
```

Dependencies point inwards: plugins use the core, the core uses the layout engine, and the layout engine uses nothing. Commits follow [Conventional Commits](https://www.conventionalcommits.org), which is how releases are versioned.

## Learn more

- [Core guide](./packages/grids/README.md): options, plugins, packing, styling, saving
- [React](./packages/grids-react/README.md), [Vue](./packages/grids-vue/README.md) and [Svelte](./packages/grids-svelte/README.md): components, state and server rendering
- [Playground](./examples/playground/README.md): runnable demos of every feature

## Licence

Apache-2.0. See [LICENSE](./LICENSE).
