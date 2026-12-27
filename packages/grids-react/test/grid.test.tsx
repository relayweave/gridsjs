import type { Grid as GridInstance, GridItem } from "@relayweave/grids"
import {
  createLayoutStore,
  type LayoutRemote,
  persist,
  type Persistence,
} from "@relayweave/grids/persistence"
import {
  Activity,
  act,
  createRef,
  StrictMode,
  startTransition,
  Suspense,
  use,
  useState,
} from "react"
import { renderToString } from "react-dom/server"
import { createRoot, hydrateRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  Grid,
  GridGroup,
  type ItemInput,
  usePersistenceState,
} from "../src/index.js"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let host: HTMLElement
let root: Root

beforeEach(() => {
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const start: readonly ItemInput<string>[] = [
  { id: "a", x: 0, y: 0, w: 6, h: 1, data: "one" },
  { id: "b", x: 6, y: 0, w: 6, h: 1, data: "two" },
]

function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0)

  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {label} {count}
    </button>
  )
}

const text = (): (string | null)[] =>
  [...host.querySelectorAll(".rg-content")].map((node) => node.textContent)

const status = () => host.querySelector("output")!.textContent

it("follows its owner's state, in StrictMode, without re-rendering bystanders", async () => {
  const ref = createRef<GridInstance<string>>()
  const renderItem = vi.fn<(item: GridItem<string>) => string>(
    (item) => item.data ?? "",
  )
  const onChange = vi.fn<() => void>()

  function Owner() {
    const [items, setItems] = useState(start)

    return (
      <Grid
        ref={ref}
        items={items}
        onItemsChange={(next) => {
          onChange()
          setItems(next)
        }}
        renderItem={renderItem}
      />
    )
  }

  await act(async () =>
    root.render(
      <StrictMode>
        <Owner />
      </StrictMode>,
    ),
  )
  expect(text()).toEqual(["one", "two"])
  expect(onChange).not.toHaveBeenCalled()

  renderItem.mockClear()
  await act(async () => void ref.current!.update("a", { data: "changed" }))
  expect(text()).toEqual(["changed", "two"])
  expect(renderItem.mock.calls.every(([item]) => item.id === "a")).toBe(true)
  await act(async () => void ref.current!.remove("b"))
  expect(text()).toEqual(["changed"])
})

it("reverts a change its owner refuses", async () => {
  const ref = createRef<GridInstance<string>>()

  await act(async () =>
    root.render(
      <Grid ref={ref} items={start} renderItem={(item) => item.data} />,
    ),
  )
  let attempted: number | undefined

  await act(async () => {
    ref.current!.update("a", { w: 2 })
    attempted = ref.current!.get("a")!.w
  })
  expect(attempted).toBe(2)
  expect(ref.current!.items).toEqual(start)
  await act(async () => void ref.current!.remove("a"))
  expect(text().toSorted()).toEqual(["one", "two"])
})

it("keeps its own state from defaultItems, and applies changed settings", async () => {
  const ref = createRef<GridInstance<string>>()
  const render = (columns: number) =>
    act(async () =>
      root.render(
        <Grid
          ref={ref}
          defaultItems={start}
          columns={columns}
          renderItem={(item) => item.data}
        />,
      ),
    )

  await render(12)
  await act(async () => void ref.current!.remove("a"))
  await render(6)
  expect(ref.current!.columns).toBe(6)
  expect(text()).toEqual(["two"])
})

it("keeps widget state when an item crosses grids in a group", async () => {
  const left = createRef<GridInstance<string>>()
  const right = createRef<GridInstance<string>>()

  await act(async () =>
    root.render(
      <GridGroup<string>
        renderItem={(item) => <Counter label={item.data ?? ""} />}
      >
        <Grid ref={left} defaultItems={start} />
        <Grid ref={right} />
      </GridGroup>,
    ),
  )
  await act(async () => host.querySelector("button")!.click())
  await act(async () => {
    const leaving = left.current!.begin("drag", "a")!
    const arriving = right.current!.begin("drag", leaving.item)!

    arriving.preview({ x: 0, y: 0 })
    arriving.commit(leaving)
  })
  expect(right.current!.element.textContent).toBe("one 1")
})

const ref = createRef<GridInstance<string>>()

function Status({ of }: { of: Persistence<string> }) {
  return <output>{usePersistenceState(of).status}</output>
}

