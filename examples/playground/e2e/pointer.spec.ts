import { expect, type Page, test } from "@playwright/test"
import { dragPath, expectLayout, frames, layout, openLab } from "./support"

declare global {
  var errors: string[]
  var pointer: number
  var seen: unknown[]
  var dnd: ReturnType<typeof lab.drag>
}

test.beforeEach(async ({ page }) => {
  await openLab(page)
  await page.evaluate(() => {
    globalThis.errors = []
    addEventListener("error", (event) => {
      globalThis.errors.push(event.message)
      event.preventDefault()
    })
    document.addEventListener(
      "pointerdown",
      (event) => (globalThis.pointer = event.pointerId),
      { capture: true },
    )
  })
})

/** Nothing of a gesture is left behind. */
async function expectClean(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        active: [grid, globalThis.other]
          .filter(Boolean)
          .map((each) => each.element.dataset["active"] ?? null),
        lifted: document.querySelectorAll("[data-rg-lifted]").length,
        ghosts: document.querySelectorAll("[data-rg-ghost]").length,
        selectable: document.documentElement.style.userSelect,
      })),
    )
    .toMatchObject({ lifted: 0, ghosts: 0, selectable: "" })
  expect(
    await page.evaluate(() =>
      [grid, globalThis.other]
        .filter(Boolean)
        .map((each) => each.element.dataset["active"] ?? null),
    ),
  ).not.toContain("drag")
}

const reported = (page: Page): Promise<string[]> =>
  page.evaluate(() => globalThis.errors)

/** A grid at the top and another below it, 300px tall each, sharing `plugin`. */
const stacked = (page: Page, source: string, options = "{}"): Promise<void> =>
  page.evaluate(
    ([items, extra]) => {
      const more = JSON.parse(extra!) as object

      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        minRows: 3,
        items: JSON.parse(items!),
        plugins: [globalThis.dnd],
        ...more,
      })
      globalThis.other = lab.createGrid(board("other"), {
        ...cells,
        minRows: 3,
        plugins: [globalThis.dnd],
        ...more,
        items: [],
      })
    },
    [source, options] as const,
  )

const plugin = (page: Page, options: string): Promise<void> =>
  page.evaluate((code) => {
    globalThis.dnd = new Function("lab", `return ${code}`)(lab)
  }, options)

