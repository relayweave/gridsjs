import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fromDOM } from "../src/dom.js"
import {
  createGrid,
  GridError,
  type Grid,
  type GridOptions,
  type GridPlugin,
} from "../src/index.js"
import { defer } from "../src/plugins/defer.js"
import { lazy } from "../src/plugins/lazy.js"
import { nested, nestItems } from "../src/plugins/nested.js"
import { print } from "../src/plugins/print.js"
import { responsive } from "../src/plugins/responsive.js"

let host: HTMLElement
const grids: Grid[] = []

/** Lets every promise already in flight finish. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

function make(options: GridOptions = {}): Grid {
  const element = document.createElement("div")

  host.append(element)
  const grid = createGrid(element, {
    rowHeight: 50,
    animate: false,
    ...options,
  })

  grids.push(grid)

  return grid
}

/** Every grid created while it is listed, nested ones too. */
function spy(): { seen: Grid[]; plugin: GridPlugin } {
  const seen: Grid[] = []

  return {
    seen,
    plugin: { name: "spy", setup: (grid) => void seen.push(grid) },
  }
}

/** A plugin that notes which grids it is set up and cleaned up on. */
function probe(): { plugin: GridPlugin; setups: Grid[]; cleanups: Grid[] } {
  const setups: Grid[] = []
  const cleanups: Grid[] = []
  const plugin: GridPlugin = {
    name: "probe",
    setup(grid) {
      setups.push(grid)

      return () => void cleanups.push(grid)
    },
  }

  return { plugin, setups, cleanups }
}

const touch = (grid: Grid): boolean =>
  grid.element.dispatchEvent(new Event("pointerenter"))

beforeEach(() => {
  host = document.createElement("div")
  document.body.append(host)
})

afterEach(() => {
  for (const grid of grids.splice(0)) grid.destroy()
  host.remove()
  vi.unstubAllGlobals()
})

describe("defer", () => {
  it("installs a shared plugin on every live grid once it loads", async () => {
    const { plugin, setups, cleanups } = probe()
    const shared = defer(async () => plugin)
    const [a, b] = [make({ plugins: [shared] }), make({ plugins: [shared] })]

    touch(a!)
    await settle()
    expect(setups).toEqual([a, b])

    // Grids made afterwards need no trigger: the plugin is already there.
    const late = make({ plugins: [shared] })

    expect(setups).toEqual([a, b, late])
    b!.destroy()
    expect(cleanups).toEqual([b])
  })

  it("reports a failed load and tries again on the next trigger", async () => {
    const { plugin, setups } = probe()
    const failure = new Error("offline")
    const load = vi
      .fn<() => Promise<GridPlugin>>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(plugin)
    const reported = vi.fn<(error: unknown) => void>()

    vi.stubGlobal("reportError", reported)
    const grid = make({ plugins: [defer(load)] })

    touch(grid)
    await settle()
    expect(reported).toHaveBeenCalledWith(failure)
    expect(setups).toEqual([])
    touch(grid)
    await settle()
    expect(setups).toEqual([grid])
  })

  it("keeps a plugin out of nested grids when it says so", async () => {
    const { plugin, setups } = probe()
    const { seen, plugin: watcher } = spy()

    make({
      items: [{ id: "g", w: 6, grid: { items: [{ id: "x" }] } }],
      plugins: [
        watcher,
        nested(),
        defer(async () => ({ ...plugin, inherit: false })),
      ],
    })
    const [parent, child] = seen

    expect(child!.parent).toBe(parent)
    // The child is the first to be touched, as when focus lands inside it.
    touch(child!)
    await settle()
    expect(setups).toEqual([parent])
  })

  it("runs a plugin's cleanup when its own setup destroys the grid", async () => {
    let live = 0
    const grid = make({
      plugins: [
        defer(async () => ({
          name: "counter",
          setup(each) {
            live++
            each.configure({ gap: 4 })

            return () => void live--
          },
        })),
      ],
    })

    grid.on("settings", () => grid.destroy())
    touch(grid)
    await settle()
    expect(live).toBe(0)
  })

  it("waits for interaction after an idle load failed", async () => {
    vi.useFakeTimers()
    const { plugin, setups } = probe()
    const load = vi
      .fn<() => Promise<GridPlugin>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(plugin)

    vi.stubGlobal("reportError", vi.fn())
    const grid = make({ plugins: [defer(load, { when: "idle" })] })

    await vi.advanceTimersByTimeAsync(2500)
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(load).toHaveBeenCalledTimes(1)
    touch(grid)
    await settle()
    expect(setups).toEqual([grid])
    vi.useRealTimers()
  })

  it("hands focus to the first item inside a shadow root", async () => {
    const shadowHost = document.createElement("div")
    const root = shadowHost.attachShadow({ mode: "open" })
    const element = document.createElement("div")
    const focusable: GridPlugin = {
      name: "focusable",
      setup: (_grid, hooks) =>
        hooks.onItem((_item, surface) => void (surface.tabIndex = 0)),
    }

    host.append(shadowHost)
    root.append(element)
    const grid = createGrid(element, {
      items: [{ id: "a" }],
      plugins: [defer(async () => focusable)],
    })

    grids.push(grid)
    element.focus()
    expect(root.activeElement).toBe(element)
    touch(grid)
    await settle()
    expect(root.activeElement).toBe(grid.elementOf("a"))
  })

  it("installs nothing on a grid that went away while loading", async () => {
    const { plugin, setups } = probe()
    const grid = make({ plugins: [defer(async () => plugin)] })

    touch(grid)
    grid.destroy()
    await settle()
    expect(setups).toEqual([])
  })

  it("gives a grid a tab stop until its plugin is in", async () => {
    const { plugin } = probe()
    const grid = make({
      items: [{ id: "a" }],
      plugins: [defer(async () => plugin)],
    })

    expect(grid.element.tabIndex).toBe(0)
    touch(grid)
    await settle()
    expect(grid.element.hasAttribute("tabindex")).toBe(false)
  })
})

