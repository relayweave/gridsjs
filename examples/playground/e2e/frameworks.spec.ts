import { expect, type Page, test } from "@playwright/test"
import { dragPath, frames } from "./support"

const column = (page: Page, id: string) =>
  page
    .locator(`[data-grid-id="${id}"]`)
    .evaluate((element) => element.style.getPropertyValue("--rg-x"))

async function grab(
  page: Page,
  id: string,
): Promise<readonly [number, number]> {
  const box = (await page.locator(`[data-grid-id="${id}"]`).boundingBox())!

  return [box.x + box.width - 30, box.y + 20]
}

test("React keeps widget state across grids and loads tools on demand", async ({
  page,
}) => {
  const errors: string[] = []
  const requests: string[] = []

  page.on("pageerror", (error) => errors.push(error.message))
  page.on("request", (request) => requests.push(request.url()))
  await page.goto("/react.html")
  const visitor = page.locator('[data-grid-id="visitor"]')

  await expect(visitor).toBeVisible()
  expect(requests.some((url) => url.includes("plugins/resize"))).toBe(false)
  expect(requests.some((url) => url.includes("plugins/keyboard"))).toBe(false)

  await visitor.getByRole("button").click()
  await expect(visitor.getByRole("button")).toHaveText("Clicked 1")
  await expect(visitor.locator(".rg-handle")).toHaveCount(1)
  await expect(visitor).toHaveAttribute("tabindex", "0")

  const [x, y] = await grab(page, "visitor")

  await dragPath(page, [x, y], [[300, y + 40]])
  await expect(page.locator("#left")).toContainText("Visitor")
  await expect(page.getByRole("status")).toHaveText("5 left, 0 right")
  await expect(visitor.getByRole("button")).toHaveText("Clicked 1")

  await page.getByRole("button", { name: "Add widget" }).click()
  await expect(page.getByRole("status")).toHaveText("6 left, 0 right")
  await expect(page.locator("#left .rg-item")).toHaveCount(6)
  expect(errors).toEqual([])
})

for (const framework of ["vue", "svelte"]) {
  test(`${framework} binds both ways`, async ({ page }) => {
    const errors: string[] = []

    page.on("pageerror", (error) => errors.push(error.message))
    await page.goto(`/${framework}.html`)
    const first = page.locator('[data-grid-id="throughput"]')

    await expect(first).toContainText("Throughput")
    await first.getByRole("button").click()
    const [x, y] = await grab(page, "throughput")

    await dragPath(page, [x, y], [[x + 340, y]])
    // The dragged item trades places with its neighbour, in state and on screen.
    await expect(page.getByRole("status")).toHaveText("4,0,9,0")
    expect(await column(page, "throughput")).toBe("4")
    await page.getByRole("button", { name: "Rename first" }).click()
    await expect(first).toContainText("Renamed")
    await expect(first.getByRole("button")).toHaveText("Clicked 1")
    const bottom = async () => {
      const box = (await page.locator(".rg-grid").boundingBox())!

      return box.y + box.height
    }

    const before = await bottom()

    for (let count = 5; count <= 9; count++) {
      await page.getByRole("button", { name: "Add widget" }).click()
      await expect(page.locator(".rg-item")).toHaveCount(count)
    }

    // The grid keeps making room, rather than the height it was created with.
    await expect.poll(bottom).toBeGreaterThan(before)
    await frames(page)
    expect(errors).toEqual([])
  })
}
