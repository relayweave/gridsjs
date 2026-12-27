import { expect, test } from "@playwright/test"
import { expectLayout, frames, openLab } from "./support"

test.beforeEach(({ page }) => openLab(page))

const column = [
  { id: "a", x: 0, y: 0, w: 3, h: 2 },
  { id: "b", x: 0, y: 2, w: 3, h: 2 },
  { id: "c", x: 0, y: 4, w: 3, h: 2 },
]

const item = (page: import("@playwright/test").Page, id: string) =>
  page.locator(`[data-grid-id=${id}]`)

const focusedId = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () => (document.activeElement as HTMLElement).dataset["gridId"] ?? null,
  )

test.describe("one grid", () => {
  test.beforeEach(({ page }) =>
    page.evaluate((items) => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items,
        plugins: [lab.keyboard()],
      })
    }, column),
  )

  test("keeps focus while carrying, dropping and cancelling", async ({
    page,
  }) => {
    await item(page, "b").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowUp")
    await expect(item(page, "b")).toBeFocused()
    await expect(item(page, "b")).toHaveAttribute("data-rg-grabbed", "")
    await page.keyboard.press("Enter")
    await expectLayout(page, {
      a: [0, 2, 3, 2],
      b: [0, 0, 3, 2],
      c: [0, 4, 3, 2],
    })
    await expect(item(page, "b")).toBeFocused()
    await expect(item(page, "b")).not.toHaveAttribute("data-rg-grabbed")
  })

  test("follows reading order for Tab", async ({ page }) => {
    await item(page, "c").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("Enter")
    await frames(page)
    await expect(item(page, "c")).toBeFocused()
    await page.keyboard.press("Tab")
    await expect.poll(() => focusedId(page)).toBe("a")
  })

  test("puts the item back when Tab leaves it", async ({ page }) => {
    await item(page, "a").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Tab")
    await expect(page.locator(".rg-announcer")).toHaveText(
      "Cancelled. Back where it was.",
    )
    await expectLayout(page, {
      a: [0, 0, 3, 2],
      b: [0, 2, 3, 2],
      c: [0, 4, 3, 2],
    })
  })

  test("says so when a key cannot do anything, even twice", async ({
    page,
  }) => {
    await item(page, "a").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowLeft")
    await expect(page.locator(".rg-announcer")).toHaveText(
      "Cannot go further that way.",
    )
    await page.evaluate(() => {
      const region = document.querySelector(".rg-announcer")!

      new MutationObserver(() =>
        region.toggleAttribute("data-heard", true),
      ).observe(region, { childList: true })
    })
    await page.keyboard.press("ArrowLeft")
    await expect(page.locator(".rg-announcer")).toHaveAttribute("data-heard")
  })

  test("leaves browser shortcuts alone and keeps going after them", async ({
    page,
  }) => {
    await item(page, "a").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("Alt+ArrowDown")
    await page.keyboard.press("Control+ArrowDown")
    await page.keyboard.press("Meta+ArrowDown")
    await expectLayout(page, {
      a: [0, 0, 3, 2],
      b: [0, 2, 3, 2],
      c: [0, 4, 3, 2],
    })
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    await expectLayout(page, {
      a: [0, 2, 3, 2],
      b: [0, 0, 3, 2],
      c: [0, 4, 3, 2],
    })
  })

  test("holding Enter does not toggle", async ({ page }) => {
    await item(page, "a").focus()
    await page.keyboard.down("Enter")
    await page.keyboard.down("Enter")
    await page.keyboard.down("Enter")
    await page.keyboard.up("Enter")
    await expect(item(page, "a")).toHaveAttribute("data-rg-grabbed", "")
  })

  test("moves its focus to a neighbour when the carried item goes", async ({
    page,
  }) => {
    await item(page, "b").focus()
    await page.keyboard.press("Enter")
    await page.evaluate(() => grid.remove("b"))
    await expect.poll(() => focusedId(page)).not.toBeNull()
    await expect(page.locator(".rg-announcer")).toHaveText(
      "No longer picked up.",
    )
  })

  test("leaves no attributes behind when destroyed while carrying", async ({
    page,
  }) => {
    await item(page, "a").focus()
    await page.keyboard.press("Enter")
    await page.evaluate(() => grid.destroy())
    await expect(page.locator("#grid *")).toHaveCount(0)
    await expect(page.locator("#grid")).not.toHaveAttribute("data-active")
  })
})

test.describe("resizing and fixed items", () => {
  test.beforeEach(({ page }) =>
    page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "fixed", x: 9, y: 0, w: 3, h: 1, draggable: false },
          { id: "still", x: 0, y: 0, w: 3, h: 1, resizable: false },
          {
            id: "stone",
            x: 0,
            y: 1,
            w: 3,
            h: 1,
            draggable: false,
            resizable: false,
          },
        ],
        plugins: [lab.keyboard()],
      })
    }),
  )

  test("resizing never moves an item that cannot be dragged", async ({
    page,
  }) => {
    await item(page, "fixed").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("Shift+ArrowRight")
    await expect(page.locator(".rg-announcer")).toHaveText(
      "Cannot go further that way.",
    )
    await page.keyboard.press("Shift+ArrowLeft")
    await page.keyboard.press("Enter")
    await expectLayout(page, {
      fixed: [9, 0, 2, 1],
      still: [0, 0, 3, 1],
      stone: [0, 1, 3, 1],
    })
  })

  test("moving never resizes an item that cannot be resized", async ({
    page,
  }) => {
    await item(page, "still").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("Shift+ArrowRight")
    await page.keyboard.press("Enter")
    await expectLayout(page, {
      fixed: [9, 0, 3, 1],
      still: [1, 0, 3, 1],
      stone: [0, 1, 3, 1],
    })
  })

  test("items that can do nothing are not in the tab order", async ({
    page,
  }) => {
    await expect(item(page, "stone")).not.toHaveAttribute("tabindex")
    await expect(item(page, "stone")).not.toHaveAttribute("aria-description")
    await item(page, "still").focus()
    await page.keyboard.press("Tab")
    await expect.poll(() => focusedId(page)).toBe("fixed")
  })

  test("a readonly grid exposes nothing, and nothing once readonly", async ({
    page,
  }) => {
    await page.evaluate(() => grid.configure({ readonly: true }))
    await expect(item(page, "still")).not.toHaveAttribute("tabindex")
    await expect(item(page, "still")).not.toHaveAttribute("aria-description")
    await page.evaluate(() => grid.configure({ readonly: false }))
    await expect(item(page, "still")).toHaveAttribute("tabindex", "0")
  })
})