function Board({ layout }: { layout: Persistence<string> }) {
  const [items, setItems] = useState(start)

  return (
    <>
      <Status of={layout} />
      <Grid
        ref={ref}
        items={items}
        onItemsChange={setItems}
        persistence={layout}
        renderItem={(item) => item.data}
      />
    </>
  )
}

const show = (layout: Persistence<string>) =>
  act(async () =>
    root.render(
      <StrictMode>
        <Board layout={layout} />
      </StrictMode>,
    ),
  )

it("loads, saves and switches stored layouts, in StrictMode", async () => {
  const rows = new Map<string, string>()
  const save = vi.fn<LayoutRemote["save"]>(async (key, record) => {
    rows.set(key, JSON.stringify(record))
  })
  const store = createLayoutStore({
    data: String,
    remote: {
      save,
      load: async (key) =>
        rows.has(key) ? { record: JSON.parse(rows.get(key)!) } : undefined,
    },
  })
  const open = (key: string) => persist({ store, key, debounce: 5 })

  const home = open("home")

  await show(home)
  expect(status()).toBe("saved")
  await act(async () => void ref.current!.update("a", { h: 3 }))
  await act(async () => void ref.current!.update("a", { h: 4 }))
  expect(status()).toBe("pending")
  await act(async () => void (await home.flush()))
  expect(status()).toBe("saved")
  expect(save).toHaveBeenCalledTimes(1)

  // Another layout: starts from what is shown, then keeps its own changes.
  await show(open("work"))
  await act(async () => void ref.current!.remove("b"))
  await show(open("home"))
  expect(text()).toEqual(["one", "two"])
  expect(ref.current!.get("a")!.h).toBe(4)
  await show(open("work"))
  expect(text()).toEqual(["one"])
})

function Dashboard({ user }: { user: string }) {
  const [items, setItems] = useState<readonly ItemInput<string>[]>([
    { id: "shared", x: 0, y: 0, w: 6, h: 1, data: user },
  ])

  return (
    <Grid
      ref={ref}
      items={items}
      onItemsChange={setItems}
      renderItem={(item) => <Counter label={`${user}:${item.data}`} />}
    />
  )
}

it("starts a keyed remount from nothing: no widgets, state or layout carry over", async () => {
  await act(async () => root.render(<Dashboard key="alice" user="alice" />))
  await act(async () => host.querySelector("button")!.click())
  await act(async () => void ref.current!.add({ id: "extra", data: "x" }))
  expect(host.textContent).toContain("alice:alice 1")
  await act(async () => root.render(<Dashboard key="bob" user="bob" />))
  expect(host.querySelectorAll("button")).toHaveLength(1)
  expect(host.textContent).toBe("bob:bob 0")
  expect(ref.current!.items.map((item) => item.data)).toEqual(["bob"])
})

it("keeps its layout while Suspense hides it", async () => {
  let created = 0
  let release: (() => void) | undefined

  let block: Promise<void> | undefined
  const plugins = [
    {
      name: "count",
      setup() {
        created++
      },
    },
  ]

  function Content({ label }: { label: string }) {
    if (block) use(block)

    return label
  }

  const view = (tick: number) => (
    <Suspense fallback="loading">
      <Grid
        ref={ref}
        defaultItems={start}
        plugins={plugins}
        renderItem={(item) => <Content key={tick} label={item.id} />}
      />
    </Suspense>
  )

  await act(async () => root.render(view(0)))
  await act(async () => void ref.current!.remove("b"))
  block = new Promise<void>((resolve) => (release = resolve))
  await act(async () => root.render(view(1)))
  expect(host.textContent).toContain("loading")
  block = undefined
  await act(async () => release?.())
  expect(created).toBe(1)
  expect(ref.current!.items.map((item) => item.id)).toEqual(["a"])
  expect(text()).toEqual(["a"])
})

it("keeps widget state when the owner updates in a transition", async () => {
  const left = createRef<GridInstance<string>>()
  const right = createRef<GridInstance<string>>()

  function Owner() {
    const [first, setFirst] = useState(start)
    const [second, setSecond] = useState<readonly ItemInput<string>[]>([])

    return (
      <GridGroup<string>
        renderItem={(item) => <Counter label={item.data ?? ""} />}
      >
        <Grid
          ref={left}
          items={first}
          onItemsChange={(next) => startTransition(() => setFirst(next))}
        />
        <Grid
          ref={right}
          items={second}
          onItemsChange={(next) => startTransition(() => setSecond(next))}
        />
      </GridGroup>
    )
  }

  await act(async () => root.render(<Owner />))
  await act(async () => host.querySelector("button")!.click())
  await act(async () => {
    const leaving = left.current!.begin("drag", "a")!
    const arriving = right.current!.begin("drag", leaving.item)!

    arriving.preview({ x: 0, y: 0 })
    arriving.commit(leaving)
  })
  expect(right.current!.element.textContent).toBe("one 1")
  expect(left.current!.items.map((item) => item.id)).toEqual(["b"])
})

