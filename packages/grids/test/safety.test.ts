import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  type ContentHandle,
  createGrid,
  free,
  gravity,
  type Grid,
  type GridOptions,
  type Items,
  type Packer,
} from "../src/index.js"
import { dense, flow } from "../src/layout/index.js"
import { nested } from "../src/plugins/nested.js"
import { cells, collisions, item } from "./support.js"

let element: HTMLElement
let grids: Grid[]
let reported: unknown[]

const mount = (options: GridOptions = {}): Grid => {
  const host = document.createElement("div")

  element.append(host)
  const grid = createGrid(host, { animate: false, rowHeight: 10, ...options })

  grids.push(grid)

  return grid
}

const drawn = (grid: Grid): string[] =>
  [...grid.element.querySelectorAll<HTMLElement>(":scope > .rg-item")].map(
    (each) => each.dataset["gridId"]!,
  )

beforeEach(() => {
  element = document.createElement("div")
  document.body.append(element)
  grids = []
  reported = []
  vi.stubGlobal("reportError", (error: unknown) => reported.push(error))
})

afterEach(() => {
  for (const grid of grids) grid.destroy()
  element.remove()
  vi.unstubAllGlobals()
})

const two = [item("a", 0, 0, 6, 2), item("b", 6, 0, 6, 2)]
const lift = (from: Grid, to: Grid) => {
  const leaving = from.begin("drag", "a")!

  return { leaving, arriving: to.begin("drag", leaving.item)! }
}

const render = (): void => {}

/** Content that settles on a height of its own. */
const measure = (): ContentHandle => ({
  update(each, owner) {
    if (each.h !== 3) owner.update(each.id, { h: 3 })
  },
})

const boom = (): never => {
  throw new Error("boom")
}

describe("other people's code throwing", () => {
  it("does not stop other listeners, or lock the grid", () => {
    const grid = mount({ items: two, packing: free })
    const seen = vi.fn<() => void>()

    grid.on("change", boom)
    grid.on("change", seen)
    grid.on("start", boom)
    grid.on("end", boom)
    const session = grid.begin("drag", "a")!

    session.preview({ x: 0, y: 4 })
    session.commit()
    expect(seen).toHaveBeenCalledOnce()
    expect(reported).toHaveLength(3)
    expect(grid.begin("drag", "a")).toBeDefined()
  })

  it("shows every other item when one cannot render", () => {
    const grid = mount({
      items: two,
      render: ({ id }, content) => {
        if (id === "a") boom()
        content.textContent = id
      },
    })

    expect(drawn(grid)).toEqual(["a", "b"])
    expect(grid.elementOf("b")!.textContent).toBe("b")
    expect(reported).toHaveLength(1)
  })

  it("still removes an item whose cleanup fails", () => {
    const grid = mount({ items: two, render: () => boom })

    grid.remove("a")
    expect(drawn(grid)).toEqual(["b"])
    grid.destroy()
    expect(grid.element.childElementCount).toBe(0)
  })

  it("gives the element back when a plugin cannot start", () => {
    const stop = vi.fn<() => void>()
    const plugins = [
      { name: "good", setup: () => stop },
      { name: "bad", setup: boom },
    ]
    const host = document.createElement("div")

    expect(() => createGrid(host, { plugins })).toThrow("boom")
    expect(stop).toHaveBeenCalledOnce()
    expect(host.childElementCount).toBe(0)
    expect(host.className).toBe("")
  })
})