const twoGrids = (): [Grid, Grid] => [
  make({ plugins: [nested()] }),
  make({ plugins: [nested()] }),
]

/** What dropping `moving` of `from` on `targetId` of `to` does. */
function combine(from: Grid, to: Grid, moving: string, targetId: string) {
  const leaving = from.begin("drag", moving)!
  const arriving = to.begin("drag", from.get(moving)!)!
  const merged = nestItems(to.get(targetId)!, from.get(moving)!)

  arriving.preview({ x: 0, y: 0 })

  return arriving.merge(targetId, merged, leaving)
}

describe("nested", () => {
  it("never loses an item to a group id that is taken", () => {
    const [from, to] = twoGrids()

    from.setItems([{ id: "z", w: 2 }])
    to.setItems([
      { id: "a", x: 0, y: 0, w: 2 },
      { id: "a:group", x: 4, y: 0, w: 2 },
    ])

    expect(combine(from, to, "z", "a")).toBeDefined()
    expect(from.items).toEqual([])
    expect(to.items).toHaveLength(2)
    const group = to.items.find((item) => item.grid)!

    expect(group.id).not.toBe("a:group")
    expect(group.grid!.items.map((item) => item.id).toSorted()).toContain("a")
    expect(group.grid!.items).toHaveLength(2)
  })

  it("gives a newcomer a fresh id when the group has that one", () => {
    const [from, to] = twoGrids()

    from.setItems([{ id: "x", data: "dragged" }])
    to.setItems([
      { id: "g", w: 6, grid: { items: [{ id: "x", data: "old" }] } },
    ])

    expect(combine(from, to, "x", "g")).toBeDefined()
    const children = to.get("g")!.grid!.items

    expect(new Set(children.map((child) => child.id)).size).toBe(2)
    expect(children.map((child) => child.data).toSorted()).toEqual([
      "dragged",
      "old",
    ])
    expect(
      to.elementOf("g")!.querySelectorAll(".rg-nested > .rg-item"),
    ).toHaveLength(2)
  })

  it("saves a child's edit even when the parent is over its row limit", () => {
    const { seen, plugin } = spy()
    const grid = make({
      maxRows: 2,
      items: [
        { id: "g", x: 0, y: 0, w: 6, h: 2, grid: { items: [{ id: "x" }] } },
        { id: "b", x: 6, y: 0, w: 6, h: 2 },
      ],
      plugins: [plugin, nested()],
    })

    grid.configure({ columns: 1 })
    expect(grid.rows).toBe(4)
    seen[1]!.add({ id: "new" })
    expect(grid.get("g")!.grid!.items.map((item) => item.id)).toEqual([
      "x",
      "new",
    ])
  })

  it("takes replacement child data even while its item is held", () => {
    const { seen, plugin } = spy()
    const grid = make({
      items: [
        {
          id: "g",
          x: 0,
          y: 0,
          w: 6,
          h: 2,
          grid: { items: [{ id: "x", data: "old" }] },
        },
      ],
      plugins: [plugin, nested()],
    })
    const child = seen[1]!
    const session = grid.begin("drag", "g")!

    session.preview({ x: 0, y: 3 })
    grid.update("g", {
      grid: { items: [{ id: "x", data: "new" }, { id: "more" }] },
    })
    expect(child.items.map((item) => item.data)).toEqual(["new", undefined])
    child.update("x", { h: 2 })
    session.cancel()
    expect(grid.get("g")!.grid!.items).toMatchObject([
      { id: "x", data: "new", h: 2 },
      { id: "more" },
    ])
  })

  it("remembers the width a layout was written for across resizes", () => {
    const tree = [
      {
        id: "g",
        x: 0,
        y: 0,
        w: 6,
        h: 2,
        grid: { items: [{ id: "x", x: 3, y: 0, w: 3, h: 1 }] },
      },
    ]
    const first = make({ items: tree, plugins: [nested()] })

    first.update("g", { w: 3 })
    const saved = first.save()

    first.destroy()
    const second = make({ plugins: [nested()] })

    second.load(saved)
    const child = (): readonly number[] => {
      const { items } = second.get("g")!.grid!
      const { x, w } = items[0]!

      return [x ?? 0, w ?? 1]
    }

    expect(child()).toEqual([3, 3])
    second.update("g", { w: 6 })
    expect(child()).toEqual([3, 3])
  })

  it("holds a child's gesture to the limits of replacement data", () => {
    const { seen, plugin } = spy()
    const grid = make({
      items: [
        {
          id: "g",
          w: 6,
          grid: { items: [{ id: "x", x: 0, y: 0, w: 1, h: 1 }] },
        },
      ],
      plugins: [plugin, nested()],
    })
    const child = seen[1]!
    const session = child.begin("drag", "x")!

    session.preview({ x: 0, y: 2 })
    grid.update("g", {
      grid: {
        items: [
          { id: "x", x: 0, y: 0, w: 3, h: 1, minW: 3 },
          { id: "y", x: 3, y: 0, w: 3, h: 1 },
        ],
      },
    })
    session.commit()
    expect(child.get("x")).toMatchObject({ w: 3, minW: 3 })
    expect(grid.get("g")!.grid!.items[0]).toMatchObject({ w: 3, minW: 3 })
  })

  it("can start again after bad nested input stopped a grid", () => {
    const element = document.createElement("div")
    const broken = { id: "g", grid: { items: [{ id: "x" }, { id: "x" }] } }

    host.append(element)
    expect(() =>
      createGrid(element, { items: [broken], plugins: [nested()] }),
    ).toThrow(GridError)
    const grid = createGrid(element, {
      items: [{ id: "g", grid: { items: [{ id: "x" }] } }],
      plugins: [nested()],
    })

    grids.push(grid)
    expect(
      grid.elementOf("g")!.querySelectorAll(".rg-nested > .rg-item"),
    ).toHaveLength(1)
  })

  it("saves what the renderer adds while a child is first drawn", () => {
    const grid = make({
      items: [{ id: "g", w: 6, grid: { items: [{ id: "x" }] } }],
      render(item, _content, owner) {
        if (item.id === "x" && owner.parent && !owner.get("y")) {
          owner.add({ id: "y" })
        }
      },
      plugins: [nested()],
    })

    expect(grid.get("g")!.grid!.items.map((item) => item.id)).toEqual([
      "x",
      "y",
    ])
  })

  it("leaves no grid behind when a nested one cannot be built", () => {
    const { plugin, setups, cleanups } = probe()
    const bad = { id: "g", w: 6, grid: { items: [{ id: "x", w: Number.NaN }] } }

    try {
      make({ items: [bad], plugins: [plugin, nested()] })
    } catch {
      // Refused up front, or reported while mounting: either way, nothing leaks.
    }

    expect(cleanups).toHaveLength(setups.length)
  })

  it("reports a child's layout-only load to its parent", () => {
    const { seen, plugin } = spy()
    const grid = make({
      items: [{ id: "g", w: 6, grid: { items: [{ id: "x", w: 2 }] } }],
      plugins: [plugin, nested()],
    })
    const child = seen[1]!
    const { columns, items } = child.save()

    child.load({
      version: 1,
      columns,
      items,
      layouts: { 1: { x: { x: 0, y: 0, w: 1, h: 4 } } },
    })
    expect(grid.get("g")!.grid!.layouts).toEqual({
      1: { x: { x: 0, y: 0, w: 1, h: 4 } },
    })
  })

  it("applies the parent's new relayout together with new columns", () => {
    const { seen, plugin } = spy()
    const toLeft = ((items) =>
      items.map((item) => ({ ...item, x: 0, w: 3 }))) as GridOptions["relayout"]
    const grid = make({
      items: [
        {
          id: "g",
          w: 6,
          grid: { items: [{ id: "x", x: 2, y: 0, w: 2, h: 1 }] },
        },
      ],
      plugins: [plugin, nested()],
    })

    grid.configure({ columns: 6, relayout: toLeft })
    expect(seen[1]!.columns).toBe(3)
    expect(seen[1]!.items[0]).toMatchObject({ x: 0, w: 3 })
  })

  it("never lets a fill grid size itself against content-sized content", () => {
    const own = { options: () => ({ rowHeight: "fill" as const }) }
    const { seen, plugin } = spy()

    make({
      items: [
        { id: "fixed", w: 6, grid: { items: [{ id: "x" }] } },
        {
          id: "sized",
          x: 6,
          w: 6,
          autoHeight: true,
          grid: { items: [{ id: "y" }] },
        },
      ],
      plugins: [plugin, nested(own)],
    })
    const [, fixed, sized] = seen

    expect(fixed!.options.rowHeight).toBe("fill")
    expect(sized!.options.rowHeight).toBe(50)
  })
})