test.describe("a gesture always ends", () => {
  test("coming back to the source never deletes the item", async ({ page }) => {
    await plugin(page, "lab.drag({ combine: lab.nestItems })")
    await stacked(
      page,
      JSON.stringify([
        { id: "a", x: 0, y: 0, w: 2 },
        { id: "b", x: 3, y: 0, w: 2 },
      ]),
    )
    await dragPath(page, [50, 50], [[150, 350]], { release: false })
    // Straight onto the middle of b, so that nothing has shown the item yet.
    await page.mouse.move(400, 50)
    await frames(page)
    await page.mouse.up()
    const items = await layout(page)

    expect(Object.keys(items).toSorted()).toEqual(["a", "b"])
    await expectLayout(page, {}, "other")
    await expectClean(page)
  })

  test("a grid that refuses the item is not outside, even when outside removes", async ({
    page,
  }) => {
    await plugin(
      page,
      "lab.drag({ outside: 'remove', accept: (_item, to) => to.element.id !== 'other' })",
    )
    await stacked(page, JSON.stringify([{ id: "a" }, { id: "b" }]))
    await dragPath(page, [50, 50], [[550, 450]])
    await expectLayout(page, { a: [0, 0, 1, 1], b: [1, 0, 1, 1] })
    await expectLayout(page, {}, "other")
    // Genuinely outside every grid still removes.
    await dragPath(page, [50, 50], [[550, 800]])
    await expectLayout(page, { b: [1, 0, 1, 1] })
  })

  for (const neighbours of [false, true]) {
    test(`pulling an item below the last row adds one, ${neighbours ? "next to other grids" : "alone"}`, async ({
      page,
    }) => {
      await openLab(page)
      await page.evaluate((more) => {
        const dnd = lab.drag()

        globalThis.grid = lab.createGrid(board("grid"), {
          ...cells,
          packing: lab.free,
          items: [
            { id: "a", x: 0, y: 0, w: 2 },
            { id: "b", x: 4, y: 0, w: 2 },
          ],
          plugins: [dnd],
        })

        if (more) {
          const other = board("other")

          other.style.marginTop = "300px"
          globalThis.other = lab.createGrid(other, { ...cells, plugins: [dnd] })
        }
      }, neighbours)
      // The grid is one row tall: the pointer ends well below it.
      await dragPath(
        page,
        [50, 90],
        [
          [50, 140],
          [50, 185],
        ],
      )
      await expectLayout(page, { a: [0, 1, 2, 1], b: [4, 0, 2, 1] })
    })
  }

  test("a lone grid sends an item let go outside back", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a" }],
        plugins: [lab.drag({ outside: "return" })],
      })
    })
    await dragPath(page, [50, 50], [[550, 450]])
    await expectLayout(page, { a: [0, 0, 1, 1] })
    await dragPath(page, [50, 50], [[650, 50]])
    await expectLayout(page, { a: [6, 0, 1, 1] })
  })

  test("an item cannot be dropped into its own subtree", async ({ page }) => {
    await page.evaluate(() => {
      const style = document.createElement("style")

      style.textContent = ".rg-nested, .card { pointer-events: auto }"
      document.head.append(style)
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          {
            id: "group",
            x: 0,
            y: 0,
            w: 4,
            h: 3,
            grid: { items: [{ id: "in", x: 0, y: 0, w: 2 }] },
          },
          { id: "side", x: 6, y: 0, w: 2 },
        ],
        render: (_item, content) => {
          content.className += " card"
        },
        plugins: [lab.nested(), lab.drag({ combine: lab.nestItems })],
      })
    })
    await dragPath(page, [250, 250], [[350, 350]])
    await expect
      .poll(() => page.evaluate(() => grid.items.map((item) => item.id)))
      .toEqual(["group", "side"])
    expect(
      await page.evaluate(() => grid.get("group")?.grid?.items.length),
    ).toBe(1)
    await expectClean(page)
  })

  test("accept, combine and onDrop see the item as it is now", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.seen = []
    })
    await plugin(
      page,
      `lab.drag({
        accept: (item) => { globalThis.seen.push("accept " + item.data); return true },
        combine: (target, dragged) => {
          globalThis.seen.push("combine " + dragged.data + " " + target.data)
        },
      })`,
    )
    await stacked(page, JSON.stringify([{ id: "a", w: 2, data: "old" }]))
    await page.evaluate(() =>
      globalThis.other.add({ id: "t", x: 0, y: 0, w: 2, data: "t-old" }),
    )
    // Rest on the middle of t until the merge is armed, then change both.
    await dragPath(page, [50, 50], [[650, 350]], { release: false })
    await page.mouse.move(100, 350)
    await page.waitForTimeout(600)
    await page.evaluate(() => {
      grid.update("a", { data: "NEW" })
      globalThis.other.update("t", { data: "T-NEW" })
    })
    await page.mouse.move(101, 350)
    await frames(page)
    await page.mouse.up()
    const seen = await page.evaluate(() => globalThis.seen)

    expect(seen.at(-2)).toBe("accept NEW")
    expect(seen.at(-1)).toBe("combine NEW T-NEW")
  })

  test("a drop zone is given the item as it is now", async ({ page }) => {
    await page.evaluate(() => {
      const dnd = lab.drag()

      document.querySelector("#host")!.innerHTML =
        "<div id=bin style='width:100px;height:40px;background:pink'>bin</div>"
      globalThis.seen = []
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", x: 0, y: 0, data: "old" }],
        plugins: [dnd],
      })
      lab.dropZone(dnd, document.querySelector<HTMLElement>("#bin")!, {
        onDrop: (item) => globalThis.seen.push(item.data),
      })
    })
    await dragPath(page, [50, 90], [[50, 20]], { release: false })
    await page.evaluate(() => grid.update("a", { data: "NEW" }))
    await page.mouse.move(51, 20)
    await frames(page)
    await page.mouse.up()
    expect(await page.evaluate(() => globalThis.seen)).toEqual(["NEW"])
  })

  test("a destination id taken in flight keeps both items", async ({
    page,
  }) => {
    await plugin(page, "lab.drag()")
    await stacked(page, JSON.stringify([{ id: "a", data: "precious" }]))
    await dragPath(page, [50, 50], [[150, 350]], { release: false })
    await page.evaluate(() =>
      globalThis.other.add({ id: "a", data: "different", x: 4, y: 2 }),
    )
    await page.mouse.up()
    await expect
      .poll(() =>
        page.evaluate(() =>
          globalThis.other.items.map((item) => item.data).toSorted(),
        ),
      )
      .toEqual(["different", "precious"])
    await expectLayout(page, {})
  })

  test("a grid destroyed by a listener leaves nothing behind", async ({
    page,
  }) => {
    await plugin(page, "lab.drag()")
    await stacked(page, JSON.stringify([{ id: "a" }]))
    await page.evaluate(() =>
      grid.on("change", () => globalThis.other.destroy()),
    )
    await dragPath(page, [50, 50], [[150, 350]])
    await expect
      .poll(() =>
        page.evaluate(() => document.querySelectorAll(".rg-item").length),
      )
      .toBe(0)
    await expectClean(page)
  })

  test("throwing callbacks are reported and end the gesture", async ({
    page,
  }) => {
    await plugin(
      page,
      "lab.drag({ accept: (_item, to) => { if (to.element.id === 'other') throw new Error('accept'); return true }, " +
        "combine: () => { throw new Error('combine') } })",
    )
    await stacked(
      page,
      JSON.stringify([
        { id: "a", x: 0, y: 0, w: 2 },
        { id: "b", x: 4, y: 0, w: 2 },
      ]),
    )
    await dragPath(page, [50, 50], [[150, 350]])
    await expectLayout(page, { a: [0, 0, 2, 1], b: [4, 0, 2, 1] })
    expect((await reported(page)).join()).toContain("accept")

    // Resting on the middle of b, long enough to arm a merge.
    await dragPath(page, [50, 50], [[500, 60]], { release: false })
    await page.waitForTimeout(600)
    await page.mouse.up()
    expect((await reported(page)).join()).toContain("combine")
    expect(Object.keys(await layout(page)).toSorted()).toEqual(["a", "b"])
    await expectClean(page)
    expect(
      await page.evaluate(() => {
        const session = grid.begin("drag", "a")

        session?.cancel()

        return session !== undefined
      }),
    ).toBe(true)
  })

  test("palette and drop zone callbacks that throw", async ({ page }) => {
    await page.evaluate(() => {
      const dnd = lab.drag()

      document.querySelector("#host")!.innerHTML =
        "<div id=chip style='width:100px;height:40px;background:tan'>chip</div>" +
        "<div id=bin style='width:100px;height:40px;background:pink'>bin</div>" +
        "<div id=bad style='width:100px;height:40px;background:red'>bad</div>"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        minRows: 3,
        items: [{ id: "a", x: 0, y: 0 }],
        plugins: [dnd],
      })
      lab.dragSource(dnd, document.querySelector<HTMLElement>("#chip")!, {
        item: () => ({ id: "new" }),
      })
      lab.dragSource(dnd, document.querySelector<HTMLElement>("#bad")!, {
        item: () => {
          throw new Error("item")
        },
      })
      lab.dropZone(dnd, document.querySelector<HTMLElement>("#bin")!, {
        onDrop: () => {
          throw new Error("onDrop")
        },
      })
    })
    // A palette item dropped on the bin: the ghost goes, the error is reported.
    await dragPath(page, [50, 20], [[50, 60]])
    await dragPath(page, [50, 100], [[300, 300]])
    const errors = (await reported(page)).join()

    expect(errors).toContain("onDrop")
    expect(errors).toContain("item")
    await expectClean(page)

    // An item from a grid is put back when the zone's handler fails.
    await dragPath(page, [50, 170], [[50, 60]])
    await expectLayout(page, { a: [0, 0, 1, 1] })
  })

  test("a press that no longer fits the item starts nothing", async ({
    page,
  }) => {
    await plugin(page, "lab.drag()")
    await stacked(
      page,
      JSON.stringify([
        { id: "a", x: 0, y: 0, w: 2 },
        { id: "b", x: 4, y: 0, w: 2 },
      ]),
    )
    // Replaced while pressed.
    await page.mouse.move(50, 50)
    await page.mouse.down()
    await page.evaluate(() => {
      grid.remove("a")
      grid.add({ id: "a", x: 0, y: 0, w: 2 })
    })
    await page.mouse.move(250, 50, { steps: 5 })
    await page.mouse.up()
    await expectClean(page)
    await expectLayout(page, { a: [0, 0, 2, 1], b: [4, 0, 2, 1] })

    // Made fixed while pressed.
    await page.mouse.move(450, 50)
    await page.mouse.down()
    await page.evaluate(() => grid.update("b", { draggable: false }))
    await page.mouse.move(750, 50, { steps: 5 })
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 2, 1], b: [4, 0, 2, 1] })
    expect(await reported(page)).toEqual([])
  })

  test("losing permission mid-gesture ends it", async ({ page }) => {
    await plugin(page, "lab.drag()")
    await stacked(
      page,
      JSON.stringify([
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 4, y: 0 },
      ]),
    )
    await dragPath(page, [50, 50], [[250, 50]], { release: false })
    await page.evaluate(() => grid.configure({ readonly: true }))
    await page.mouse.move(350, 50, { steps: 3 })
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 1, 1], b: [4, 0, 1, 1] })
    await expectClean(page)

    await page.evaluate(() => grid.configure({ readonly: false }))
    await dragPath(page, [450, 50], [[650, 50]], { release: false })
    await page.evaluate(() => grid.update("b", { draggable: false }))
    await page.mouse.move(750, 50, { steps: 3 })
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 1, 1], b: [4, 0, 1, 1] })
    await expectClean(page)
  })

  test("resizing stops when the item becomes fixed or the grid read-only", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 6,
        items: [{ id: "a", x: 0, y: 0, w: 2, h: 2 }],
        plugins: [lab.resize()],
      })
    })
    await dragPath(page, [194, 194], [[294, 294]], { release: false })
    await page.evaluate(() => grid.configure({ readonly: true }))
    await page.mouse.move(394, 394, { steps: 3 })
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 2, 2] })

    await page.evaluate(() => grid.configure({ readonly: false }))
    await dragPath(page, [194, 194], [[294, 294]], { release: false })
    await page.evaluate(() => grid.update("a", { resizable: false }))
    await page.mouse.move(394, 394, { steps: 3 })
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 2, 2] })
    await expect(page.locator("[data-rg-resizing]")).toHaveCount(0)
  })
})