describe("events", () => {
  it("arrive in the order things happened", () => {
    const grid = mount({ items: two })
    const columns: number[] = []

    grid.on("change", () => grid.configure({ columns: 6 }))
    grid.on("columns", (event) => columns.push(event.columns))
    grid.configure({ columns: 1 })
    expect(columns).toEqual([1, 6])
    expect(grid.columns).toBe(6)
  })

  it("skip a listener that was just removed, and keep a duplicate", () => {
    const grid = mount({ items: two })
    const late = vi.fn<() => void>()
    const twice = vi.fn<() => void>()

    grid.on("change", () => off())
    const off = grid.on("change", late)
    const offOne = grid.on("change", twice)

    grid.on("change", twice)
    offOne()
    grid.add({ id: "c" })
    expect(late).not.toHaveBeenCalled()
    expect(twice).toHaveBeenCalledOnce()
  })

  it("announce the change before the end of a drag it interrupted", () => {
    const grid = mount({ items: two })
    const order: string[] = []

    grid.on("change", () => order.push("change"))
    grid.on("end", ({ committed }) => order.push(`end ${committed}`))
    grid.begin("drag", "a")
    grid.remove("a")
    expect(order).toEqual(["change", "end false"])
  })

  it("say nothing when a gesture ends where it began", () => {
    const grid = mount({ items: two })
    const change = vi.fn<() => void>()

    grid.on("change", change)
    const session = grid.begin("drag", "a")!

    session.preview({ x: 0, y: 5 })
    session.preview({ x: 0, y: 0 })
    session.commit()
    expect(change).not.toHaveBeenCalled()
  })

  it("hand back the origin of a change", () => {
    const grid = mount({ items: two })
    const mine = {}
    const seen: unknown[] = []

    grid.on("change", ({ origin }) => seen.push(origin))
    grid.update("a", { data: 1 }, { origin: mine })
    grid.batch(() => {
      grid.update("a", { data: 2 }, { origin: mine })
      grid.update("b", { data: 2 })
    })
    expect(seen).toEqual([mine, undefined])
  })
})

describe("batch", () => {
  it("puts back settings and remembered layouts too", () => {
    const grid = mount({ items: two })
    const before = grid.save()

    expect(() =>
      grid.batch(() => {
        grid.configure({ columns: 3, readonly: true, minRows: 9 })
        grid.arrange(dense)
        grid.add({ id: "c" })
        boom()
      }),
    ).toThrow("boom")
    expect(grid.columns).toBe(12)
    expect(grid.save()).toEqual(before)
    expect(grid.options.readonly).toBeUndefined()
    expect(grid.element.hasAttribute("data-readonly")).toBe(false)
    expect(grid.element.style.getPropertyValue("--rg-columns")).toBe("12")
    grid.configure({ columns: 1 })
    grid.configure({ columns: 12 })
    expect(grid.items).toEqual(two)
  })

  it("does not take a computed layout for an arranged one", () => {
    const grid = mount({ items: two })

    grid.batch(() => grid.configure({ columns: 1 }))
    expect(grid.save().layouts).toEqual({})
    expect(grid.save().columns).toBe(12)
  })

  it("keeps what else happened when a session commits inside it", () => {
    const grid = mount({ items: two, packing: free })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 0, y: 6 })
    grid.batch(() => {
      grid.add(item("c", 0, 0, 2, 1))
      grid.update("b", { data: "kept" })
      session.commit()
    })
    expect(cells(grid.items)).toEqual({
      a: [0, 6, 6, 2],
      b: [6, 0, 6, 2],
      c: [0, 0, 2, 1],
    })
    expect(grid.get("b")!.data).toBe("kept")
  })

  it("puts nested grids back as well", () => {
    const children: Grid[] = []
    const spy = {
      name: "spy",
      setup: (each: Grid) => void (each.parent && children.push(each)),
    }
    const grid = mount({
      items: [{ id: "g", w: 6, grid: { items: [{ id: "x", w: 2 }] } }],
      plugins: [spy, nested()],
    })

    expect(() =>
      grid.batch(() => {
        children[0]!.update("x", { w: 5 })
        boom()
      }),
    ).toThrow("boom")
    expect(children[0]!.get("x")!.w).toBe(2)
    expect(grid.get("g")!.grid!.items[0]!.w).toBe(2)
  })
})

describe("batches and sessions", () => {
  it("undo a session that began inside a failed batch", () => {
    const grid = mount({ items: two })

    expect(() =>
      grid.batch(() => {
        grid.add({ id: "c" })
        grid.begin("drag", "c")
        boom()
      }),
    ).toThrow("boom")
    expect(grid.begin("drag", "a")).toBeDefined()
  })

  it("forget what a failed inner batch did", () => {
    const grid = mount({ items: two })
    const settings = vi.fn<() => void>()
    const change = vi.fn<() => void>()

    grid.on("settings", settings)
    grid.on("change", change)
    grid.batch(() => {
      expect(() =>
        grid.batch(() => {
          grid.configure({ columns: 3 })
          boom()
        }),
      ).toThrow("boom")
    })
    expect(settings).not.toHaveBeenCalled()
    expect(change).not.toHaveBeenCalled()
    expect(grid.columns).toBe(12)
  })
})

