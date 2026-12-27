import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type Attachable,
  type ConnectOptions,
  connectGrid,
  copyItems,
  createOutlets,
  type GridConnection,
  pickSettings,
  reserveSpace,
} from "../src/adapter.js"
import {
  createGrid,
  type Grid,
  type GridChange,
  type GridSettings,
  type ItemInput,
  type Items,
} from "../src/index.js"
import { nested } from "../src/plugins/nested.js"
import { changedSettings } from "../src/core/settings.js"
import { cells } from "./support.js"

const open: (() => void)[] = []

afterEach(() => {
  for (const close of open.splice(0)) close()
})

interface Board {
  readonly connection: GridConnection
  readonly grid: Grid
  readonly told: Items[]
  readonly changes: GridChange[]
  /** What the owner holds. */
  list: readonly ItemInput[] | undefined
  settings: GridSettings
  persistence: Attachable | undefined
  /** Hand the owner's current props to the grid, as a re-render would. */
  sync(): void
}

interface BoardOptions {
  readonly items?: readonly ItemInput[]
  readonly initial?: readonly ItemInput[]
  readonly settings?: GridSettings
  readonly persistence?: Attachable
  readonly accept?: boolean
  readonly outlets?: ConnectOptions["outlets"]
  readonly plugins?: ConnectOptions["plugins"]
}

/** A grid with an owner that keeps the list, or refuses to. */
function board({
  items,
  initial,
  settings = {},
  persistence,
  accept = true,
  outlets = createOutlets(),
  plugins,
}: BoardOptions = {}): Board {
  const element = document.createElement("div")

  document.body.append(element)
  const told: Items[] = []
  const state: Board = {
    list: items,
    settings: { animate: false, rowHeight: 50, ...settings },
    persistence,
    told,
    changes: [],
    sync: () =>
      connection.update({
        settings: state.settings,
        items: state.list,
        persistence: state.persistence,
      }),
  } as unknown as Board
  const connection = connectGrid(element, {
    settings: state.settings,
    items,
    initial,
    persistence,
    plugins,
    outlets,
    emit(next) {
      told.push(next)

      if (accept && state.list !== undefined) state.list = next
    },
  })

  Object.assign(state, { connection, grid: connection.grid })
  state.grid.on("change", (change) => state.changes.push(change))
  open.push(() => {
    connection.destroy()
    element.remove()
  })

  return state
}

const two: readonly ItemInput[] = [
  { id: "a", x: 0, y: 0, w: 6, h: 2 },
  { id: "b", x: 6, y: 0, w: 6, h: 2 },
]

describe("following the owner", () => {
  it("applies the owner's list without echoing it", () => {
    const owner = board({ items: two })

    owner.list = [{ ...two[0]!, h: 4 }, two[1]!]
    owner.sync()
    expect(cells(owner.grid.items)).toEqual({
      a: [0, 0, 6, 4],
      b: [6, 0, 6, 2],
    })
    expect(owner.told).toEqual([])
  })

  it("tells the owner once when settling changes what it wrote", () => {
    const owner = board({ items: two, accept: false })

    owner.list = [{ ...two[0]!, y: 9 }, two[1]!]
    owner.sync()
    expect(owner.told).toHaveLength(1)
    expect(cells(owner.told[0]!)["a"]).toEqual([0, 0, 6, 2])

    // An owner that keeps its own list is not told again and again.
    owner.sync()
    owner.sync()
    owner.list = [{ ...two[0]!, y: 9 }, two[1]!]
    owner.sync()
    expect(owner.told).toHaveLength(1)
  })

  it("reports what the grid placed for an owner that left geometry open", () => {
    const owner = board({ items: [{ id: "a" }, { id: "b", w: 3 }] })

    expect(owner.told).toHaveLength(1)
    expect(cells(owner.told[0]!)).toEqual({ a: [0, 0, 1, 1], b: [1, 0, 3, 1] })
  })

  it("puts back the last accepted geometry when a refused list left it open", () => {
    const sparse = [{ id: "a" }]
    const owner = board({ items: sparse, accept: false })

    owner.grid.update("a", { x: 3, h: 6 })
    owner.sync()
    expect(cells(owner.grid.items)).toEqual({ a: [0, 0, 1, 1] })
    // Said once for the edit, never again for the open list.
    expect(owner.told.length).toBeLessThanOrEqual(2)
  })

  it("keeps data and traits that arrive in the same update as a new column count", () => {
    const wide: ItemInput<string>[] = [
      { id: "a", x: 0, y: 0, w: 6, h: 1, data: "one" },
      { id: "b", x: 6, y: 0, w: 6, h: 1, data: "two" },
    ]
    const owner = board({ items: wide, settings: { columns: 12 } })

    owner.settings = { ...owner.settings, columns: 6 }
    owner.list = [{ ...wide[0]!, data: "RENAMED", locked: true }, wide[1]!]
    owner.sync()
    expect(owner.grid.columns).toBe(6)
    expect(cells(owner.grid.items)).toEqual({
      a: [0, 0, 3, 1],
      b: [3, 0, 3, 1],
    })
    expect(owner.grid.get("a")).toMatchObject({ data: "RENAMED", locked: true })
    expect(owner.grid.get("b")).toMatchObject({ data: "two" })
  })

  it("rescales a list written for the old column count and tells the owner", () => {
    const half = [{ id: "a", x: 0, y: 0, w: 3, h: 1 }]
    const owner = board({ items: half, settings: { columns: 6 } })

    owner.settings = { ...owner.settings, columns: 12 }
    owner.sync()
    expect(cells(owner.told.at(-1)!)).toEqual({ a: [0, 0, 6, 1] })
  })
})

