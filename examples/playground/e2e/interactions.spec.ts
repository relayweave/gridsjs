import { expect, test } from "@playwright/test"
import {
  dragPath,
  expectLayout,
  frames,
  layout,
  openLab,
  roundedBox,
} from "./support"

const inside = (page: import("@playwright/test").Page, id: string) =>
  page.evaluate((key) => grid.get(key)?.grid?.items.map((item) => item.id), id)

test.beforeEach(({ page }) => openLab(page))

const row = { a: [0, 0, 3, 1], b: [3, 0, 3, 1], c: [0, 1, 6, 1] }

test.describe("dragging", () => {
  test.beforeEach(({ page }) =>
    page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "a", x: 0, y: 0, w: 3 },
          { id: "b", x: 3, y: 0, w: 3 },
          { id: "c", x: 0, y: 1, w: 6 },
        ],
        render: (_item, content) => {
          content.innerHTML =
            "<button>ok</button><p>text</p><a href='#clicked'>link</a>"
        },
        plugins: [lab.drag()],
      })
    }),
  )

  test("swaps neighbours, follows the pointer and commits once", async ({
    page,
  }) => {
    await page.evaluate(() => {
      Object.assign(globalThis, { log: [] })
      const log = (globalThis as unknown as { log: string[] }).log

      grid.on("start", ({ kind }) => log.push(`start ${kind}`))
      grid.on("change", ({ source }) => log.push(`change ${source}`))
      grid.on("end", ({ committed }) => log.push(`end ${committed}`))
    })
    await dragPath(page, [150, 80], [[380, 90]], { release: false })
    const box = await page.locator("[data-grid-id=a]").boundingBox()

    expect(box).toMatchObject({ x: 230, y: 10, width: 300, height: 100 })
    await expect(page.locator(".rg-placeholder")).toBeVisible()
    expect(await layout(page)).toEqual(row)
    await page.mouse.up()
    await expectLayout(page, { ...row, a: [3, 0, 3, 1], b: [0, 0, 3, 1] })
    expect(
      await page.evaluate(
        () => (globalThis as unknown as { log: string[] }).log,
      ),
    ).toEqual(["start drag", "change drag", "end true"])
    await expect(page.locator(".rg-placeholder")).toHaveCount(0)
    expect(await page.locator("[data-grid-id=a]").boundingBox()).toMatchObject({
      x: 300,
      y: 0,
    })
  })

  test("Escape puts everything back", async ({ page }) => {
    await dragPath(
      page,
      [150, 80],
      [
        [900, 250],
        [380, 90],
      ],
      { release: false },
    )
    await page.keyboard.press("Escape")
    await expectLayout(page, row)
    expect(await page.locator("[data-grid-id=a]").boundingBox()).toMatchObject({
      x: 0,
      y: 0,
    })
    await page.mouse.up()
    await expectLayout(page, row)
  })

  test("leaves controls and clicks alone, and swallows the drop click", async ({
    page,
  }) => {
    const button = (await page
      .locator("[data-grid-id=a] button")
      .boundingBox())!

    await dragPath(page, [button.x + 5, button.y + 5], [[600, 50]])
    await expectLayout(page, row)

    const link = (await page.locator("[data-grid-id=a] a").boundingBox())!

    await dragPath(page, [link.x + 5, link.y + 5], [[link.x + 235, link.y + 5]])
    await expectLayout(page, { ...row, a: [3, 0, 3, 1], b: [0, 0, 3, 1] })
    expect(page.url()).not.toContain("clicked")
    await page.locator("[data-grid-id=a] a").click()
    expect(page.url()).toContain("clicked")
  })

  test("cancels cleanly when the item disappears mid-drag", async ({
    page,
  }) => {
    await dragPath(page, [150, 80], [[380, 90]], { release: false })
    await page.evaluate(() => grid.remove("a"))
    await page.mouse.up()
    await expectLayout(page, { b: [3, 0, 3, 1], c: [0, 1, 6, 1] })
    await dragPath(page, [450, 80], [[150, 80]])
    await expectLayout(page, { b: [0, 0, 3, 1], c: [0, 1, 6, 1] })
  })
})

test("works inside scaled, clipped and right-to-left containers", async ({
  page,
}) => {
  await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("#host")!

    host.style.cssText +=
      "transform: scale(0.5); transform-origin: 0 0; overflow: hidden; direction: rtl"
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      packing: lab.free,
      items: [{ id: "a", x: 0, y: 0, w: 2, h: 2 }],
      minRows: 6,
      plugins: [lab.drag(), lab.resize({ handles: ["w"] })],
    })
  })
  // Right-to-left at half scale: column 0 is the 50px ending at x = 600.
  const item = page.locator("[data-grid-id=a]")

  expect(await roundedBox(item)).toMatchObject({ x: 500, y: 0, width: 100 })
  await dragPath(page, [550, 50], [[400, 100]], { release: false })
  expect(await roundedBox(item)).toMatchObject({ x: 350, y: 50, width: 100 })
  await page.mouse.up()
  await expectLayout(page, { a: [3, 1, 2, 2] })
  expect(await roundedBox(item)).toMatchObject({ x: 350, y: 50, width: 100 })

  await dragPath(page, [352, 100], [[252, 100]])
  await expectLayout(page, { a: [3, 1, 4, 2] })
})