it("never renders an item its owner has already dropped", async () => {
  let drop: (() => void) | undefined

  const errors: unknown[] = []

  function Owner() {
    const [items, setItems] = useState(start)

    drop = () => setItems([items[1]!])
    const labels = new Map(items.map((item) => [item.id, item.data]))

    return (
      <Grid
        items={items}
        onItemsChange={setItems}
        renderItem={(item) => labels.get(item.id)!.toUpperCase()}
      />
    )
  }

  await act(async () => root.render(<Owner />))
  host.addEventListener("error", (event) => errors.push(event))
  await act(async () => drop?.())
  expect(errors).toEqual([])
  expect(text()).toEqual(["TWO"])
})

it("leaves a stored layout alone when its owner will not take it", async () => {
  const stored = {
    snapshot: {
      version: 1,
      columns: 12,
      layouts: {},
      items: [{ id: "a", x: 0, y: 0, w: 6, h: 5, data: "one" }],
    },
  }
  const save = vi.fn<LayoutRemote["save"]>(async () => {})
  const layout = persist({
    key: "fixed",
    debounce: 1,
    store: createLayoutStore({
      data: String,
      remote: { save, load: async () => ({ record: stored }) },
    }),
  })

  await act(async () =>
    root.render(
      <Grid
        ref={ref}
        items={[{ id: "a", x: 0, y: 0, w: 6, h: 1, data: "one" }]}
        persistence={layout}
        renderItem={(item) => item.data}
      />,
    ),
  )
  await vi.waitFor(() => expect(layout.state.status).toBe("saved"))
  await act(async () => void (await layout.flush()))
  expect(ref.current!.get("a")!.h).toBe(1)
  expect(save).not.toHaveBeenCalled()
})

const pair = (first: Persistence<string>, second: Persistence<string>) => (
  <>
    <Grid key="1" defaultItems={start} persistence={first} />
    <Grid key="2" defaultItems={start} persistence={second} />
  </>
)

it("lets two grids swap persistences in one render", async () => {
  const store = createLayoutStore({
    data: String,
    remote: { load: async () => undefined, save: async () => {} },
  })
  const one = persist({ key: "one", store, drafts: false })
  const other = persist({ key: "other", store, drafts: false })
  const errors: unknown[] = []

  window.addEventListener("error", (event) => errors.push(event.error))
  await act(async () => root.render(pair(one, other)))
  await act(async () => root.render(pair(other, one)))
  await act(async () => void (await one.flush()))
  expect(errors).toEqual([])
  expect(one.state.status).not.toBe("failed")
})

it("renders on the server and hydrates without complaint", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {})
  const view = (
    <StrictMode>
      <Grid
        defaultItems={start}
        rowHeight={40}
        renderItem={(item) => item.data}
      />
    </StrictMode>
  )
  const html = renderToString(view)

  expect(html).toContain("--rg-reserved")
  const server = document.createElement("div")

  server.innerHTML = html
  document.body.append(server)
  await act(async () => void hydrateRoot(server, view))
  expect(
    [...server.querySelectorAll(".rg-content")].map((node) => node.textContent),
  ).toEqual(["one", "two"])
  expect(errors).not.toHaveBeenCalled()
  errors.mockRestore()
  server.remove()
})

it("keeps its layout and widget state while Activity hides it", async () => {
  const page = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <Grid
        ref={ref}
        defaultItems={start}
        renderItem={(item) => <Counter label={item.data ?? ""} />}
      />
    </Activity>
  )

  await act(async () => root.render(page("visible")))
  await act(async () => host.querySelector("button")!.click())
  await act(async () => void ref.current!.add({ id: "c", data: "three" }))
  await act(async () => root.render(page("hidden")))
  await act(async () => root.render(page("visible")))
  expect(ref.current!.items.map((item) => item.id)).toEqual(["a", "b", "c"])
  expect(host.querySelector("button")!.textContent).toBe("one 1")
})

