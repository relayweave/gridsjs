import assert from "node:assert/strict"

import { expect, it } from "vitest"

import {
  createGrid,
  free,
  gravity,
  type Grid,
  type Packer,
  type Session,
} from "../src/index.js"
import { dense, flow } from "../src/layout/index.js"
import { collisions, randomiser } from "./support.js"

const PACKERS = { gravity, free, flow, dense }
const SEEDS = 250
const STEPS = 45

/** Two grids and at most one gesture, driven by a random sequence of calls. */
class World {
  readonly grids: [Grid, Grid]
  /** Ids that should exist somewhere: nothing may be lost or duplicated. */
  readonly expected = new Set<string>()
  readonly log: string[] = []
  readonly #random: (below: number) => number
  #held: { grid: Grid; session: Session; id: string | undefined } | undefined
  #count = 0

  constructor(seed: number, packing: Packer) {
    this.#random = randomiser(seed * 7919)
    const make = (): Grid =>
      createGrid(document.createElement("div"), {
        packing,
        animate: false,
        rowHeight: 10,
        ...(this.#random(4) === 0 ? { maxRows: 14 } : {}),
      })

    this.grids = [make(), make()]
  }

  step(): void {
    const random = this.#random
    const grid = this.grids[random(2)]!
    const id = grid.items[random(Math.max(1, grid.items.length))]?.id ?? "none"
    const moves = [
      () => this.#add(grid),
      () => this.#add(grid),
      () => grid.update(id, { x: random(12), y: random(14) }),
      () => grid.update(id, { w: 1 + random(9), h: 1 + random(5) }),
      () => grid.update(id, { locked: random(3) === 0 }),
      () => this.#remove(grid, id),
      () => grid.configure({ columns: [1, 2, 3, 6, 12][random(5)]! }),
      () => this.#reload(grid),
      () => grid.arrange(Object.values(PACKERS)[random(4)]!),
      () => this.#fail(grid, id),
      () => this.#lift(grid, id),
      () => this.#drag(),
      () => this.#drag(),
      () => this.#held?.session.withdraw(random(2) === 0),
      () => this.#drop(),
      () => this.#transfer(),
    ]
    const index = random(moves.length)

    this.log.push(`${index} on ${this.grids.indexOf(grid)}/${id}`)
    moves[index]!()
  }

  check(): void {
    for (const grid of this.grids) {
      for (const items of [grid.items, grid.view]) {
        assert.deepEqual(collisions(items), [])
        assert.ok(items.every((item) => inBounds(item, grid.columns)))
      }
    }

    const present = this.grids.flatMap(({ items }) => items.map(({ id }) => id))

    assert.deepEqual(present.toSorted(), [...this.expected].toSorted())

    if (!this.#held) this.grids.forEach(checkScreen)
  }

  #add(grid: Grid): void {
    const random = this.#random
    const item = grid.add({
      id: `i${this.#count++}`,
      w: 1 + random(6),
      h: 1 + random(4),
      ...(random(2) ? { x: random(14) - 1, y: random(12) } : {}),
      ...(random(6) ? {} : { locked: true }),
      ...(random(6) ? {} : { minW: 1 + random(5) }),
    })

    if (item) this.expected.add(item.id)
  }

  #remove(grid: Grid, id: string): void {
    if (grid.remove(id)) this.expected.delete(id)
  }

  #reload(grid: Grid): void {
    const saved = JSON.stringify(grid.save())

    grid.load(JSON.parse(saved))
    assert.equal(JSON.stringify(grid.save()), saved)
  }

  #fail(grid: Grid, id: string): void {
    const before = grid.save()

    assert.throws(() =>
      grid.batch(() => {
        grid.add({ w: 3 })
        grid.remove(id)
        grid.configure({ columns: 5 })

        throw new Error("undo")
      }),
    )
    assert.deepEqual(grid.save(), before)
  }

  #lift(grid: Grid, id: string): void {
    if (this.#held?.session.signal.aborted === false) return
    const kind = (["drag", "resize", "keyboard"] as const)[this.#random(3)]!
    const session = grid.begin(kind, id)

    this.#held = session && { grid, session, id }
  }

  #target(): { x: number; y: number; w?: number } {
    const random = this.#random

    return {
      x: random(14) - 1,
      y: random(16),
      ...(random(3) ? {} : { w: 1 + random(6) }),
    }
  }

  #drag(): void {
    this.#held?.session.preview(this.#target())
  }

  #drop(): void {
    const held = this.#held

    this.#held = undefined

    if (!held || held.session.signal.aborted) return
    const { grid, session, id } = held

    if (this.#random(3) === 0) {
      const before = grid.items

      session.cancel()
      assert.equal(grid.items, before)
    } else if (!session.commit()) this.expected.delete(id!)
  }

  #transfer(): void {
    const held = this.#held

    if (!held || held.session.signal.aborted) return
    const other = this.grids.find((grid) => grid !== held.grid)!
    const arriving = other.begin("drag", held.session.item)!

    arriving.preview(this.#target())
    const target = other.items[0]
    const merging = target && this.#random(3) === 0
    const landed = merging
      ? arriving.merge(target.id, { id: target.id }, held.session)
      : arriving.commit(held.session)

    if (!landed) held.session.cancel()
    else if (merging) this.expected.delete(held.id!)
    this.#held = undefined
  }
}

const inBounds = (
  { x, y, w, h }: { x: number; y: number; w: number; h: number },
  columns: number,
): boolean =>
  [x, y, w, h].every(Number.isInteger) &&
  x >= 0 &&
  y >= 0 &&
  w > 0 &&
  h > 0 &&
  x + w <= columns

function checkScreen(grid: Grid): void {
  const elements = grid.element.querySelectorAll(":scope > .rg-item")

  assert.equal(elements.length, grid.items.length)

  for (const { id, x, y, w, h } of grid.items) {
    const { style } = grid.elementOf(id)!

    assert.deepEqual(
      ["x", "y", "w", "h"].map((name) =>
        style.getPropertyValue(`--rg-${name}`),
      ),
      [x, y, w, h].map(String),
    )
  }
}

/** Plays one seed; returns what went wrong, with enough to replay it. */
function play(seed: number, packing: Packer): string | undefined {
  const world = new World(seed, packing)

  try {
    for (let step = 0; step < STEPS; step++) {
      world.step()
      world.check()
    }
  } catch (error) {
    return `seed ${seed}: ${world.log.slice(-6).join(", ")}: ${String(error)}`
  }

  for (const grid of world.grids) grid.destroy()

  return undefined
}

it.each(Object.entries(PACKERS))(
  "survives any sequence of calls with %s",
  (_name, packing) => {
    const failures = Array.from({ length: SEEDS }, (_, seed) =>
      play(seed, packing),
    ).filter((failure) => failure !== undefined)

    expect(failures).toEqual([])
  },
  30_000,
)
