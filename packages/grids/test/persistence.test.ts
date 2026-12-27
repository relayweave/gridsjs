import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createGrid, type Grid, type GridOptions } from "../src/index.js"
import {
  createLayoutStore,
  httpRemote,
  LayoutError,
  type LayoutStore,
  type LayoutRecord,
  type LayoutRemote,
  parseSnapshot,
  persist,
  type Persistence,
  type PersistOptions,
} from "../src/persistence/index.js"
import { nested } from "../src/plugins/nested.js"
import { cells } from "./support.js"

const Chart = z.object({ title: z.string() })

type Chart = z.infer<typeof Chart>

const two = [
  { id: "a", x: 0, y: 0, w: 6, h: 2, data: { title: "A" } },
  { id: "b", x: 6, y: 0, w: 6, h: 2, data: { title: "B" } },
]
const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

/** A server with revisions, whose next answers can be made to fail or wait. */
class FakeServer implements LayoutRemote {
  readonly rows = new Map<string, { record: unknown; revision: string }>()
  readonly saves: LayoutRecord[] = []
  fail: LayoutError | undefined
  gate: Promise<void> | undefined
  #revision = 0

  load = vi.fn<LayoutRemote["load"]>(async (key) => {
    await this.gate

    if (this.fail) throw this.fail

    return this.rows.get(key)
  })

  save = vi.fn<LayoutRemote["save"]>(async (key, record, { revision }) => {
    await this.gate

    if (this.fail) throw this.fail
    const current = this.rows.get(key)?.revision

    if (revision !== undefined && revision !== (current ?? null)) {
      throw new LayoutError("conflict", "newer version stored")
    }

    this.saves.push(record)

    return { revision: this.put(key, record) }
  })

  put(key: string, record: unknown): string {
    const revision = String(++this.#revision)

    this.rows.set(key, { record: viaJson(record), revision })

    return revision
  }
}

let element: HTMLElement
let grids: Grid[]
let server: FakeServer
const errors: unknown[] = []

function attach<M = unknown>(
  options: Partial<PersistOptions<Chart, M>> = {},
  gridOptions: GridOptions<Chart> = {},
): { grid: Grid<Chart>; layout: Persistence<Chart, M> } {
  const layout = persist<Chart, M>({
    store: createLayoutStore({
      remote: server,
      data: Chart,
    }) as LayoutStore<Chart, unknown> as LayoutStore<Chart, M>,
    key: "home",
    onError: (error) => errors.push(error),
    ...options,
  })
  const target = document.createElement("div")

  element.append(target)
  const grid = createGrid<Chart>(target, {
    rowHeight: 50,
    animate: false,
    items: two,
    ...gridOptions,
    plugins: [...(gridOptions.plugins ?? []), layout],
  })

  grids.push(grid as Grid)

  return { grid, layout }
}

const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  element = document.createElement("div")
  document.body.append(element)
  server = new FakeServer()
  grids = []
  errors.length = 0
})

afterEach(() => {
  for (const grid of grids) grid.destroy()
  element.remove()
  vi.useRealTimers()
})

const nestedOf = (grid: Grid) =>
  grid.save().items.find((item) => item.id === "group")!.grid!

const plain = (items: GridOptions["items"], columns = 12): Grid => {
  const target = document.createElement("div")

  element.append(target)
  const grid = createGrid(target, {
    columns,
    animate: false,
    ...(items ? { items } : {}),
    plugins: [nested()],
  })

  grids.push(grid)

  return grid
}

