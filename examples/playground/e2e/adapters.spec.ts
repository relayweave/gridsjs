import { expect, type Page, test } from "@playwright/test"

const columnsOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((element) => element.style.getPropertyValue("--rg-columns"))

const demos = [
  { name: "react", grid: "#left" },
  { name: "vue", grid: "#board .rg-grid" },
  { name: "svelte", grid: ".rg-grid" },
] as const

for (const { name, grid } of demos) {
  test(`${name}: an owner changing columns does not undo responsive`, async ({
    page,
  }) => {
    const errors: string[] = []

    page.on("pageerror", (error) => errors.push(error.message))
    await page.setViewportSize({ width: 360, height: 800 })
    await page.goto(`/${name}.html`)
    await expect.poll(() => columnsOf(page, grid)).toBe("1")

    // The layout is now written for six columns, and the phone still shows one.
    await page.getByRole("button", { name: "Use 6 columns" }).click()
    await expect.poll(() => columnsOf(page, grid)).toBe("1")
    await expect(page.locator(".rg-item").first()).toBeVisible()

    await page.setViewportSize({ width: 1280, height: 900 })
    await expect.poll(() => columnsOf(page, grid)).toBe("12")
    expect(errors).toEqual([])
  })
}

for (const name of ["vue", "svelte"]) {
  test(`${name}: tells its owner the layout at the new column count once`, async ({
    page,
  }) => {
    await page.goto(`/${name}.html`)
    await page.getByRole("button", { name: "Use 6 columns" }).click()
    // 0, 5, 9, 0 at twelve columns, rescaled to six (the pinned one is clamped).
    await expect(page.getByRole("status")).toHaveText("0,3,4,0")
  })
}

test("vue: the grid is one element, so v-show and attributes reach it", async ({
  page,
}) => {
  await page.goto("/vue.html")
  const root = page.locator("#board")

  await expect(root).toBeVisible()
  await expect(root.locator(".rg-grid")).toHaveCount(1)
  expect(await root.evaluate((element) => element.parentElement?.id)).toBe(
    "app",
  )
})

for (const name of ["vue", "svelte"]) {
  test(`${name}: the card that says to use the keyboard can be focused`, async ({
    page,
  }) => {
    await page.goto(`/${name}.html`)
    await expect(page.locator('[data-grid-id="throughput"]')).toHaveAttribute(
      "tabindex",
      "0",
    )
  })
}
