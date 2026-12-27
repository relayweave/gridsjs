import type { Grid as GridInstance } from "@relayweave/grids"
import { nested } from "@relayweave/grids/nested"
import {
  createLayoutStore,
  type LayoutRecord,
  persist,
} from "@relayweave/grids/persistence"
import { afterEach, expect, it, vi } from "vitest"
import { renderToString } from "vue/server-renderer"
import {
  type App,
  createApp,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
  reactive,
  ref,
  shallowRef,
  vShow,
  withDirectives,
} from "vue"
import {
  Grid,
  GridGroup,
  type GridItem,
  type ItemInput,
  usePersistenceState,
} from "../src/index.js"

let app: App | undefined
let host: HTMLElement

const start = (): ItemInput<{ label: string }>[] => [
  { id: "a", x: 0, y: 0, w: 6, h: 1, data: { label: "one" } },
  { id: "b", x: 6, y: 0, w: 6, h: 1, data: { label: "two" } },
]

afterEach(() => {
  app?.unmount()
  host.remove()
})

async function mount(accept: boolean) {
  const items = ref(start())
  const instance = ref<{ grid: GridInstance<{ label: string }> }>()

  host = document.createElement("div")
  document.body.append(host)
  app = createApp(
    defineComponent({
      setup: () => () =>
        h(
          Grid<{ label: string }>,
          {
            ref: instance as never,
            items: items.value,
            "onUpdate:items": (next: GridItem<{ label: string }>[]) => {
              if (accept) items.value = next
            },
          },
          {
            item: ({ item }: { item: GridItem<{ label: string }> }) =>
              item.data?.label,
          },
        ),
    }),
  )
  app.mount(host)
  await settle()

  return { items, grid: instance.value!.grid }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await nextTick()
}

const text = (): (string | null)[] =>
  [...host.querySelectorAll(".rg-content")].map((node) => node.textContent)

it("binds both ways through a deeply reactive list", async () => {
  const { items, grid } = await mount(true)

  expect(text()).toEqual(["one", "two"])
  grid.update("a", { w: 4 })
  await settle()
  expect(items.value[0]).toMatchObject({ w: 4 })

  items.value[0]!.data!.label = "edited"
  items.value[1] = { ...items.value[1]!, h: 3 }
  await settle()
  expect(text()).toEqual(["edited", "two"])
  expect(grid.get("b")).toMatchObject({ h: 3 })

  items.value.push({ id: "c", data: { label: "three" } })
  await settle()
  expect(text().toSorted()).toEqual(["edited", "three", "two"])
  // The grid's auto-placement made it back to the owner.
  expect(items.value[2]!.x).toBeTypeOf("number")
})

it("reverts a change its owner refuses", async () => {
  const { grid } = await mount(false)

  grid.update("a", { w: 2 })
  expect(grid.get("a")!.w).toBe(2)
  await settle()
  expect(grid.get("a")!.w).toBe(6)
})

it("persists, and settles nested edits without looping", async () => {
  const saves: LayoutRecord[] = []
  const layout = persist<{ label: string }>({
    key: "home",
    store: createLayoutStore({
      data: (value) => value as { label: string },
      remote: {
        load: async () => undefined,
        save: async (_key, record) => void saves.push(record),
      },
    }),
  })
  const items = ref<ItemInput<{ label: string }>[]>([
    { id: "group", x: 0, y: 0, w: 6, h: 3, grid: { items: start() } },
  ])
  const updates = vi.fn<(next: GridItem<{ label: string }>[]) => void>(
    (next) => {
      items.value = next
    },
  )
  const plugins = [nested<{ label: string }>()]

  host = document.createElement("div")
  document.body.append(host)
  app = createApp(
    defineComponent({
      setup() {
        const state = usePersistenceState(layout)

        return () => [
          h("output", state.value.status),
          h(
            Grid<{ label: string }>,
            {
              items: items.value,
              "onUpdate:items": updates,
              persistence: layout,
              plugins,
            },
            {
              item: ({ item }: { item: GridItem<{ label: string }> }) =>
                item.data?.label,
            },
          ),
        ]
      },
    }),
  )
  app.mount(host)
  await settle()
  await vi.waitFor(() =>
    expect(host.querySelector("output")!.textContent).toBe("saved"),
  )
  updates.mockClear()
  items.value[0] = {
    ...items.value[0]!,
    grid: { items: [...items.value[0]!.grid!.items, { id: "c" }] },
  }
  await settle()
  expect(host.querySelectorAll(".rg-nested .rg-item")).toHaveLength(3)
  expect(updates.mock.calls.length).toBeLessThan(3)
  await layout.flush()
  expect(saves).toHaveLength(1)
  expect(saves[0]!.snapshot.items[0]!.grid!.items).toHaveLength(3)
})