test.describe("recovering the pointer", () => {
  test.beforeEach(async ({ page }) => {
    await plugin(page, "lab.drag()")
    await stacked(
      page,
      JSON.stringify([
        { id: "a", x: 0, y: 0, w: 2 },
        { id: "b", x: 4, y: 0 },
      ]),
    )
  })

  test("a release nobody saw, and a window that lost focus", async ({
    page,
  }) => {
    await dragPath(page, [50, 50], [[150, 350]], { release: false })
    // The button went up somewhere we were not told about.
    await page.evaluate(() =>
      document.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerId: globalThis.pointer,
          buttons: 0,
          clientX: 160,
          clientY: 360,
          bubbles: true,
        }),
      ),
    )
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 2, 1], b: [4, 0, 1, 1] })
    await expectLayout(page, {}, "other")
    await expectClean(page)

    await dragPath(page, [50, 50], [[150, 350]], { release: false })
    await page.evaluate(() => dispatchEvent(new Event("blur")))
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 2, 1], b: [4, 0, 1, 1] })
    await expectClean(page)
  })

  test("a pointerup hidden from the grid still lands the item", async ({
    page,
  }) => {
    await page.evaluate(() =>
      grid.element.addEventListener("pointerup", (event) =>
        event.stopPropagation(),
      ),
    )
    await dragPath(page, [50, 50], [[450, 150]])
    await expectLayout(page, { b: [4, 0, 1, 1], a: [4, 1, 2, 1] })
    await expectClean(page)
  })

  test("another pointer's cancellation is not ours", async ({ page }) => {
    await dragPath(page, [50, 50], [[450, 250]], { release: false })
    await page.evaluate(() =>
      document.dispatchEvent(
        new PointerEvent("pointercancel", {
          pointerId: globalThis.pointer + 50,
          isPrimary: false,
          bubbles: true,
        }),
      ),
    )
    await expect(page.locator("[data-rg-lifted]")).toHaveCount(1)
    await page.mouse.up()
    await expectLayout(page, { a: [4, 1, 2, 1], b: [4, 0, 1, 1] })
  })

  test("a release after Escape does not click what is under it", async ({
    page,
  }) => {
    await page.evaluate(() => {
      grid.destroy()
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 3 }],
        render: (_item, content) => {
          content.innerHTML = "<a href='#clicked'>link</a><p>text</p>"
        },
        plugins: [lab.drag()],
      })
      document.body.insertAdjacentHTML(
        "beforeend",
        "<button id=probe style='position:fixed;right:0;bottom:0'></button>",
      )
      const probe = document.querySelector<HTMLElement>("#probe")!

      probe.addEventListener("click", () => (probe.textContent = "OK"))
      grid.on("end", () => probe.click())
    })
    const link = (await page.locator("[data-grid-id=a] a").boundingBox())!

    // Let go over the same link, so that a click would reach it.
    await page.mouse.move(link.x + 3, link.y + 5)
    await page.mouse.down()
    await page.mouse.move(link.x + link.width - 3, link.y + 5, { steps: 5 })
    await page.keyboard.press("Escape")
    await page.mouse.up()
    // Navigating to a fragment takes a moment to show.
    await page.waitForTimeout(300)
    expect(page.url()).not.toContain("clicked")
    // The click that code makes in the end listener is nobody's to swallow.
    await expect(page.locator("#probe")).toHaveText("OK")
    await page.locator("[data-grid-id=a] a").click()
    expect(page.url()).toContain("clicked")
  })
})