const section = (attributes: string, text = "x"): string =>
  `<section ${attributes}>${text}</section>`

function board(markup: string): HTMLElement {
  const element = document.createElement("div")

  element.innerHTML = markup
  host.append(element)

  return element
}

describe("fromDOM", () => {
  it.each([
    [
      "a width that is not a number",
      section('data-grid-item="a" data-grid-w="4 cols"'),
    ],
    [
      "a limit that is not a number",
      section('data-grid-item="a" data-grid-min-w="invalid"'),
    ],
    ["an empty height", section('data-grid-item="a" data-grid-h=""')],
    ["a fraction", section('data-grid-item="a" data-grid-max-h="2.5"')],
    ["an item of no size", section('data-grid-item="a" data-grid-w="0"')],
    [
      "a repeated id",
      section('data-grid-item="a"') + section('data-grid-item="a"'),
    ],
  ])(
    "says what is wrong with %s and leaves the markup alone",
    (_name, markup) => {
      const element = board(section('data-grid-item="fine"') + markup)
      const before = element.innerHTML

      expect(() => fromDOM(element)).toThrow(GridError)
      expect(element.innerHTML).toBe(before)
    },
  )

  it("takes sections out only once they are all sound", () => {
    const element = board(
      section('data-grid-item="a" data-grid-w="4" data-grid-min-w="2"') +
        section('data-grid-item="b" data-grid-locked'),
    )
    const first = element.firstElementChild
    const { items, render } = fromDOM(element)

    expect(items).toMatchObject([
      { id: "a", w: 4, minW: 2 },
      { id: "b", locked: true },
    ])
    expect(element.children).toHaveLength(0)
    const content = document.createElement("div")

    render({ id: "a", x: 0, y: 0, w: 1, h: 1 }, content, make())
    expect(content.firstElementChild).toBe(first)
  })
})

