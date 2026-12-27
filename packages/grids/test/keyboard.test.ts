import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createGrid,
  free,
  gravity,
  type Grid,
  type GridOptions,
  type Packer,
} from "../src/index.js"
import { keyboard, type KeyboardOptions } from "../src/plugins/keyboard.js"
import { combine, moveTo } from "../src/plugins/move.js"
import { nested, nestItems } from "../src/plugins/nested.js"
import { cells } from "./support.js"

const grids: Grid[] = []
const hosts: HTMLElement[] = []

function make(options: GridOptions = {}, keys: KeyboardOptions = {}): Grid {
  const host = document.createElement("div")

  document.body.append(host)
  hosts.push(host)
  const grid = createGrid(host, {
    rowHeight: 50,
    animate: false,
    plugins: [keyboard(keys)],
    ...options,
  })

  grids.push(grid)

  return grid
}

afterEach(() => {
  for (const grid of grids.splice(0)) grid.destroy()

  for (const host of hosts.splice(0)) host.remove()
})

/** Press a key on whatever has focus, as the browser would. */
function press(
  key: string,
  init: KeyboardEventInit = {},
  target: Element = document.activeElement!,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  })

  target.dispatchEvent(event)

  return event
}

const surface = (grid: Grid, id: string): HTMLElement => grid.elementOf(id)!

function focus(grid: Grid, id: string): HTMLElement {
  const element = surface(grid, id)

  element.focus()

  return element
}

const claim = (event: Event): void => event.preventDefault()

const said = (grid: Grid): string =>
  grid.element.querySelector(".rg-announcer")!.textContent!

const rect = (grid: Grid, id: string): number[] => {
  const { x, y, w, h } = grid.get(id)!

  return [x, y, w, h]
}

const two = [
  { id: "a", x: 0, y: 0, w: 3, h: 2 },
  { id: "b", x: 3, y: 0, w: 3, h: 2 },
]

describe("moving and resizing", () => {
  it("picks up, moves, resizes and drops", () => {
    const grid = make({ items: two })

    focus(grid, "a")
    press("Enter")
    expect(said(grid)).toContain("Picked up")
    press("ArrowDown")
    press("ArrowDown")
    press("Shift", {})
    press("ArrowRight", { shiftKey: true })
    press("Enter")

    expect(grid.items.find((item) => item.id === "a")!.w).toBe(4)
    expect(said(grid)).toMatch(/^Dropped at column/)
    expect(grid.element.dataset["active"]).toBeUndefined()
  })

  it("puts everything back on Escape and keeps focus on the item", () => {
    const grid = make({ items: two })
    const element = focus(grid, "a")

    press("Enter")
    press("ArrowRight")
    press("Escape")

    expect(cells(grid.items)).toEqual({ a: [0, 0, 3, 2], b: [3, 0, 3, 2] })
    expect(said(grid)).toBe("Cancelled. Back where it was.")
    expect(document.activeElement).toBe(element)
    expect(element.hasAttribute("data-rg-grabbed")).toBe(false)
  })

  it("does not move an item that cannot be dragged when it is resized", () => {
    const grid = make({
      items: [{ id: "a", x: 9, y: 0, w: 3, h: 1, draggable: false }],
    })

    focus(grid, "a")
    press("Enter")
    press("ArrowRight", { shiftKey: true })
    expect(said(grid)).toBe("Cannot go further that way.")
    press("ArrowLeft", { shiftKey: true })
    press("Enter")

    expect(rect(grid, "a")).toEqual([9, 0, 2, 1])
    press("Enter")
    press("ArrowLeft")
    expect(said(grid)).toBe("Cannot go further that way.")
    press("Escape")
    expect(rect(grid, "a")).toEqual([9, 0, 2, 1])
  })

  it("does not resize an item that cannot be resized when it is moved", () => {
    const grid = make({
      items: [{ id: "a", x: 0, y: 0, w: 3, h: 2, resizable: false }],
    })

    focus(grid, "a")
    press("Enter")
    press("ArrowRight")
    press("ArrowRight", { shiftKey: true })
    expect(said(grid)).toBe("Cannot go further that way.")
    press("Enter")

    expect(rect(grid, "a")).toEqual([1, 0, 3, 2])
  })

  it("announces a press that changes nothing instead of staying silent", () => {
    const grid = make({ items: [{ id: "a", x: 0, y: 0, w: 12, h: 1 }] })

    focus(grid, "a")
    press("Enter")
    press("ArrowRight")

    expect(said(grid)).toBe("Cannot go further that way.")
  })

  it("lets a free item travel as far as the occupied rows", () => {
    const grid = make({
      packing: free,
      items: [{ id: "a", x: 0, y: 0, w: 2, h: 1 }],
    })

    focus(grid, "a")
    press("Enter")
    press("ArrowDown")

    expect(said(grid)).toBe("Column 1, row 2, 2 wide, 1 high.")
  })

  it("does not search the empty rows that minRows reserves", () => {
    let calls = 0
    const counting: Packer = {
      ...gravity,
      move(...args) {
        calls++

        return gravity.move(...args)
      },
    }
    const grid = make({
      packing: counting,
      minRows: 5000,
      items: [{ id: "a", x: 0, y: 0, w: 1, h: 1 }],
    })

    focus(grid, "a")
    press("Enter")
    calls = 0
    press("ArrowDown")

    expect(said(grid)).toBe("Cannot go further that way.")
    expect(calls).toBeLessThan(10)
  })
})

