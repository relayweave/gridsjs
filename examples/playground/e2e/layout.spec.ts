import { expect, test } from "@playwright/test"
import { expectLayout, frames, layout, openLab } from "./support"

test.beforeEach(({ page }) => openLab(page))

test("sizes rows by unit, square and fill", async ({ page }) => {
  const heights = await page.evaluate(() => {
    const parent = document.querySelector<HTMLElement>("#host")!
    const height = (options: object): number => {
      const box = document.createElement("div")

      box.style.height = "430px"
      parent.replaceChildren(box)
      const grid = lab.createGrid(board("grid", box), {
        gap: 10,
        animate: false,
        items: [
          { id: "a", h: 2 },
          { id: "b", x: 0, y: 2, h: 2 },
        ],
        ...options,
      })
      const { height: measured } = grid.elementOf("a")!.getBoundingClientRect()

      grid.destroy()

      return Math.round(measured * 10) / 10
    }

    return [
      height({ rowHeight: 50 }),
      height({ rowHeight: "4rem", gap: "1rem" }),
      height({ rowHeight: "square" }),
      height({ rowHeight: "fill" }),
    ]
  })

  expect(heights).toEqual([110, 144, 191.7, 210])
})

test("follows its width and remembers each arrangement", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [
        { id: "a", x: 0, y: 0, w: 6 },
        { id: "b", x: 6, y: 0, w: 6 },
      ],
      plugins: [lab.responsive({ breakpoints: { 0: 1, 500: 6, 1000: 12 } })],
    })
  })
  const resizeTo = (width: number) =>
    page.evaluate((next) => {
      document.querySelector<HTMLElement>("#host")!.style.width = `${next}px`
    }, width)

  await resizeTo(300)
  await expectLayout(page, { a: [0, 0, 1, 1], b: [0, 1, 1, 1] })
  await resizeTo(700)
  await expectLayout(page, { a: [0, 0, 3, 1], b: [3, 0, 3, 1] })
  await resizeTo(1200)
  await expectLayout(page, { a: [0, 0, 6, 1], b: [6, 0, 6, 1] })
})

test("resizing square cells never trips the ResizeObserver loop", async ({
  page,
}) => {
  const errors: string[] = []

  page.on("pageerror", (error) => errors.push(error.message))
  await page.evaluate(async () => {
    addEventListener("error", (event) => {
      document.title = event.message
    })
    const host = document.querySelector<HTMLElement>("#host")!

    lab.createGrid(board("grid"), { items: [{ id: "a", w: 4, h: 4 }] })

    for (let width = 1200; width > 400; width -= 80) {
      host.style.width = `${width}px`
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  })
  expect(errors).toEqual([])
  expect(await page.title()).toBe("Lab")
})

test("fits height to content, growing and shrinking", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      rowHeight: 20,
      items: [
        { id: "a", w: 6, autoHeight: true },
        { id: "capped", x: 6, y: 0, w: 6, autoHeight: 3 },
        { id: "below", x: 0, y: 1, w: 6 },
      ],
      render: (_item, content) => {
        content.innerHTML = "<div style='height:95px'></div>"
      },
      plugins: [lab.autoHeight()],
    })
  })
  await expectLayout(page, {
    a: [0, 0, 6, 5],
    capped: [6, 0, 6, 3],
    below: [0, 5, 6, 1],
  })
  await page.evaluate(() => {
    grid
      .elementOf("a")!
      .querySelector<HTMLElement>(".rg-content > div")!.style.height = "30px"
  })
  await expect.poll(async () => (await layout(page))["a"]).toEqual([0, 0, 6, 2])
})

test("renders lazily and can unload again", async ({ page }) => {
  const rendered = () =>
    page.evaluate(() => document.querySelectorAll(".rg-content b").length)

  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: Array.from({ length: 60 }, (_, y) => ({
        id: `${y}`,
        x: 0,
        y,
        w: 12,
      })),
      render: (item, content) => {
        content.innerHTML = `<b>${item.id}</b>`
      },
      plugins: [lab.lazy({ margin: "0px", unmount: true })],
    })
  })
  await expect.poll(rendered).toBeGreaterThan(5)
  expect(await rendered()).toBeLessThan(12)
  await page.evaluate(() => scrollTo(0, 3000))
  await expect(page.locator("[data-grid-id='30'] b")).toHaveCount(1)
  await expect(page.locator("[data-grid-id='0'] b")).toHaveCount(0)
})

test("starts from existing markup", async ({ page }) => {
  await page.evaluate(() => {
    const element = board("grid")

    element.innerHTML =
      "<p data-grid-item=a data-grid-w=4 data-grid-min-w=2>A</p>" +
      "<p data-grid-item=b data-grid-x=0 data-grid-y=3 data-grid-locked>B</p>"
    const first = element.firstElementChild

    globalThis.grid = lab.createGrid(element, {
      ...cells,
      ...lab.fromDOM(element),
    })
    document.title = String(
      grid.elementOf("a")!.querySelector("p") === first &&
        grid.get("a")!.minW === 2,
    )
  })
  await expectLayout(page, { a: [0, 0, 4, 1], b: [0, 3, 1, 1] })
  expect(await page.title()).toBe("true")
})

test("animates moves without measuring, and respects reduced motion", async ({
  page,
}) => {
  const running = () =>
    page.evaluate(() => {
      globalThis.grid?.destroy()
      document.querySelector("#host")!.replaceChildren()
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        animate: { duration: 5000 },
        packing: lab.free,
        items: [{ id: "a", x: 0, y: 0 }],
      })
      grid.update("a", { x: 4 })
      const element = grid.elementOf("a")!
      const [first] = element.getAnimations()

      if (first) first.currentTime = 0

      return {
        animations: element.getAnimations().length,
        left: Math.round(element.getBoundingClientRect().left) + 0,
      }
    })

  expect(await running()).toEqual({ animations: 1, left: 0 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  expect(await running()).toEqual({ animations: 0, left: 400 })
})

test("prints as a flowing grid", async ({ page, browserName }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [
        { id: "tall", x: 0, y: 0, w: 6 },
        { id: "side", x: 6, y: 0, w: 6 },
        { id: "gone", x: 0, y: 1, w: 12, print: { hide: true } },
        { id: "last", x: 0, y: 2, w: 12, print: { breakBefore: true } },
      ],
      render: (item, content) => {
        content.innerHTML = `<div style="height:${item.id === "tall" ? 400 : 60}px">${item.id}</div>`
      },
      plugins: [lab.print()],
    })
  })
  await page.emulateMedia({ media: "print" })
  await frames(page)
  const box = (id: string) => page.locator(`[data-grid-id=${id}]`).boundingBox()

  expect((await box("tall"))!.height).toBe(400)
  expect((await box("side"))!.x).toBe(600)
  expect(await box("gone")).toBeNull()
  expect((await box("last"))!.y).toBe(400)

  if (browserName === "chromium") {
    const pdf = (await page.pdf()).toString("latin1")

    expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(2)
  }
})
