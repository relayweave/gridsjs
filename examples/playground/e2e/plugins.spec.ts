import { expect, type Page, test } from "@playwright/test"
import type { Session } from "@relayweave/grids"
import { expectLayout, frames, layout, openLab } from "./support"

declare global {
  var frame: HTMLIFrameElement
  var session: Session
  var ref: WeakRef<Element>
  var changes: number[]
}

// Headless browsers hide scrollbars, and then there is no width to feed back.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } })
test.beforeEach(({ page }) => openLab(page))

const rowsOf = async (page: Page, id: string): Promise<number> =>
  (await layout(page))[id]![3]!

test.describe("auto-height", () => {
  test("does not rearrange a grid while it is hidden", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        columns: 4,
        items: [
          { id: "a", x: 0, y: 0, w: 2, h: 3, autoHeight: true },
          { id: "b", x: 0, y: 3, w: 2, h: 1 },
        ],
        render: (item, content) => {
          if (item.id === "a")
            content.innerHTML = "<div style='height:290px'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    await expectLayout(page, { a: [0, 0, 2, 3], b: [0, 3, 2, 1] })
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.display = "none"
    })
    await frames(page, 6)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.display = ""
    })
    await frames(page, 6)
    await expectLayout(page, { a: [0, 0, 2, 3], b: [0, 3, 2, 1] })
  })

  test("scrolls content that outgrows a capped item", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        rowHeight: 50,
        items: [
          { id: "capped", w: 6, autoHeight: 3 },
          { id: "limited", x: 6, w: 6, autoHeight: true, maxH: 2 },
        ],
        render: (_item, content) => {
          content.innerHTML = "<div style='height:400px'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    await expectLayout(page, { capped: [0, 0, 6, 3], limited: [6, 0, 6, 2] })

    for (const [id, height] of [
      ["capped", 150],
      ["limited", 100],
    ] as const) {
      const content = page.locator(`[data-grid-id=${id}] > .rg-content`)

      expect(
        await content.evaluate((el) => el.getBoundingClientRect().height),
      ).toBe(height)
      expect(
        await content.evaluate((el) => el.scrollHeight),
      ).toBeGreaterThanOrEqual(400)
    }
  })

  test("sizes a nested fill grid by its parent's rows, not by itself", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.height = "600px"
      const group = lab.nestItems(
        { id: "a", x: 0, y: 0, w: 4, h: 2 },
        { id: "b", w: 4, h: 2 },
      )

      globalThis.grid = lab.createGrid(board("grid"), {
        animate: false,
        gap: 0,
        rowHeight: "fill",
        minRows: 6,
        items: [group],
        render: (item, content) => {
          content.textContent = item.id
        },
        plugins: [
          lab.nested({ options: () => ({ rowHeight: "fill" }) }),
          lab.autoHeight(),
        ],
      })
    })
    await expect(page.locator(".rg-nested .rg-item")).toHaveCount(2)
    await frames(page, 4)
    const heights = await page
      .locator(".rg-nested .rg-item")
      .evaluateAll((items) =>
        items.map((el) => el.getBoundingClientRect().height),
      )

    expect(heights).toEqual([200, 200])
    expect((await layout(page))["a:group"]![3]).toBe(4)
  })

  for (const order of ["nested-first", "auto-height-first"] as const) {
    test(`follows a nested child's height down (${order})`, async ({
      page,
    }) => {
      await page.evaluate((which) => {
        const plugins = [lab.nested(), lab.autoHeight()]

        globalThis.grid = lab.createGrid(board("grid"), {
          ...cells,
          rowHeight: 50,
          items: [
            {
              id: "g",
              w: 12,
              h: 1,
              autoHeight: true,
              grid: { items: [{ id: "x", w: 12, autoHeight: true }] },
            },
          ],
          render: (item, content) => {
            content.innerHTML = `<div id="body-${item.id}" style="height:350px"></div>`
          },
          plugins: which === "nested-first" ? plugins : plugins.toReversed(),
        })
      }, order)
      await expect.poll(() => rowsOf(page, "g")).toBe(7)
      await page.evaluate(() => {
        document.querySelector<HTMLElement>("#body-x")!.style.height = "50px"
      })
      await expect.poll(() => rowsOf(page, "g")).toBe(1)
    })
  }

  for (const order of ["lazy-first", "auto-height-first"] as const) {
    test(`sees through a lazy wrapper (${order})`, async ({ page }) => {
      await page.evaluate((which) => {
        const plugins = [lab.lazy({ margin: "5000px" }), lab.autoHeight()]

        globalThis.grid = lab.createGrid(board("grid"), {
          ...cells,
          rowHeight: 50,
          items: [{ id: "a", w: 6, autoHeight: true }],
          render: (_item, content) => {
            content.innerHTML = "<div id='body' style='height:400px'></div>"
          },
          plugins: which === "lazy-first" ? plugins : plugins.toReversed(),
        })
      }, order)
      await expect.poll(() => rowsOf(page, "a")).toBe(8)
      await page.evaluate(() => {
        document.querySelector<HTMLElement>("#body")!.style.height = "100px"
      })
      await expect.poll(() => rowsOf(page, "a")).toBe(2)
    })
  }

  test("measures again when caps, rows or room change", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        maxRows: 3,
        items: [
          { id: "a", w: 6, autoHeight: true },
          { id: "b", x: 0, y: 1, w: 6, h: 2 },
        ],
        render: (item, content) => {
          if (item.id === "a")
            content.innerHTML = "<div style='height:300px'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    await frames(page, 4)
    // Growing to three rows would push b past maxRows.
    expect(await rowsOf(page, "a")).toBe(1)
    await page.evaluate(() => grid.remove("b"))
    await expect.poll(() => rowsOf(page, "a")).toBe(3)
    await page.evaluate(() => grid.update("a", { autoHeight: 2 }))
    await expect.poll(() => rowsOf(page, "a")).toBe(2)
    await page.evaluate(() => {
      grid.update("a", { autoHeight: true })
      grid.configure({ rowHeight: 50, maxRows: 10 })
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(6)
  })

  test("shrinks around emptied content, but waits for late content", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.title = "[]"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "a", w: 6, h: 4, autoHeight: true },
          { id: "late", x: 6, w: 6, h: 4, autoHeight: true },
        ],
        render: (item, content) => {
          if (item.id === "late") {
            setTimeout(() => {
              content.innerHTML = "<div style='height:395px'></div>"
            }, 60)
          } else content.innerHTML = "<div style='height:350px'></div>"
        },
        plugins: [lab.autoHeight()],
      })
      grid.on("change", (change) => {
        document.title = JSON.stringify(
          JSON.parse(document.title).concat(
            change.updated.map(({ item }) => `${item.id}:${item.h}`),
          ),
        )
      })
    })
    await frames(page, 6)
    // The empty-at-first widget never shrinks while it waits for its content.
    await expect.poll(() => page.title()).toBe(JSON.stringify([]))
    await expect.poll(() => rowsOf(page, "late")).toBe(4)
    await page.evaluate(() => {
      grid.elementOf("a")!.querySelector(".rg-content")!.replaceChildren()
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(1)
  })

  test("keeps the rows of content that is scrolled out of mount", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.marginTop = "3000px"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "shell", w: 4, h: 4, autoHeight: true }],
        render: (_item, content) => {
          content.innerHTML = "<div style='height:250px'></div>"
        },
        plugins: [lab.lazy({ margin: "0px", unmount: true }), lab.autoHeight()],
      })
    })
    await page.evaluate(() => scrollTo(0, 3000))
    await expect.poll(() => rowsOf(page, "shell")).toBe(3)
    await page.evaluate(() => scrollTo(0, 0))
    await expect(page.locator(".rg-content > *")).toHaveCount(0)
    await frames(page, 4)
    expect(await rowsOf(page, "shell")).toBe(3)
  })

  test("follows content that is rendered again into a fresh element", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 6, autoHeight: true, data: 150 }],
        render: (item, content) => {
          content.innerHTML = `<div style="height:${item.data}px"></div>`

          return {
            update: (next) => (next.data === item.data ? undefined : false),
          }
        },
        plugins: [lab.autoHeight()],
      })
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(2)
    await page.evaluate(() => grid.update("a", { data: 350 }))
    await expect.poll(() => rowsOf(page, "a")).toBe(4)
    // Nothing but the new element's own size says that it shrank.
    await page.evaluate(() => {
      grid
        .elementOf("a")!
        .querySelector<HTMLElement>(".rg-content > div")!.style.height = "50px"
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(1)
  })

  test("leaves fill rows alone, and fits again when they stop filling", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.height = "100px"
      globalThis.grid = lab.createGrid(board("grid"), {
        animate: false,
        gap: 0,
        rowHeight: "fill",
        items: [{ id: "a", w: 6, autoHeight: true }],
        render: (_item, content) => {
          content.innerHTML = "<div style='height:200px'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    await frames(page, 8)
    expect(await rowsOf(page, "a")).toBe(1)
    await page.evaluate(() => grid.configure({ rowHeight: 100 }))
    await expect.poll(() => rowsOf(page, "a")).toBe(2)
  })

  test("measures committed geometry, never a preview of it", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        items: [
          { id: "a", x: 0, y: 0, w: 2, h: 1, autoHeight: true },
          { id: "b", x: 0, y: 1, w: 2, h: 1 },
        ],
        render: (item, content) => {
          if (item.id === "a")
            content.innerHTML = "<div style='aspect-ratio:2'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    await frames(page, 4)
    await page.evaluate(() => {
      globalThis.session = grid.begin("keyboard", "a")!
      session.preview({ w: 4 })
    })
    await frames(page, 8)
    await page.evaluate(() => session.cancel())
    await frames(page, 8)
    await expectLayout(page, { a: [0, 0, 2, 1], b: [0, 1, 2, 1] })
  })

  test("does not count a freshly drawn element as emptied", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.title = "0"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 6, autoHeight: true }],
        render: (_item, content) => {
          const timer = setTimeout(() => {
            content.innerHTML = "<div style='height:200px'></div>"
          }, 50)

          return { update: () => false, destroy: () => clearTimeout(timer) }
        },
        plugins: [lab.autoHeight()],
      })
      grid.on("change", () => {
        document.title = String(Number(document.title) + 1)
      })
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(2)
    await frames(page, 30)
    expect(Number(await page.title())).toBeLessThanOrEqual(2)
    expect(await rowsOf(page, "a")).toBe(2)
  })

  test("follows plain text when its font changes or its fonts load", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        rowHeight: 20,
        items: [{ id: "a", w: 4, autoHeight: true }],
        render: (_item, content) => {
          content.textContent = "word ".repeat(40)
        },
        plugins: [lab.autoHeight()],
      })
    })
    await frames(page, 4)
    const before = await rowsOf(page, "a")

    await page.evaluate(() => {
      grid
        .elementOf("a")!
        .querySelector<HTMLElement>(".rg-content")!.style.fontSize = "40px"
    })
    await expect.poll(() => rowsOf(page, "a")).toBeGreaterThan(before)
    const bigger = await rowsOf(page, "a")

    // A rule from outside the element cannot be seen, but a loading font is.
    await page.evaluate(() => {
      document.head.insertAdjacentHTML(
        "beforeend",
        "<style>.rg-content { font-size: 60px !important }</style>",
      )
    })
    await frames(page, 6)
    expect(await rowsOf(page, "a")).toBe(bigger)
    await page.evaluate(() =>
      document.fonts.dispatchEvent(new Event("loadingdone")),
    )
    await expect.poll(() => rowsOf(page, "a")).toBeGreaterThan(bigger)
  })

  test("keeps a fraction of a row from becoming another row", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        animate: false,
        gap: 0,
        columns: 3,
        items: [{ id: "a", w: 1, autoHeight: true }],
        render: (_item, content) => {
          content.innerHTML = "<div style='aspect-ratio:1'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    const heights: number[] = []

    for (const width of [1000, 1001, 1002, 1007, 1010]) {
      await page.evaluate((next) => {
        document.querySelector<HTMLElement>("#host")!.style.width = `${next}px`
      }, width)
      await frames(page, 4)
      heights.push(await rowsOf(page, "a"))
    }

    expect(heights).toEqual([1, 1, 1, 1, 1])
  })

  test("leaves the page's own minimum height in force", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 6, autoHeight: true }],
        render: (_item, content) => {
          content.style.minHeight = "300px"
          content.innerHTML = "<div style='height:40px'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(3)
    expect(
      await page.evaluate(
        () =>
          grid.elementOf("a")!.querySelector<HTMLElement>(".rg-content")!.style
            .minHeight,
      ),
    ).toBe("300px")
  })

  test("notices margins that come and go", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 6, autoHeight: true }],
        render: (_item, content) => {
          content.innerHTML =
            "<div id='body' style='height:80px;margin:120px 0'></div>"
        },
        plugins: [lab.autoHeight()],
      })
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(4)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#body")!.style.margin = "0"
    })
    await expect.poll(() => rowsOf(page, "a")).toBe(1)
  })

  test("applies a frame's worth of corrections as one change", async ({
    page,
  }) => {
    await page.evaluate(() => {
      document.title = "[]"
      const items = Array.from({ length: 120 }, (_, index) => ({
        id: `i${index}`,
        x: index % 12,
        y: Math.floor(index / 12) * 2,
        w: 1,
        h: 1,
        autoHeight: true,
      }))

      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        rowHeight: 50,
        items,
        render: (_item, content) => {
          content.innerHTML = "<div style='height:100px'></div>"
        },
        plugins: [lab.autoHeight()],
      })
      grid.on("change", (change) => {
        document.title = JSON.stringify(
          JSON.parse(document.title).concat([
            [change.source, change.updated.length],
          ]),
        )
      })
    })
    await expect.poll(() => rowsOf(page, "i0")).toBe(2)
    await frames(page, 4)
    expect(JSON.parse(await page.title())).toEqual([["content", 120]])
  })
})