test.describe("right to left", () => {
  test("arrows point where the item goes", async ({ page }) => {
    await page.evaluate(() => {
      const element = board("grid")

      element.dir = "rtl"
      globalThis.grid = lab.createGrid(element, {
        ...cells,
        items: [{ id: "a", x: 1, y: 0, w: 3, h: 1 }],
        plugins: [lab.keyboard()],
      })
    })
    await item(page, "a").focus()
    await page.keyboard.press("Enter")
    // Column 0 is on the right, so the left arrow goes to a higher column.
    await page.keyboard.press("ArrowLeft")
    await page.keyboard.press("Shift+ArrowLeft")
    await page.keyboard.press("Enter")
    await expectLayout(page, { a: [2, 0, 4, 1] })
    const box = (await item(page, "a").boundingBox())!

    expect(box.x + box.width).toBeLessThan(1200 - 100)
  })
})

test.describe("inside items", () => {
  test("controls, editors, components and nested grids keep their keys", async ({
    page,
  }) => {
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "a", x: 0, y: 0, w: 4, h: 2 },
          {
            id: "group",
            x: 4,
            y: 0,
            w: 4,
            h: 2,
            grid: { items: [{ id: "child", x: 0, y: 0 }] },
          },
        ],
        render: (_item, content) => {
          content.innerHTML = "<input><div contenteditable>text</div>"
          content.append(document.createElement("span"))
          content.lastElementChild!.attachShadow({ mode: "open" }).innerHTML =
            "<input class='deep'>"
        },
        plugins: [lab.nested(), lab.keyboard()],
      })
    })
    await page.locator("[data-grid-id=a] input").first().press("Enter")
    await page.locator("[data-grid-id=a] [contenteditable]").press("ArrowRight")
    await page.locator("[data-grid-id=a] .deep").press("Enter")
    await expect(page.locator("#grid")).not.toHaveAttribute("data-active")
    await item(page, "child").focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("Enter")
    await expect(item(page, "child")).toBeFocused()
    await expectLayout(page, { a: [0, 0, 4, 2], group: [4, 0, 4, 2] })
  })
})

test.describe("without dragging", () => {
  test.beforeEach(({ page }) =>
    page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [
          { id: "a", x: 0, y: 0, w: 3, h: 2 },
          { id: "b", x: 3, y: 0, w: 3, h: 2 },
        ],
        plugins: [lab.keyboard()],
      })
      globalThis.other = lab.createGrid(board("other"), {
        ...cells,
        items: [{ id: "t", x: 0, y: 0, w: 4, h: 2 }],
        plugins: [lab.nested(), lab.keyboard()],
      })
    }),
  )

  test("moveTo carries focus to the landed item, which keeps working", async ({
    page,
  }) => {
    await item(page, "a").focus()
    await page.evaluate(() => lab.moveTo(grid, "a", other))
    await expectLayout(page, { b: [3, 0, 3, 2] })
    await expectLayout(page, { t: [0, 0, 4, 2], a: [0, 2, 3, 2] }, "other")
    await expect(item(page, "a")).toBeFocused()
    await expect(item(page, "a")).toHaveAttribute("tabindex", "0")
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("Enter")
    await expect(page.locator("#other .rg-announcer")).toContainText("Dropped")
    await expect(item(page, "a")).toBeFocused()
  })

  test("combine groups two items from different grids", async ({ page }) => {
    await page.evaluate(() => lab.combine(grid, "a", other, "t", lab.nestItems))
    await expect(page.locator("[data-grid-id='t:group'] .rg-item")).toHaveCount(
      2,
    )
    await expectLayout(page, { b: [3, 0, 3, 2] })
  })
})

test.describe("forced colours", () => {
  test("focus and pick-up stay visible and apart", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" })
    await page.evaluate(() => {
      globalThis.grid = lab.createGrid(board("grid"), {
        ...cells,
        items: [{ id: "a", x: 0, y: 0, w: 3, h: 2 }],
        plugins: [lab.keyboard()],
      })
    })
    const outline = () =>
      item(page, "a").evaluate((element) => {
        const { outlineStyle, outlineWidth } = getComputedStyle(element)

        return `${outlineStyle} ${outlineWidth}`
      })

    await page.keyboard.press("Tab")
    await expect(item(page, "a")).toBeFocused()
    const focused = await outline()

    expect(focused).not.toMatch(/^(none|hidden)/)
    expect(focused).not.toMatch(/ 0px$/)
    await page.keyboard.press("Enter")
    expect(await outline()).not.toBe(focused)
    expect(await outline()).not.toMatch(/^(none|hidden)/)
  })
})