describe("snapshots", () => {
  const tree = [
    {
      id: "group",
      x: 0,
      y: 0,
      w: 6,
      h: 4,
      print: { hide: true },
      grid: {
        items: [
          { id: "x", x: 0, y: 0, w: 3, h: 1, data: { title: "X" } },
          { id: "y", x: 3, y: 0, w: 3, h: 1, minW: 2 },
        ],
      },
    },
    { id: "c", x: 6, y: 0, w: 6, h: 1, locked: true, autoHeight: 4 },
  ]

  it("round-trips items, column layouts, nested grids and data", () => {
    const grid = plain(tree)

    grid.configure({ columns: 1 })
    grid.update("c", { y: 0 })
    const saved = grid.save()
    const parsed = parseSnapshot(viaJson(saved))

    expect(parsed).toEqual({ ok: true, snapshot: viaJson(saved) })

    if (!parsed.ok) return
    const copy = plain([])

    copy.load(parsed.snapshot)
    expect(copy.save()).toEqual(saved)
    expect(cells(copy.items)).toMatchObject({ group: [0, 0, 6, 4] })
    copy.configure({ columns: 1 })
    expect(cells(copy.items)).toMatchObject({ c: [0, 0, 1, 1] })
  })

  it("does not depend on the screen it was taken on", () => {
    const grid = plain(tree)
    const wide = JSON.stringify(grid.save())

    grid.configure({ columns: 1 })
    expect(JSON.stringify(grid.save())).toBe(wide)
  })

  it("keeps a nested arrangement that is edited, and first seen, on a phone", () => {
    const phone = plain([], 1)

    phone.load({ version: 1, columns: 12, items: tree, layouts: {} })
    const child = phone.elementOf("group")!.querySelector(".rg-nested")!

    expect(child.querySelectorAll(".rg-item")).toHaveLength(2)

    phone.update("group", { h: 5 })
    const desktop = plain([])

    desktop.load(phone.save())
    expect(nestedOf(desktop).items).toMatchObject([
      { id: "x", x: 0, w: 3 },
      { id: "y", x: 3, w: 3 },
    ])
  })

  it("validates and types item data with a schema or a function", () => {
    const snapshot = { version: 1, columns: 12, items: two, layouts: {} }
    const bad = {
      ...snapshot,
      items: [two[0], { ...two[1], data: { title: 7 } }],
    }
    const good = parseSnapshot(snapshot, { data: Chart })

    expect(good.ok && good.snapshot.items[0]!.data?.title.toUpperCase()).toBe(
      "A",
    )
    expect(parseSnapshot(bad, { data: Chart })).toMatchObject({
      ok: false,
      issue: { kind: "data", path: "items[1].data" },
    })
    expect(
      parseSnapshot(bad, {
        data(value) {
          throw new Error(`no ${typeof value}`)
        },
      }),
    ).toMatchObject({ issue: { kind: "data", message: "no object" } })
  })

  const base = { version: 1, columns: 12, items: [], layouts: {} }
  const item = { id: "a", x: 0, y: 0, w: 1, h: 1 }
  const deep = (levels: number): unknown =>
    levels === 0 ? item : { ...item, grid: { items: [deep(levels - 1)] } }

  it.each([
    ["nothing", undefined, "shape", ""],
    ["a list", [], "shape", ""],
    ["a newer version", { ...base, version: 2 }, "version", "version"],
    ["no version", { ...base, version: undefined }, "shape", "version"],
    ["zero columns", { ...base, columns: 0 }, "shape", "columns"],
    ["endless columns", { ...base, columns: 1e9 }, "limit", "columns"],
    ["items as object", { ...base, items: {} }, "shape", "items"],
    ["no id", { ...base, items: [{ ...item, id: 5 }] }, "shape", "items[0].id"],
    ["twins", { ...base, items: [item, item] }, "shape", "items[1].id"],
    ["text", { ...base, items: [{ ...item, w: "1" }] }, "shape", "items[0].w"],
    [
      "a truthy flag",
      { ...base, items: [{ ...item, locked: 1 }] },
      "shape",
      "items[0].locked",
    ],
    [
      "a bad layout",
      { ...base, layouts: { "6": { a: { ...item, y: null } } } },
      "shape",
      'layouts["6"]["a"].y',
    ],
    [
      "a named layout",
      { ...base, layouts: { big: {} } },
      "shape",
      'layouts["big"]',
    ],
  ])("rejects %s", (_name, input, kind, path) => {
    expect(parseSnapshot(input)).toMatchObject({
      ok: false,
      issue: { kind, path },
    })
  })

  it("bounds what a hostile payload can cost", () => {
    const many = Array.from({ length: 6000 }, (_, i) => ({
      ...item,
      id: `${i}`,
    }))

    expect(parseSnapshot({ ...base, items: many })).toMatchObject({
      issue: { kind: "limit" },
    })
    expect(parseSnapshot({ ...base, items: [deep(20)] })).toMatchObject({
      issue: { kind: "limit" },
    })
    const huge = parseSnapshot({
      ...base,
      items: [{ ...item, y: 1e15, h: 1e15, w: -4 }],
    })

    expect(huge.ok && huge.snapshot.items[0]).toMatchObject({
      y: 10_000,
      h: 10_000,
      w: 1,
    })
  })

  it("counts minimum heights, and refuses holes", () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      ...item,
      id: `${i}`,
      minH: 10_000,
    }))

    expect(parseSnapshot({ ...base, items })).toMatchObject({
      issue: { kind: "limit" },
    })
    expect(parseSnapshot({ ...base, items: Array(1) })).toMatchObject({
      issue: { kind: "shape", path: "items[0]" },
    })
    // Ordinary JSON, although it has the looks of a promise.
    const data: unknown = JSON.parse('{ "then": 1 }')

    expect(
      parseSnapshot(
        { ...base, items: [{ ...item, data }] },
        { data: (value) => value },
      ).ok,
    ).toBe(true)
  })

  it("refuses a pile no page could show, and validators that wait", () => {
    const tall = Array.from({ length: 4000 }, (_, i) => ({
      ...item,
      id: `${i}`,
      h: 9000,
    }))

    expect(parseSnapshot({ ...base, items: tall })).toMatchObject({
      issue: { kind: "limit", path: "items" },
    })
    const layouts = { "6": Object.fromEntries(tall.map((i) => [i.id, i])) }

    expect(parseSnapshot({ ...base, layouts })).toMatchObject({
      issue: { kind: "limit" },
    })
    const items = [{ ...item, data: 1 }]

    expect(
      parseSnapshot({ ...base, items }, { data: async () => "later" }),
    ).toMatchObject({ issue: { kind: "data" } })
    expect(
      parseSnapshot(
        { ...base, items },
        {
          data: {
            "~standard": {
              version: 1,
              vendor: "x",
              validate() {
                throw new Error("broken schema")
              },
            },
          },
        },
      ),
    ).toMatchObject({ issue: { kind: "data", message: "broken schema" } })
  })

  it("copies only known fields, and survives prototype keys", () => {
    const input = JSON.parse(
      '{"version":1,"columns":12,"evil":1,"items":[{"id":"__proto__","x":0,"y":0,"w":1,"h":1,"onclick":"x"}],"layouts":{"6":{"__proto__":{"x":1,"y":0,"w":1,"h":1}}}}',
    ) as unknown
    const result = parseSnapshot(input)

    if (!result.ok) throw new Error(result.issue.message)
    expect(result.snapshot).not.toHaveProperty("evil")
    expect(result.snapshot.items[0]).not.toHaveProperty("onclick")
    const grid = plain([])

    grid.load(result.snapshot)
    grid.configure({ columns: 6 })
    expect(grid.items[0]).toMatchObject({ id: "__proto__", x: 1 })
    expect(({} as { x?: number }).x).toBeUndefined()
  })
})