describe("sessions while the grid changes", () => {
  it("remember a requested size through a narrow spell", () => {
    const grid = mount({ items: [item("a", 0, 0, 4, 1)] })
    const session = grid.begin("resize", "a")!

    session.preview({ w: 6 })
    grid.configure({ columns: 1 })
    grid.configure({ columns: 12 })
    session.commit()
    expect(grid.get("a")!.w).toBe(6)
  })

  it("refuse an item that outgrew its place on the way", () => {
    const from = mount({ items: two })
    const to = mount({ maxRows: 2 })
    const { leaving, arriving } = lift(from, to)

    arriving.preview({ x: 0, y: 0 })
    from.update("a", { h: 3 })
    expect(arriving.commit(leaving)).toBeUndefined()
    leaving.cancel()
    expect(from.get("a")!.h).toBe(3)
  })

  it("follow a new column count even when no item moves", () => {
    const grid = mount({ items: [item("a", 0, 0, 1, 1)] })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 11, y: 0 })
    grid.configure({ columns: 3 })
    expect(session.rect!.x).toBeLessThan(3)
    session.commit()
    expect(grid.get("a")!.x).toBeLessThan(3)
  })

  it("keep a new size given to the held item", () => {
    const grid = mount({ items: two })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 0, y: 5 })
    grid.update("a", { h: 5, data: "new" })
    session.commit()
    expect(grid.get("a")).toMatchObject({ h: 5, data: "new" })
  })

  it("end when the grid becomes readonly", () => {
    const grid = mount({ items: two })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 0, y: 5 })
    grid.configure({ readonly: true })
    expect(session.signal.aborted).toBe(true)
    expect(grid.items).toEqual(two)
  })

  it("stop growing at the edges instead of moving", () => {
    const grid = mount({
      items: [item("a", 10, 1, 1, 1)],
      packing: free,
      maxRows: 2,
    })
    const session = grid.begin("resize", "a")!

    session.preview({ w: 5, h: 5 })
    expect(session.rect).toMatchObject({ x: 10, y: 1, w: 2, h: 1 })
  })

  it("obey a changed packing and row limit", () => {
    const grid = mount({ items: two, packing: free })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 0, y: 9 })
    grid.configure({ maxRows: 4 })
    session.commit()
    expect(grid.rows).toBeLessThanOrEqual(4)
  })

  it("never confuse a visitor with an item that takes its id", () => {
    const grid = mount({ items: two })
    const session = grid.begin("drag", { id: "new", w: 2, data: "mine" })!

    session.preview({ x: 0, y: 5 })
    grid.add({ id: "new", data: "theirs" })
    const landed = session.commit()!

    expect(landed.id).not.toBe("new")
    expect(landed.data).toBe("mine")
    expect(grid.get("new")!.data).toBe("theirs")
    expect(grid.items).toHaveLength(4)
  })

  it("do not start on a destroyed grid, which then ignores everything", () => {
    const grid = mount({ items: two })

    grid.destroy()
    expect(grid.begin("drag", "a")).toBeUndefined()
    grid.configure({ rowHeight: 40, readonly: true })
    grid.add({ id: "c" })
    expect(grid.metrics.rowHeight).toBe(10)
    expect(grid.element.getAttribute("style") ?? "").toBe("")
    expect(grid.element.hasAttribute("data-readonly")).toBe(false)
  })
})