test.describe("lazy", () => {
  test("mounts every item when the page is printed", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: Array.from({ length: 30 }, (_, y) => ({
          id: `${y}`,
          x: 0,
          y,
          w: 12,
        })),
        render: (_item, content) => {
          content.innerHTML = "<b>Z</b>"
        },
        plugins: [lab.lazy({ margin: "0px", unmount: true }), lab.print()],
      })
    })
    const rendered = () => page.locator(".rg-content b").count()

    await expect.poll(rendered).toBeLessThan(12)
    await page.emulateMedia({ media: "print" })
    await expect.poll(rendered).toBe(30)
    await page.emulateMedia({ media: "screen" })
    await expect.poll(rendered).toBeLessThan(12)
    await page.evaluate(() => dispatchEvent(new Event("beforeprint")))
    expect(await rendered()).toBe(30)
    await page.evaluate(() => dispatchEvent(new Event("afterprint")))
    await expect.poll(rendered).toBeLessThan(12)
  })

  test("answers the print events of its own window", async ({ page }) => {
    await page.evaluate(async () => {
      const frame = document.createElement("iframe")
      const loaded = new Promise((done) => frame.addEventListener("load", done))

      frame.style.cssText = "width:400px;height:300px;border:0"
      document.body.append(frame)
      await loaded
      const inner = frame.contentDocument!
      const element = inner.createElement("div")

      inner.body.append(element)
      inner.head.insertAdjacentHTML(
        "beforeend",
        "<style>.rg-item{height:100px}</style>",
      )
      Object.assign(globalThis, { frame })
      globalThis.grid = lab.createGrid(element, {
        ...cells,
        items: Array.from({ length: 30 }, (_, y) => ({
          id: `${y}`,
          x: 0,
          y,
          w: 12,
        })),
        render: (_item, content) => {
          content.innerHTML = "<div style='height:100px'><b>Z</b></div>"
        },
        plugins: [lab.lazy({ margin: "0px" })],
      })
    })
    const mounted = () =>
      page.evaluate(() => grid.element.querySelectorAll("b").length)

    expect(await mounted()).toBeLessThan(30)
    await page.evaluate(() => dispatchEvent(new Event("beforeprint")))
    expect(await mounted()).toBeLessThan(30)
    await page.evaluate(() =>
      globalThis.frame.contentWindow!.dispatchEvent(new Event("beforeprint")),
    )
    expect(await mounted()).toBe(30)
  })

  test("waits for a hidden tab to be shown", async ({ page }) => {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.display = "none"
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 12 }],
        render: (_item, content) => {
          content.innerHTML = "<b>here</b>"
        },
        plugins: [lab.lazy()],
      })
    })
    await frames(page, 4)
    await expect(page.locator(".rg-content b")).toHaveCount(0)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.display = ""
    })
    await expect(page.locator(".rg-content b")).toHaveCount(1)
  })

  test("counts its margin from the scroller an item sits in", async ({
    page,
  }) => {
    const supported = await page.evaluate(
      () => "scrollMargin" in IntersectionObserver.prototype,
    )

    test.skip(
      !supported,
      "this browser cannot extend the margin into scrollers",
    )
    await page.evaluate(() => {
      // Row 4 is 400px down, 100px beyond the scroller's own 300px.
      for (const [id, margin] of [
        ["near", "200px"],
        ["control", "0px"],
      ] as const) {
        const scroller = document.createElement("div")

        scroller.id = id
        scroller.style.cssText = "height:300px;overflow:auto"
        document.querySelector("#host")!.append(scroller)
        lab.createGrid(board(`${id}-grid`, scroller), {
          ...cells,
          packing: lab.free,
          items: [{ id: "a", x: 0, y: 4, w: 12 }],
          render: (_item, content) => {
            content.innerHTML = "<b>YES</b>"
          },
          plugins: [lab.lazy({ margin })],
        })
      }
    })
    await expect(page.locator("#near .rg-content b")).toHaveCount(1)
    await expect(page.locator("#control .rg-content b")).toHaveCount(0)
  })

  test("survives items that come and go in a flash", async ({ page }) => {
    const errors: string[] = []

    page.on("pageerror", (error) => errors.push(error.message))
    await page.evaluate(async () => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        render: (_item, content) => {
          content.innerHTML = "<b>Z</b>"
        },
        plugins: [lab.lazy({ unmount: true })],
      })

      for (let round = 0; round < 40; round++) {
        grid.add({ id: `n${round}`, w: 12 })

        if (round % 2) grid.remove(`n${round - 1}`)

        if (round % 5 === 0)
          await new Promise((done) => requestAnimationFrame(done))
      }
    })
    await frames(page, 4)
    expect(errors).toEqual([])
  })

  test("lets go of an item's DOM when it unmounts", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "needs a way to collect garbage on demand",
    )
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", w: 12 }],
        render: (_item, content) => {
          const section = document.createElement("section")

          section.textContent = "kept"
          content.append(section)
          globalThis.ref = new WeakRef(section)
        },
        plugins: [lab.lazy({ margin: "0px", unmount: true })],
      })
    })
    await expect(page.locator("section")).toHaveCount(1)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.marginTop = "5000px"
    })
    await expect(page.locator("section")).toHaveCount(0)
    const session = await page.context().newCDPSession(page)

    await expect
      .poll(async () => {
        await session.send("HeapProfiler.collectGarbage")

        return page.evaluate(() => globalThis.ref.deref() === undefined)
      })
      .toBe(true)
  })
})