describe("saving", () => {
  it("turns a burst of changes into one request", async () => {
    const { grid, layout } = attach({ meta: { scope: "user", user: 42 } })

    await settle()
    expect(layout.state).toMatchObject({ status: "saved", unsaved: false })

    for (let w = 2; w <= 6; w++) {
      grid.update("a", { w, x: 0 })
      grid.update("b", { h: w })
      await settle(300)
    }

    expect(layout.state).toMatchObject({ status: "pending", unsaved: true })
    expect(server.save).not.toHaveBeenCalled()
    await settle(1000)
    expect(server.save).toHaveBeenCalledTimes(1)
    expect(server.saves[0]).toEqual({
      snapshot: grid.save(),
      meta: { scope: "user", user: 42 },
    })
    expect(layout.state).toMatchObject({ status: "saved", unsaved: false })
  })

  it("does not wait forever while changes keep coming", async () => {
    const { grid } = attach({ debounce: 1000, maxWait: 3000 })

    await settle()

    for (let i = 0; i < 8; i++) {
      grid.update("a", { h: 1 + (i % 3) })
      await settle(500)
    }

    expect(server.save).toHaveBeenCalledTimes(1)
  })

  it("never calls the server when nothing changed in the end", async () => {
    server.put("home", { snapshot: attachSnapshot() })
    const { grid, layout } = attach()

    await settle()
    grid.update("a", { h: 5 })
    grid.update("a", { h: 2 })
    await settle(5000)
    grid.configure({ columns: 1 })
    grid.configure({ columns: 12 })
    await layout.flush()
    await settle(5000)
    expect(server.save).not.toHaveBeenCalled()
    expect(localStorage).toHaveLength(0)
    expect(layout.state.status).toBe("saved")
  })

  it("sends one request at a time, then whatever changed meanwhile", async () => {
    const { grid, layout } = attach()
    const { promise, resolve } = Promise.withResolvers<void>()

    await settle()
    server.gate = promise
    grid.update("a", { h: 3 })
    await settle(1000)
    grid.update("a", { h: 4 })
    await settle(5000)
    expect(server.save).toHaveBeenCalledTimes(1)
    resolve()
    await settle(1000)
    expect(server.saves.map((save) => save.snapshot.items[0]!.h)).toEqual([
      3, 4,
    ])
    expect(layout.state.status).toBe("saved")
  })

  it("flushes on demand, and when the page or grid goes away", async () => {
    const { grid, layout } = attach()

    await settle()
    grid.update("a", { h: 3 })
    expect(await layout.flush()).toMatchObject({ status: "saved" })
    grid.update("a", { h: 4 })
    window.dispatchEvent(new Event("pagehide"))
    await settle()
    expect(server.save.mock.lastCall![2].keepalive).toBe(true)
    grid.update("a", { h: 5 })
    grid.destroy()
    await settle()
    expect(server.saves.map((save) => save.snapshot.items[0]!.h)).toEqual([
      3, 4, 5,
    ])
    expect(localStorage).toHaveLength(0)
  })

  it("saves changed metadata, and reads it back when given a validator", async () => {
    const store = createLayoutStore({
      remote: server,
      data: Chart,
      meta: z.object({ name: z.string() }),
    })
    const first = attach({ store, meta: { name: "Mine" } })

    await settle()
    first.layout.setMeta({ name: "Ours" })
    await settle(1000)
    first.grid.destroy()
    const second = attach({ store, meta: { name: "Default" } })

    await settle()
    expect(second.layout.state.meta?.name).toBe("Ours")
    expect(server.save).toHaveBeenCalledTimes(1)
  })
})

/** The snapshot of the standard two items. */
function attachSnapshot(items = two) {
  const target = document.createElement("div")
  const grid = createGrid(target, { items })
  const snapshot = grid.save()

  grid.destroy()

  return snapshot
}

describe("loading", () => {
  const stored = [{ ...two[0]!, w: 12, h: 7 }, two[1]!]

  it("shows the stored layout, holding the grid still until it arrives", async () => {
    server.put("home", { snapshot: attachSnapshot(stored) })
    const { grid, layout } = attach()

    expect(layout.state.status).toBe("loading")
    expect(grid.element.inert).toBe(true)
    await settle()
    expect(grid.element.inert).toBe(false)
    expect(grid.get("a")).toMatchObject({ w: 12, h: 7 })
    await settle(20_000)
    expect(server.save).not.toHaveBeenCalled()
  })

  it("uses the initial layout when nothing is stored", async () => {
    const { grid } = attach({ initial: [two[1]!] })

    await settle()
    expect(cells(grid.items)).toEqual({ b: [6, 0, 6, 2] })
  })

  it("never overwrites stored data it could not read", async () => {
    server.put("home", { snapshot: { version: 9 } })
    const { grid, layout } = attach()

    await settle()
    expect(layout.state).toMatchObject({
      status: "failed",
      error: { kind: "invalid" },
    })
    grid.update("a", { h: 3 })
    await settle(60_000)
    expect(server.load).toHaveBeenCalledTimes(1)
    await layout.flush()
    expect(server.save).not.toHaveBeenCalled()

    expect(await layout.overwrite()).toMatchObject({ status: "saved" })
    expect(server.saves).toHaveLength(1)
  })
})