test("a drag that starts on text selects nothing", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [
        { id: "a", w: 3 },
        { id: "b", x: 4, w: 3 },
      ],
      render: (_item, content) => {
        content.innerHTML = "<p>some selectable words here</p>"
      },
      plugins: [lab.drag()],
    })
  })
  const text = (await page.locator("[data-grid-id=a] p").boundingBox())!

  await page.mouse.move(text.x + 10, text.y + 8)
  await page.mouse.down()

  // Slowly, so that selection could start before the threshold is passed.
  for (let x = 1; x <= 30; x++)
    await page.mouse.move(text.x + 10 + x, text.y + 8)
  await page.mouse.move(550, 50, { steps: 10 })
  await frames(page)
  await page.mouse.up()
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("")
  await expectClean(page)
})

test("controls inside components and sliders never drag", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [{ id: "a", w: 4 }],
      render: (_item, content) => {
        const host = document.createElement("div")

        host.id = "wc"
        host.attachShadow({ mode: "open" }).innerHTML =
          "<input style='width:150px' value='selectable text'>"
        content.append(host)
        content.insertAdjacentHTML(
          "beforeend",
          "<div role=slider id=slider style='height:20px;background:silver'></div>",
        )
      },
      plugins: [lab.drag()],
    })
  })
  const input = (await page.locator("#wc input").boundingBox())!

  await dragPath(
    page,
    [input.x + 100, input.y + 5],
    [[input.x + 10, input.y + 5]],
  )
  await expectLayout(page, { a: [0, 0, 4, 1] })
  const slider = (await page.locator("#slider").boundingBox())!

  await dragPath(page, [slider.x + 10, slider.y + 5], [[800, slider.y + 5]])
  await expectLayout(page, { a: [0, 0, 4, 1] })
})

test("a palette inside an item drags only itself, and keeps its controls", async ({
  page,
}) => {
  await page.evaluate(() => {
    const dnd = lab.drag()

    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      minRows: 3,
      items: [{ id: "a", w: 4, h: 2 }],
      render: (_item, content) => {
        content.innerHTML =
          "<div id=chip style='width:100px;height:40px;background:tan'>chip" +
          "<input id=field style='width:60px'></div>"
      },
      plugins: [dnd],
    })
    globalThis.other = lab.createGrid(board("other"), {
      ...cells,
      minRows: 3,
      plugins: [dnd],
    })
    lab.dragSource(dnd, document.querySelector<HTMLElement>("#chip")!, {
      item: () => ({ id: "new", w: 2 }),
    })
  })
  const field = (await page.locator("#field").boundingBox())!

  await dragPath(page, [field.x + 5, field.y + 5], [[600, 500]])
  await expectLayout(page, {}, "other")
  await expectLayout(page, { a: [0, 0, 4, 2] })

  await dragPath(page, [10, 10], [[250, 450]])
  await expectLayout(page, { new: [2, 0, 2, 1] }, "other")
  await expectLayout(page, { a: [0, 0, 4, 2] })
})

test("a palette picture cannot disturb the form it copies", async ({
  page,
}) => {
  await page.evaluate(() => {
    const dnd = lab.drag()

    document.querySelector("#host")!.innerHTML =
      "<div id=chip style='width:120px;height:40px;background:tan'>" +
      "<input type=radio name=foo checked id=radio></div>"
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      minRows: 3,
      plugins: [dnd],
    })
    lab.dragSource(dnd, document.querySelector<HTMLElement>("#chip")!, {
      item: () => ({ id: "new" }),
    })
  })
  await dragPath(page, [100, 30], [[300, 200]], { release: false })
  expect(
    await page.evaluate(() => ({
      original: document.querySelector<HTMLInputElement>("#radio")!.checked,
      named: document.querySelectorAll("[data-rg-ghost] [name]").length,
      identified: document.querySelectorAll("[data-rg-ghost] [id]").length,
      copy: document.querySelectorAll("[data-rg-ghost] input").length,
    })),
  ).toEqual({ original: true, named: 0, identified: 0, copy: 1 })
  await page.keyboard.press("Escape")
  await page.mouse.up()
  expect(
    await page.evaluate(
      () => document.querySelector<HTMLInputElement>("#radio")!.checked,
    ),
  ).toBe(true)
  await expectClean(page)
})

