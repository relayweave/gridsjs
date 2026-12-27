import type { ItemInput } from "@relayweave/grids"
import {
  createLayoutStore,
  type LayoutRecord,
  persist,
} from "@relayweave/grids/persistence"
import { type Component, flushSync, mount, tick, unmount } from "svelte"
import { afterEach, expect, it, vi } from "vitest"
import Dropped from "./Dropped.svelte"
import Gap from "./Gap.svelte"
import Harness from "./Harness.svelte"
import Keyed from "./Keyed.svelte"
import Pair from "./Pair.svelte"
import Probe from "./Probe.svelte"

type Label = { label: string }

const hosts: HTMLElement[] = []
const apps: object[] = []

afterEach(async () => {
  for (const app of apps.splice(0)) await unmount(app)

  for (const host of hosts.splice(0)) host.remove()
})

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    flushSync()
    await tick()
  }
}

function render<
  P extends Record<string, unknown>,
  E extends { probe: unknown },
>(
  component: Component<P, E>,
  props?: P,
): { host: HTMLElement; probe: E["probe"] } {
  const host = document.createElement("div")

  document.body.append(host)
  hosts.push(host)
  const app = mount(component, {
    target: host,
    ...(props ? { props } : {}),
  } as never) as E

  apps.push(app)

  return { host, probe: app.probe }
}

const text = (host: HTMLElement): (string | undefined)[] =>
  [...host.querySelectorAll(".rg-content")].map((node) =>
    node.textContent?.trim(),
  )

const two = (): {
  id: string
  x: number
  y: number
  w: number
  h: number
  data: Label
}[] => [
  { id: "a", x: 0, y: 0, w: 6, h: 1, data: { label: "one" } },
  { id: "b", x: 6, y: 0, w: 6, h: 1, data: { label: "two" } },
]

it("binds both ways through deep state, and cleans up", async () => {
  const host = document.createElement("div")

  document.body.append(host)
  const saves: LayoutRecord[] = []
  const persistence = persist<{ label: string }>({
    key: "home",
    store: createLayoutStore({
      data: (value) => value as { label: string },
      remote: {
        load: async () => undefined,
        save: async (_key, record) => void saves.push(record),
      },
    }),
  })
  const harness = mount(Harness, { target: host, props: { persistence } })
  const { probe } = harness
  const status = () => host.querySelector("output")!.textContent

  await settle()
  await vi.waitFor(() => expect(status()).toBe("saved"))
  expect(text(host)).toEqual(["one", "two"])
  probe.grid.update("a", { w: 4 })
  await settle()
  expect(probe.items[0]).toMatchObject({ w: 4 })

  probe.items[0]!.data!.label = "edited"
  probe.items.push({ id: "c", data: { label: "three" } })
  await settle()
  expect(text(host).toSorted()).toEqual(["edited", "three", "two"])
  expect(probe.items[2]!.x).toBeTypeOf("number")

  probe.items.splice(0, 1)
  await settle()
  expect(text(host).toSorted()).toEqual(["three", "two"])

  // A nested edit reaches the owner and the store once, without looping.
  probe.items.push({ id: "group", w: 6, grid: { items: [{ id: "in" }] } })
  await settle()
  expect(host.querySelectorAll(".rg-nested .rg-item")).toHaveLength(1)
  expect(status()).toBe("pending")
  await persistence.flush()
  await settle()
  expect(status()).toBe("saved")
  expect(saves).toHaveLength(1)
  expect(saves[0]!.snapshot.items.map((item) => item.id).toSorted()).toEqual([
    "b",
    "c",
    "group",
  ])

  await unmount(harness)
  expect(host.querySelectorAll(".rg-item")).toHaveLength(0)
  host.remove()
})

it("initialises a binding that starts undefined", async () => {
  const { host, probe } = render(Probe, {})

  await settle()
  expect(probe.items).toBeUndefined()
  probe.grid.add({ id: "n", data: { label: "new" } })
  await settle()
  expect(probe.items).toHaveLength(1)
  expect(text(host)).toEqual(["new"])
})