describe("failure and recovery", () => {
  const offline = new LayoutError("unavailable", "offline")

  it("retries with growing pauses, and at once when back online", async () => {
    const { grid, layout } = attach()

    await settle()
    server.fail = offline
    grid.update("a", { h: 3 })
    await settle(1000)
    expect(layout.state).toMatchObject({ status: "failed", unsaved: true })
    await settle(8000)
    const attempts = server.save.mock.calls.length

    expect(attempts).toBeGreaterThan(2)
    expect(attempts).toBeLessThan(6)
    server.fail = undefined
    window.dispatchEvent(new Event("online"))
    await settle()
    expect(layout.state).toMatchObject({ status: "saved", unsaved: false })
    expect(errors.length).toBe(attempts)
  })

  it("does not retry what the server refused", async () => {
    const { grid, layout } = attach()

    await settle()
    server.fail = new LayoutError("refused", "403")
    grid.update("a", { h: 3 })
    await settle(120_000)
    expect(server.save).toHaveBeenCalledTimes(1)
    expect(layout.state).toMatchObject({ status: "failed", unsaved: true })
  })

  it("recovers unsaved changes after the page died", async () => {
    const first = attach()

    await settle()
    server.fail = offline
    first.grid.update("a", { h: 6 })
    await settle(1000)
    expect(localStorage).toHaveLength(1)
    // Died: nothing was cleaned up, and this is a new page.
    const second = attach()

    await settle()
    expect(second.grid.get("a")!.h).toBe(6)
    expect(second.layout.state).toMatchObject({ status: "failed" })
    server.fail = undefined
    await settle(5000)
    expect(second.layout.state.status).toBe("saved")
    expect(server.saves.at(-1)!.snapshot.items[0]!.h).toBe(6)
  })

  it("recognises a save that arrived although the page never heard back", async () => {
    const first = attach()

    await settle()
    server.save.mockImplementationOnce(async (key, record) => {
      server.put(key, record)

      return new Promise(() => {})
    })
    first.grid.update("a", { h: 6 })
    await settle(1000)
    first.grid.update("a", { h: 7 })
    await settle()
    const second = attach()

    await settle(1000)
    expect(second.layout.state.status).toBe("saved")
    expect(server.saves.at(-1)!.snapshot.items[0]!.h).toBe(7)
  })

  it("discards a tampered draft and carries on", async () => {
    localStorage.setItem(
      "relayweave-grids:home",
      '{"bases":[null],"record":{"snapshot":{"version":1,"columns":-1}}}',
    )
    const { layout } = attach()

    await settle()
    expect(layout.state.status).toBe("saved")
    expect(errors).toHaveLength(1)
    expect(localStorage).toHaveLength(0)
  })

  it("keeps saving when storage is full", async () => {
    const drafts = {
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new Error("quota")
      },
    }
    const { grid, layout } = attach({ drafts })

    await settle()
    grid.update("a", { h: 3 })
    await settle(1000)
    expect(layout.state.status).toBe("saved")
    expect(server.saves).toHaveLength(1)
  })

  it("gives up on a request that never answers", async () => {
    const { grid, layout } = attach({
      store: createLayoutStore({ remote: server, data: Chart, timeout: 20 }),
    })

    await settle()
    server.save.mockImplementationOnce(() => new Promise(() => {}))
    grid.update("a", { h: 3 })
    await settle(1000)
    // AbortSignal.timeout runs on the real clock.
    vi.useRealTimers()
    await vi.waitFor(() => expect(layout.state.status).toBe("failed"))
  })
})

const storedHeight = (): number =>
  (server.rows.get("home")!.record as LayoutRecord).snapshot.items[0]!.h

describe("moving between grids", () => {
  it("never mistakes a new grid for the one it was saving", async () => {
    const { grid, layout } = attach()

    await settle()
    const { promise, resolve } = Promise.withResolvers<void>()

    server.gate = promise
    grid.update("a", { h: 6 })
    await settle(1000)
    grid.update("a", { h: 7 })
    grid.destroy()
    const target = document.createElement("div")
    const next = createGrid<Chart>(target, { plugins: [layout] })

    grids.push(next as Grid)
    resolve()
    server.gate = undefined
    await settle(5000)
    expect(cells(next.items)).toMatchObject({ a: [0, 0, 6, 7] })
    expect(server.saves.at(-1)!.snapshot.items).toHaveLength(2)
    expect(server.saves.at(-1)!.snapshot.items[0]!.h).toBe(7)
  })

  it("keeps edits made offline even without storage", async () => {
    server.put("home", { snapshot: attachSnapshot() })
    server.fail = new LayoutError("unavailable", "offline")
    const { grid, layout } = attach({ drafts: false, onConflict: "local" })

    await settle()
    grid.update("a", { h: 5 })
    server.fail = undefined
    await settle(5000)
    expect(grid.get("a")!.h).toBe(5)
    expect(layout.state.status).toBe("saved")
    expect(server.saves.at(-1)!.snapshot.items[0]!.h).toBe(5)
  })

  it("saves a desktop edit that a phone cannot see", async () => {
    const items = [{ id: "a", x: 0, y: 0, w: 3, h: 1, data: { title: "A" } }]
    const { grid, layout } = attach({}, { items })

    await settle()
    grid.configure({ columns: 1 })
    grid.load({
      version: 1,
      columns: 12,
      items: [{ ...items[0]!, x: 6 }],
      layouts: {},
    })
    await settle(1000)
    expect(layout.state.status).toBe("saved")
    expect(server.saves.at(-1)!.snapshot.items[0]!.x).toBe(6)
  })
})