test("resizes from any edge within limits", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      packing: lab.free,
      items: [
        { id: "a", x: 4, y: 2, w: 2, h: 2, minW: 2, maxW: 5 },
        { id: "fixed", x: 0, y: 8, resizable: false },
      ],
      plugins: [lab.resize({ handles: ["nw", "e", "se"] })],
    })
  })
  await expect(page.locator("[data-grid-id=fixed] .rg-handle")).toHaveCount(0)

  await dragPath(page, [597, 397], [[720, 510]], { release: false })
  expect(await page.locator("[data-grid-id=a]").boundingBox()).toMatchObject({
    width: 323,
    height: 313,
  })
  await page.mouse.up()
  await expectLayout(page, { a: [4, 2, 3, 3], fixed: [0, 8, 1, 1] })

  await dragPath(page, [403, 203], [[290, 90]])
  await expectLayout(page, { a: [3, 1, 4, 4], fixed: [0, 8, 1, 1] })

  await dragPath(page, [698, 300], [[1190, 300]])
  await expectLayout(page, { a: [3, 1, 5, 4], fixed: [0, 8, 1, 1] })

  await dragPath(page, [798, 300], [[100, 300]])
  await expectLayout(page, { a: [3, 1, 2, 4], fixed: [0, 8, 1, 1] })
})

test.describe("between grids", () => {
  test.beforeEach(({ page }) =>
    page.evaluate(() => {
      const dnd = lab.drag({ accept: (item) => item.data !== "stay" })

      document.querySelector("#host")!.innerHTML =
        "<div id=chip style='width:100px;height:40px;background:tan'>chip</div>" +
        "<div id=bin style='width:100px;height:40px;background:pink'>bin</div>"
      const options = {
        ...cells,
        minRows: 3,
        plugins: [dnd],
        render(_item: unknown, content: HTMLElement): void {
          content.innerHTML = "<input /><p>grab</p>"
        },
      }

      globalThis.grid = lab.createGrid(board("grid"), {
        ...options,
        items: [
          { id: "a", x: 0, y: 0, w: 2 },
          { id: "b", x: 0, y: 1, w: 2 },
          { id: "s", x: 4, y: 0, w: 2, data: "stay" },
        ],
      })
      globalThis.other = lab.createGrid(board("other"), options)
      lab.dragSource(dnd, document.querySelector<HTMLElement>("#chip")!, {
        item: () => ({ id: "new", w: 3 }),
      })
      lab.dropZone(dnd, document.querySelector<HTMLElement>("#bin")!, {
        onDrop: () => {},
      })
    }),
  )

  // The grid starts at y = 80 and is 300 tall; the other follows at y = 380.
  test("moves an item with its live content", async ({ page }) => {
    await page.locator("[data-grid-id=a] input").fill("typed")
    await dragPath(page, [150, 160], [[550, 500]], { release: false })
    await expect(page.locator("#other .rg-placeholder")).toBeVisible()
    await page.mouse.up()
    await expectLayout(page, { b: [0, 0, 2, 1], s: [4, 0, 2, 1] })
    await expectLayout(page, { a: [4, 0, 2, 1] }, "other")
    await expect(page.locator("#other input")).toHaveValue("typed")
  })

  test("returns when dropped nowhere or refused", async ({ page }) => {
    const before = await layout(page)

    await dragPath(
      page,
      [150, 160],
      [
        [550, 500],
        [1250, 40],
      ],
    )
    await expectLayout(page, before)
    await expectLayout(page, {}, "other")
    await dragPath(page, [550, 160], [[550, 500]])
    await expectLayout(page, before)
    await expectLayout(page, {}, "other")
  })

  test("takes new items from a palette and gives them to a bin", async ({
    page,
  }) => {
    await dragPath(page, [50, 20], [[650, 420]])
    await expectLayout(page, { new: [6, 0, 3, 1] }, "other")
    await expect(page.locator("body > #chip")).toHaveCount(0)
    await dragPath(page, [750, 460], [[50, 60]], { release: false })
    await expect(page.locator("#bin")).toHaveAttribute("data-rg-over", "")
    await page.mouse.up()
    await expectLayout(page, {}, "other")
    await expect(page.locator("#other .rg-item")).toHaveCount(0)
  })
})

test("removes items dropped outside when asked to", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [{ id: "a" }, { id: "b" }],
      plugins: [lab.drag({ outside: "remove" })],
    })
  })
  await dragPath(page, [50, 50], [[600, 600]], { release: false })
  await expect(page.locator("[data-grid-id=a]")).toHaveAttribute(
    "data-rg-leaving",
    "",
  )
  await page.mouse.up()
  await expectLayout(page, { b: [1, 0, 1, 1] })
})

