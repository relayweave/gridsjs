import { z } from "zod"
import { createGrid, type GridSnapshot, type ItemInput } from "../src/index.js"
import { drag } from "../src/plugins/drag.js"
import { keyboard } from "../src/plugins/keyboard.js"
import {
  createLayoutStore,
  type LayoutRemote,
  type LayoutStore,
  parseSnapshot,
  persist,
} from "../src/persistence/index.js"

/*
 * Compiled by `typecheck`, never run: what the types must infer, and what they
 * must refuse. An unused `@ts-expect-error` fails the build.
 */

interface Chart {
  title: string
}

declare const remote: LayoutRemote
declare const input: unknown
declare const element: HTMLElement
const items: ItemInput<Chart>[] = [{ id: "a", data: { title: "A" } }]

// The payload type flows from the items to the grid and its renderer.
const grid = createGrid(element, {
  items,
  render: (item, content) => {
    content.textContent = item.data?.title ?? ""
  },
  plugins: [drag()],
})

// Named once, it reaches callbacks inside plugins too.
createGrid<Chart>(element, {
  plugins: [
    drag({ accept: (item) => item.data?.title !== "" }),
    keyboard({ messages: { label: (item) => item.data?.title ?? item.id } }),
  ],
})

// A plugin for any data fits every grid; one for other data does not.
const anyData = drag()
const numbers = drag<number>({ accept: (item) => item.data === 1 })

createGrid<Chart>(element, { plugins: [anyData] })
// @ts-expect-error made for a different payload
createGrid<Chart>(element, { plugins: [numbers] })

grid.on("change", ({ updated }) => {
  for (const { item } of updated) item.data?.title satisfies string | undefined
})
// @ts-expect-error wrong payload
grid.add({ data: { title: 1 } })
// @ts-expect-error items are immutable
grid.items[0]!.x = 1
// @ts-expect-error not an event
grid.on("moved", () => {})

// Validators type stored data, however they are written.
createLayoutStore({
  remote,
  data: z.object({ title: z.string() }),
}) satisfies LayoutStore<Chart>
createLayoutStore({
  remote,
  data: (value) => ({ title: String(value satisfies unknown) }),
  meta: (value) => ({ owner: String(value) }),
}) satisfies LayoutStore<Chart, { owner: string }>
createLayoutStore({ remote }) satisfies LayoutStore
// @ts-expect-error a type for stored data needs a validator
createLayoutStore<Chart>({ remote })

const checked = parseSnapshot(input, { data: z.object({ title: z.string() }) })

if (checked.ok) checked.snapshot satisfies GridSnapshot<Chart>
else checked.issue.path satisfies string

const unchecked = parseSnapshot(input)

// @ts-expect-error unvalidated data is unknown
if (unchecked.ok) unchecked.snapshot satisfies GridSnapshot<Chart>
// @ts-expect-error a type for stored data needs a validator
parseSnapshot<Chart>(input)

const layout = persist({
  key: "home",
  store: createLayoutStore({
    remote,
    data: z.object({ title: z.string() }),
    meta: z.object({ owner: z.string() }),
  }),
  meta: { owner: "ben" },
})

createGrid(element, { items, plugins: [layout] })
layout.state.meta?.owner satisfies string | undefined

if (layout.state.status === "conflict") layout.state.error.kind satisfies string
// @ts-expect-error wrong metadata
layout.setMeta({ owner: 1 })