describe("conflicts", () => {
  const theirs = [{ ...two[0]!, h: 9 }, two[1]!]

  async function collide(onConflict?: "ask" | "local" | "remote") {
    server.put("home", { snapshot: attachSnapshot() })
    const attached = attach(onConflict ? { onConflict } : {})

    await settle()
    server.put("home", { snapshot: attachSnapshot(theirs) })
    attached.grid.update("a", { h: 4 })
    await settle(3000)

    return attached
  }

  it("asks by default, and saves nothing until told", async () => {
    const { grid, layout } = await collide()

    expect(layout.state).toMatchObject({ status: "conflict", unsaved: true })
    grid.update("a", { h: 5 })
    await settle(30_000)
    expect(storedHeight()).toBe(9)
    expect(await layout.overwrite()).toMatchObject({ status: "saved" })
    expect(storedHeight()).toBe(5)
  })

  it("can take theirs", async () => {
    const { grid, layout } = await collide()

    expect(await layout.reload()).toMatchObject({
      status: "saved",
      unsaved: false,
    })
    expect(grid.get("a")!.h).toBe(9)
  })

  it("can decide by itself", async () => {
    const local = await collide("local")

    expect(local.layout.state.status).toBe("saved")
    expect(storedHeight()).toBe(4)
    local.grid.destroy()
    server.rows.clear()
    const remote = await collide("remote")

    expect(remote.layout.state.status).toBe("saved")
    expect(remote.grid.get("a")!.h).toBe(9)
  })

  it("keeps local work when reloading fails", async () => {
    const { layout } = await collide()

    server.fail = new LayoutError("unavailable", "offline")
    expect(await layout.reload()).toMatchObject({
      status: "failed",
      unsaved: true,
    })
    expect(localStorage).toHaveLength(1)
  })
})

const change = (grid: Grid<Chart>, h: number): boolean =>
  grid.update("a", { h })

describe("edge cases", () => {
  it("keeps a conflict a conflict, whatever is edited or reloaded", async () => {
    server.put("home", { snapshot: attachSnapshot() })
    const first = attach()

    await settle()
    server.put("home", {
      snapshot: attachSnapshot([{ ...two[0]!, h: 9 }, two[1]!]),
    })
    change(first.grid, 4)
    await settle(1000)
    change(first.grid, 5)
    await settle(1000)
    const second = attach()

    await settle(5000)
    expect(second.layout.state.status).toBe("conflict")
    expect(second.grid.get("a")!.h).toBe(5)
    expect(storedHeight()).toBe(9)
  })

  it("does not create over something created meanwhile", async () => {
    const { grid, layout } = attach()

    await settle()
    server.put("home", {
      snapshot: attachSnapshot([{ ...two[0]!, h: 9 }, two[1]!]),
    })
    change(grid, 4)
    await settle(3000)
    expect(layout.state.status).toBe("conflict")
    expect(storedHeight()).toBe(9)
  })

  it("does not carry one layout over into another key", async () => {
    server.put("home", {
      snapshot: attachSnapshot([{ ...two[0]!, h: 9 }]),
    })
    const { grid, layout } = attach({}, { plugins: [] })

    await settle()
    expect(grid.get("a")!.h).toBe(9)
    grid.destroy()
    const target = document.createElement("div")
    const bare = createGrid<Chart>(target, { items: two })
    const store = createLayoutStore({ remote: server, data: Chart })
    const leaveHome = persist({ store, key: "home" }).connect(bare)

    await settle()
    expect(bare.items).toHaveLength(1)
    leaveHome()
    const leaveEmpty = persist({ store, key: "empty" }).connect(bare)

    await settle()
    expect(cells(bare.items)).toEqual(cells(attachSnapshot().items))
    leaveEmpty()
    bare.destroy()
    expect(layout.state.status).toBe("idle")
  })

  it("lays out the initial list for the grid's own width, not the phone's", async () => {
    const { grid } = attach({ initial: two }, { items: [], columns: 12 })

    grid.configure({ columns: 1 })
    await settle()
    expect(cells(grid.itemsFor(12))).toEqual(cells(two))
  })

  it("belongs to one grid, which has one persistence", () => {
    const { grid, layout } = attach()
    const target = document.createElement("div")
    const other = persist({
      store: createLayoutStore({ remote: server }),
      key: "other",
    })

    expect(() => other.connect(grid as Grid)).toThrow(/already/)
    expect(() => createGrid(target, { plugins: [layout] })).toThrow(/already/)
    grid.destroy()
    const next = createGrid(target, { plugins: [other] })

    grids.push(next)
    expect(other.state.status).toBe("loading")
  })

  it("does not save because content was measured", async () => {
    server.put("home", { snapshot: attachSnapshot() })
    const { grid } = attach()

    await settle()
    grid.update("a", { h: 6 }, { source: "content" })
    grid.configure({ columns: 1 })
    await settle(5000)
    grid.destroy()
    await settle(5000)
    expect(server.save).not.toHaveBeenCalled()
  })

  it("does not save what an owner refused, however often", async () => {
    server.put("home", {
      snapshot: attachSnapshot([{ ...two[0]!, h: 9 }]),
    })
    const { grid, layout } = attach()
    const refuse = () => grid.setItems(two, { source: "revert" })

    await settle()
    refuse()
    grid.remove("a")
    refuse()
    await layout.flush()
    expect(server.save).not.toHaveBeenCalled()
    grid.update("a", { h: 3 })
    await layout.flush()
    expect(storedHeight()).toBe(3)
  })

  it("is not confused by a server that adds fields of its own", async () => {
    const { grid, layout } = attach()

    server.save.mockImplementation(async (key, record, { revision }) => {
      const current = server.rows.get(key)?.revision ?? null

      if (revision !== undefined && revision !== current) {
        throw new LayoutError("conflict", "changed")
      }

      server.put(key, { _id: 1, ...record })

      throw new LayoutError("unavailable", "answer lost")
    })
    await settle()
    change(grid, 4)
    await settle(1000)
    change(grid, 5)
    server.save.mockImplementation(async (key, record, { revision }) => {
      if (revision !== server.rows.get(key)?.revision) {
        throw new LayoutError("conflict", "changed")
      }

      return { revision: server.put(key, { _id: 1, ...record }) }
    })
    await settle(10_000)
    expect(layout.state.status).toBe("saved")
    expect(storedHeight()).toBe(5)
  })

  it("does not keep retrying what cannot be stored", async () => {
    const { grid, layout } = attach()

    await settle()
    const loop: Record<string, unknown> = { title: "x" }

    loop["self"] = loop
    grid.update("a", { data: loop as never })
    await settle(60_000)
    expect(layout.state).toMatchObject({
      status: "failed",
      error: { kind: "invalid" },
    })
    grid.update("a", { data: { title: "fine" } })
    grid.configure({ columns: 300 })
    grid.update("a", { x: 280 })
    await settle(60_000)
    expect(layout.state).toMatchObject({ error: { kind: "invalid" } })
    expect(server.save).not.toHaveBeenCalled()
  })

  it("restores what the element's inert was, and starts nothing when gone", async () => {
    const target = document.createElement("div")

    target.inert = true
    const { layout } = attach({ key: "x" })
    const grid = createGrid(target, {
      plugins: [
        persist({ store: createLayoutStore({ remote: server }), key: "y" }),
      ],
    })

    grid.destroy()
    grids[0]!.destroy()
    await settle(5000)
    expect(target.inert).toBe(true)
    expect(server.load).not.toHaveBeenCalled()
    expect(layout.state.status).toBe("idle")
  })

  it("survives listeners that throw or subscribe again", async () => {
    const reported = vi.fn<() => void>()

    vi.stubGlobal("reportError", reported)
    const { grid, layout } = attach({
      onError() {
        throw new Error("handler")
      },
    })
    const seen = vi.fn<() => void>()
    const again = (): void => {
      stop()
      stop = layout.subscribe(again)
      seen()
    }

    let stop = layout.subscribe(again)

    layout.subscribe(() => {
      throw new Error("listener")
    })
    await settle()
    server.fail = new LayoutError("refused", "no")
    change(grid, 4)
    await settle(1000)
    expect(layout.state.status).toBe("failed")
    expect(seen.mock.calls.length).toBeLessThan(8)
    expect(reported).toHaveBeenCalled()
    grid.destroy()
    await settle()
    vi.unstubAllGlobals()
  })
})