describe("moving between grids", () => {
  it("changes nothing when there is no room", () => {
    const from = mount({ items: two })
    const to = mount({ items: [item("x", 0, 0, 12, 1)], maxRows: 1 })
    const { leaving, arriving } = lift(from, to)

    arriving.preview({ x: 0, y: 0 })
    expect(arriving.commit(leaving)).toBeUndefined()
    leaving.cancel()
    expect(from.items).toEqual(two)
    expect(to.items).toHaveLength(1)
    expect(drawn(from)).toEqual(["a", "b"])
  })

  it("brings along edits made on the way", () => {
    const from = mount({ items: two })
    const to = mount()
    const { leaving, arriving } = lift(from, to)

    arriving.preview({ x: 2, y: 0 })
    from.update("a", { data: "edited" })
    arriving.commit(leaving)
    expect(to.get("a")).toMatchObject({ data: "edited", x: 2 })
  })

  it("is complete in both grids before anyone hears of it", () => {
    const from = mount({ items: two })
    const to = mount()
    const { leaving, arriving } = lift(from, to)
    const seen: unknown[] = []

    from.on("change", ({ removed }) =>
      seen.push(removed[0]!.id, to.get("a")?.id),
    )
    to.on("change", ({ transfer }) =>
      seen.push(transfer?.from === from, from.get("a")),
    )
    arriving.preview({ x: 0, y: 0 })
    arriving.commit(leaving)
    expect(seen).toEqual(["a", "a", true, undefined])
  })

  it("refuses a session that does not hold the item", () => {
    const from = mount({ items: two })
    const to = mount()
    const { leaving, arriving } = lift(from, to)

    leaving.cancel()
    arriving.preview({ x: 0, y: 0 })
    expect(() => arriving.commit(leaving)).toThrow(/from/)
    arriving.cancel()
    expect(from.items).toEqual(two)
  })

  it("merges, and leaves both grids alone when that does not fit", () => {
    const from = mount({ items: two })
    const to = mount({ items: [item("t", 0, 0, 6, 1)], maxRows: 1 })
    const first = lift(from, to)

    expect(
      first.arriving.merge("t", { id: "both", h: 4 }, first.leaving),
    ).toBeUndefined()
    first.leaving.cancel()
    expect(from.items).toEqual(two)
    expect(to.items.map(({ id }) => id)).toEqual(["t"])
    const second = lift(from, to)

    second.arriving.merge("t", { id: "both" }, second.leaving)
    expect(cells(to.items)).toEqual({ both: [0, 0, 6, 1] })
    expect(cells(from.items)).toEqual({ b: [6, 0, 6, 2] })
  })

  it("gives a merged item another id when its own is taken", () => {
    const grid = mount({ items: [...two, item("a:group", 0, 2, 2, 1)] })
    const merged = grid.begin("drag", "b")!.merge("a", { id: "a:group" })!

    expect(merged.id).not.toBe("a:group")
    expect(grid.items).toHaveLength(2)
  })
})

const family = () => {
  const children: Grid[] = []
  const spy = {
    name: "spy",
    setup: (each: Grid) => void (each.parent && children.push(each)),
  }
  const grid = mount({
    items: [
      { id: "g", w: 6, grid: { items: [{ id: "x", w: 2 }] } },
      { id: "a", w: 2 },
    ],
    plugins: [spy, nested()],
  })

  return { grid, child: children[0]! }
}

const idsIn = (grid: Grid) => {
  const [group, ...rest] = grid.items

  return [group!.grid?.items.map(({ id }) => id), rest.map(({ id }) => id)]
}

describe("moving in and out of nested grids", () => {
  it("does not write an outdated child over a new layout", () => {
    const { grid, child } = family()

    grid.batch(() => {
      grid.update("g", { grid: { items: [{ id: "new" }] } })
      child.add({ id: "late" })
    })
    expect(idsIn(grid)).toEqual([["new"], ["a"]])
    expect(child.items.map(({ id }) => id)).toEqual(["new"])
    expect(reported).toHaveLength(1)
  })

  it("never puts an item inside itself", () => {
    const { grid, child } = family()
    const leaving = grid.begin("drag", "g")!
    const arriving = child.begin("drag", leaving.item)!

    arriving.preview({ x: 0, y: 4 })
    expect(arriving.commit(leaving)).toBeUndefined()
    leaving.cancel()
    expect(idsIn(grid)).toEqual([["x"], ["a"]])
  })

  it("does not merge a child into the group it is in", () => {
    const { grid, child } = family()
    const leaving = child.begin("drag", "x")!
    const arriving = grid.begin("drag", leaving.item)!
    const merged = { ...grid.get("g")!, data: "merged" }

    expect(arriving.merge("g", merged, leaving)).toBeUndefined()
    leaving.cancel()
    expect(idsIn(grid)).toEqual([["x"], ["a"]])
  })

  it("only ever announces the whole, finished tree", () => {
    const { grid, child } = family()
    const seen: unknown[] = []

    grid.on("change", () => seen.push(idsIn(grid)))
    const leaving = child.begin("drag", "x")!
    const arriving = grid.begin("drag", leaving.item)!

    arriving.preview({ x: 0, y: 9 })
    arriving.commit(leaving)
    expect(seen).toEqual([[[], ["a", "x"]]])
    const back = grid.begin("drag", "a")!
    const entering = child.begin("drag", back.item)!

    entering.preview({ x: 0, y: 0 })
    entering.commit(back)
    expect(seen.at(-1)).toEqual([["a"], ["x"]])
  })

  it("renders afresh where other plugins wrap the content", () => {
    const from = mount({ items: two, render })
    const to = mount({ render, plugins: [nested()] })
    const { leaving, arriving } = lift(from, to)

    arriving.preview({ x: 0, y: 0 })
    arriving.commit(leaving)
    to.update("a", { grid: { items: [{ id: "child" }] } })
    expect(to.elementOf("a")!.querySelector(".rg-nested")).not.toBeNull()
  })

  it("leaves one element for the result of a merge", () => {
    const from = mount({ items: two, render })
    const to = mount({ items: [item("t", 0, 0, 2, 1)], render })
    const { leaving, arriving } = lift(from, to)

    arriving.merge("t", { id: "t", data: "both" }, leaving)
    expect(drawn(to)).toEqual(["t"])
    expect(drawn(from)).toEqual(["b"])
  })
})