test("hit testing sees into shadow roots", async ({ page }) => {
  await page.evaluate(() => {
    const css = [...document.querySelectorAll("style")]
      .map((style) => style.textContent)
      .join("\n")
    const host = document.createElement("div")
    const root = host.attachShadow({ mode: "open" })

    document.querySelector("#host")!.append(host)
    root.innerHTML = `<style>${css}</style><div id=g></div><div id=o></div>`
    const dnd = lab.drag({ outside: "remove" })
    const options = { ...cells, minRows: 3, plugins: [dnd] }

    globalThis.grid = lab.createGrid(root.querySelector<HTMLElement>("#g")!, {
      ...options,
      items: [{ id: "a", w: 2 }],
    })
    globalThis.other = lab.createGrid(
      root.querySelector<HTMLElement>("#o")!,
      options,
    )
  })
  // Over the original grid: stays, and is not "outside" even with remove.
  await dragPath(page, [50, 50], [[450, 150]])
  await expectLayout(page, { a: [4, 0, 2, 1] })
  // Into the other grid inside the same shadow root.
  await dragPath(page, [450, 50], [[250, 450]])
  await expectLayout(page, {})
  await expectLayout(page, { a: [2, 0, 2, 1] }, "other")
})

test("an item can be dropped in a dialog, and Escape only cancels the drag", async ({
  page,
}) => {
  await page.evaluate(() => {
    const dialog = document.createElement("dialog")

    dialog.style.cssText = "width:1000px;padding:0;border:0"
    document.body.append(dialog)
    globalThis.grid = lab.createGrid(board("grid", dialog), {
      ...cells,
      columns: 8,
      minRows: 3,
      items: [{ id: "a", w: 2 }],
      plugins: [lab.drag()],
    })
    dialog.showModal()
  })
  const box = (await page.locator("dialog").boundingBox())!

  await dragPath(page, [box.x + 50, box.y + 50], [[box.x + 450, box.y + 150]], {
    release: false,
  })
  await page.keyboard.press("Escape")
  await page.mouse.up()
  await expectLayout(page, { a: [0, 0, 2, 1] })
  expect(
    await page.evaluate(() => document.querySelector("dialog")!.open),
  ).toBe(true)
  await dragPath(page, [box.x + 50, box.y + 50], [[box.x + 450, box.y + 150]])
  await expectLayout(page, { a: [3, 0, 2, 1] })
})

test("a grid destroyed or removed mid-drag leaves no gesture behind", async ({
  page,
}) => {
  await plugin(page, "lab.drag()")
  await stacked(page, JSON.stringify([{ id: "a" }]))
  await dragPath(page, [50, 50], [[250, 150]], { release: false })
  await page.evaluate(() => grid.destroy())
  await page.mouse.move(300, 200, { steps: 3 })
  await page.mouse.up()
  await expectClean(page)

  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid2"), {
      ...cells,
      items: [{ id: "a" }],
      plugins: [lab.drag()],
    })
  })
  await dragPath(page, [50, 650], [[250, 650]], { release: false })
  await page.evaluate(() => grid.element.remove())
  await page.mouse.move(300, 650, { steps: 3 })
  await frames(page)
  await page.mouse.up()
  await expectClean(page)
  expect(await reported(page)).toEqual([])
})

test("a pointer press while another session runs starts nothing", async ({
  page,
}) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [
        { id: "a", x: 0, y: 0, w: 2 },
        { id: "b", x: 4, y: 0, w: 2 },
      ],
      plugins: [lab.drag()],
    })
    Object.assign(globalThis, { held: grid.begin("keyboard", "a") })
  })
  await dragPath(page, [450, 50], [[750, 50]])
  await expectLayout(page, { a: [0, 0, 2, 1], b: [4, 0, 2, 1] })
  await expectClean(page)
  await page.evaluate(() =>
    (globalThis as unknown as { held: { cancel(): void } }).held.cancel(),
  )
  await dragPath(page, [450, 50], [[750, 50]])
  await expectLayout(page, { a: [0, 0, 2, 1], b: [7, 0, 2, 1] })
  await expectClean(page)
})