describe("an owner that refuses", () => {
  it("gets its list back after an edit", () => {
    const owner = board({ items: two, accept: false })

    owner.grid.update("a", { w: 2 })
    expect(owner.told).toHaveLength(1)
    owner.sync()
    expect(cells(owner.grid.items)).toEqual(cells(two as Items))
  })

  it("leaves the arrangement on a narrow screen exactly as it was", () => {
    const three = [
      { id: "a", x: 0, y: 0, w: 4, h: 1 },
      { id: "b", x: 4, y: 0, w: 4, h: 1 },
      { id: "c", x: 8, y: 0, w: 4, h: 1 },
    ]
    const owner = board({ items: three, accept: false })

    owner.grid.update("b", { x: 0, y: 0 })
    owner.grid.configure({ columns: 1 })
    const phone = owner.grid.items.map((item) => item.id)

    owner.grid.remove("b")
    owner.sync()
    expect(owner.grid.items.map((item) => item.id)).toEqual(phone)
    expect(cells(owner.grid.itemsFor(12))).toEqual(cells(three as Items))
  })

  it("restores the same list when persistence hydrates one it would not take", async () => {
    const stored = {
      version: 1,
      columns: 12,
      layouts: {},
      items: [{ id: "a", x: 0, y: 0, w: 6, h: 5 }],
    } as const
    const attach: Attachable = {
      connect: (grid) => {
        grid.load(stored, { origin: {} })

        return () => undefined
      },
    }
    const owner = board({
      items: [{ id: "a", x: 0, y: 0, w: 6, h: 1 }],
      accept: false,
      persistence: attach,
    })

    await Promise.resolve()
    expect(owner.grid.get("a")!.h).toBe(5)
    owner.sync()
    expect(owner.grid.get("a")!.h).toBe(1)
    // Persistence must not take putting things back for an edit.
    expect(owner.changes.at(-1)!.source).toBe("revert")
  })
})

/** Move item `id` from one board's grid to another's, as a drag would. */
function move(from: Board, to: Board, id: string, at = { x: 0, y: 0 }): void {
  const leaving = from.grid.begin("drag", id)!
  const arriving = to.grid.begin("drag", leaving.item)!

  arriving.preview(at)
  expect(arriving.commit(leaving)).toBeDefined()
}

const ids = (items: Items | readonly ItemInput[] | undefined): string[] =>
  (items ?? []).map((item) => item.id)