it("does not confuse a nested item with an outer one of the same id", async () => {
  host = document.createElement("div")
  document.body.append(host)
  app = createApp(() =>
    h(
      Grid<{ label: string }>,
      {
        items: [
          { id: "a", w: 3, data: { label: "outer" } },
          {
            id: "group",
            w: 6,
            grid: { items: [{ id: "a", data: { label: "inner" } }] },
          },
        ],
        plugins: [nested<{ label: string }>()],
      },
      {
        item: ({ item }: { item: GridItem<{ label: string }> }) =>
          item.data?.label,
      },
    ),
  )
  app.mount(host)
  await settle()
  expect(host.querySelector(".rg-nested")!.textContent).toBe("inner")
})

type Label = { label: string }

const Counter = defineComponent({
  props: { label: { type: String, required: true } },
  setup(props) {
    const count = ref(0)

    return () =>
      h(
        "button",
        { onClick: () => count.value++ },
        `${props.label} ${count.value}`,
      )
  },
})

const renderLabel = ({ item }: { item: GridItem<Label> }) => item.data?.label

function show(view: () => unknown): void {
  host = document.createElement("div")
  document.body.append(host)
  app = createApp({ render: view as never })
  app.mount(host)
}

it("keeps edits made inside a nested layout, in place or through the grid", async () => {
  const grids: GridInstance<Label>[] = []
  const items = ref<ItemInput<Label>[]>([
    { id: "group", x: 0, y: 0, w: 6, h: 3, grid: { items: start() } },
  ])
  const plugins = [
    nested<Label>(),
    {
      name: "spy",
      setup: (grid: GridInstance<Label>) => void grids.push(grid),
    },
  ]

  show(() =>
    h(
      Grid<Label>,
      {
        items: items.value,
        "onUpdate:items": (next: GridItem<Label>[]) => (items.value = next),
        plugins,
      },
      { item: renderLabel },
    ),
  )
  await settle()
  ;(items.value[0]!.grid!.items as ItemInput<Label>[]).push({
    id: "c",
    data: { label: "three" },
  })
  await settle()
  expect(host.querySelectorAll(".rg-nested .rg-item")).toHaveLength(3)

  grids[1]!.update("a", { w: 2 })
  await settle()
  expect(items.value[0]!.grid!.items.map((item) => item.id)).toEqual([
    "a",
    "b",
    "c",
  ])
  expect(host.querySelectorAll(".rg-nested .rg-item")).toHaveLength(3)
})

it("follows edits made in place to the data of items in a group", async () => {
  const items = ref<ItemInput<Label>[]>(start())

  show(() =>
    h(GridGroup<Label>, null, {
      default: () =>
        h(Grid<Label>, {
          items: items.value,
          "onUpdate:items": (next: GridItem<Label>[]) => (items.value = next),
        }),
      item: renderLabel,
    }),
  )
  await settle()
  items.value[0]!.data!.label = "edited"
  await settle()
  expect(text()).toEqual(["edited", "two"])
})

