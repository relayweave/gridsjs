import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type ContentRenderer,
  createGrid,
  free,
  type Grid,
  type GridChange,
  type GridOptions,
} from "../src/index.js"
import { dense, flow } from "../src/layout/index.js"
import { nested, nestItems } from "../src/plugins/nested.js"
import { cells, collisions } from "./support.js"

let element: HTMLElement
let grid: Grid

function mount(options: GridOptions = {}): GridChange[] {
  const changes: GridChange[] = []

  grid = createGrid(element, { rowHeight: 50, animate: false, ...options })
  grid.on("change", (change) => changes.push(change))

  return changes
}

const two = [
  { id: "a", x: 0, y: 0, w: 6, h: 2 },
  { id: "b", x: 6, y: 0, w: 6, h: 2 },
]

const childOf = (id: string): HTMLElement =>
  grid.elementOf(id)!.querySelector<HTMLElement>(".rg-nested")!

beforeEach(() => {
  element = document.createElement("div")
  document.body.append(element)
})

afterEach(() => {
  grid.destroy()
  element.remove()
})

describe("editing", () => {
  it("adds, updates and removes with one change each", () => {
    const changes = mount({ items: two })

    grid.add({ id: "c", w: 12 })
    grid.update("a", { h: 3 })
    grid.remove("b")

    expect(cells(grid.items)).toEqual({ a: [0, 0, 6, 3], c: [0, 3, 12, 1] })
    expect(
      changes.map(({ added, updated, removed }) => [
        added.map((item) => item.id),
        updated.map(({ item }) => item.id),
        removed.map((item) => item.id),
      ]),
    ).toEqual([
      [["c"], [], []],
      [[], ["a", "c"], []],
      [[], [], ["b"]],
    ])
  })

  it("keeps the identity of everything it did not touch", () => {
    mount({ items: two, packing: free })
    const [, before] = grid.items

    grid.update("a", { data: "new" })

    expect(grid.items[1]).toBe(before)
    const { items } = grid

    grid.update("a", { data: "new" })
    expect(grid.items).toBe(items)
  })

  it("batches into one change and rolls back when the batch throws", () => {
    const changes = mount({ items: two })
    const before = grid.items

    grid.batch(() => {
      grid.remove("a")
      grid.add({ id: "c" })
    })
    expect(changes).toHaveLength(1)
    expect(grid.items.map((item) => item.id)).toEqual(["b", "c"])

    grid.setItems(before)
    expect(() =>
      grid.batch(() => {
        grid.remove("a")

        throw new Error("no")
      }),
    ).toThrow("no")
    expect(cells(grid.items)).toEqual(cells(before))
    expect(element.querySelectorAll(".rg-item")).toHaveLength(2)
  })

  it("refuses what does not fit in maxRows", () => {
    mount({ items: two, maxRows: 2 })

    expect(grid.fits({ w: 1 })).toBe(false)
    expect(grid.add({ w: 1 })).toBeUndefined()
    expect(grid.update("a", { h: 3 })).toBe(false)
    expect(grid.update("a", { w: 5 })).toBe(true)
    expect(grid.fits({ w: 1 })).toBe(true)
  })

  it("can close gaps on demand in a free layout", () => {
    mount({ packing: free, items: [{ id: "a", x: 4, y: 7, w: 2, h: 1 }] })
    grid.arrange(dense)
    expect(cells(grid.items)).toEqual({ a: [0, 0, 2, 1] })
  })
})

it("tells every listener about nested changes in order", () => {
  mount({ items: two })
  const seen: number[] = []

  grid.on("change", ({ added }) => {
    if (added.length > 0) grid.remove(added[0]!.id)
  })
  grid.on("change", ({ items }) => seen.push(items.length))
  grid.add({ id: "x" })
  expect(seen).toEqual([3, 2])
})

describe("rendering", () => {
  it("updates content in place and cleans up", () => {
    const update = vi.fn<() => void>()
    const destroy = vi.fn<() => void>()
    const render = vi.fn<ContentRenderer>(() => ({ update, destroy }))

    mount({ items: two, render })
    const node = grid.elementOf("a")

    grid.update("a", { data: 1 })
    expect(render).toHaveBeenCalledTimes(2)
    expect(update).toHaveBeenCalledTimes(1)
    expect(grid.elementOf("a")).toBe(node)
    grid.remove("a")
    expect(destroy).toHaveBeenCalledTimes(1)
    grid.destroy()
    expect(destroy).toHaveBeenCalledTimes(2)
    expect(element.childElementCount).toBe(0)
    expect(element.getAttribute("style") ?? "").toBe("")
  })

  it("refuses a second grid on the same element", () => {
    mount()
    expect(() => createGrid(element)).toThrow(/already/)
  })
})