const theirs = (h: number) => ({
  snapshot: attachSnapshot([{ ...two[0]!, h }, two[1]!]),
})

describe("deciding for good", () => {
  const refused = new LayoutError("refused", "no")
  const offline = new LayoutError("unavailable", "offline")

  it("an overwrite that failed does not count for later edits", async () => {
    server.put("home", theirs(2))
    const { grid, layout } = attach()

    await settle()
    change(grid, 3)
    server.fail = refused
    await layout.overwrite()
    server.fail = undefined
    server.put("home", theirs(9))
    change(grid, 4)
    await settle(5000)
    expect(layout.state.status).toBe("conflict")
    expect(storedHeight()).toBe(9)
    await layout.overwrite()
    expect(storedHeight()).toBe(4)
  })

  it("never saves over something newer it failed to reload", async () => {
    server.put("home", theirs(2))
    const { grid, layout } = attach()

    await settle()
    server.put("home", { snapshot: { version: 2 } })
    await layout.reload()
    change(grid, 9)
    await settle(60_000)
    expect(server.save).not.toHaveBeenCalled()
    expect(layout.state).toMatchObject({ unsaved: true, status: "failed" })
  })

  it("does not save what a reload throws away", async () => {
    server.put("home", theirs(2))
    const { grid, layout } = attach()
    const { promise, reject } = Promise.withResolvers<void>()

    await settle()
    server.gate = promise
    change(grid, 4)
    await settle(1000)
    change(grid, 5)
    const reloaded = layout.reload()

    await settle(3000)
    server.gate = undefined
    reject(offline)
    await reloaded
    expect(server.save).toHaveBeenCalledTimes(1)
    expect(grid.get("a")!.h).toBe(2)
  })

  it("drops metadata along with the rest when the remote wins", async () => {
    server.put("home", { ...theirs(2), meta: "base" })
    const { grid, layout } = attach({ onConflict: "remote" })

    await settle()
    server.put("home", { ...theirs(4), meta: "theirs" })
    layout.setMeta("ours")
    await settle(5000)
    expect(layout.state).toMatchObject({ status: "saved", meta: "theirs" })
    server.put("home", { ...theirs(5), meta: "newer" })
    layout.setMeta("ours")
    grid.destroy()
    await layout.flush()
    expect(server.saves).toHaveLength(0)
  })

  it("does not put old metadata back on the next visit", async () => {
    const { grid, layout } = attach()

    await settle()
    layout.setMeta("mine")
    grid.destroy()
    await settle()
    expect(server.saves.at(-1)!.meta).toBe("mine")
    server.put("home", { ...theirs(3), meta: "theirs" })
    const next = createGrid(document.createElement("div"), {
      plugins: [layout],
    })

    grids.push(next as Grid)
    await settle(5000)
    expect(layout.state.meta).toBe("theirs")
    expect(server.saves).toHaveLength(1)
  })

  it("gives up on a server that always claims a conflict", async () => {
    const { grid, layout } = attach()

    await settle()
    server.save.mockImplementation(async () => {
      server.put("home", theirs(2))

      throw new LayoutError("conflict", "always")
    })
    server.put("home", theirs(2))
    await layout.reload()
    change(grid, 7)
    await layout.flush()
    expect(server.save.mock.calls.length).toBeLessThan(10)
    grid.destroy()
    await settle(100_000)
    expect(server.save.mock.calls.length).toBeLessThan(20)
  })

  it("keeps saving when only some answers name a revision", async () => {
    server.put("home", theirs(2))
    const { grid } = attach()

    await settle()
    server.save.mockImplementationOnce(async (key, record) => {
      server.put(key, record)
    })
    change(grid, 3)
    await settle(2000)
    change(grid, 4)
    await settle(5000)
    expect(storedHeight()).toBe(4)
  })

  it("is back to its normal pace once a lost answer was found", async () => {
    const { grid } = attach()

    await settle()
    server.save.mockImplementationOnce(async (key, record) => {
      server.put(key, record)

      throw offline
    })
    change(grid, 3)
    await settle(10_000)
    change(grid, 4)
    await settle(1500)
    expect(storedHeight()).toBe(4)
  })

  it("hurries what was changed while a save was under way", async () => {
    const { grid } = attach()
    const { promise, resolve } = Promise.withResolvers<void>()

    await settle()
    server.gate = promise
    change(grid, 3)
    await settle(1000)
    change(grid, 4)
    window.dispatchEvent(new Event("pagehide"))
    resolve()
    await settle()
    expect(server.save).toHaveBeenCalledTimes(2)
    expect(server.save.mock.lastCall![2].keepalive).toBe(true)
  })

  it("saves local work that equals what the remote used to have", async () => {
    server.put("home", theirs(2))
    const { grid } = attach({ onConflict: "local" })

    await settle()
    server.put("home", theirs(4))
    change(grid, 3)
    const { promise, resolve } = Promise.withResolvers<void>()

    server.gate = promise
    await settle(1000)
    change(grid, 2)
    resolve()
    await settle(5000)
    expect(storedHeight()).toBe(2)
  })

  it("starts from the initial layout while offline too", async () => {
    server.fail = offline
    const { grid } = attach({ initial: [{ ...two[0]!, h: 6 }] })

    await settle()
    expect(cells(grid.items)).toEqual({ a: [0, 0, 6, 6] })
  })

  it("replaces an initial layout that cannot be stored", async () => {
    const { grid, layout } = attach(
      {},
      { items: [{ id: "a", data: "bad" as never }] },
    )

    await settle()
    grid.update("a", { h: 3, data: { title: "good" } })
    await settle(3000)
    expect(layout.state.status).toBe("saved")
    expect(storedHeight()).toBe(3)
  })

  it("does not store what it could not read back", async () => {
    const store = createLayoutStore({ remote: server })
    const broken = { ...attachSnapshot(), columns: 0 }

    await expect(
      store.save("home", { snapshot: broken }),
    ).rejects.toMatchObject({ kind: "invalid" })
    expect(server.save).not.toHaveBeenCalled()
  })
})