it("keeps widget state when an item crosses grids in a group", async () => {
  const left = ref<{ grid: GridInstance<Label> }>()
  const right = ref<{ grid: GridInstance<Label> }>()
  const owned = ref<ItemInput<Label>[]>(start())
  const other = ref<ItemInput<Label>[]>([])
  const bind = (list: typeof owned, target: typeof left) => ({
    ref: target as never,
    items: list.value,
    "onUpdate:items": (next: GridItem<Label>[]) => (list.value = next),
  })

  show(() =>
    h(GridGroup<Label>, null, {
      default: () => [
        h(Grid<Label>, bind(owned, left)),
        h(Grid<Label>, bind(other, right)),
      ],
      item: ({ item }: { item: GridItem<Label> }) =>
        h(Counter, { label: item.data?.label ?? "" }),
    }),
  )
  await settle()
  host.querySelector("button")!.click()
  await settle()
  const leaving = left.value!.grid.begin("drag", "a")!
  const arriving = right.value!.grid.begin("drag", leaving.item)!

  arriving.preview({ x: 0, y: 0 })
  arriving.commit(leaving)
  await settle()
  expect(right.value!.grid.element.textContent).toBe("one 1")
  expect(owned.value.map((item) => item.id)).toEqual(["b"])
  expect(other.value.map((item) => item.id)).toEqual(["a"])
})

it("loses only the widget whose slot throws", async () => {
  let broken = true
  const items = ref<ItemInput<Label>[]>(start())
  const instance = ref<{ grid: GridInstance<Label> }>()

  show(() =>
    h(
      Grid<Label>,
      {
        ref: instance as never,
        items: items.value,
        "onUpdate:items": (next: GridItem<Label>[]) => (items.value = next),
      },
      {
        item: ({ item }: { item: GridItem<Label> }) => {
          if (broken && item.id === "a") throw new Error("slot broke")

          return item.data?.label
        },
      },
    ),
  )
  app!.config.errorHandler = () => {}

  await settle()
  const { grid } = instance.value!

  expect(grid.element.isConnected).toBe(true)
  broken = false
  items.value = [...items.value, { id: "c", data: { label: "three" } }]
  await settle()
  expect(grid.element.isConnected).toBe(true)
  expect(text()).toContain("three")
})

it("has one element root, so v-show and Transition work", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

  show(() =>
    h("div", [
      withDirectives(
        h(
          Grid<Label>,
          { items: start(), class: "board" },
          { item: renderLabel },
        ),
        [[vShow, false]],
      ),
    ]),
  )
  await settle()
  const root = host.querySelector<HTMLElement>(".board")!

  expect(root.style.display).toBe("none")
  expect(root.querySelector(".rg-grid")).not.toBeNull()
  expect(warn).not.toHaveBeenCalled()
  warn.mockRestore()
})

it("renders one changed widget, not all of them", async () => {
  const many = ref<ItemInput<Label>[]>(
    Array.from({ length: 60 }, (_, i) => ({
      id: `${i}`,
      w: 1,
      h: 1,
      data: { label: `n${i}` },
    })),
  )
  const slot = vi.fn<typeof renderLabel>(renderLabel)

  show(() => h(Grid<Label>, { items: many.value, columns: 12 }, { item: slot }))
  await settle()
  expect(slot).toHaveBeenCalledTimes(60)
  slot.mockClear()
  many.value[3]!.data!.label = "changed"
  await settle()
  expect(slot).toHaveBeenCalledTimes(1)
  expect(text()[3]).toBe("changed")
  many.value[4] = { ...many.value[4]!, data: { label: "replaced" } }
  await settle()
  expect(text()[4]).toBe("replaced")
  expect(slot.mock.calls.length).toBeGreaterThanOrEqual(2)
  expect(slot.mock.calls.length).toBeLessThanOrEqual(3)
})

it("never renders an item its owner has already dropped", async () => {
  const items = ref<ItemInput<Label>[]>(start())
  const errors: unknown[] = []

  show(() => {
    const labels = new Map(items.value.map((item) => [item.id, item.data]))

    return h(
      Grid<Label>,
      {
        items: items.value,
        "onUpdate:items": (next: GridItem<Label>[]) => (items.value = next),
      },
      {
        item: ({ item }: { item: GridItem<Label> }) =>
          labels.get(item.id)!.label.toUpperCase(),
      },
    )
  })
  app!.config.errorHandler = (error) => void errors.push(error)
  await settle()
  items.value = [items.value[1]!]
  await settle()
  expect(errors).toEqual([])
  expect(text()).toEqual(["TWO"])
})