describe("a transfer between two owners", () => {
  it("is put back in the source when the receiver refuses", () => {
    const source = board({ items: two })
    const receiver = board({ items: [], accept: false })

    move(source, receiver, "a")
    expect(source.grid.get("a")).toBeUndefined()
    receiver.sync()
    source.sync()
    expect(ids(receiver.grid.items)).toEqual([])
    expect(cells(source.grid.items)).toEqual(cells(two as Items))
    expect(ids(source.list)).toEqual(["a", "b"])
  })

  it("is taken out of the receiver when the source refuses", () => {
    const source = board({ items: two, accept: false })
    const receiver = board({ items: [] })

    move(source, receiver, "a")
    source.sync()
    receiver.sync()
    expect(ids(source.grid.items)).toEqual(["a", "b"])
    expect(ids(receiver.grid.items)).toEqual([])
    expect(ids(receiver.list)).toEqual([])
  })

  it("ends with one copy, in the source, when both refuse", () => {
    for (const first of ["source", "receiver"]) {
      const source = board({ items: two, accept: false })
      const receiver = board({ items: [], accept: false })

      move(source, receiver, "a")
      const order = first === "source" ? [source, receiver] : [receiver, source]

      for (const owner of order) owner.sync()
      expect(ids(source.grid.items)).toEqual(["a", "b"])
      expect(ids(receiver.grid.items)).toEqual([])
    }
  })

  it("returns every item that was outstanding, in their old places", () => {
    const three = [...two, { id: "c", x: 0, y: 2, w: 12, h: 1 }]
    const source = board({ items: three, accept: false })
    const receiver = board({ items: [], accept: false })

    move(source, receiver, "a")
    move(source, receiver, "c")
    receiver.sync()
    source.sync()
    expect(cells(source.grid.items)).toEqual(cells(three as Items))
    expect(ids(source.grid.items)).toEqual(["a", "b", "c"])
  })

  it("comes back even when the source's row limit would not take it", () => {
    const tall = [{ id: "a", x: 0, y: 0, w: 6, h: 2 }]
    const source = board({ items: tall, settings: { maxRows: 1 } })
    const receiver = board({ items: [], accept: false })

    move(source, receiver, "a")
    receiver.sync()
    expect(cells(source.grid.items)).toEqual({ a: [0, 0, 6, 2] })
  })

  it("comes back when the receiver answers with a list that leaves it out", () => {
    const source = board({ items: two })
    const receiver = board({ items: [{ id: "x", x: 0, y: 4, w: 2, h: 1 }] })

    move(source, receiver, "a")
    receiver.list = [{ id: "x", x: 0, y: 4, w: 3, h: 1 }]
    receiver.sync()
    expect(ids(receiver.grid.items)).toEqual(["x"])
    expect(ids(source.grid.items).toSorted()).toEqual(["a", "b"])
  })

  it("is settled by the owner of a nested grid it moved into", () => {
    const children: Grid[] = []
    const spy = {
      name: "spy",
      setup: (grid: Grid) => void children.push(grid),
    }
    const source = board({ items: two })
    const receiver = board({
      items: [{ id: "g", x: 0, y: 0, w: 6, h: 3, grid: { items: [] } }],
      accept: false,
      plugins: [nested(), spy],
    })
    const child = children.find((grid) => grid.parent)!
    const leaving = source.grid.begin("drag", "a")!
    const arriving = child.begin("drag", leaving.item)!

    arriving.preview({ x: 0, y: 0 })
    expect(arriving.commit(leaving)).toBeDefined()
    receiver.sync()
    source.sync()
    expect(ids(source.grid.items)).toEqual(["a", "b"])
  })
})

describe("hidden layouts", () => {
  it("tells the owner about a load that only changes another column count", () => {
    const owner = board({ items: two })

    owner.grid.configure({ columns: 1 })
    owner.grid.load({
      version: 1,
      columns: 12,
      layouts: {},
      items: [{ id: "a", x: 0, y: 0, w: 3, h: 2 }, two[1]! as never],
    })
    expect(owner.told).toHaveLength(1)
    expect(owner.told[0]![0]).toMatchObject({ id: "a", w: 3 })
  })

  it("keeps showing the width responsive chose when the owner changes columns", () => {
    const owner = board({ items: two })

    owner.grid.configure({ columns: 1 })
    owner.settings = { ...owner.settings, columns: 6 }
    owner.sync()
    expect(owner.grid.columns).toBe(1)
    expect(cells(owner.grid.itemsFor(6))).toEqual({
      a: [0, 0, 3, 2],
      b: [3, 0, 3, 2],
    })
    expect(cells(owner.told.at(-1)!)).toEqual({
      a: [0, 0, 3, 2],
      b: [3, 0, 3, 2],
    })
  })

  it("goes back to twelve columns when the prop is removed", () => {
    const owner = board({
      items: [{ id: "a", x: 0, y: 0, w: 3, h: 1 }],
      settings: { columns: 6 },
    })
    const { columns: _gone, ...rest } = owner.settings

    owner.settings = rest
    owner.sync()
    expect(owner.grid.columns).toBe(12)
    expect(cells(owner.list as Items)).toEqual({ a: [0, 0, 6, 1] })
  })

  it("does not load again for a list it already holds", () => {
    const owner = board({ items: two })

    owner.grid.configure({ columns: 1 })
    owner.changes.length = 0
    owner.grid.update("b", { h: 3 })
    owner.sync()
    owner.sync()
    expect(owner.changes.map((change) => change.source)).toEqual(["api"])
  })
})

