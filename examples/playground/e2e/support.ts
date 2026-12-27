import { expect, type Locator, type Page } from "@playwright/test"
import type { GridItem } from "@relayweave/grids"

export type Cells = Record<string, number[]>
export type Point = readonly [x: number, y: number]

/** Open the lab with the page scrolled to the top and a 1200px wide host. */
export async function openLab(page: Page, path = "/lab.html"): Promise<void> {
  await page.goto(path)
  await page.waitForFunction(() => "lab" in globalThis)
  await page.evaluate(() => {
    const host = document.createElement("div")

    host.id = "host"
    host.style.width = "1200px"
    document.body.append(host)
    // One cell is exactly 100×100, so coordinates in tests read as cells.
    Object.assign(globalThis, {
      board(id: string, parent: Element = host): HTMLElement {
        const element = document.createElement("div")

        element.id = id
        parent.append(element)

        return element
      },
      cells: { rowHeight: 100, gap: 0, animate: false },
    })
  })
}

declare global {
  var board: (id: string, parent?: Element) => HTMLElement
  var cells: { rowHeight: number; gap: number; animate: boolean }
}

export function layout(
  page: Page,
  name: "grid" | "other" = "grid",
): Promise<Cells> {
  return page.evaluate(
    (key) =>
      Object.fromEntries(
        globalThis[key].items.map(({ id, x, y, w, h }: GridItem) => [
          id,
          [x, y, w, h],
        ]),
      ),
    name,
  )
}

/** Press at `from`, travel in steps, and optionally let go. */
export async function dragPath(
  page: Page,
  from: Point,
  to: readonly Point[],
  { release = true }: { release?: boolean } = {},
): Promise<void> {
  await page.mouse.move(...from)
  await page.mouse.down()

  for (const point of to) await page.mouse.move(...point, { steps: 6 })
  await frames(page)

  if (release) {
    await page.mouse.up()
    await frames(page)
  }
}

/** Let animation frames run, since moves are applied once per frame. */
export async function frames(page: Page, count = 3): Promise<void> {
  await page.evaluate(async (left) => {
    for (let i = 0; i < left; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  }, count)
}

export async function expectLayout(
  page: Page,
  expected: Cells,
  name: "grid" | "other" = "grid",
): Promise<void> {
  await expect.poll(() => layout(page, name)).toEqual(expected)
}

/** Browsers snap percentages to 1/64 pixel; whole pixels are what matters. */
export async function roundedBox(locator: Locator) {
  const box = (await locator.boundingBox())!

  return {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.round(box.height),
  }
}