test.describe("geometry", () => {
  test("a lifted item keeps its size and follows the pointer under CSS zoom", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.zoom = "0.5"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        minRows: 4,
        items: [{ id: "a", x: 2, y: 1, w: 2 }],
        plugins: [lab.drag()],
      })
    })
    const before = (await page.locator("[data-grid-id=a]").boundingBox())!

    await dragPath(
      page,
      [before.x + 10, before.y + 10],
      [[before.x + 110, before.y + 60]],
      { release: false },
    )
    const lifted = (await page.locator("[data-rg-lifted]").boundingBox())!

    expect(Math.round(lifted.x)).toBe(Math.round(before.x + 100))
    expect(Math.round(lifted.y)).toBe(Math.round(before.y + 50))
    expect(Math.round(lifted.width)).toBe(Math.round(before.width))
    expect(Math.round(lifted.height)).toBe(Math.round(before.height))
    await page.mouse.up()
  })

  test("settling under a scaled ancestor starts where the item was let go", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const host = document.querySelector<HTMLElement>("#host")!

      host.style.cssText += "transform: scale(0.5); transform-origin: 0 0"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        animate: { duration: 100_000 },
        minRows: 4,
        items: [{ id: "a", x: 0, y: 0, w: 2 }],
        plugins: [lab.drag()],
      })
    })
    await dragPath(page, [25, 25], [[225, 125]], { release: false })
    const lifted = (await page.locator("[data-rg-lifted]").boundingBox())!

    await page.mouse.up()
    const settling = (await page.locator("[data-grid-id=a]").boundingBox())!

    expect(Math.abs(settling.x - lifted.x)).toBeLessThan(3)
    expect(Math.abs(settling.y - lifted.y)).toBeLessThan(3)
  })

  test("grabbing an item that is still settling lifts it from where it looks to be", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        animate: { duration: 100_000 },
        minRows: 4,
        items: [{ id: "a", x: 0, y: 0, w: 2 }],
        plugins: [lab.drag()],
      })
    })
    await dragPath(page, [50, 50], [[450, 250]])
    const settling = (await page.locator("[data-grid-id=a]").boundingBox())!

    // Still on its way: grab it where it is now.
    const [x, y] = [settling.x + 40, settling.y + 40] as const

    await dragPath(page, [x, y], [[x + 60, y]], { release: false })
    const lifted = (await page.locator("[data-rg-lifted]").boundingBox())!

    expect(Math.abs(lifted.x - (settling.x + 60))).toBeLessThan(3)
    expect(Math.abs(lifted.y - settling.y)).toBeLessThan(3)
    await page.mouse.up()
  })

  test("the preview follows a page that scrolls under a still pointer", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 30,
        items: [{ id: "a", x: 0, y: 0 }],
        plugins: [lab.drag()],
      })
    })
    await dragPath(page, [50, 50], [[50, 150]], { release: false })
    const y = () => page.evaluate(() => grid.view[0]!.y)

    expect(await y()).toBe(1)
    await page.evaluate(() => scrollBy(0, 300))
    await expect.poll(y).toBeGreaterThanOrEqual(4)
    await page.mouse.up()
    expect(await y()).toBeGreaterThanOrEqual(4)
  })

  test("a resize follows a page that scrolls under a still pointer", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 30,
        items: [{ id: "a", x: 0, y: 0, w: 2, h: 2 }],
        plugins: [lab.resize()],
      })
    })
    await dragPath(page, [194, 194], [[294, 294]], { release: false })
    await page.evaluate(() => scrollBy(0, 200))
    await expect
      .poll(() => page.evaluate(() => grid.view[0]!.h))
      .toBeGreaterThanOrEqual(5)
    await page.mouse.up()
  })

  test("a scroller the pointer left stops scrolling", async ({ page }) => {
    await page.evaluate(() => {
      const scroller = document.createElement("div")

      scroller.style.cssText = "width:400px;height:300px;overflow:auto"
      scroller.id = "scroller"
      document.querySelector("#host")!.append(scroller)
      globalThis.grid = lab.createGrid(board("grid", scroller), {
        ...cells,
        columns: 4,
        packing: lab.free,
        minRows: 8,
        items: [{ id: "a", x: 0, y: 0 }],
        plugins: [lab.drag({ outside: "return" })],
      })
      // Count what the library does; some browsers also scroll natively.
      const scrollBy = scroller.scrollBy.bind(scroller)

      Object.assign(globalThis, { nudges: 0 })
      scroller.scrollBy = ((options: ScrollToOptions) => {
        ;(globalThis as unknown as { nudges: number }).nudges++
        scrollBy(options)
      }) as typeof scroller.scrollBy
    })
    await page.mouse.move(50, 50)
    await page.mouse.down()
    await page.mouse.move(150, 150, { steps: 4 })
    await page.mouse.move(900, 150, { steps: 10 })
    await page.mouse.move(900, 600, { steps: 10 })
    await frames(page, 5)
    const nudges = () =>
      page.evaluate(() => (globalThis as unknown as { nudges: number }).nudges)
    const rest = await nudges()

    await frames(page, 15)
    expect(await nudges()).toBe(rest)
    await page.mouse.up()
  })

  test("a source that grows does not push the next grid away from the pointer", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const dnd = lab.drag()
      const options = {
        ...cells,
        packing: lab.free,
        minRows: 3,
        plugins: [dnd],
      }

      globalThis.grid = lab.createGrid(board("grid"), {
        ...options,
        items: [{ id: "a", x: 0, y: 0, w: 2, h: 2 }],
      })
      globalThis.other = lab.createGrid(board("other"), options)
    })
    await page.mouse.move(50, 30)
    await page.mouse.down()

    for (let y = 50; y <= 560; y += 20) {
      await page.mouse.move(50, y)
      await frames(page, 1)
    }

    await page.mouse.up()
    await expect
      .poll(() => page.evaluate(() => globalThis.other.items.length))
      .toBe(1)
    await expectLayout(page, {})
  })

  test("rotation respects limits and carries from grid to grid", async ({
    page,
  }) => {
    await plugin(page, "lab.drag({ rotateKey: 'r' })")
    await stacked(
      page,
      JSON.stringify([
        { id: "fixed", x: 5, y: 0, w: 2, h: 1, resizable: false },
        { id: "wide", x: 0, y: 0, w: 3, h: 1, maxH: 2 },
      ]),
    )
    // Rotating would make `wide` 1 × 3, which its limit forbids.
    await dragPath(page, [50, 50], [[250, 150]], { release: false })
    await page.keyboard.press("r")
    await page.mouse.up()
    expect((await layout(page))["wide"]!.slice(2)).toEqual([3, 1])

    await dragPath(page, [550, 50], [[550, 150]], { release: false })
    await page.keyboard.press("r")
    await page.mouse.up()
    expect((await layout(page))["fixed"]!.slice(2)).toEqual([2, 1])
  })

  test("a turned item stays turned in the next grid", async ({ page }) => {
    await plugin(page, "lab.drag({ rotateKey: 'r' })")
    await stacked(page, JSON.stringify([{ id: "a", x: 0, y: 0, w: 3, h: 1 }]))
    await dragPath(page, [50, 50], [[150, 100]], { release: false })
    await page.keyboard.press("r")
    await page.mouse.move(350, 400, { steps: 6 })
    await frames(page)
    await page.mouse.up()
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            globalThis.other.get("a")?.w.toString() +
            "x" +
            globalThis.other.get("a")?.h,
        ),
      )
      .toBe("1x3")
  })

  test("leaving a merge candidate keeps the preview that was waiting", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 3,
        items: [
          { id: "a", x: 0, y: 0, w: 2 },
          { id: "b", x: 6, y: 0, w: 2 },
        ],
        plugins: [lab.drag({ combine: lab.nestItems })],
      })
    })
    await page.mouse.move(100, 50)
    await page.mouse.down()
    await page.mouse.move(640, 80, { steps: 6 })
    await page.mouse.move(655, 70)
    await page.mouse.move(645, 80)
    await page.waitForTimeout(700)
    // The preview that was waiting has been shown, without the pointer moving.
    expect(await page.evaluate(() => grid.view[0]!.x)).not.toBe(0)
    await page.mouse.up()
    expect((await layout(page))["a"]![0]).not.toBe(0)
  })

  test("a nested target does not slide away from under the pointer", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const dnd = lab.drag()
      const chip = document.createElement("div")

      chip.id = "chip"
      chip.style.cssText =
        "position:absolute;left:1000px;top:0;width:100px;height:300px;background:tan"
      document.body.append(chip)
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        minRows: 6,
        items: [
          {
            id: "g",
            x: 0,
            y: 0,
            w: 6,
            h: 3,
            grid: { items: [{ id: "in", x: 0, y: 0, w: 2, h: 3 }] },
          },
        ],
        plugins: [lab.nested(), dnd],
      })
      lab.dragSource(dnd, chip, { item: () => ({ id: "p", w: 2, h: 3 }) })
      Object.assign(globalThis, { ys: [] })
    })
    const ys = () =>
      page.evaluate(() => {
        const { ys: seen } = globalThis as unknown as { ys: number[] }

        seen.push(grid.view.find((each) => each.id === "g")!.y)

        return seen
      })

    await page.mouse.move(1050, 290)
    await page.mouse.down()
    await page.mouse.move(350, 430, { steps: 8 })

    for (let i = 0; i < 12; i++) {
      await page.mouse.move(350 + (i % 2), 430)
      await frames(page, 1)
      await ys()
    }

    const seen = await ys()
    const changes = seen.filter((y, i) => i > 0 && y !== seen[i - 1]).length

    expect(changes).toBeLessThanOrEqual(1)
    // The parent holds its layout and hides the placeholder that would mislead.
    await expect(page.locator("#grid[data-rg-held]")).toHaveCount(1)
    await page.mouse.up()
    await expect(page.locator("[data-rg-held]")).toHaveCount(0)
    await expectClean(page)
  })
})