describe("narrow screens", () => {
  it("remember the size a new item asked for", () => {
    const grid = mount({ items: two })

    grid.configure({ columns: 1 })
    grid.add({ id: "wide", w: 8, h: 2 })
    grid.setItems([...grid.items, { id: "list", w: 5 }])
    expect(grid.save().layouts).toEqual({})
    grid.configure({ columns: 12 })
    expect(grid.get("wide")).toMatchObject({ w: 8, h: 2 })
    expect(grid.get("list")!.w).toBe(5)
    expect(grid.get("a")).toEqual(two[0])
  })

  it("keep sizes when an item changes grids on a phone", () => {
    const from = mount({ items: two })
    const to = mount({ items: [item("t", 0, 0, 5, 2)] })

    from.configure({ columns: 1 })
    to.configure({ columns: 1 })
    const { leaving, arriving } = lift(from, to)

    arriving.preview({ x: 0, y: 0 })
    arriving.commit(leaving)
    const next = from.begin("drag", "b")!
    const over = to.begin("drag", next.item)!

    over.merge("t", { id: "group", h: 3 }, next)
    to.configure({ columns: 12 })
    expect(to.get("a")).toMatchObject({ w: 6, h: 2 })
    expect(to.get("group")).toMatchObject({ w: 5, h: 3 })
  })

  it("show a new item the way they will show it next time", () => {
    const grid = mount({ items: two })

    grid.configure({ columns: 4 })
    grid.add({ id: "half", w: 6, h: 1 })
    grid.setItems([...grid.items, { id: "third", w: 4 }])
    const sizes = () => grid.items.map(({ id, w }) => [id, w])
    const before = sizes()

    expect(before).toEqual([
      ["a", 2],
      ["b", 2],
      ["half", 2],
      ["third", 1],
    ])
    grid.configure({ columns: 1 })
    grid.configure({ columns: 4 })
    expect(sizes()).toEqual(before)
    grid.configure({ columns: 12 })
    expect(grid.get("half")!.w).toBe(6)
    expect(grid.get("third")!.w).toBe(4)
  })

  it("do not lose the size of an item added on a wider screen", () => {
    const grid = mount({ columns: 1, items: [item("a", 0, 0, 1, 1)] })

    grid.configure({ columns: 12 })
    grid.add({ id: "b", w: 6.4, h: 1.5 })
    const copy = mount()

    copy.load(grid.save())
    expect(cells(copy.items)).toEqual(cells(grid.items))
    grid.configure({ columns: 1 })
    expect(grid.items.every(({ h }) => Number.isInteger(h))).toBe(true)
  })

  it("forget an item that was removed", () => {
    const grid = mount({ items: two })

    grid.configure({ columns: 1 })
    grid.remove("b")
    grid.add({ id: "b", w: 2 })
    grid.configure({ columns: 12 })
    expect(grid.get("b")!.w).toBe(2)
  })

  it.each([gravity, free, flow, dense])(
    "keep locked neighbours apart (%#)",
    (packing) => {
      const grid = mount({
        packing,
        items: [
          item("l", 0, 0, 6, 2, { locked: true }),
          item("r", 6, 0, 6, 2, { locked: true }),
          item("c", 0, 2, 12, 1),
        ],
      })

      grid.configure({ columns: 1 })
      expect(collisions(grid.items)).toEqual([])
      grid.configure({ columns: 12 })
      expect(cells(grid.items)).toMatchObject({
        l: [0, 0, 6, 2],
        r: [6, 0, 6, 2],
      })
    },
  )
})

