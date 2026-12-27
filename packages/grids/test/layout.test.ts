import { describe, expect, it } from "vitest"
import {
  dense,
  flow,
  free,
  gravity,
  type Items,
  type Packer,
  parseItems,
  readingOrder,
  reflowColumns,
  scaleColumns,
} from "../src/layout/index.js"
import { cells, collisions, item, randomiser } from "./support.js"

const COLUMNS = 12
const packers = { gravity, free, flow, dense } satisfies Record<string, Packer>

function randomItems(seed: number, count: number, locked: boolean): Items {
  const random = randomiser(seed)
  const items = Array.from({ length: count }, (_, index) => {
    const w = 1 + random(5)

    return item(
      String(index),
      random(COLUMNS - w + 1),
      random(12),
      w,
      1 + random(4),
    )
  })

  // Pinned items may not overlap each other, so give each its own band.
  return locked
    ? items.map((entry, index) =>
        index % 7 === 0 ? { ...entry, y: index * 3, locked: true } : entry,
      )
    : items
}

const move = (items: Items, index: number, x: number, y: number) =>
  cells(
    gravity.move(
      items,
      {
        index,
        kind: "move",
        origin: items[index]!,
        target: { ...items[index]!, x, y },
      },
      COLUMNS,
    )!,
  )

const order = (items: Items): string =>
  readingOrder(items)
    .map((index) => items[index]!.id)
    .join("")

describe.each(Object.entries(packers))("%s", (_name, packer) => {
  it.each([false, true])("settles any input (locked: %s)", (locked) => {
    for (let seed = 0; seed < 150; seed++) {
      const input = randomItems(seed, 14, locked)
      const settled = packer.settle(input, COLUMNS)

      expect(collisions(settled), `seed ${seed}`).toEqual([])
      expect(settled.map(({ id, w, h }) => [id, w, h])).toEqual(
        input.map(({ id, w, h }) => [id, w, h]),
      )
      expect(
        settled.filter((entry) => entry.locked),
        `seed ${seed}`,
      ).toEqual(input.filter((entry) => entry.locked))
      // Settled means settled: a second pass hands back the same array.
      expect(packer.settle(settled, COLUMNS), `seed ${seed}`).toBe(settled)
    }
  })

  it.each(["move", "resize", "place"] as const)(
    "never overlaps or loses items on %s",
    (kind) => {
      for (let seed = 0; seed < 300; seed++) {
        const random = randomiser(seed * 31)
        const base = packer.settle(randomItems(seed, 12, seed % 3 === 0), 12)
        const index = random(base.length)
        const origin = base[index]!
        const w = kind === "resize" ? 1 + random(6) : origin.w
        const x = kind === "resize" ? origin.x : random(COLUMNS)
        const target = {
          x: Math.min(x, COLUMNS - w),
          y: kind === "resize" ? origin.y : random(16),
          w,
          h: kind === "resize" ? 1 + random(6) : origin.h,
        }
        const next = packer.move(base, { index, target, kind, origin }, COLUMNS)

        if (!next) continue
        expect(collisions(next), `seed ${seed}`).toEqual([])
        expect(next.map((entry) => entry.id)).toEqual(
          base.map((entry) => entry.id),
        )
        expect(
          next.every((entry) => entry.x >= 0 && entry.x + entry.w <= COLUMNS),
        ).toBe(true)
      }
    },
  )
})