test.describe("resizing", () => {
  test("an item that follows its content only changes width", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 6,
        items: [{ id: "a", x: 0, y: 0, w: 2, h: 1, autoHeight: true }],
        render: (_item, content) => {
          content.innerHTML = "<p style='margin:0;height:30px'>hi</p>"
        },
        plugins: [lab.autoHeight(), lab.resize({ handles: ["s", "e", "se"] })],
      })
    })
    await expect(
      page.locator("[data-grid-id=a] [data-grid-resize=s]"),
    ).toHaveCount(0)
    await expect(
      page.locator("[data-grid-id=a] [data-grid-resize=se]"),
    ).toHaveCount(1)

    await dragPath(page, [194, 94], [[394, 394]], { release: false })
    // The height is the content's to decide, so the preview never changes it.
    expect(await page.evaluate(() => grid.view[0]!.h)).toBe(1)
    expect(await page.evaluate(() => grid.view[0]!.w)).toBe(4)
    await page.mouse.up()
    await expectLayout(page, { a: [0, 0, 4, 1] })
    await frames(page, 5)
    await expectLayout(page, { a: [0, 0, 4, 1] })

    // Without auto height the same handle is there again.
    await page.evaluate(() => grid.update("a", { autoHeight: false }))
    await expect(
      page.locator("[data-grid-id=a] [data-grid-resize=s]"),
    ).toHaveCount(1)
  })

  test("the corner grip survives a reset that removes borders", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const reset = document.createElement("style")

      reset.textContent =
        "*, ::before, ::after { border: 0 solid; box-sizing: border-box }"
      document.head.append(reset)
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 2, h: 2 }],
        plugins: [lab.resize({ handles: ["se", "sw"] })],
      })
    })
    await page.locator("[data-grid-id=a]").hover()
    const drawn = await page.evaluate(() =>
      [...document.querySelectorAll(".rg-handle")].map((grip) => {
        const style = getComputedStyle(grip, "::after")

        return [style.backgroundImage.includes("linear-gradient"), style.width]
      }),
    )

    expect(drawn).toEqual([
      [true, "8px"],
      [true, "8px"],
    ])
  })

  test("rows that share the page's height do not run away under a drag", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.height = "300px"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        rowHeight: "fill",
        packing: lab.free,
        minRows: 3,
        items: [{ id: "a", x: 0, y: 0, w: 2 }],
        plugins: [lab.drag({ outside: "return" }), lab.resize()],
      })
    })
    await page.mouse.move(50, 50)
    await page.mouse.down()
    await page.mouse.move(50, 250, { steps: 5 })

    for (let i = 0; i < 12; i++) {
      await page.mouse.move(50 + (i % 2), 250)
      await frames(page, 1)
    }

    await page.mouse.up()
    expect((await layout(page))["a"]![1]).toBeLessThanOrEqual(3)
    expect(await page.evaluate(() => grid.rows)).toBeLessThanOrEqual(3)

    // The same for a resize that keeps pulling down.
    const grip = (await page
      .locator("[data-grid-id=a] .rg-handle")
      .boundingBox())!

    await page.mouse.move(grip.x + 5, grip.y + 5)
    await page.mouse.down()
    await page.mouse.move(grip.x + 5, 290, { steps: 5 })

    for (let i = 0; i < 12; i++) {
      await page.mouse.move(grip.x + 5 + (i % 2), 290)
      await frames(page, 1)
    }

    await page.mouse.up()
    expect(await page.evaluate(() => grid.rows)).toBeLessThanOrEqual(3)
  })
})