describe("responsive", () => {
  it("refuses a second controller of the same grid, however it arrives", async () => {
    const one = responsive({ breakpoints: { 0: 1 }, measure: "window" })
    const two = responsive({ breakpoints: { 0: 2 }, measure: "window" })

    expect(() => make({ plugins: [one, two] })).toThrow(GridError)

    const reported = vi.fn<(error: unknown) => void>()

    vi.stubGlobal("reportError", reported)
    const grid = make({ plugins: [one, defer(async () => two)] })

    grid.element.dispatchEvent(new Event("pointerenter"))
    await settle()
    expect(reported).toHaveBeenCalledWith(expect.any(GridError))
    // Neither fights over the columns, so this settles.
    grid.configure({ gap: 4 })
    expect(grid.columns).toBe(1)
  })

  it("puts its column count back when something else sets one", () => {
    const happy = window as unknown as {
      happyDOM: { setInnerWidth(width: number): void }
    }

    happy.happyDOM.setInnerWidth(500)
    const grid = make({
      plugins: [
        responsive({ breakpoints: { 0: 1, 400: 6 }, measure: "window" }),
      ],
    })

    expect(grid.columns).toBe(6)
    grid.configure({ columns: 3 })
    expect(grid.columns).toBe(6)
  })
})

const render = (item: { id: string }, content: HTMLElement): void => {
  content.textContent = item.id
}