describe("steady targets", () => {
  it("carries on from where the user has the item after an unrelated update", () => {
    const grid = make({
      packing: free,
      items: [{ id: "a", x: 0, y: 0, w: 1, h: 1 }],
    })

    focus(grid, "a")
    press("Enter")
    press("ArrowRight")
    press("ArrowRight")
    grid.update("a", { data: "fresh" })
    press("ArrowRight")

    expect(grid.view.find(({ id }) => id === "a")!.x).toBe(3)
  })

  it("leaves no trace of a press that could not move anything", () => {
    const grid = make({
      items: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 1, y: 0 },
      ],
    })
    const plain = make({
      items: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 1, y: 0 },
      ],
    })

    focus(plain, "a")
    press("Enter")
    press("ArrowRight")
    const expected = cells(plain.view)

    focus(grid, "a")
    press("Enter")
    press("ArrowDown")
    expect(said(grid)).toBe("Cannot go further that way.")
    press("ArrowRight")

    expect(cells(grid.view)).toEqual(expected)
  })

  it("does not resize a fixed item past the rows it has", () => {
    const grid = make({
      packing: free,
      maxRows: 2,
      items: [{ id: "a", x: 0, y: 1, w: 1, h: 1, draggable: false }],
    })

    focus(grid, "a")
    press("Enter")
    press("ArrowDown", { shiftKey: true })
    press("Enter")

    expect(rect(grid, "a")).toEqual([0, 1, 1, 1])
  })
})