describe("gravity", () => {
  const column = [item("a", 0, 0, 4, 2), item("b", 0, 2, 4, 2)]

  it("trades places once the leading edge passes the neighbour's middle", () => {
    expect(move(column, 0, 0, 1)).toEqual({ a: [0, 2, 4, 2], b: [0, 0, 4, 2] })
    expect(move(column, 1, 0, 1)).toEqual({ a: [0, 2, 4, 2], b: [0, 0, 4, 2] })
  })

  it("inserts between items when dragged past several", () => {
    const list = ["a", "b", "c", "d"].map((id, y) => item(id, 0, y, 4, 1))

    expect(move(list, 0, 0, 2)).toEqual({
      a: [0, 2, 4, 1],
      b: [0, 0, 4, 1],
      c: [0, 1, 4, 1],
      d: [0, 3, 4, 1],
    })
  })

  it("keeps order until the middle of a taller neighbour is passed", () => {
    const items = [item("a", 0, 0, 4, 2), item("b", 0, 2, 4, 6)]

    expect(move(items, 0, 0, 2)).toEqual(cells(items))
    expect(move(items, 0, 0, 3)).toEqual({ a: [0, 6, 4, 2], b: [0, 0, 4, 6] })
  })

  it("disturbs one item at most while crossing equal-sized slots", () => {
    const board = Array.from({ length: 24 }, (_, index) =>
      item(String(index), (index % 4) * 3, Math.floor(index / 4) * 2, 3, 2),
    )
    const before = cells(board)

    for (let x = 0; x <= 9; x++) {
      for (let y = 0; y <= 10; y++) {
        // Straight down is an insertion, which rightly shifts the column.
        if (x < 3) continue
        const after = move(board, 0, x, y)
        const moved = Object.keys(before).filter(
          (id) => String(after[id]) !== String(before[id]),
        )

        expect(moved.length, `at ${x},${y}`).toBeLessThanOrEqual(2)
      }
    }
  })

  it("lifts every item a wide one is dragged past", () => {
    const items = [
      item("wide", 0, 0, 6, 2),
      item("left", 0, 2, 3, 2),
      item("right", 3, 2, 3, 2),
    ]

    expect(move(items, 0, 0, 1)).toEqual({
      wide: [0, 2, 6, 2],
      left: [0, 0, 3, 2],
      right: [3, 0, 3, 2],
    })
  })

  it("reorders a row instead of pushing neighbours down", () => {
    const row = [item("a", 0, 0, 3, 2), item("b", 3, 0, 6, 2)]

    expect(move(row, 0, 2, 0)).toEqual(cells(row))
    expect(move(row, 0, 3, 0)).toEqual({ a: [6, 0, 3, 2], b: [0, 0, 6, 2] })
    expect(move(row, 1, 1, 0)).toEqual({ a: [6, 0, 3, 2], b: [0, 0, 6, 2] })
  })

  it("lets nothing past a locked item", () => {
    const items = [
      item("pin", 0, 2, 4, 1, { locked: true }),
      item("above", 0, 0, 4, 1),
      item("below", 0, 3, 4, 1),
    ]

    expect(cells(gravity.settle(items, COLUMNS))).toEqual(cells(items))
    expect(move(items, 1, 0, 1)).toEqual(cells(items))
  })

  it("grows downwards without disturbing what is above", () => {
    const next = gravity.move(
      column,
      {
        index: 1,
        kind: "resize",
        origin: column[1]!,
        target: { x: 0, y: 1, w: 4, h: 3 },
      },
      COLUMNS,
    )!

    expect(cells(next)).toEqual({ a: [0, 0, 4, 2], b: [0, 2, 4, 3] })
  })
})

describe("free", () => {
  const items = [
    item("a", 0, 0, 2, 2),
    item("b", 4, 0, 3, 1),
    item("c", 4, 5, 3, 1),
  ]

  it("moves only what is in the way", () => {
    const next = free.move(
      items,
      {
        index: 0,
        kind: "move",
        origin: items[0]!,
        target: { x: 5, y: 0, w: 2, h: 2 },
      },
      COLUMNS,
    )!

    expect(cells(next)).toEqual({
      a: [5, 0, 2, 2],
      b: [4, 2, 3, 1],
      c: [4, 5, 3, 1],
    })
    expect(next[2]).toBe(items[2])
  })

  it("refuses to land on a locked item", () => {
    const pinned = [items[0]!, { ...items[1]!, locked: true }]

    expect(
      free.move(
        pinned,
        {
          index: 0,
          kind: "place",
          origin: pinned[0]!,
          target: { x: 4, y: 0, w: 2, h: 2 },
        },
        COLUMNS,
      ),
    ).toBeUndefined()
  })
})