it("starts a keyed remount from nothing", async () => {
  const user = ref("alice")
  const Dashboard = defineComponent({
    props: { user: { type: String, required: true } },
    setup(props) {
      const items = ref<ItemInput<Label>[]>([
        { id: "shared", w: 6, data: { label: props.user } },
      ])

      return () =>
        h(
          Grid<Label>,
          {
            items: items.value,
            "onUpdate:items": (next: GridItem<Label>[]) => (items.value = next),
          },
          {
            item: ({ item }: { item: GridItem<Label> }) =>
              h(Counter, { label: `${props.user}:${item.data?.label}` }),
          },
        )
    },
  })

  show(() => h(Dashboard, { key: user.value, user: user.value }))
  await settle()
  host.querySelector("button")!.click()
  await settle()
  expect(host.textContent).toBe("alice:alice 1")
  user.value = "bob"
  await settle()
  expect(host.textContent).toBe("bob:bob 0")
  expect(host.querySelectorAll(".rg-item")).toHaveLength(1)
})

const view = () =>
  h(Grid<Label>, { items: start(), rowHeight: 40 }, { item: renderLabel })

it("renders on the server and hydrates without complaint", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const html = await renderToString(createSSRApp({ render: view }))

  expect(html).toContain("--rg-reserved")
  host = document.createElement("div")
  host.innerHTML = html
  document.body.append(host)
  app = createSSRApp({ render: view })
  app.mount(host)
  await settle()
  expect(text()).toEqual(["one", "two"])
  expect(warn).not.toHaveBeenCalled()
  warn.mockRestore()
})

it("sees geometry the owner edits in place after the grid handed it a list", async () => {
  const items = ref<ItemInput<Label>[]>(start())
  const instance = ref<{ grid: GridInstance<Label> }>()

  show(() =>
    h(
      Grid<Label>,
      {
        ref: instance as never,
        items: items.value,
        "onUpdate:items": (next: GridItem<Label>[]) => (items.value = next),
      },
      { item: renderLabel },
    ),
  )
  await settle()
  const { grid } = instance.value!

  grid.update("a", { h: 2 })
  await settle()
  ;(items.value[1] as { h: number }).h = 3
  await settle()
  expect(grid.get("b")!.h).toBe(3)
})

it("follows a slot the parent replaces", async () => {
  const title = ref("first")

  show(() => {
    const now = title.value

    return h(Grid<Label>, { items: start() }, { item: () => now })
  })
  await settle()
  expect(text()).toEqual(["first", "first"])
  title.value = "second"
  await settle()
  expect(text()).toEqual(["second", "second"])
})

it("hands a widget the payload as its owner holds it", async () => {
  class Secret {
    readonly #value = "kept"

    read(): string {
      return this.#value
    }
  }

  const items = shallowRef<ItemInput<Secret>[]>([
    { id: "a", x: 0, y: 0, w: 6, h: 1, data: new Secret() },
  ])

  show(() =>
    h(
      Grid<Secret>,
      { items: items.value },
      { item: ({ item }: { item: GridItem<Secret> }) => item.data!.read() },
    ),
  )
  await settle()
  expect(text()).toEqual(["kept"])
})

it("applies an object setting edited in place", async () => {
  const gap = reactive({ row: 10, column: 10 })

  show(() => h(Grid<Label>, { items: start(), gap }, { item: renderLabel }))
  await settle()
  const grid = host.querySelector<HTMLElement>(".rg-grid")!

  expect(grid.style.getPropertyValue("--rg-row-gap")).toBe("10px")
  gap.row = 30
  await settle()
  expect(grid.style.getPropertyValue("--rg-row-gap")).toBe("30px")
})
