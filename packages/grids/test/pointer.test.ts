import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createGrid, type Grid } from "../src/index.js"
import { pictureOf } from "../src/plugins/pointer/ghost.js"
import {
  trackGesture,
  type GestureHandlers,
} from "../src/plugins/pointer/gesture.js"
import { keepWhile } from "../src/plugins/pointer/keep.js"
import {
  below,
  claim,
  isClaimed,
  onControl,
} from "../src/plugins/pointer/press.js"

let surface: HTMLElement
let reported: unknown[]

beforeEach(() => {
  surface = document.createElement("div")
  document.body.append(surface)
  reported = []
  vi.stubGlobal("reportError", (error: unknown) => reported.push(error))
})

afterEach(() => {
  surface.remove()
  document.documentElement.removeAttribute("style")
  vi.unstubAllGlobals()
})

const pointer = (type: string, init: PointerEventInit = {}): PointerEvent =>
  new PointerEvent(type, {
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    buttons: 1,
    bubbles: true,
    cancelable: true,
    ...init,
  })

function frame(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()

  requestAnimationFrame(() => resolve())

  return promise
}

/** Press, and travel far enough to start. */
async function begin(
  handlers: Partial<GestureHandlers> = {},
  press: PointerEventInit = {},
) {
  const live: GestureHandlers = {
    move: vi.fn<GestureHandlers["move"]>(() => false),
    drop: vi.fn<GestureHandlers["drop"]>(),
    cancel: vi.fn<GestureHandlers["cancel"]>(),
    ...handlers,
  }
  const start = vi.fn<() => GestureHandlers>(() => live)
  const cancel = trackGesture({
    event: pointer("pointerdown", { clientX: 10, clientY: 10, ...press }),
    surface,
    threshold: 4,
    hold: 0,
    start,
  })

  document.dispatchEvent(pointer("pointermove", { clientX: 30, clientY: 10 }))
  await frame()

  return { live, start, cancel }
}

describe("a gesture that ends exactly once", () => {
  it("ignores another pointer's cancellation and its moves", async () => {
    const { live } = await begin()

    document.dispatchEvent(
      pointer("pointercancel", { pointerId: 99, isPrimary: false }),
    )
    document.dispatchEvent(
      pointer("pointermove", { pointerId: 99, buttons: 0 }),
    )
    expect(live.cancel).not.toHaveBeenCalled()
    document.dispatchEvent(pointer("pointercancel"))
    document.dispatchEvent(pointer("pointercancel"))
    expect(live.cancel).toHaveBeenCalledOnce()
  })

  it("gives up on a button that went up unseen, and on a lost window", async () => {
    const first = await begin()

    document.dispatchEvent(pointer("pointermove", { buttons: 0 }))
    expect(first.live.cancel).toHaveBeenCalledOnce()

    const second = await begin()

    window.dispatchEvent(new Event("blur"))
    expect(second.live.cancel).toHaveBeenCalledOnce()
    // Nothing is listening any more.
    document.dispatchEvent(pointer("pointerup"))
    expect(second.live.drop).not.toHaveBeenCalled()
  })

  it("keeps going when a capture it did not hold is released", async () => {
    const { live } = await begin()
    const inner = document.createElement("span")

    surface.append(inner)
    inner.dispatchEvent(pointer("lostpointercapture", { buttons: 0 }))
    expect(live.cancel).not.toHaveBeenCalled()
    surface.dispatchEvent(pointer("lostpointercapture", { buttons: 0 }))
    expect(live.cancel).toHaveBeenCalledOnce()
  })

  it("cancels once, and drops nothing, after Escape", async () => {
    const { live } = await begin()

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    document.dispatchEvent(pointer("pointerup", { buttons: 0 }))
    expect(live.cancel).toHaveBeenCalledOnce()
    expect(live.drop).not.toHaveBeenCalled()
  })

  it("falls back to cancelling when a drop or a move throws", async () => {
    const boom = new Error("drop")
    const dropped = await begin({
      drop: () => {
        throw boom
      },
    })

    document.dispatchEvent(pointer("pointerup", { buttons: 0 }))
    expect(reported).toEqual([boom])
    expect(dropped.live.cancel).toHaveBeenCalledOnce()

    const bad = new Error("move")
    const moved = await begin({
      move: () => {
        throw bad
      },
    })

    await frame()
    expect(reported).toContain(bad)
    expect(moved.live.cancel).toHaveBeenCalledOnce()
  })

  it("reports a start that throws and does not try again", async () => {
    const boom = new Error("start")
    const start = vi.fn<() => GestureHandlers | undefined>(() => {
      throw boom
    })

    trackGesture({
      event: pointer("pointerdown", { clientX: 10, clientY: 10 }),
      surface,
      threshold: 4,
      hold: 0,
      start,
    })
    document.dispatchEvent(pointer("pointermove", { clientX: 30 }))
    document.dispatchEvent(pointer("pointermove", { clientX: 60 }))
    expect(reported).toEqual([boom])
    expect(start).toHaveBeenCalledOnce()
    expect(document.documentElement.style.getPropertyValue("user-select")).toBe(
      "",
    )
  })

  it("stops text being selected from the press until the end, for mice only", async () => {
    const { style } = document.documentElement

    style.setProperty("user-select", "text")
    const { live } = await begin()

    expect(style.getPropertyValue("user-select")).toBe("none")
    document.dispatchEvent(pointer("pointerup", { buttons: 0 }))
    expect(live.drop).toHaveBeenCalledOnce()
    expect(style.getPropertyValue("user-select")).toBe("text")

    await begin({}, { pointerType: "touch" })
    expect(style.getPropertyValue("user-select")).toBe("text")
  })

  it("lets clicks that code makes through, during and after", async () => {
    const button = document.createElement("button")
    const clicked = vi.fn<() => void>()

    document.body.append(button)
    button.addEventListener("click", clicked)
    await begin()
    button.click()
    document.dispatchEvent(pointer("pointerup", { buttons: 0 }))
    button.click()
    expect(clicked).toHaveBeenCalledTimes(2)
    button.remove()
  })
})