describe("columns", () => {
  it("restores the original arrangement after a trip to one column", () => {
    mount({ items: two })
    const before = cells(grid.items)

    grid.configure({ columns: 1 })
    expect(cells(grid.items)).toEqual({ a: [0, 0, 1, 2], b: [0, 2, 1, 2] })
    grid.add({ id: "c" })
    grid.configure({ columns: 12 })
    expect(cells(grid.items)).toMatchObject(before)
    expect(grid.get("c")).toBeDefined()
  })

  it("derives unseen counts from the widest layout, not the last one", () => {
    mount({ items: two })
    grid.configure({ columns: 1 })
    grid.configure({ columns: 6 })
    expect(cells(grid.items)).toEqual({ a: [0, 0, 3, 2], b: [3, 0, 3, 2] })
  })

  it("saves and loads every arrangement across screen sizes", () => {
    mount({ items: two })
    grid.configure({ columns: 1 })
    grid.update("b", { y: 0 })
    const snapshot = JSON.parse(JSON.stringify(grid.save()))

    grid.destroy()
    mount({ columns: 12 })
    grid.load(snapshot)
    expect(cells(grid.items)).toEqual(cells(two))
    grid.configure({ columns: 1 })
    expect(cells(grid.items)).toEqual({ a: [0, 2, 1, 2], b: [0, 0, 1, 2] })
  })
})