test.describe("responsive", () => {
  test("does not flip back and forth when its own scrollbar changes the width", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "classic scrollbars are styled this way here",
    )
    const errors: string[] = []

    page.on("pageerror", (error) => errors.push(error.message))
    await page.addStyleTag({
      content: "#scroller::-webkit-scrollbar { width: 20px }",
    })
    await page.evaluate(async () => {
      const scroller = document.createElement("div")

      scroller.id = "scroller"
      scroller.style.cssText = "width:600px;height:300px;overflow:auto"
      document.querySelector("#host")!.replaceChildren(scroller)
      const changes: number[] = []

      globalThis.grid = lab.createGrid(board("grid", scroller), {
        animate: false,
        gap: 0,
        items: [{ id: "a", w: 12 }],
        plugins: [lab.responsive({ breakpoints: { 0: 4, 590: 1 } })],
      })
      grid.on("columns", ({ columns }) => changes.push(columns))
      globalThis.changes = changes
      await new Promise((done) => setTimeout(done, 500))
    })
    expect(
      await page.evaluate(() => globalThis.changes.length),
    ).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })

  test("measures the window its grid lives in", async ({ page }) => {
    await page.evaluate(async () => {
      const frame = document.createElement("iframe")
      const loaded = new Promise((done) => frame.addEventListener("load", done))

      frame.style.cssText = "width:400px;height:300px;border:0"
      document.body.append(frame)
      await loaded
      const inner = frame.contentDocument!
      const element = inner.createElement("div")

      inner.body.append(element)
      globalThis.grid = lab.createGrid(element, {
        ...cells,
        plugins: [
          lab.responsive({ measure: "window", breakpoints: { 0: 1, 800: 12 } }),
        ],
      })
    })
    expect(await page.evaluate(() => grid.columns)).toBe(1)
  })

  test("sees a width change that a measurement already took in", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        plugins: [lab.responsive({ breakpoints: { 0: 1, 800: 12 } })],
      })
    })
    await expect.poll(() => page.evaluate(() => grid.columns)).toBe(12)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#host")!.style.width = "400px"
      grid.configure({ gap: 4 })
    })
    await expect.poll(() => page.evaluate(() => grid.columns)).toBe(1)
  })
})