describe("metadata", () => {
  it("is passed through untouched when nobody said how to read it", async () => {
    server.put("home", { snapshot: attachSnapshot(), meta: { by: "them" } })
    const { grid, layout } = attach({ meta: { by: "me" } })

    await settle()
    expect(layout.state.meta).toEqual({ by: "them" })
    grid.update("a", { h: 4 })
    await settle(1000)
    expect(server.saves[0]!.meta).toEqual({ by: "them" })
  })

  it("set while loading is kept, and saved", async () => {
    server.put("home", { snapshot: attachSnapshot(), meta: { by: "them" } })
    const { layout } = attach()

    layout.setMeta({ by: "me" })
    await settle()
    await settle(1000)
    expect(layout.state.meta).toEqual({ by: "me" })
    expect(server.saves[0]!.meta).toEqual({ by: "me" })
  })

  it("disappears when it was removed remotely", async () => {
    server.put("home", { snapshot: attachSnapshot(), meta: { by: "them" } })
    const { layout } = attach()

    await settle()
    server.put("home", { snapshot: attachSnapshot() })
    await layout.reload()
    expect(layout.state.meta).toBeUndefined()
  })
})

describe("drafts", () => {
  const offline = new LayoutError("unavailable", "offline")
  const other = { bases: [], record: { snapshot: attachSnapshot() } }

  it("of another tab are left alone", async () => {
    const { grid } = attach()
    const { promise, resolve } = Promise.withResolvers<void>()

    await settle()
    server.gate = promise
    grid.update("a", { h: 4 })
    await settle(1000)
    const text = JSON.stringify(other)

    localStorage.setItem("relayweave-grids:home", text)
    resolve()
    await settle()
    expect(server.saves).toHaveLength(1)
    expect(localStorage.getItem("relayweave-grids:home")).toBe(text)
  })

  it("are cleared unread by a reload", async () => {
    server.put("home", { snapshot: attachSnapshot() })
    localStorage.setItem("relayweave-grids:home", JSON.stringify(other))
    const { layout } = attach()

    expect(await layout.reload()).toMatchObject({ status: "saved" })
    expect(localStorage).toHaveLength(0)
  })

  it("do not come back from before the storage was full", async () => {
    let full = false
    const drafts = {
      getItem: (name: string) => localStorage.getItem(name),
      removeItem: (name: string) => localStorage.removeItem(name),
      setItem(name: string, text: string) {
        if (full) throw new Error("quota")
        localStorage.setItem(name, text)
      },
    }
    const { grid, layout } = attach({ drafts })

    await settle()
    change(grid, 3)
    await settle()
    full = true
    change(grid, 4)
    await settle()
    await layout.reload()
    expect(localStorage).toHaveLength(0)
  })

  it("written by a newer release wait for it", async () => {
    const newer = JSON.stringify({ record: { snapshot: { version: 2 } } })

    localStorage.setItem("relayweave-grids:home", newer)
    const { layout } = attach()

    await settle()
    expect(layout.state.status).toBe("saved")
    layout.setMeta("changed")
    await settle(2000)
    expect(server.saves).toHaveLength(1)
    expect(localStorage.getItem("relayweave-grids:home")).toBe(newer)
  })

  it("for another server are not mixed up", async () => {
    server.fail = offline
    const remote = (url: string): LayoutRemote => ({
      address: (key) => url + key,
      load: (key, context) => server.load(key, context),
      save: (key, record, context) => server.save(key, record, context),
    })
    const open = (url: string) =>
      attach({
        store: createLayoutStore({
          remote: remote(url),
          data: Chart,
        }) as LayoutStore<Chart>,
      })
    const first = open("/one/")

    await settle()
    first.grid.update("a", { h: 5 })
    await settle()
    const elsewhere = open("/two/")

    await settle()
    expect(elsewhere.grid.get("a")!.h).toBe(2)
    const back = open("/one/")

    await settle()
    expect(back.grid.get("a")!.h).toBe(5)
  })
})