describe("keys that are not ours", () => {
  it.each([
    ["Control", { ctrlKey: true }],
    ["Alt", { altKey: true }],
    ["Meta", { metaKey: true }],
  ])("lets %s with an arrow pass while carrying", (_name, init) => {
    const grid = make({ items: two })

    focus(grid, "a")
    press("Enter")
    const event = press("ArrowRight", init)

    expect(event.defaultPrevented).toBe(false)
    expect(rect(grid, "a")).toEqual([0, 0, 3, 2])
  })

  it("lets modified Enter and a claimed key pass", () => {
    const grid = make({ items: two })

    focus(grid, "a")
    expect(press("Enter", { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(press("Enter", { shiftKey: true }).defaultPrevented).toBe(false)
    expect(grid.element.dataset["active"]).toBeUndefined()

    surface(grid, "a").addEventListener("keydown", claim, { once: true })
    press("Enter")
    expect(grid.element.dataset["active"]).toBeUndefined()
  })

  it("leaves arrows and Escape alone while nothing is picked up", () => {
    const grid = make({ items: two })

    focus(grid, "a")

    expect(press("ArrowDown").defaultPrevented).toBe(false)
    expect(press("Escape").defaultPrevented).toBe(false)
    expect(press("a").defaultPrevented).toBe(false)
  })

  it("ignores keys inside controls and editors in an item", () => {
    const grid = make({
      items: two,
      render: (_item, element) => {
        element.innerHTML = `<input><div contenteditable></div>`
      },
    })
    const input = surface(grid, "a").querySelector("input")!
    const editor = surface(grid, "a").querySelector<HTMLElement>(
      "[contenteditable]",
    )!

    for (const control of [input, editor]) {
      control.focus()
      expect(press("Enter", {}, control).defaultPrevented).toBe(false)
    }

    expect(grid.element.dataset["active"]).toBeUndefined()
  })

  it("ignores keys inside a web component in an item", () => {
    const grid = make({
      items: two,
      render: (_item, element) => {
        element.attachShadow({ mode: "open" }).innerHTML = "<input>"
      },
    })
    const input = surface(grid, "a")
      .querySelector(".rg-content")!
      .shadowRoot!.querySelector("input")!
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      composed: true,
      cancelable: true,
    })

    input.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(grid.element.dataset["active"]).toBeUndefined()
  })

  it("ignores keys inside a nested grid", () => {
    const grid = make({
      plugins: [nested(), keyboard()],
      items: [
        {
          id: "outer",
          x: 0,
          y: 0,
          w: 6,
          h: 4,
          grid: { items: [{ id: "inner", x: 0, y: 0, w: 2, h: 1 }] },
        },
      ],
    })
    const inner = surface(grid, "outer").querySelector<HTMLElement>(
      "[data-grid-id=inner]",
    )!

    inner.focus()
    press("Enter")
    expect(grid.element.dataset["active"]).toBeUndefined()
    expect(inner.hasAttribute("data-rg-grabbed")).toBe(true)
    press("Escape")
    expect(rect(grid, "outer")).toEqual([0, 0, 6, 4])
  })

  it("does not toggle while the key is held down", () => {
    const grid = make({ items: two })
    const events: string[] = []

    grid.on("start", () => events.push("start"))
    grid.on("end", ({ committed }) => events.push(`end ${committed}`))
    focus(grid, "a")
    press("Enter")
    press("Enter", { repeat: true })
    press("Enter", { repeat: true })
    expect(events).toEqual(["start"])
    press("Enter")
    press("Enter", { repeat: true })
    press(" ", { repeat: true })
    expect(events).toEqual(["start", "end false"])
  })

  it("does nothing while a pointer gesture holds the grid", () => {
    const grid = make({ items: two })
    const session = grid.begin("drag", "b")!

    focus(grid, "a")
    expect(press("ArrowRight").defaultPrevented).toBe(false)
    press("Enter")
    expect(grid.element.dataset["active"]).toBe("drag")
    expect(surface(grid, "a").hasAttribute("data-rg-grabbed")).toBe(false)
    session.cancel()
  })
})

const instructions = (grid: Grid, id: string): string | null =>
  surface(grid, id).getAttribute("aria-description")

describe("what each item promises", () => {
  it("leaves out items that can do nothing", () => {
    const grid = make({
      items: [
        { id: "fixed", x: 0, y: 0, draggable: false, resizable: false },
        { id: "free", x: 1, y: 0 },
      ],
    })
    const fixed = surface(grid, "fixed")

    expect(fixed.hasAttribute("tabindex")).toBe(false)
    expect(fixed.hasAttribute("aria-description")).toBe(false)
    expect(fixed.getAttribute("aria-label")).toBe("Widget fixed")
    focus(grid, "free")
    expect(surface(grid, "free").getAttribute("tabindex")).toBe("0")
    expect(press("Enter", {}, fixed).defaultPrevented).toBe(false)
    expect(grid.element.dataset["active"]).toBeUndefined()
  })

  it("describes only what an item can do", () => {
    const grid = make({
      items: [
        { id: "both", x: 0, y: 0 },
        { id: "move", x: 1, y: 0, resizable: false },
        { id: "size", x: 2, y: 0, draggable: false },
      ],
    })

    expect(instructions(grid, "both")).toContain("Shift and arrow keys resize")
    expect(instructions(grid, "move")).toContain("Arrow keys move")
    expect(instructions(grid, "move")).not.toContain("resize")
    expect(instructions(grid, "size")).toContain("Shift and arrow keys resize")
    expect(instructions(grid, "size")).not.toContain("Arrow keys move")
  })

  it("follows readonly as it comes and goes", () => {
    const grid = make({ items: two, readonly: true })

    expect(surface(grid, "a").hasAttribute("tabindex")).toBe(false)
    expect(instructions(grid, "a")).toBeNull()
    grid.configure({ readonly: false })
    expect(surface(grid, "a").getAttribute("tabindex")).toBe("0")
    expect(instructions(grid, "a")).toContain("pick up")
    grid.configure({ readonly: true })
    expect(surface(grid, "a").hasAttribute("tabindex")).toBe(false)
  })

  it("follows an item that becomes fixed", () => {
    const grid = make({ items: two })

    grid.update("a", { draggable: false, resizable: false })
    expect(surface(grid, "a").hasAttribute("tabindex")).toBe(false)
  })

  it("lets go when the grid turns readonly mid-carry", () => {
    const grid = make({ items: two })

    focus(grid, "a")
    press("Enter")
    grid.configure({ readonly: true })
    expect(said(grid)).toBe("No longer picked up.")
    expect(surface(grid, "a").hasAttribute("data-rg-grabbed")).toBe(false)
    expect(press("ArrowRight").defaultPrevented).toBe(false)
    expect(rect(grid, "a")).toEqual([0, 0, 3, 2])
  })

  it("is translated through messages", () => {
    const grid = make(
      { items: two },
      {
        messages: {
          label: (item) => `Kachel ${item.id}`,
          instructions: () => "Eingabe zum Aufnehmen.",
          grabbed: () => "Aufgenommen.",
        },
      },
    )

    expect(surface(grid, "a").getAttribute("aria-label")).toBe("Kachel a")
    expect(instructions(grid, "a")).toBe("Eingabe zum Aufnehmen.")
    focus(grid, "a")
    press("Enter")
    expect(said(grid)).toBe("Aufgenommen.")
  })
})

describe("announcing", () => {
  it("has a live region per grid that says repeats again", () => {
    const first = make({ items: two })
    const second = make({ items: two })
    const region = first.element.querySelector(".rg-announcer")!

    expect(second.element.querySelector(".rg-announcer")).not.toBe(region)
    expect(region.getAttribute("aria-live")).toBe("assertive")
    focus(first, "a")
    press("Enter")
    press("ArrowUp")
    const heard = region.firstChild

    expect(said(first)).toBe("Cannot go further that way.")
    press("ArrowUp")
    expect(said(first)).toBe("Cannot go further that way.")
    expect(region.firstChild).not.toBe(heard)
    expect(said(second)).toBe("")
  })
})

describe("focus", () => {
  it("stays on the item while its content re-renders", async () => {
    const grid = make({
      items: [
        { id: "a", x: 0, y: 0, w: 3, h: 2 },
        { id: "b", x: 0, y: 2, w: 3, h: 2 },
      ],
      render: (item, element) => {
        element.textContent = String(item.data ?? "")

        return { update: () => false }
      },
    })
    const element = focus(grid, "a")

    grid.update("a", { data: "changed" })
    expect(document.activeElement).toBe(element)
    expect(element.getAttribute("tabindex")).toBe("0")
    press("Enter")
    press("ArrowDown")
    press("Enter")
    expect(rect(grid, "a")[1]).toBeGreaterThan(0)
    expect(document.activeElement).toBe(element)
  })

  it("goes to the neighbour when the carried item is removed", () => {
    const grid = make({
      items: [...two, { id: "c", x: 6, y: 0, w: 3, h: 2 }],
    })

    focus(grid, "b")
    press("Enter")
    grid.remove("b")

    expect(said(grid)).toBe("No longer picked up.")
    expect(["a", "c"]).toContain(
      (document.activeElement as HTMLElement).dataset["gridId"],
    )
  })

  it("puts the item back when focus leaves", () => {
    const grid = make({ items: two })

    focus(grid, "a")
    press("Enter")
    press("ArrowRight")
    focus(grid, "b")

    expect(rect(grid, "a")).toEqual([0, 0, 3, 2])
    expect(said(grid)).toBe("Cancelled. Back where it was.")
    expect(grid.element.dataset["active"]).toBeUndefined()
  })

  it("is not disturbed by items being brought into reading order", () => {
    const grid = make({ items: two })
    const element = focus(grid, "b")

    press("Enter")
    press("ArrowLeft")
    press("Enter")

    expect(rect(grid, "b")).toEqual([0, 0, 3, 2])
    expect(document.activeElement).toBe(element)
  })
})

describe("clean up", () => {
  it("leaves nothing behind when destroyed while carrying", () => {
    const host = document.createElement("div")

    document.body.append(host)
    hosts.push(host)
    const grid = createGrid(host, {
      items: two,
      animate: false,
      plugins: [keyboard()],
    })
    const element = focus(grid, "a")

    press("Enter")
    grid.destroy()

    expect(host.querySelector(".rg-announcer")).toBeNull()
    expect(host.querySelector(".rg-item")).toBeNull()
    expect(
      element
        .getAttributeNames()
        .filter((name) => !["class", "data-grid-id", "style"].includes(name)),
    ).toEqual([])
    expect(host.getAttributeNames()).not.toContain("data-active")
  })

  it("stops listening when destroyed", () => {
    const grid = make({ items: two })
    const element = focus(grid, "a")
    const host = grid.element

    grid.destroy()
    host.append(element)
    expect(press("Enter", {}, element).defaultPrevented).toBe(false)
  })
})

describe("moving between grids", () => {
  it("moves an item without dragging, and focuses where it landed", () => {
    const from = make({ items: two })
    const to = make({ items: [{ id: "x", x: 0, y: 0, w: 4, h: 2 }] })
    const changes: string[] = []

    from.on("change", () => changes.push("from"))
    to.on("change", () => changes.push("to"))
    focus(from, "a")
    const landed = moveTo(from, "a", to)

    expect(landed?.id).toBe("a")
    expect(from.get("a")).toBeUndefined()
    expect(to.get("a")).toBeDefined()
    expect(changes.toSorted()).toEqual(["from", "to"])
    expect(document.activeElement).toBe(surface(to, "a"))
    expect(surface(to, "a").getAttribute("tabindex")).toBe("0")
    expect(from.element.dataset["active"]).toBeUndefined()
    expect(to.element.dataset["active"]).toBeUndefined()
  })

  it("lands where asked and gives a clashing id a new one", () => {
    const from = make({ items: [{ id: "a", x: 0, y: 0, w: 2, h: 1 }] })
    const to = make({ items: [{ id: "a", x: 0, y: 0, w: 2, h: 1 }] })
    const landed = moveTo(from, "a", to, { x: 6, y: 0 })

    expect(landed?.id).not.toBe("a")
    expect(landed && rect(to, landed.id)).toEqual([6, 0, 2, 1])
    expect(to.get("a")).toBeDefined()
    expect(from.items).toEqual([])
  })

  it("changes nothing when there is no room", () => {
    const from = make({ items: [{ id: "a", x: 0, y: 0, w: 12, h: 3 }] })
    const to = make({
      maxRows: 2,
      items: [{ id: "full", x: 0, y: 0, w: 12, h: 2, locked: true }],
    })

    expect(moveTo(from, "a", to)).toBeUndefined()
    expect(from.get("a")).toBeDefined()
    expect(to.items.map(({ id }) => id)).toEqual(["full"])
    expect(from.element.dataset["active"]).toBeUndefined()
    expect(to.element.dataset["active"]).toBeUndefined()
  })

  it("is refused by readonly and busy grids, which stay as they were", () => {
    const from = make({ items: two })
    const to = make({ readonly: true })
    const busy = make()
    const session = busy.begin("drag", { id: "z" })!

    expect(moveTo(from, "a", to)).toBeUndefined()
    expect(moveTo(from, "a", busy)).toBeUndefined()
    expect(moveTo(from, "nobody", busy)).toBeUndefined()
    expect(from.items).toHaveLength(2)
    expect(from.element.dataset["active"]).toBeUndefined()
    session.cancel()
  })

  it("moves within one grid", () => {
    const grid = make({ items: two })

    expect(moveTo(grid, "a", grid, { x: 6, y: 0 })).toBeDefined()
    expect(rect(grid, "a")).toEqual([6, 0, 3, 2])
    expect(moveTo(grid, "a", grid)).toBeDefined()
    expect(rect(grid, "a")).toEqual([6, 0, 3, 2])
  })

  it("combines two items, within a grid or from another", () => {
    const from = make({ items: two })
    const to = make({ items: [{ id: "t", x: 0, y: 0, w: 4, h: 3 }] })

    const group = combine(from, "a", to, "t", nestItems)

    expect(group?.grid?.items.map(({ id }) => id).toSorted()).toEqual([
      "a",
      "t",
    ])
    expect(from.get("a")).toBeUndefined()
    expect(combine(from, "b", from, "b", nestItems)).toBeUndefined()
  })

  it("leaves both grids alone when the merge is refused", () => {
    const from = make({ items: two })
    const to = make({ items: [{ id: "t", x: 0, y: 0, w: 4, h: 3 }] })
    const refuse = vi.fn<() => undefined>(() => undefined)
    const before = [from.items, to.items]

    expect(combine(from, "b", to, "t", refuse)).toBeUndefined()
    expect(refuse).toHaveBeenCalledOnce()
    expect([from.items, to.items]).toEqual(before)
    expect(from.element.dataset["active"]).toBeUndefined()
    expect(to.element.dataset["active"]).toBeUndefined()
  })

  it("combines what the item is when the merge begins", () => {
    const from = make({ items: [{ id: "a", x: 0, y: 0, data: "old" }] })
    const to = make({ items: [{ id: "t", x: 4, y: 0 }] })
    const seen: unknown[] = []

    from.on("start", () => from.update("a", { data: "new" }))
    const group = combine(from, "a", to, "t", (target, dragged) => {
      seen.push(dragged.data)

      return nestItems(target, dragged)
    })

    expect(seen).toEqual(["new"])
    expect(group?.grid?.items.find(({ id }) => id === "a")?.data).toBe("new")
  })

  it("reports a refused place within one grid as a failure", () => {
    const grid = make({
      packing: free,
      items: [
        { id: "a", x: 0, y: 0 },
        { id: "wall", x: 1, y: 0, locked: true },
      ],
    })

    expect(moveTo(grid, "a", grid, { x: 1, y: 0 })).toBeUndefined()
    expect(rect(grid, "a")).toEqual([0, 0, 1, 1])
    expect(moveTo(grid, "a", grid, { x: 0, y: 0 })).toBeDefined()
    expect(grid.element.dataset["active"]).toBeUndefined()
  })
})