it("keeps edits made inside a nested layout, in place or through the grid", async () => {
  const start: ItemInput<Label>[] = [
    { id: "group", x: 0, y: 0, w: 6, h: 3, grid: { items: two() } },
  ]
  const { host, probe } = render(Probe, { start })

  await settle()
  const nested = probe.items![0]!.grid!

  ;(nested.items as ItemInput<Label>[]).push({ id: "c" })
  await settle()
  expect(host.querySelectorAll(".rg-nested .rg-item")).toHaveLength(3)

  probe.grids[1]!.update("a", { w: 2 })
  await settle()
  expect(probe.items![0]!.grid!.items.map((item) => item.id)).toEqual([
    "a",
    "b",
    "c",
  ])
  expect(host.querySelectorAll(".rg-nested .rg-item")).toHaveLength(3)
})

it("renders one changed widget, not all of them", async () => {
  const count = vi.fn<(label: string) => void>()
  const start: ItemInput<Label>[] = Array.from({ length: 60 }, (_, i) => ({
    id: `${i}`,
    w: 1,
    h: 1,
    data: { label: `n${i}` },
  }))

  for (const raw of [false, true]) {
    const { probe } = render(Probe, {
      start: structuredClone(start),
      raw,
      count,
    })

    await settle()
    count.mockClear()

    if (raw) {
      probe.items = probe.items!.map((item, i) =>
        i === 3 ? { ...item, data: { label: "changed" } } : item,
      )
    } else probe.items![3]!.data!.label = "changed"

    await settle()
    expect(count).toHaveBeenCalledWith("changed")
    expect(count.mock.calls.length).toBeLessThanOrEqual(2)
  }
})

it("keeps widget state when an item crosses grids in a group", async () => {
  const { host, probe } = render(Pair)

  await settle()
  host.querySelector("button")!.click()
  await settle()
  const leaving = probe.first.begin("drag", "a")!
  const arriving = probe.second.begin("drag", leaving.item)!

  arriving.preview({ x: 0, y: 0 })
  arriving.commit(leaving)
  await settle()
  expect(probe.second.element.textContent?.trim()).toBe("one 1")
  expect(probe.left.map((item) => item.id)).toEqual(["b"])
  expect(probe.right.map((item) => item.id)).toEqual(["a"])
})

it("never renders an item its owner has already dropped", async () => {
  const errors: unknown[] = []
  const { host, probe } = render(Dropped)

  window.addEventListener("error", (event) => errors.push(event.error))
  await settle()
  probe.drop()
  await settle()
  expect(errors).toEqual([])
  expect(text(host)).toEqual(["TWO"])
})

it("starts a keyed remount from nothing", async () => {
  const { host, probe } = render(Keyed)

  await settle()
  host.querySelector("button")!.click()
  await settle()
  expect(host.textContent?.trim()).toBe("alice:alice 1")
  probe.user = "bob"
  await settle()
  expect(host.textContent?.trim()).toBe("bob:bob 0")
  expect(host.querySelectorAll(".rg-item")).toHaveLength(1)
})

it("sees geometry the owner edits in place after the grid handed it a list", async () => {
  const { probe } = render(Probe, { start: two() })

  await settle()
  probe.grid.update("a", { h: 2 })
  await settle()
  ;(probe.items![1] as { h: number }).h = 3
  await settle()
  expect(probe.grid.get("b")!.h).toBe(3)
})

it("applies an object setting edited in place", async () => {
  const { host, probe } = render(Gap)

  await settle()
  const grid = host.querySelector<HTMLElement>(".rg-grid")!

  expect(grid.style.getPropertyValue("--rg-row-gap")).toBe("10px")
  probe.gap.row = 30
  await settle()
  expect(grid.style.getPropertyValue("--rg-row-gap")).toBe("30px")
})
