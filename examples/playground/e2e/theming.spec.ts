import { expect, type Page, test } from "@playwright/test"
import { dragPath, openLab } from "./support"

/** One item with a handle in each bottom corner, and room to move. */
const build = (page: Page): Promise<void> =>
  page.evaluate(() => {
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [{ id: "a", x: 0, y: 0, w: 3, h: 2 }],
      minRows: 6,
      packing: lab.free,
      plugins: [
        lab.drag(),
        lab.keyboard(),
        lab.resize({ handles: ["se", "sw"] }),
      ],
    })
  })

const styleOf = (
  page: Page,
  selector: string,
  names: readonly string[],
  pseudo?: string,
): Promise<string[]> =>
  page
    .locator(selector)
    .first()
    .evaluate(
      (element, [wanted, part]) => {
        const style = getComputedStyle(element, part)

        return wanted.map((name) => style.getPropertyValue(name))
      },
      [names, pseudo] as const,
    )

const ITEM = "[data-grid-id=a]"
const EDGES = ["border-top-style", "border-top-width"]

test("variables on the grid theme everything it draws", async ({ page }) => {
  await openLab(page)
  await page.addStyleTag({
    content: `.rg-grid {
      --rg-radius: 12px;
      --rg-handle-size: 30px;
      --rg-handle-color: rgb(1, 2, 3);
      --rg-focus-ring: 5px dotted rgb(4, 5, 6);
      --rg-placeholder: rgb(7, 8, 9);
      --rg-placeholder-border: 3px solid rgb(10, 11, 12);
    }`,
  })
  await build(page)

  expect(
    await styleOf(page, `${ITEM} > .rg-content`, ["border-top-left-radius"]),
  ).toEqual(["12px"])
  expect(await styleOf(page, ".rg-handle", ["width", "height"])).toEqual([
    "30px",
    "30px",
  ])
  const [grip] = await styleOf(
    page,
    ".rg-handle",
    ["background-image"],
    "::after",
  )

  expect(grip).toContain("rgb(1, 2, 3)")
  // Clear of the rounded corner, which would cut through it.
  expect(await styleOf(page, ".rg-handle", ["bottom"], "::after")).toEqual([
    "4.8px",
  ])

  const ring = ["outline-style", "outline-width", "outline-color"]

  await page.keyboard.press("Tab")
  expect(await styleOf(page, ITEM, ring)).toEqual([
    "dotted",
    "5px",
    "rgb(4, 5, 6)",
  ])
  await page.keyboard.press("Enter")
  // Picked up looks different from focused, in the same colour.
  expect(await styleOf(page, ITEM, ring)).toEqual([
    "double",
    "4px",
    "rgb(4, 5, 6)",
  ])
  await page.keyboard.press("Escape")

  await dragPath(page, [50, 50], [[450, 250]], { release: false })
  expect(
    await styleOf(page, ".rg-placeholder", [
      "background-color",
      "border-top-color",
      "border-top-width",
      "border-top-left-radius",
      "opacity",
    ]),
  ).toEqual(["rgb(7, 8, 9)", "rgb(10, 11, 12)", "3px", "12px", "1"])
  await page.mouse.up()
})

test("a small handle still fits a finger", async ({ browser }) => {
  test.skip(
    browser.browserType().name() !== "chromium",
    "only Chromium emulates a device without hover",
  )
  const context = await browser.newContext({ hasTouch: true, isMobile: true })
  const page = await context.newPage()

  await openLab(page)
  await page.addStyleTag({ content: ".rg-grid { --rg-handle-size: 8px }" })
  await build(page)
  expect(await styleOf(page, ".rg-handle", ["width"])).toEqual(["24px"])
  await context.close()
})

test.describe("with Tailwind's reset", () => {
  test.beforeEach(({ page }) => openLab(page, "/tailwind.html"))

  test("keeps what the grid draws", async ({ page }) => {
    await build(page)
    // The reset is really there: it takes the margin off every element.
    expect(await styleOf(page, "body", ["margin-top"])).toEqual(["0px"])

    await dragPath(page, [50, 50], [[450, 250]], { release: false })
    expect(await styleOf(page, ".rg-placeholder", EDGES)).toEqual([
      "dashed",
      "1px",
    ])
    await page.mouse.up()
    const box = await page.locator(ITEM).boundingBox()

    expect(box).toMatchObject({ width: 300, height: 200 })
  })

  test("lets utilities win over the grid's own styles", async ({ page }) => {
    await page.addStyleTag({
      content: "@layer utilities { .rounded { border-radius: 9px } }",
    })
    await build(page)
    await page
      .locator(`${ITEM} > .rg-content`)
      .evaluate((element) => element.classList.add("rounded"))
    expect(
      await styleOf(page, `${ITEM} > .rg-content`, ["border-top-left-radius"]),
    ).toEqual(["9px"])
  })
})