test("rotates, and pauses before making room", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      packing: lab.free,
      minRows: 6,
      items: [{ id: "a", x: 0, y: 0, w: 3 }],
      plugins: [lab.drag({ rotateKey: "r", pause: 250 })],
    })
  })
  await dragPath(page, [50, 50], [[250, 150]], { release: false })
  expect(await page.evaluate(() => grid.view[0])).toMatchObject({ x: 0, y: 0 })
  await expect
    .poll(() => page.evaluate(() => grid.view[0]))
    .toMatchObject({ x: 2, y: 1 })
  await page.keyboard.press("r")
  await page.mouse.up()
  await expectLayout(page, { a: [2, 1, 1, 3] })
})

test.describe("nested grids", () => {
  test.beforeEach(({ page }) =>
    page.evaluate(() => {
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
          { id: "out", x: 6, y: 0, w: 2 },
          { id: "lone", x: 9, y: 0, w: 2 },
        ],
        plugins: [lab.nested(), lab.drag({ combine: lab.nestItems })],
      })
    }),
  )

  test("items move in and out, and the tree follows", async ({ page }) => {
    await dragPath(page, [650, 50], [[250, 250]])
    await expect.poll(() => inside(page, "group")).toEqual(["in", "out"])
    expect(Object.keys(await layout(page))).toEqual(["group", "lone"])

    await dragPath(page, [50, 50], [[700, 50]])
    await expect.poll(() => inside(page, "group")).toEqual(["out"])
    expect(Object.keys(await layout(page)).toSorted()).toEqual([
      "group",
      "in",
      "lone",
    ])
  })

  test("resting one item on another groups them", async ({ page }) => {
    await dragPath(page, [650, 50], [[1000, 50]], { release: false })
    await expect(page.locator("[data-grid-id=lone]")).toHaveAttribute(
      "data-rg-combine",
      "",
    )
    await page.mouse.up()
    await expect.poll(() => inside(page, "lone:group")).toEqual(["lone", "out"])
    await expect(
      page.locator("[data-grid-id='lone:group'] .rg-item"),
    ).toHaveCount(2)
  })
})

test("keyboard moves, resizes, cancels and announces", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [
        { id: "a", x: 0, y: 0, w: 3, h: 2 },
        { id: "b", x: 0, y: 2, w: 3, h: 2 },
      ],
      plugins: [lab.keyboard()],
    })
  })
  const item = page.locator("[data-grid-id=a]")
  const status = page.locator(".rg-announcer")

  await item.focus()
  await page.keyboard.press("Enter")
  await expect(status).toContainText("Picked up.")
  await page.keyboard.press("ArrowDown")
  await expect(status).toHaveText("Column 1, row 3, 3 wide, 2 high.")
  await page.keyboard.press("Escape")
  await expectLayout(page, { a: [0, 0, 3, 2], b: [0, 2, 3, 2] })
  await expect(item).toBeFocused()

  await page.keyboard.press("Space")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Shift+ArrowDown")
  await page.keyboard.press("Enter")
  await expect(status).toContainText("Dropped at column 2")
  const after = await layout(page)

  expect(after["a"]).toEqual([1, 2, 3, 3])
  expect(after["b"]).toEqual([0, 0, 3, 2])
})

test("scrolls the page while dragging near its edge", async ({ page }) => {
  await page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      packing: lab.free,
      minRows: 30,
      items: [{ id: "a", x: 0, y: 0 }],
      plugins: [lab.drag()],
    })
  })
  await dragPath(page, [50, 50], [[50, 890]], { release: false })
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(400)
  await page.mouse.up()
  const [, y] = (await layout(page))["a"]!

  expect(y).toBeGreaterThan(11)
  await frames(page)
})

test.describe("touch", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "needs CDP touch")

  test("a swipe scrolls and a hold drags", async ({ page }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        packing: lab.free,
        minRows: 30,
        items: [{ id: "a", x: 0, y: 3, w: 3, h: 3 }],
        plugins: [lab.drag()],
      })
    })
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: string, x?: number, y?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: x === undefined ? [] : [{ x, y: y! }],
      })

    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true })
    await touch("touchStart", 150, 450)

    for (let y = 440; y >= 300; y -= 20) await touch("touchMove", 150, y)
    await touch("touchEnd")
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(80)
    await expectLayout(page, { a: [0, 3, 3, 3] })

    // The browser owns a touch that lands while momentum is still running.
    await page.evaluate(
      () => new Promise((done) => addEventListener("scrollend", done)),
    )
    await page.evaluate(() => scrollTo(0, 0))
    await frames(page, 5)
    await touch("touchStart", 150, 450)
    await expect(page.locator("[data-rg-lifted]")).toHaveCount(1)

    for (let x = 160; x <= 450; x += 29) await touch("touchMove", x, 450)
    await frames(page)
    await touch("touchEnd")
    await expectLayout(page, { a: [3, 3, 3, 3] })
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })
})