const answer = (status: number, body?: unknown, etag?: string): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: etag ? { etag } : {},
  })

describe("httpRemote", () => {
  const signal = new AbortController().signal
  const record = { snapshot: attachSnapshot() } as LayoutRecord

  it("speaks GET and PUT, with fresh headers and revisions", async () => {
    const send = vi.fn<typeof fetch>(async () => answer(200, record, '"7"'))
    const remote = httpRemote({
      url: "/api/layouts/",
      headers: async () => ({ Authorization: "Bearer t" }),
      fetch: send,
    })

    expect(await remote.load("user/42", { signal })).toMatchObject({
      revision: '"7"',
    })
    await remote.save("user/42", record, {
      signal,
      revision: '"7"',
      keepalive: true,
    })
    const [[url], [, init]] = send.mock.calls as [
      [string],
      [string, RequestInit & { headers: Headers }],
    ]

    expect(new URL(url).pathname).toBe("/api/layouts/user%2F42")
    expect(init).toMatchObject({ method: "PUT", keepalive: true })
    expect(init.headers.get("if-match")).toBe('"7"')
    expect(init.headers.get("authorization")).toBe("Bearer t")
  })

  it.each([
    [412, "conflict"],
    [409, "conflict"],
    [403, "refused"],
    [429, "unavailable"],
    [503, "unavailable"],
  ])("reports %i as %s", async (status, kind) => {
    const remote = httpRemote({ url: "/", fetch: async () => answer(status) })

    await expect(remote.load("k", { signal })).rejects.toMatchObject({ kind })
  })

  it("only creates what is not there yet", async () => {
    const send = vi.fn<typeof fetch>(async () => answer(200))
    const remote = httpRemote({ url: "/", fetch: send })

    await remote.save("k", record, { signal, revision: null, keepalive: true })
    const headers = send.mock.calls[0]![1]!.headers as Headers

    expect(headers.get("if-none-match")).toBe("*")
  })

  it("decides on conditions itself, and asks the server, not a cache", async () => {
    const send = vi.fn<typeof fetch>(async () => answer(200, record))
    const remote = httpRemote({
      url: "layouts/",
      headers: { "If-Match": "x", "If-None-Match": "*" },
      fetch: send,
    })

    await remote.load("k", { signal })
    await remote.save("k", record, {
      signal,
      revision: undefined,
      keepalive: false,
    })
    const [[address, read], [, write]] = send.mock.calls as [
      [string, RequestInit],
      [string, RequestInit],
    ]

    expect(address).toBe(new URL("layouts/k", document.baseURI).href)
    expect(remote.address!("k")).toBe(address)
    expect(read.cache).toBe("no-store")
    expect((write.headers as Headers).has("if-match")).toBe(false)
    expect((write.headers as Headers).has("if-none-match")).toBe(false)
  })

  it("refuses to follow a redirect to a login page", async () => {
    const send = vi.fn<typeof fetch>(async () => answer(302))
    const remote = httpRemote({ url: "/", fetch: send })

    await expect(
      remote.save("k", record, {
        signal,
        revision: undefined,
        keepalive: false,
      }),
    ).rejects.toMatchObject({ kind: "refused" })
    expect(send.mock.calls[0]![1]!.redirect).toBe("manual")
  })

  it("does not quote a private body that is not JSON", async () => {
    const remote = httpRemote({
      url: "/",
      fetch: async () => new Response("secret-token"),
    })
    const error = await remote.load("k", { signal }).catch((caught) => caught)

    expect(error).toMatchObject({ kind: "invalid" })
    expect(String(error)).not.toContain("secret")
  })

  it("counts bytes, not characters, against the keepalive limit", async () => {
    const send = vi.fn<typeof fetch>(async () => answer(200))
    const remote = httpRemote({ url: "/", fetch: send })
    const wide = { ...record, meta: "€".repeat(25_000) }

    await remote.save("k", wide, {
      signal,
      revision: undefined,
      keepalive: true,
    })
    expect(send.mock.calls[0]![1]!.keepalive).toBe(false)
  })

  it.each(["", ".", ".."])("refuses the key %o", async (key) => {
    const send = vi.fn<typeof fetch>()
    const store = createLayoutStore({
      remote: httpRemote({ url: "/api/", fetch: send }),
    })

    await expect(store.load(key)).rejects.toMatchObject({ kind: "refused" })
    expect(send).not.toHaveBeenCalled()
  })

  it("treats 404 as nothing stored", async () => {
    const remote = httpRemote({ url: "/", fetch: async () => answer(404) })

    expect(await remote.load("k", { signal })).toBeUndefined()
  })
})