describe("sessions", () => {
  it("depends on the target, not the path taken to it", () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      id: String(index),
      x: (index % 4) * 3,
      y: Math.floor(index / 4) * 2,
      w: 3,
      h: 2,
    }))

    mount({ items })
    const session = grid.begin("drag", "0")!

    for (const [x, y] of [
      [3, 0],
      [6, 3],
      [9, 4],
      [1, 2],
      [5, 1],
    ]) {
      session.preview({ x: x!, y: y! })
    }

    const wandered = cells(grid.view)

    session.cancel()
    expect(cells(grid.items)).toEqual(cells(items))
    const direct = grid.begin("drag", "0")!

    direct.preview({ x: 5, y: 1 })
    expect(cells(grid.view)).toEqual(wandered)
  })

  it("previews without committing, then commits once", () => {
    const changes = mount({ items: two })
    const session = grid.begin("drag", "a")!

    expect(session.preview({ x: 3 })).toBe(true)
    expect(cells(grid.items)).toEqual(cells(two))
    session.commit()
    expect(cells(grid.items)).toEqual({ a: [6, 0, 6, 2], b: [0, 0, 6, 2] })
    expect(changes.map((change) => change.source)).toEqual(["drag"])
  })

  it("touches only what moved since the previous preview", () => {
    mount({
      items: Array.from({ length: 6 }, (_, y) => ({ id: `${y}`, x: 0, y })),
    })
    const session = grid.begin("drag", "0")!

    session.preview({ y: 4 })
    const before = grid.view

    session.preview({ y: 5 })
    expect(
      grid.view.filter((item, index) => item !== before[index]),
    ).toMatchObject([{ id: "0" }, { id: "5" }])
  })

  it("still shows new data during someone's drag", () => {
    const update = vi.fn<() => void>()

    mount({ items: two, render: () => ({ update }) })
    grid.begin("drag", "a")
    grid.update("b", { data: "live" })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it("replays the preview over changes made meanwhile", () => {
    mount({ items: two })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 3 })
    grid.add({ id: "c", x: 0, y: 2, w: 12 })
    expect(cells(grid.view)).toEqual({
      a: [6, 0, 6, 2],
      b: [0, 0, 6, 2],
      c: [0, 2, 12, 1],
    })
    grid.remove("a")
    expect(session.signal.aborted).toBe(true)
    expect(grid.begin("drag", "b")).toBeDefined()
  })

  it("commits data changed underneath an unchanged preview", () => {
    mount({ items: two })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 3 })
    grid.update("b", { data: "fresh" })
    session.commit()
    expect(grid.get("b")!.data).toBe("fresh")
  })

  it("survives a column change mid-interaction", () => {
    for (const packing of [flow, free, undefined]) {
      mount({
        items: [
          { id: "a", w: 4 },
          { id: "b", w: 4 },
        ],
        ...(packing ? { packing } : {}),
      })
      const session = grid.begin("resize", "a")!

      session.preview({ w: 6 })
      grid.configure({ columns: 1 })
      session.commit()
      expect(collisions(grid.items)).toEqual([])
      expect(grid.items.every((item) => item.x === 0 && item.w === 1)).toBe(
        true,
      )
      grid.destroy()
    }

    mount()
  })

  it("accepts fractional targets, as locate returns them", () => {
    mount({ items: two })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 0.4, y: 2.6 })
    session.commit()
    expect(grid.items.every((item) => Number.isInteger(item.y))).toBe(true)
    const next = grid.begin("drag", "a")!

    expect(() => next.preview({ x: Number.NaN })).toThrow(/finite/)
    next.cancel()
  })

  it("keeps what an abort listener does", () => {
    mount({ items: two })
    const session = grid.begin("drag", "a")!

    session.signal.addEventListener("abort", () => grid.add({ id: "new" }))
    session.cancel()
    expect(grid.get("new")).toBeDefined()
  })

  it("does nothing through a finished session", () => {
    mount({ items: two })
    const old = grid.begin("drag", "a")!

    old.cancel()
    const current = grid.begin("drag", "b")!

    old.withdraw(true)
    expect(old.commit()).toBeUndefined()
    expect(grid.get("a")).toBeDefined()
    expect(current.signal.aborted).toBe(false)
  })

  it("updates content on commit, not on every preview", () => {
    const update = vi.fn<() => void>()

    mount({ items: two, render: () => ({ update }) })
    const session = grid.begin("drag", "a")!

    session.preview({ x: 3 })
    expect(update).not.toHaveBeenCalled()
    session.commit()
    expect(update).toHaveBeenCalledTimes(2)
  })

  it("is refused while another runs or the grid is readonly", () => {
    mount({ items: two })
    const session = grid.begin("drag", "a")!

    expect(grid.begin("resize", "b")).toBeUndefined()
    session.cancel()
    grid.configure({ readonly: true })
    expect(grid.begin("drag", "a")).toBeUndefined()
  })

  it("carries live content between grids that render alike", () => {
    const render = vi.fn<ContentRenderer>((_item, content) => {
      content.append(document.createElement("input"))
    })
    const otherElement = document.createElement("div")

    document.body.append(otherElement)
    mount({ items: two, render })
    const other = createGrid(otherElement, { render, animate: false })
    const input = grid.elementOf("a")!.querySelector("input")!

    input.value = "typed"
    const leaving = grid.begin("drag", "a")!
    const arriving = other.begin("drag", leaving.item)!

    arriving.preview({ x: 4, y: 0 })
    arriving.commit(leaving)

    expect(render).toHaveBeenCalledTimes(2)
    expect(other.elementOf("a")!.querySelector("input")).toBe(input)
    expect(cells(other.items)).toEqual({ a: [4, 0, 6, 2] })
    expect(cells(grid.items)).toEqual({ b: [6, 0, 6, 2] })
    other.destroy()
    otherElement.remove()
  })
})

describe("nested grids", () => {
  const tree = [
    {
      id: "group",
      w: 6,
      h: 4,
      grid: { items: [{ id: "x", x: 0, y: 0, w: 2, h: 1 }] },
    },
  ]

  it("keeps the whole tree in the parent's items", () => {
    const children: Grid[] = []
    const spy = { name: "spy", setup: (g: Grid) => void children.push(g) }

    mount({ items: tree, plugins: [spy, nested()] })
    const child = children[1]!

    expect(child.columns).toBe(6)
    child.add({ id: "y", w: 3 })
    expect(grid.get("group")!.grid!.items.map((item) => item.id)).toEqual([
      "x",
      "y",
    ])
    grid.update("group", { w: 4 })
    expect(child.columns).toBe(4)
    grid.configure({ readonly: true })
    expect(child.options.readonly).toBe(true)
  })

  it("groups two items, then adds to the group", () => {
    const [a, b] = two
    const group = nestItems(a!, b!)

    expect(group).toMatchObject({ x: 0, y: 0, w: 6 })
    mount({ items: [group], plugins: [nested()] })
    expect(childOf(group.id).querySelectorAll(".rg-item")).toHaveLength(2)
    expect(nestItems(group, { id: "c" }).grid!.items).toHaveLength(3)
  })
})