describe("strange input", () => {
  it.each([
    { minW: 0 },
    { minW: 2.5 },
    { maxW: 0 },
    { maxH: Infinity, maxW: Infinity },
    { minH: 3, maxH: 1 },
  ])("gives whole cells for %o", (limits) => {
    const grid = mount({ items: [{ id: "a", w: 3, h: 2, ...limits }] })
    const { w, h } = grid.get("a")!

    expect([w, h].every((side) => Number.isInteger(side) && side > 0)).toBe(
      true,
    )
    expect(JSON.parse(JSON.stringify(grid.items))).toEqual(grid.items)
  })

  it("reads a shared nested layout at each owner's own width", () => {
    const shared = { items: [{ id: "x", x: 1, y: 0, w: 1, h: 1 }] }
    const grid = mount({
      items: [
        { id: "narrow", w: 2, grid: shared },
        { id: "wide", w: 4, grid: shared },
      ],
    })

    expect(grid.items.map((each) => each.grid!.arrangedAt)).toEqual([2, 4])
  })

  it.each([{ maxRows: 1.5 }, { minRows: Number.NaN }, { maxRows: -1 }])(
    "refuses %o",
    (settings) => {
      expect(() => mount(settings)).toThrow(/must be a whole number/)
    },
  )

  it("refuses limits that are not numbers", () => {
    expect(() => mount({ items: [{ id: "a", minW: Number.NaN }] })).toThrow(
      /minW/,
    )
  })

  it("survives absurd rows", () => {
    const grid = mount({ items: [{ id: "a", x: 0, y: 1e12, h: 1e12 }] })

    grid.arrange(dense)
    expect(grid.rows).toBeLessThan(1e5)
  })

  it("refuses percentages, changing nothing", () => {
    const grid = mount({ items: two })

    expect(() => grid.configure({ gap: "5%", columns: 3 })).toThrow(/5%/)
    expect(grid.columns).toBe(12)
  })

  it("refuses nested geometry that is not a number", () => {
    const grid = { items: [{ id: "x", w: Number.NaN }] }

    expect(() => mount({ items: [{ id: "g", grid }] })).toThrow(/w must be/)
  })

  it("finds nested mistakes before anything is built", () => {
    const grid = mount({ items: two, plugins: [nested()] })
    const broken = { items: [{ id: "x" }, { id: "x" }] }

    expect(() => grid.update("a", { grid: broken })).toThrow(/duplicate/)
    expect(grid.items).toEqual(two)
  })

  it("restores the default for an explicit undefined", () => {
    const grid = mount({ columns: 4 })

    grid.configure({ columns: undefined })
    expect(grid.columns).toBe(12)
  })

  it("works without crypto.randomUUID, as on plain HTTP", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    })
    const grid = mount()

    expect(grid.fits({ w: 2 })).toBe(true)
    expect(grid.add({})!.id).not.toBe(grid.add({})!.id)
  })
})