describe("a grid that owns its layout", () => {
  it("is not told again when only a setting changes", () => {
    const owner = board({ initial: two })

    owner.grid.update("a", { h: 2 })
    owner.grid.update("a", { h: 3 })
    const count = owner.told.length

    owner.settings = { ...owner.settings, gap: 11 }
    owner.sync()
    expect(owner.told).toHaveLength(count)
    expect(owner.grid.get("a")!.h).toBe(3)
  })
})

describe("connecting", () => {
  it("leaves nothing behind when it fails", () => {
    const element = document.createElement("div")

    document.body.append(element)
    const attempt = (): GridConnection =>
      connectGrid(element, {
        settings: { animate: false, rowHeight: 50 },
        items: [{ id: "a" }],
        outlets: createOutlets(),
        emit() {
          throw new Error("owner broke")
        },
      })

    expect(attempt).toThrow("owner broke")
    expect(element.querySelector(".rg-probe, .rg-item")).toBeNull()
    expect(element.classList.contains("rg-grid")).toBe(false)
    createGrid(element).destroy()
    element.remove()
  })

  it("reports a persistence that will not attach, and carries on", async () => {
    const report = vi.fn<(error: unknown) => void>()
    const refuse: Attachable = {
      connect() {
        throw new Error("already attached")
      },
    }

    vi.stubGlobal("reportError", report)
    const owner = board({ items: two, persistence: refuse })

    await Promise.resolve()
    vi.unstubAllGlobals()
    expect(report).toHaveBeenCalledTimes(1)
    expect(ids(owner.grid.items)).toEqual(["a", "b"])
  })

  it("lets a replacement take over the persistence of the grid it replaces", async () => {
    const taken: string[] = []
    const shared: Attachable = {
      connect() {
        if (taken.length > 0) throw new Error("already attached")
        taken.push("on")

        return () => void taken.pop()
      },
    }
    const report = vi.fn<(error: unknown) => void>()

    vi.stubGlobal("reportError", report)
    const old = board({ items: two, persistence: shared })

    await Promise.resolve()
    old.connection.destroy()
    board({ items: two, persistence: shared })
    await Promise.resolve()
    vi.unstubAllGlobals()
    expect(report).not.toHaveBeenCalled()
    expect(taken).toEqual(["on"])
  })

  it("lets two grids swap persistences in one pass", async () => {
    const taken = new Set<string>()
    const keep = (key: string): Attachable => ({
      connect() {
        if (taken.has(key)) throw new Error(`${key} is already attached`)
        taken.add(key)

        return () => void taken.delete(key)
      },
    })
    const [one, other] = [keep("one"), keep("other")]
    const first = board({ items: two, persistence: one })
    const second = board({ items: two, persistence: other })
    const errors = vi.fn<(error: unknown) => void>()

    vi.stubGlobal("reportError", errors)

    first.persistence = other
    second.persistence = one
    first.sync()
    second.sync()
    await Promise.resolve()
    expect(errors).not.toHaveBeenCalled()
    expect([...taken].toSorted()).toEqual(["one", "other"])
    vi.unstubAllGlobals()
  })
})

