import { expect, type Page, test } from "@playwright/test"
import { dragPath, expectLayout, openLab } from "./support"

interface Server {
  readonly saves: { readonly body: string; readonly ifMatch: string | null }[]
  record: string | undefined
  down: boolean
}

/** An HTTP layout API with ETags, living in the test. */
async function serve(page: Page): Promise<Server> {
  const server: Server = { saves: [], record: undefined, down: false }
  const etag = () => `"${server.saves.length}"`

  await page.context().route("**/api/layouts/**", async (route) => {
    const request = route.request()

    if (server.down) return route.abort()

    if (request.method() === "GET") {
      return server.record
        ? route.fulfill({ body: server.record, headers: { etag: etag() } })
        : route.fulfill({ status: 404 })
    }

    server.record = request.postData()!
    server.saves.push({
      body: server.record,
      ifMatch: await request.headerValue("if-match"),
    })

    return route.fulfill({ status: 204, headers: { etag: etag() } })
  })

  return server
}

async function openBoard(page: Page): Promise<void> {
  await openLab(page)
  await page.evaluate(() => {
    const layout = lab.persist({
      key: "user/42",
      meta: { scope: "user" },
      debounce: 1000,
      store: lab.createLayoutStore({
        remote: lab.httpRemote({ url: "/api/layouts/" }),
      }),
    })

    Object.assign(globalThis, { layout })
    globalThis.grid = lab.createGrid(board("grid"), {
      ...cells,
      items: [
        { id: "a", x: 0, y: 0, w: 3 },
        { id: "b", x: 3, y: 0, w: 3 },
        { id: "c", x: 6, y: 0, w: 3 },
      ],
      plugins: [lab.drag(), layout],
    })
  })
  await expect(page.locator("#grid")).not.toHaveAttribute("inert")
}

test("several drags make one request, and a reload shows them", async ({
  page,
}) => {
  const server = await serve(page)

  await openBoard(page)
  await dragPath(page, [150, 50], [[450, 50]])
  await dragPath(page, [150, 50], [[450, 50]])
  await dragPath(page, [150, 50], [[750, 50]])
  const expected = { a: [6, 0, 3, 1], b: [3, 0, 3, 1], c: [0, 0, 3, 1] }

  await expectLayout(page, expected)
  await expect.poll(() => server.saves.length).toBe(1)
  await page.waitForTimeout(1200)
  expect(server.saves).toHaveLength(1)
  expect(JSON.parse(server.saves[0]!.body)).toMatchObject({
    meta: { scope: "user" },
    snapshot: { version: 1, columns: 12 },
  })
  await openBoard(page)
  await expectLayout(page, expected)
  await dragPath(page, [150, 50], [[450, 50]])
  await expect.poll(() => server.saves.length).toBe(2)
  expect(server.saves[1]!.ifMatch).toBe('"1"')
})

test("work done offline survives a reload and is saved later", async ({
  page,
}) => {
  const server = await serve(page)

  await openBoard(page)
  server.down = true
  await dragPath(page, [150, 50], [[450, 50]])
  await page.waitForTimeout(400)
  // Still offline: only this device can know about the change.
  await openBoard(page)
  await expectLayout(page, {
    a: [3, 0, 3, 1],
    b: [0, 0, 3, 1],
    c: [6, 0, 3, 1],
  })
  expect(server.saves).toHaveLength(0)
  server.down = false
  await page.evaluate(() => dispatchEvent(new Event("online")))
  await expect.poll(() => server.saves.length).toBe(1)
  await expect.poll(() => page.evaluate(() => localStorage.length)).toBe(0)
})

test("a change made just before leaving is not lost", async ({ page }) => {
  const server = await serve(page)

  await openBoard(page)
  await dragPath(page, [150, 50], [[450, 50]])
  await page.goto("about:blank")
  await openBoard(page)
  await expectLayout(page, {
    a: [3, 0, 3, 1],
    b: [0, 0, 3, 1],
    c: [6, 0, 3, 1],
  })
  await expect.poll(() => server.saves.length).toBe(1)
})