const textOf = (grid: Grid, id: string): string =>
  grid.elementOf(id)!.textContent ?? ""
const contentOf = (grid: Grid, id: string): Element =>
  grid.elementOf(id)!.querySelector(".rg-content")!

const orient = (id: string, y: number, extra = {}) => ({
  id,
  x: 0,
  y,
  w: 12,
  ...extra,
})

const breaks = (grid: Grid): string[] =>
  grid.items
    .filter(({ id }) =>
      grid.elementOf(id)!.hasAttribute("data-print-orientation-break"),
    )
    .map(({ id }) => id)

describe("print", () => {
  it("starts a page only where the printed orientation changes", () => {
    const land = { print: { orientation: "landscape" as const } }
    const port = { print: { orientation: "portrait" as const } }
    const grid = make({
      items: [
        orient("a", 0, land),
        orient("b", 1, land),
        orient("hidden", 2, { print: { ...port.print, hide: true } }),
        orient("c", 3, land),
        orient("d", 4, port),
        orient("e", 5),
      ],
      plugins: [print()],
    })

    expect(breaks(grid)).toEqual(["a", "d", "e"])
    grid.update("c", { print: port.print })
    expect(breaks(grid)).toEqual(["a", "c", "e"])
    grid.remove("c")
    expect(breaks(grid)).toEqual(["a", "d", "e"])
  })
})