describe("callbacks that reach back in", () => {
  it("hear about changes in the order they happened", () => {
    const heights: (number | undefined)[] = []
    const host = document.createElement("div")
    const grid = createGrid(host, {
      render(each, _content, owner) {
        if (each.h === 1) owner.update(each.id, { h: 3 })
      },
    })

    grids.push(grid)
    grid.on("change", ({ items }) => heights.push(items[0]?.h))
    grid.add({ id: "a" })
    expect(heights).toEqual([1, 3])
  })

  it("hear of an arrival before what the arrived content does", () => {
    const from = mount({ items: two, render: measure })
    const to = mount({ render: measure })
    const heard: unknown[] = []

    to.on("change", ({ source, items }) => heard.push([source, items[0]!.h]))
    const { leaving, arriving } = lift(from, to)

    arriving.preview({ x: 0, y: 0 })
    arriving.commit(leaving)
    expect(heard).toEqual([
      ["transfer", 2],
      ["api", 3],
    ])
  })

  it("cannot claim one item for two grids", () => {
    const [from, one, other] = [mount({ items: two }), mount(), mount()]
    const leaving = from.begin("drag", "a")!
    const first = one.begin("drag", leaving.item)!
    const second = other.begin("drag", leaving.item)!

    first.preview({ x: 0, y: 0 })
    second.preview({ x: 0, y: 0 })
    first.signal.addEventListener("abort", () =>
      expect(() => second.commit(leaving)).toThrow(/from/),
    )
    first.commit(leaving)
    expect(one.get("a")).toBeDefined()
    expect(other.get("a")).toBeUndefined()
    expect(reported).toHaveLength(0)
  })

  it("may destroy the grid from a plugin or a renderer", () => {
    const stop = vi.fn<() => void>()
    const host = document.createElement("div")
    const gone = createGrid(host, {
      items: two,
      plugins: [
        {
          name: "bomb",
          setup(grid) {
            grid.destroy()

            return stop
          },
        },
      ],
    })

    expect(stop).toHaveBeenCalledOnce()
    expect(host.childElementCount).toBe(0)
    expect(gone.begin("drag", "a")).toBeUndefined()
    const cleanup = vi.fn<() => void>()
    const grid = mount({
      render(each, _content, owner) {
        if (each.id === "a") owner.destroy()

        return cleanup
      },
    })

    grid.setItems(two)
    expect(grid.element.childElementCount).toBe(0)
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it("keep painting after a packer throws", () => {
    let broken = false
    const packing: Packer = {
      ...free,
      move: (items, placement, columns) =>
        broken ? boom() : free.move(items, placement, columns),
    }
    const grid = mount({ items: two, packing })
    const session = grid.begin("drag", "a")!

    broken = true
    expect(() => session.preview({ y: 4 })).toThrow("boom")
    broken = false
    session.cancel()
    grid.update("a", { y: 6 })
    expect(grid.elementOf("a")!.style.getPropertyValue("--rg-y")).toBe("6")
  })
})

describe("a move that fails half-way", () => {
  it("inside a parent's batch is refused, before anything is lost", () => {
    const from = mount({ items: two })
    let child: Grid | undefined
    const spy = {
      name: "spy",
      setup: (each: Grid) => void (each.parent && (child = each)),
    }
    const parent = mount({
      items: [{ id: "g", w: 6, grid: { items: [] } }],
      plugins: [spy, nested()],
    })

    parent.batch(() => {
      const { leaving, arriving } = lift(from, child!)

      arriving.preview({ x: 0, y: 0 })
      expect(() => arriving.commit(leaving)).toThrow(/inside a batch/)
      arriving.cancel()
      leaving.cancel()
    })
    expect(from.items).toEqual(two)
  })

  it("because a packer throws leaves both grids alone", () => {
    const packing = {
      ...gravity,
      settle: <U>(items: Items<U>, columns: number) =>
        items.length === 1 ? boom() : gravity.settle(items, columns),
    }
    const from = mount({ items: two, packing })
    const to = mount()
    const { leaving, arriving } = lift(from, to)

    arriving.preview({ x: 0, y: 0 })
    expect(() => arriving.commit(leaving)).toThrow("boom")
    expect(from.items).toHaveLength(2)
    expect(to.items).toHaveLength(0)
  })
})

describe("limits", () => {
  it("let a layout that is already too tall be edited", () => {
    const grid = mount({
      items: [item("a", 0, 0, 12, 4), item("b", 0, 4, 12, 4)],
      maxRows: 4,
    })

    expect(grid.update("a", { data: 1 })).toBe(true)
    expect(grid.update("a", { h: 3 })).toBe(true)
    expect(grid.update("b", { h: 9 })).toBe(false)
  })
})

describe("screen", () => {
  it("shows what a renderer changed while rendering", () => {
    const grid = mount({
      render(each, _content, owner) {
        if (each.id === "a" && each.h === 1) owner.update("a", { h: 3 })
      },
    })

    grid.add({ id: "a" })
    expect(grid.elementOf("a")!.style.getPropertyValue("--rg-h")).toBe("3")
  })

  it("keeps document order in reading order", () => {
    const grid = mount({ items: two, packing: free })

    grid.update("a", { x: 0, y: 4 })
    expect(drawn(grid)).toEqual(["b", "a"])
  })

  it("does not tear down plugins' attachments when content re-renders", () => {
    const destroy = vi.fn<() => void>()
    const plugin = {
      name: "attach",
      setup: (_grid: Grid, hooks: { onItem(attach: () => object): void }) =>
        hooks.onItem(() => ({ destroy })),
    }
    const grid = mount({
      items: two,
      plugins: [plugin],
      render: () => ({ update: () => false }),
    })

    grid.update("a", { data: 1 })
    expect(destroy).not.toHaveBeenCalled()
  })
})