/** A grid with `z`, and another where `a` already has a group name taken. */
const grouped = (page: Page, extra: object = {}) =>
  page.evaluate((more) => {
    const dnd = lab.drag({ combine: lab.nestItems })
    const options = {
      ...cells,
      minRows: 3,
      plugins: [lab.nested(), dnd],
      ...more,
    }

    globalThis.grid = lab.createGrid(board("grid"), {
      ...options,
      items: [{ id: "z", x: 0, y: 0, w: 2 }],
    })
    globalThis.other = lab.createGrid(board("other"), {
      ...options,
      items: [
        { id: "a", x: 0, y: 0, w: 2 },
        { id: "a:group", x: 4, y: 0, w: 2 },
      ],
    })
  }, extra)

test.describe("moving content and merging", () => {
  test("an iframe and a scroll position survive a transfer", async ({
    page,
  }) => {
    test.skip(
      !(await page.evaluate(() => "moveBefore" in Element.prototype)),
      "needs a state-preserving move",
    )
    await plugin(page, "lab.drag()")
    await page.evaluate(() => {
      const options = {
        ...cells,
        minRows: 3,
        plugins: [globalThis.dnd],
        render(_item: unknown, content: HTMLElement) {
          content.innerHTML =
            "<iframe srcdoc='<input id=i>' style='width:100%;height:50px'></iframe><div style='height:900px'></div>"
          const frame = content.querySelector("iframe")!

          Object.assign(frame, { loads: 0 })
          frame.addEventListener("load", () => {
            ;(frame as unknown as { loads: number }).loads++
          })
        },
      }

      globalThis.grid = lab.createGrid(board("grid"), {
        ...options,
        items: [{ id: "a", x: 0, y: 0, w: 2, h: 2 }],
      })
      globalThis.other = lab.createGrid(board("other"), options)
    })
    await expect
      .poll(() =>
        page.evaluate(() => {
          const frame = document.querySelector("iframe")!

          return frame.contentDocument?.querySelector("input") !== null
        }),
      )
      .toBe(true)
    await page.evaluate(() => {
      const frame = document.querySelector("iframe")!

      frame.contentDocument!.querySelector("input")!.value = "unsaved"
      document.querySelector(".rg-content")!.scrollTop = 80
    })
    await dragPath(page, [150, 90], [[150, 400]])
    await expect
      .poll(() => page.evaluate(() => globalThis.other.items.length))
      .toBe(1)
    expect(
      await page.evaluate(() => {
        const frame = document.querySelector("iframe")!

        return [
          (frame as unknown as { loads: number }).loads,
          frame.contentDocument?.querySelector("input")?.value,
          document.querySelector(".rg-content")!.scrollTop,
        ]
      }),
    ).toEqual([1, "unsaved", 80])
  })

  test("merging onto an item whose group name is taken keeps every item", async ({
    page,
  }) => {
    await grouped(page)
    await page.evaluate(() => {
      const log: string[] = []

      Object.assign(globalThis, { log })

      for (const [name, each] of [
        ["grid", grid],
        ["other", globalThis.other],
      ] as const) {
        each.on("change", ({ source }) => log.push(`${name} change ${source}`))
        each.on("end", ({ committed }) => log.push(`${name} end ${committed}`))
      }
    })
    // Rest on the middle of `a`, in the other grid, until the merge is armed.
    await dragPath(page, [50, 50], [[650, 350]], { release: false })
    await page.mouse.move(100, 350)
    await page.waitForTimeout(600)
    await expect(page.locator("#other [data-rg-combine]")).toHaveCount(1)
    await page.mouse.up()
    await expectLayout(page, {})
    await expect
      .poll(() =>
        page.evaluate(() =>
          globalThis.other.items.map((each) => [
            each.id,
            each.grid?.items.map((child) => child.id).toSorted(),
          ]),
        ),
      )
      .toEqual(
        expect.arrayContaining([
          ["a:group", undefined],
          [expect.stringMatching(/./), ["a", "z"]],
        ]),
      )

    const log = await page.evaluate(
      () => (globalThis as unknown as { log: string[] }).log,
    )

    // Whatever else happened, nobody is told a landed merge was abandoned.
    expect(log).not.toContain("grid end false")
    expect(log).not.toContain("other end false")
    expect(log.at(-1)).toMatch(/end true$/)
  })

  test("a merge never pushes the grid past its row limit", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 2,
        maxRows: 2,
        items: [
          { id: "t", x: 0, y: 1, w: 2, h: 1 },
          { id: "d", x: 4, y: 0, w: 2, h: 1 },
        ],
        plugins: [lab.nested(), lab.drag({ combine: lab.nestItems })],
      })
    })
    await dragPath(page, [450, 50], [[100, 150]], { release: false })
    await page.waitForTimeout(600)
    await page.mouse.up()
    expect(await page.evaluate(() => grid.rows)).toBeLessThanOrEqual(2)
    expect(
      Object.values(await layout(page)).every(([, y, , h]) => y! + h! <= 2),
    ).toBe(true)
  })
})

test.describe("touch", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "needs CDP touch")

  test("a handle that forbids panning drags at once, even from an icon inside it", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 30,
        items: [{ id: "a", x: 0, y: 3, w: 3, h: 3 }],
        render: (_item, content) => {
          content.innerHTML =
            "<div class=h style='touch-action:none;width:100px;height:100px'>" +
            "<svg width=40 height=40><rect width=40 height=40 /></svg></div>"
        },
        plugins: [lab.drag({ handle: ".h" })],
      })
    })
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: string, x?: number, y?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: x === undefined ? [] : [{ x, y: y! }],
      })

    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true })
    await touch("touchStart", 20, 320)

    for (let x = 40; x <= 240; x += 20) await touch("touchMove", x, 320)
    await touch("touchEnd")
    await expectLayout(page, { a: [2, 3, 3, 3] })
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })
})