describe("lazy", () => {
  /** Observers that report only when told, like a browser would, but on cue. */
  class Watch {
    static all = new Set<Watch>()
    readonly targets = new Set<Element>()

    constructor(readonly callback: IntersectionObserverCallback) {
      Watch.all.add(this)
    }

    observe(target: Element): void {
      this.targets.add(target)
    }

    unobserve(target: Element): void {
      this.targets.delete(target)
    }

    disconnect(): void {
      this.targets.clear()
      Watch.all.delete(this)
    }

    static see(target: Element, isIntersecting: boolean): void {
      for (const watch of Watch.all) {
        if (!watch.targets.has(target)) continue
        const entry = { target, isIntersecting } as IntersectionObserverEntry

        watch.callback([entry], watch as never)
      }
    }
  }

  beforeEach(() => {
    Watch.all.clear()
    vi.stubGlobal("IntersectionObserver", Watch)
  })

  it("mounts everything to print, and goes back to watching after", () => {
    const grid = make({
      items: [{ id: "a" }, { id: "b" }],
      render,
      plugins: [lazy({ unmount: true })],
    })

    expect(textOf(grid, "a")).toBe("")
    window.dispatchEvent(new Event("beforeprint"))
    expect([textOf(grid, "a"), textOf(grid, "b")]).toEqual(["a", "b"])

    // Scrolling cannot take content away from a page being printed.
    Watch.see(contentOf(grid, "a"), false)
    expect(textOf(grid, "a")).toBe("a")
    window.dispatchEvent(new Event("afterprint"))
    Watch.see(contentOf(grid, "a"), false)
    expect(textOf(grid, "a")).toBe("")
  })

  it("keeps print state right when the grids come and go", () => {
    const first = make({ items: [{ id: "a" }], render, plugins: [lazy()] })

    window.dispatchEvent(new Event("beforeprint"))
    first.destroy()
    window.dispatchEvent(new Event("afterprint"))
    const later = make({
      items: [{ id: "b" }],
      render,
      plugins: [lazy({ unmount: true })],
    })

    expect(textOf(later, "b")).toBe("")
    Watch.see(contentOf(later, "b"), true)
    Watch.see(contentOf(later, "b"), false)
    expect(textOf(later, "b")).toBe("")
  })

  it("starts out showing everything when the page is already printing", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }))
    // A document is only asked once, so use a fresh one.
    const other = document.implementation.createHTMLDocument()
    const element = other.createElement("div")

    other.body.append(element)
    const grid = createGrid(element, {
      items: [{ id: "a" }],
      render,
      plugins: [lazy()],
    })

    grids.push(grid)
    expect(textOf(grid, "a")).toBe("a")
  })

  it("cleans up content that a renderer removed its own item for", () => {
    const cleanup = vi.fn<() => void>()
    const grid = make({
      items: [{ id: "a" }],
      render(item, _content, owner) {
        owner.remove(item.id)

        return cleanup
      },
      plugins: [lazy()],
    })

    Watch.see(contentOf(grid, "a"), true)
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it("mounts content that a nested grid only creates while printing", () => {
    const { seen, plugin } = spy()
    const grid = make({
      items: [{ id: "g", w: 6, grid: { items: [{ id: "x" }] } }],
      render,
      plugins: [plugin, nested(), lazy()],
    })

    expect(seen).toHaveLength(1)
    window.dispatchEvent(new Event("beforeprint"))
    const child = seen[1]!

    expect(child.parent).toBe(grid)
    expect(textOf(child, "x")).toBe("x")
    window.dispatchEvent(new Event("afterprint"))
  })

  it("keeps an item's content once it moves to another grid", () => {
    const owners: Grid[] = []
    const renderer: GridOptions["render"] = (item, content) => {
      content.textContent = item.id

      return { update: (_item, grid) => void owners.push(grid) }
    }

    const make2 = () =>
      make({ items: [], render: renderer, plugins: [lazy({ unmount: true })] })
    const from = make2()
    const to = make2()

    from.setItems([{ id: "x" }])
    Watch.see(contentOf(from, "x"), true)
    const leaving = from.begin("drag", "x")!
    const arriving = to.begin("drag", from.get("x")!)!

    arriving.preview({ x: 0, y: 0 })
    arriving.commit(leaving)
    // The browser keeps reporting whatever it still observes, then the source goes.
    Watch.see(contentOf(to, "x"), false)
    from.destroy()
    Watch.see(contentOf(to, "x"), false)
    expect(textOf(to, "x")).toBe("x")
    expect(owners.at(-1)).toBe(to)
  })
})
