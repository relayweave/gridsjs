# @relayweave/grids

Draggable, resizable dashboard layouts. The core is under 12 kB gzipped; every
interaction is a separate import.

Using a framework? There are components for [React](https://www.npmjs.com/package/@relayweave/grids-react),
[Vue](https://www.npmjs.com/package/@relayweave/grids-vue) and
[Svelte](https://www.npmjs.com/package/@relayweave/grids-svelte).

## Install

```bash
pnpm add @relayweave/grids
```

Types need TypeScript 5.4 or newer. On a server, Node 20.3 or newer.

## Start

```ts
import { createGrid } from "@relayweave/grids"
import { drag } from "@relayweave/grids/drag"
import { resize } from "@relayweave/grids/resize"
import "@relayweave/grids/styles.css"

interface Chart {
  title: string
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
  plugins: [drag(), resize({ handles: ["e", "s", "se"] })],
})

grid.on("change", ({ items, source }) => console.log(source, items))
```

```ts
grid.add({ w: 3, h: 2, data: { title: "New" } })
grid.update("sales", { w: 6 })
grid.remove("traffic")
grid.batch(() => {
  // one render, one change event; everything is undone if it throws
})
```

Errors thrown by your renderers and listeners go to `reportError`, so they reach the
console and error trackers without breaking the grid.

Items are immutable plain objects. A change gives you a new `grid.items` array in
which untouched items are the same objects as before. So replace `data` rather than
editing it in place, or nothing notices the change.

## Options

| Option               | Default        |                                                                     |
| -------------------- | -------------- | ------------------------------------------------------------------- |
| `items`              | `[]`           | Leave out `x` or `y` to auto-place                                  |
| `columns`            | `12`           |                                                                     |
| `rowHeight`          | `"square"`     | Pixels, a CSS length but no percentage, `"square"` or `"fill"`      |
| `gap`                | `10`           | Pixels, a CSS length, or `{ row, column }`                          |
| `packing`            | `gravity`      | See [Packing](#packing)                                             |
| `minRows`, `maxRows` |                | Set both to fix the height. Lists you supply are always shown whole |
| `animate`            | `true`         | `false` or `{ duration, easing }`. Reduced motion is honoured       |
| `readonly`           | `false`        | Stops users, not the API                                            |
| `relayout`           | `scaleColumns` | How a layout adapts to a new column count                           |
| `render`             |                | Return a cleanup function, or `{ update, destroy }`                 |
| `plugins`            | `[]`           |                                                                     |

`grid.configure({ columns: 6 })` changes any setting later, and an explicit
`undefined` restores its default. Text direction comes from CSS.

Items also take `minW`, `maxW`, `minH`, `maxH`, `locked` (others never move it),
`draggable: false` and `resizable: false`.

Put padding on an element around the grid, not on the grid itself.

## Plugins

| Import from    |                              |                                                                      |
| -------------- | ---------------------------- | -------------------------------------------------------------------- |
| `/drag`        | `drag()`                     | Mouse, pen and touch. Handles, auto-scroll, moving between grids     |
| `/resize`      | `resize()`                   | Any edge or corner, or your own element with `data-grid-resize="se"` |
| `/keyboard`    | `keyboard()`                 | Arrow keys, with screen reader announcements                         |
| `/responsive`  | `responsive()`               | Columns from breakpoints or a target column width                    |
| `/nested`      | `nested()`                   | Grids inside items                                                   |
| `/transfer`    | `dragSource()`, `dropZone()` | Palettes and bins                                                    |
| `/move`        | `moveTo()`, `combine()`      | The same moves without dragging, for menus and buttons               |
| `/auto-height` | `autoHeight()`               | Rows follow content, for items with `autoHeight`                     |
| `/lazy`        | `lazy()`                     | Render content only near the viewport                                |
| `/print`       | `print()`                    | Per-item print options. Also import `/print.css`                     |
| `/persistence` | `persist()`                  | Load and autosave layouts. See [Saving layouts](#saving-layouts)     |
| `/store`       | `createLayoutStore()`        | Just the reading and storing part, free of DOM types, for servers    |
| `/defer`       | `defer()`                    | Load any plugin in its own chunk, on first use                       |

### Loading on demand

```ts
import { defer } from "@relayweave/grids/defer"

plugins: [defer(() => import("@relayweave/grids/drag").then((m) => m.drag()))]
```

The grid paints without the drag code, which arrives when a pointer or focus first
reaches it. Use `{ when: "idle" }` to fetch it once the page is quiet. A failed
download is reported and tried again on the next occasion. Load `responsive`,
`nested` and `lazy` normally: they affect the first paint.

### Moving between grids

Grids that share one `drag()` instance exchange items:

```ts
const dnd = drag({ accept: (item, to) => to !== archive || (item.w ?? 1) <= 4 })

createGrid(left, { plugins: [dnd] })
createGrid(right, { plugins: [dnd] })
dragSource(dnd, chip, { item: () => ({ w: 3, h: 2 }) })
dropZone(dnd, bin, { onDrop: (item) => forget(item) })
```

Give unrelated grids their own `drag()`. When both grids use the same `render`
function the item's element moves with its state intact. If its id is taken in the
other grid, it gets a new one.

### Without dragging

Not everyone can drag, so offer the same moves in a menu or as buttons:

```ts
import { combine, moveTo } from "@relayweave/grids/move"

grid.update("sales", { x: 4, w: 6 }) // move and resize
moveTo(grid, "sales", archive) // to another grid
combine(grid, "sales", grid, "traffic", nestItems) // into a group
```

With `keyboard()`, Enter picks up the focused item, arrows move it, Shift and
arrows resize it, and Escape puts it back. Pass `messages` to translate what screen
readers hear.

### Nested grids

```ts
import { nested, nestItems } from "@relayweave/grids/nested"

createGrid(element, {
  items: [{ id: "group", w: 6, h: 4, grid: { items: [{ id: "a", w: 3 }] } }],
  plugins: [nested(), drag({ combine: nestItems })],
})
```

The parent's `items` always hold the whole tree. `combine` lets users make a
group by resting one item on another.

### Responsive columns

```ts
responsive({ breakpoints: { 0: 1, 640: 6, 1024: 12 } })
```

The plugin decides `columns` from then on; what you pass is the width your items
are written for.

Every column count someone arranges is remembered, so going to one column and back
is lossless. `grid.itemsFor(12)` reads the full-width layout from a phone.
[Saving layouts](#saving-layouts) stores all of them.

## Saving layouts

```ts
import {
  createLayoutStore,
  httpRemote,
  persist,
} from "@relayweave/grids/persistence"

const store = createLayoutStore({
  remote: httpRemote({ url: "/api/layouts/", headers: () => authHeaders() }),
  data: chartSchema, // Zod, Valibot, ArkType, or a function that throws
})

const layout = persist({
  store,
  key: `user/${user.id}/home`,
  meta: { scope: "user", userId: user.id },
})

createGrid<Chart>(element, { plugins: [layout, drag()] })
```

Make one `persist()` per grid. The stored layout loads when the grid appears, and
changes save themselves:

- **One request per burst.** A save goes out after 1 second of quiet (`debounce`),
  or after 10 seconds of constant change (`maxWait`). Only one runs at a time.
- **None when nothing changed.** A change that was undone, or a different screen
  width, does not count.
- **Nothing lost.** Unsaved changes are kept in `localStorage` and recovered after
  a crash or a day offline. Failed saves retry with growing pauses. Leaving the
  page saves at once.

Unsaved changes stay readable on that device. Put the user in the `key`, and pass
`drafts: false` on shared computers.

### Whose layout it is

The `key` names the layout and `meta` is yours: a scope, an owner, a title. It is
stored beside the layout and never interpreted. Read it from `layout.state.meta` and
change it with `layout.setMeta()`. Give the store a `meta` validator to have it
typed; without one it is `unknown`.

Showing someone else's layout takes a new grid, not just a new key. In a framework,
give the component a `key` that includes the user.

Start people from a company layout until they make their own:

```ts
const company = await store.load("company/home")

const layout = persist({
  store,
  key: `user/${user.id}/home`,
  initial: company?.record.snapshot,
})
```

On a server, import `createLayoutStore`, `httpRemote` and `parseSnapshot` from
`@relayweave/grids/store`.

### Following progress

```ts
layout.subscribe(() => {
  const { status, unsaved, error } = layout.state
})
await layout.flush() // save now
```

`status` is `idle` (no grid), `loading`, `pending`, `saving`, `saved`, `failed` or
`conflict`. While `loading` the grid is inert, because the stored layout is about to
replace what it shows.

A `conflict` means the stored layout changed since this grid read it. Saving stops
until you call `layout.overwrite()` or `layout.reload()`. Set `onConflict` to
`"local"` or `"remote"` to decide in advance.

If the stored layout cannot be read, the grid keeps working but never saves over it
unless you call `overwrite()`.

### Your own backend

`httpRemote` sends `GET` and `PUT` for one JSON record per key. A 404 means nothing
is stored. Return an `ETag` with both, and answer 412 to a stale `If-Match` or to
`If-None-Match: *` when something is stored already, to have conflicts detected while
saving. Without them, the last save wins. Redirects count as refusals. For anything
else, implement two functions:

```ts
import { LayoutError, type LayoutRemote } from "@relayweave/grids/store"

const remote: LayoutRemote = {
  async load(key) {
    const row = await db.layouts.find(key)
    return row && { record: row.layout, revision: row.version }
  },
  async save(key, record, { revision }) {
    return { revision: await db.layouts.put(key, record, revision) }
  },
}
```

`revision` is what the change was based on: `null` when nothing was stored, and
`undefined` when it should be saved regardless. Throw `new LayoutError("conflict", …)`
when it is out of date, and `"refused"` for anything a retry cannot fix.

### By hand

`grid.save()` returns a `GridSnapshot`: positions, sizes, every column count's
layout, nested grids and item data. The same arrangement gives the same snapshot
on any screen. `data` has to be JSON-safe.

Treat anything you read back as untrusted:

```ts
const result = parseSnapshot(await response.json(), { data: chartSchema })

if (result.ok) grid.load(result.snapshot)
else console.warn(result.issue.path, result.issue.message)
```

Without a validator, item `data` is typed `unknown`.

## Packing

|                        |                                            |
| ---------------------- | ------------------------------------------ |
| `gravity`              | Items rise until they rest on something    |
| `free`                 | Items stay put and move only when hit      |
| `flow` from `/layout`  | A list that wraps; order never changes     |
| `dense` from `/layout` | Like `flow`, filling gaps with later items |

`grid.arrange(dense)` applies one once. Write your own by implementing `Packer`:

```ts
const columnsOnly: Packer = {
  ...gravity,
  move: (items, placement, columns) =>
    gravity.move(
      items,
      {
        ...placement,
        target: { ...placement.target, x: items[placement.index]!.x },
      },
      columns,
    ),
}
```

`@relayweave/grids/layout` has no DOM code, so it also runs on a server.

## Your own interactions

Plugins use the same public API you have. A session previews changes to one item:

```ts
const session = grid.begin("drag", "sales")

session?.preview({ x: 4, y: 0 })
session?.commit() // or cancel(), which restores the layout exactly
```

Previews are always computed from the layout as it was when the session began, so
the result depends on where the item is, not on the path it took.

## Styling

Your widgets are yours: style them as you would anywhere, and `.rg-content` for the
box they sit in. For what the grid draws itself, set variables on `.rg-grid` or
anything around it:

```css
.rg-grid {
  --rg-radius: 12px;
  --rg-focus-ring: 2px solid hotpink;
}
```

| Variable                  | Default                          | Themes                                                                |
| ------------------------- | -------------------------------- | --------------------------------------------------------------------- |
| `--rg-radius`             | `0px`                            | Corners of items, their content and the drop preview. One length      |
| `--rg-focus-ring`         | `2px solid`, text colour         | The focused item, and one that a drop would combine with              |
| `--rg-handle-size`        | `14px`                           | Room to grab a resize handle; never less than `24px` on touch screens |
| `--rg-handle-color`       | Text colour at 60%               | The grip in the bottom corners                                        |
| `--rg-placeholder`        | Text colour at 6%                | Background of the drop preview                                        |
| `--rg-placeholder-border` | `1px dashed`, text colour at 60% | Border of the drop preview                                            |
| `--rg-placeholder-radius` | `--rg-radius`, or `6px`          | Corners of the drop preview alone                                     |

For anything else, use the classes `.rg-grid`, `.rg-item`, `.rg-content`,
`.rg-handle` and `.rg-placeholder`, together with the state they are in:

| Attribute          | On          | While                                                        |
| ------------------ | ----------- | ------------------------------------------------------------ |
| `data-active`      | `.rg-grid`  | An item is on the move: `"drag"`, `"resize"` or `"keyboard"` |
| `data-readonly`    | `.rg-grid`  | The grid is read-only                                        |
| `data-rg-lifted`   | `.rg-item`  | It follows the pointer                                       |
| `data-rg-leaving`  | `.rg-item`  | Letting go would remove it                                   |
| `data-rg-combine`  | `.rg-item`  | Letting go would combine the dragged item with this one      |
| `data-rg-resizing` | `.rg-item`  | It is being resized                                          |
| `data-rg-grabbed`  | `.rg-item`  | It is picked up with the keyboard                            |
| `data-rg-over`     | A drop zone | An item it accepts is over it                                |

```css
.rg-item[data-rg-lifted] > .rg-content {
  box-shadow: 0 12px 32px rgb(0 0 0 / 22%);
}
```

Leave position, size, margin and `translate` of `.rg-item` and `.rg-placeholder` to
the grid, along with the height and padding of `.rg-grid`. The other `--rg-`
variables are how it does that.

### Tailwind and other layers

Library styles sit in the `relayweave-grids` cascade layer, so any rule of yours
outside a layer wins. If your own styles use layers too, say where the grid's
belong. For Tailwind 4 that is after its reset and before its utilities:

```css
@layer theme, base, relayweave-grids, components, utilities;
@import "tailwindcss";
@import "@relayweave/grids/styles.css";
```

## Existing markup

```html
<div id="board">
  <section data-grid-item="sales" data-grid-w="4" data-grid-h="2">…</section>
</div>
```

```ts
import { fromDOM } from "@relayweave/grids/dom"

createGrid(board, { ...fromDOM(board), rowHeight: 80 })
```

## Browser support

Current Chrome, Edge, Firefox and Safari. ES modules only.

## Licence

[Apache-2.0](https://github.com/relayweave/gridsjs/blob/main/LICENSE)