describe("answers", () => {
  it("takes an unchanged list as a refusal, whatever settling made of it", () => {
    const stored = {
      version: 1,
      columns: 12,
      layouts: {},
      items: [{ id: "a", x: 0, y: 0, w: 6, h: 5 }],
    } as const
    const owner = board({
      items: [{ id: "a", x: 0, y: 9, w: 1, h: 1 }],
      accept: false,
    })

    owner.grid.load(stored)
    owner.sync()
    expect(cells(owner.grid.items)).toEqual({ a: [0, 0, 1, 1] })
    expect(owner.changes.at(-1)!.source).toBe("revert")
  })

  it("tells the owner again about a fresh open list after it changed", () => {
    const owner = board({ items: [{ id: "a" }] })

    expect(owner.told).toHaveLength(1)
    owner.list = []
    owner.sync()
    owner.list = [{ id: "a" }]
    owner.sync()
    expect(owner.told).toHaveLength(2)
  })

  it("keeps its old column count when the update that changed it is rejected", () => {
    const owner = board({ items: two })

    owner.settings = { ...owner.settings, columns: 6 }
    owner.list = [{ id: "a" }, { id: "a" }]
    expect(() => owner.sync()).toThrow("duplicate")
    expect(owner.grid.columns).toBe(12)
    owner.list = two
    owner.sync()
    expect(owner.grid.columns).toBe(6)
  })

  it("does not bring back the size of an item that was removed behind the screen", () => {
    const owner = board({ items: [{ id: "a", x: 0, y: 0, w: 6, h: 5 }] })

    owner.grid.configure({ columns: 2 })
    owner.list = []
    owner.sync()
    owner.list = [{ id: "a", x: 0, y: 0, w: 6, h: 1 }]
    owner.sync()
    expect(owner.grid.get("a")!.h).toBe(1)
  })

  it("holds what outlets show until the owner has answered", async () => {
    const outlets = createOutlets()
    const owner = board({ items: [], accept: false, outlets })

    await Promise.resolve()
    owner.grid.add({ id: "new" })
    await Promise.resolve()
    expect(outlets.snapshot().outlets).toHaveLength(0)
    owner.sync()
    await Promise.resolve()
    expect(outlets.snapshot().outlets).toHaveLength(0)
    expect(owner.grid.items).toHaveLength(0)
  })
})

describe("settings", () => {
  it("notices an object setting edited in place", () => {
    const gap = { row: 10, column: 10 }
    const before = pickSettings({ gap })

    gap.row = 30
    expect(changedSettings(before, pickSettings({ gap }))).toEqual({
      gap: { row: 30, column: 10 },
    })
  })
})

describe("copyItems", () => {
  it("shares what did not change, including nested layouts", () => {
    const first = copyItems([
      { id: "a", x: 0, y: 0, w: 1, h: 1, data: { n: 1 } },
      { id: "g", grid: { items: [{ id: "in" }] } },
    ])
    const again = copyItems(
      [
        { id: "a", x: 0, y: 0, w: 1, h: 1, data: first[0]!.data },
        { id: "g", grid: { items: [{ id: "in" }] } },
      ],
      first,
    )

    expect(again).toBe(first)
  })

  it("sees an edit inside a nested layout that was mutated in place", () => {
    const inner: ItemInput[] = [{ id: "in" }]
    const list = [{ id: "g", grid: { items: inner } }]
    const first = copyItems(list)

    inner.push({ id: "more" })
    const next = copyItems(list, first)

    expect(next).not.toBe(first)
    expect(next[0]!.grid!.items).toHaveLength(2)
    expect(first[0]!.grid!.items).toHaveLength(1)
  })
})

describe("outlets", () => {
  it("publishes once per pass, with the view that goes with it", async () => {
    const outlets = createOutlets<unknown, string>()
    const listener = vi.fn<() => void>()
    const element = document.createElement("div")

    document.body.append(element)
    outlets.subscribe(listener)
    outlets.show("first")
    const grid = createGrid(element, {
      render: outlets.render,
      items: Array.from({ length: 50 }, (_, i) => ({ id: `${i}` })),
    })

    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(outlets.snapshot().outlets).toHaveLength(50)
    expect(outlets.snapshot().view).toBe("first")

    grid.remove("0")
    outlets.show("second")
    outlets.flush()
    expect(outlets.snapshot().outlets).toHaveLength(49)
    expect(outlets.snapshot().view).toBe("second")
    grid.destroy()
    element.remove()
  })
})

describe("reserveSpace", () => {
  it("reserves the settled height", () => {
    const reserve = reserveSpace({ columns: 1, rowHeight: 80, gap: 10 }, [
      { id: "a" },
      { id: "b" },
    ])

    expect(Object.values(reserve)).toEqual(["calc(2 * (80px + 10px) - 10px)"])
  })
})