describe("flow and dense", () => {
  const sizes = [5, 5, 4, 2, 6]
  const loose = sizes.map((w, index) => item(String(index), 0, index, w, 1))

  it("flow keeps order and leaves gaps; dense fills them", () => {
    expect(cells(flow.settle(loose, COLUMNS))).toEqual({
      0: [0, 0, 5, 1],
      1: [5, 0, 5, 1],
      2: [0, 1, 4, 1],
      3: [4, 1, 2, 1],
      4: [6, 1, 6, 1],
    })
    expect(cells(dense.settle(loose, COLUMNS))["3"]).toEqual([10, 0, 2, 1])
  })

  it("re-inserts a dragged item where it is dropped", () => {
    const list = flow.settle(
      ["a", "b", "c", "d"].map((id, x) => item(id, x * 3, 0, 3, 1)),
      COLUMNS,
    )
    const drop = (index: number, x: number): string =>
      order(
        flow.move(
          list,
          {
            index,
            kind: "move",
            origin: list[index]!,
            target: { ...list[index]!, x },
          },
          COLUMNS,
        )!,
      )

    expect(drop(0, 6)).toBe("bcad")
    expect(drop(3, 0)).toBe("dabc")
  })
})

describe("changing columns", () => {
  const wide = [
    item("a", 0, 0, 6, 2),
    item("b", 6, 0, 6, 2),
    item("c", 0, 2, 12, 1),
  ]

  it("scales proportionally", () => {
    expect(cells(gravity.settle(scaleColumns(wide, 12, 6), 6))).toEqual({
      a: [0, 0, 3, 2],
      b: [3, 0, 3, 2],
      c: [0, 2, 6, 1],
    })
  })

  it("stacks in reading order at one column", () => {
    for (const relayout of [scaleColumns, reflowColumns]) {
      const single = gravity.settle(relayout(wide, 12, 1), 1)

      expect(cells(single)).toEqual({
        a: [0, 0, 1, 2],
        b: [0, 2, 1, 2],
        c: [0, 4, 1, 1],
      })
    }
  })
})

describe("parsing", () => {
  it("keeps items inside the grid and their own limits", () => {
    const [first, second] = parseItems(
      [
        { id: "a", x: 20, y: -3, w: 40, h: 0 },
        { id: "b", x: 0, y: 9, w: 1, h: 9, minW: 3, maxH: 4 },
      ],
      COLUMNS,
    )

    expect(first).toMatchObject({ x: 0, y: 0, w: 12, h: 1 })
    expect(second).toMatchObject({ w: 3, h: 4 })
  })

  it("auto-places items without a position around the others", () => {
    const placed = parseItems(
      [
        { id: "auto", w: 2 },
        { id: "fixed", x: 0, y: 0, w: 11 },
        { id: "tiny" },
      ],
      COLUMNS,
    )

    expect(cells(placed)).toEqual({
      auto: [0, 1, 2, 1],
      fixed: [0, 0, 11, 1],
      tiny: [11, 0, 1, 1],
    })
  })

  it("returns canonical items untouched", () => {
    const input = [item("a", 0, 0, 1, 1)]

    expect(parseItems(input, COLUMNS)[0]).toBe(input[0])
  })

  it.each([
    [[{ id: "a" }, { id: "a" }], /duplicate/],
    [[{ id: "" }], /non-empty/],
    [[{ id: "a", w: Number.NaN }], /finite/],
  ])("rejects malformed input %#", (input, message) => {
    expect(() => parseItems(input, COLUMNS)).toThrow(message)
  })
})