it("opens the layout of the persistence it is given, empty or not", async () => {
  const rows = new Map<string, string>()
  const store = createLayoutStore({
    data: String,
    remote: {
      save: async (key, record) => void rows.set(key, JSON.stringify(record)),
      load: async (key) =>
        rows.has(key) ? { record: JSON.parse(rows.get(key)!) } : undefined,
    },
  })
  const page = (layout: Persistence<string>) => (
    <Grid
      ref={ref}
      defaultItems={start}
      persistence={layout}
      renderItem={(item) => item.data}
    />
  )
  const first = persist({ store, key: "first", debounce: 1 })
  const empty = persist({ store, key: "empty", debounce: 1 })

  await act(async () => root.render(page(first)))
  await vi.waitFor(() => expect(first.state.status).toBe("saved"))
  await act(async () => void ref.current!.update("a", { h: 4 }))
  await act(async () => void (await first.flush()))
  await act(async () => root.render(page(empty)))
  await vi.waitFor(() => expect(empty.state.status).toBe("saved"))
  await act(async () => void (await empty.flush()))
  // Nothing is stored under the new key: the grid's own starting layout is
  // shown, and nothing of the old layout is written under the new key.
  expect(ref.current!.get("a")!.h).toBe(1)
  expect([...rows.keys()]).toEqual(["first"])
  await act(async () => root.render(page(first)))
  await vi.waitFor(() => expect(first.state.status).toBe("saved"))
  expect(ref.current!.get("a")!.h).toBe(4)
})

it("never calls a renderer for an item its owner has not accepted", async () => {
  const errors: unknown[] = []

  function Owner() {
    const [items] = useState<readonly ItemInput<string>[]>([])
    const labels = new Map(items.map((item) => [item.id, item.data]))

    return (
      <Grid
        ref={ref}
        items={items}
        onItemsChange={() => {}}
        renderItem={(item) => labels.get(item.id)!.toUpperCase()}
      />
    )
  }

  window.addEventListener("error", (event) => errors.push(event.error))
  await act(async () => root.render(<Owner />))
  await act(async () => void ref.current!.add({ id: "new", data: "x" }))
  expect(errors).toEqual([])
  expect(ref.current!.items).toHaveLength(0)
})

it("puts a change back even when the owner's callback throws", async () => {
  const report = vi.fn<(error: unknown) => void>()

  vi.stubGlobal("reportError", report)
  await act(async () =>
    root.render(
      <Grid
        ref={ref}
        items={start}
        onItemsChange={() => {
          throw new Error("owner broke")
        }}
        renderItem={(item) => item.data}
      />,
    ),
  )
  await act(async () => void ref.current!.update("a", { w: 2 }))
  vi.unstubAllGlobals()
  expect(report).toHaveBeenCalled()
  expect(ref.current!.get("a")!.w).toBe(6)
})

it("lets a keyed replacement reuse the persistence of the grid it replaces", async () => {
  const store = createLayoutStore({
    data: String,
    remote: { load: async () => undefined, save: async () => {} },
  })
  const layout = persist({ key: "shared", store, drafts: false })
  const errors: unknown[] = []

  window.addEventListener("error", (event) => errors.push(event.error))
  const version = (key: number) =>
    act(async () =>
      root.render(<Grid key={key} defaultItems={start} persistence={layout} />),
    )

  await version(1)
  await version(2)
  await version(3)
  expect(errors).toEqual([])
  expect(layout.state.status).not.toBe("failed")
})

it("lets go of a hidden grid that is removed from inside a shadow root", async () => {
  const outer = document.createElement("div")
  const shadow = outer.attachShadow({ mode: "open" })
  const mounted = document.createElement("div")

  shadow.append(mounted)
  document.body.append(outer)
  const store = createLayoutStore({
    data: String,
    remote: { load: async () => undefined, save: async () => {} },
  })
  const layout = persist({ key: "shadowed", store, drafts: false })
  const inner = createRoot(mounted)
  const page = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <Grid defaultItems={start} persistence={layout} />
    </Activity>
  )

  await act(async () => inner.render(page("visible")))
  await act(async () => inner.render(page("hidden")))
  await act(async () => inner.unmount())
  await vi.waitFor(() => expect(layout.state.status).toBe("idle"))
  outer.remove()
})