test.describe("defer", () => {
  test("a keyboard plugin can be reached with Tab alone", async ({ page }) => {
    await page.evaluate(() => {
      const before = document.createElement("button")

      before.id = "before"
      before.textContent = "before"
      document.body.prepend(before)
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "a", w: 6 },
          { id: "b", x: 6, w: 6 },
        ],
        render: (item, content) => {
          content.textContent = `plain ${item.id}`
        },
        plugins: [lab.defer(async () => lab.keyboard())],
      })
      const after = document.createElement("button")

      after.id = "after"
      document.body.append(after)
    })
    await page.locator("#before").focus()
    await page.keyboard.press("Tab")
    await expect(page.locator(".rg-announcer")).toHaveCount(1)
    await expect(page.locator("[data-grid-id=a]")).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(page.locator("[data-grid-id=b]")).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(page.locator("#after")).toBeFocused()
  })
})

test.describe("print", () => {
  test("starts a new page where the orientation changes", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium prints to PDF here")
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "one", x: 0, y: 0, w: 12, print: { orientation: "portrait" } },
          { id: "two", x: 0, y: 1, w: 12, print: { orientation: "landscape" } },
          {
            id: "three",
            x: 0,
            y: 2,
            w: 12,
            print: { orientation: "landscape" },
          },
        ],
        render: (item, content) => {
          content.textContent = item.id
        },
        plugins: [lab.print()],
      })
    })
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1")
    const sizes = [
      ...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+(\d+)\s+(\d+)\s*\]/g),
    ].map(([, width, height]) => [Number(width), Number(height)])

    expect(sizes).toEqual([
      [612, 792],
      [792, 612],
    ])
  })

  test("ignores hidden items when it decides where pages change", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium prints to PDF here")
    await page.evaluate(() => {
      const land = { orientation: "landscape" } as const

      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "one", x: 0, y: 0, w: 12, print: land },
          {
            id: "hidden",
            x: 0,
            y: 1,
            w: 12,
            print: { orientation: "portrait", hide: true },
          },
          { id: "two", x: 0, y: 2, w: 12, print: land },
        ],
        render: (item, content) => {
          content.textContent = item.id
        },
        plugins: [lab.print()],
      })
    })
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1")
    const sizes = [
      ...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+(\d+)\s+(\d+)\s*\]/g),
    ].map(([, width, height]) => [Number(width), Number(height)])

    expect(sizes).toEqual([[792, 612]])
  })

  test("keeps wide content on the page", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "wide", x: 0, y: 0, w: 6 },
          { id: "next", x: 6, y: 0, w: 6 },
        ],
        render: (item, content) => {
          content.textContent = item.id === "wide" ? "X".repeat(200) : "Z"
        },
        plugins: [lab.print()],
      })
    })
    await page.emulateMedia({ media: "print" })
    await frames(page)
    const overflow = await page
      .locator(".rg-content")
      .evaluateAll((all) => all.map((el) => el.scrollWidth - el.clientWidth))

    expect(overflow).toEqual([0, 0])
  })
})