describe("who owns a press", () => {
  it("goes to the nearest taker only", () => {
    const outer = document.createElement("div")
    const inner = document.createElement("div")
    const taken: string[] = []

    outer.append(inner)
    document.body.append(outer)

    for (const [name, element] of [
      ["inner", inner],
      ["outer", outer],
    ] as const) {
      element.addEventListener("pointerdown", (event) => {
        if (isClaimed(event)) return
        claim(event)
        taken.push(name)
      })
    }

    inner.dispatchEvent(pointer("pointerdown"))
    expect(taken).toEqual(["inner"])
    outer.remove()
  })

  it("sees what a press went through, inside components too", () => {
    const item = document.createElement("div")
    const host = document.createElement("div")
    const root = host.attachShadow({ mode: "open" })
    const field = document.createElement("input")
    let path: Element[] = []

    root.append(field)
    item.append(host)
    document.body.append(item)
    item.addEventListener("pointerdown", (event) => {
      path = below(event, item)
    })
    field.dispatchEvent(pointer("pointerdown", { composed: true }))
    expect(path).toEqual([field, host])
    expect(onControl(path, "input,button")).toBe(true)
    expect(onControl([host], "input,button")).toBe(false)
    item.remove()
  })
})

describe("what follows the pointer", () => {
  it("is a copy that cannot be mistaken for the original", () => {
    const palette = document.createElement("div")

    palette.id = "chip"
    palette.innerHTML =
      "<input type=radio name=pick checked id=one><video autoplay></video>"
    document.body.append(palette)
    const copy = pictureOf(palette)

    expect(copy.querySelectorAll("[id],[name],[autoplay]")).toHaveLength(0)
    expect(copy.hasAttribute("id")).toBe(false)
    expect(palette.querySelector<HTMLInputElement>("#one")!.checked).toBe(true)
    expect(palette.id).toBe("chip")
    palette.remove()
  })
})

describe("ending a gesture when its item no longer allows it", () => {
  let grid: Grid

  beforeEach(() => {
    grid = createGrid(surface, {
      animate: false,
      items: [{ id: "a", x: 0, y: 0, w: 1, h: 1 }],
    })
  })

  afterEach(() => grid.destroy())

  it("stops when the item becomes fixed, once", () => {
    const stop = vi.fn<() => void>()
    const session = grid.begin("drag", "a")!

    keepWhile(grid, session, (now) => now.draggable !== false, stop)
    grid.update("a", { data: "other" })
    expect(stop).not.toHaveBeenCalled()
    grid.update("a", { draggable: false })
    expect(stop).toHaveBeenCalledOnce()
  })

  it("stops when the grid goes read-only, and when the session just ends", () => {
    const stop = vi.fn<() => void>()
    const session = grid.begin("drag", "a")!

    keepWhile(grid, session, () => true, stop)
    grid.configure({ readonly: true })
    expect(stop).toHaveBeenCalledOnce()

    grid.configure({ readonly: false })
    const next = grid.begin("resize", "a")!
    const again = vi.fn<() => void>()

    keepWhile(grid, next, () => true, again)
    next.commit()
    expect(again).toHaveBeenCalledOnce()
  })
})
