import assert from "node:assert/strict"

import { afterEach, beforeEach, expect, it, vi } from "vitest"

import {
  connectGrid,
  createOutlets,
  type GridConnection,
} from "../src/adapter.js"
import type { Grid, GridSettings, ItemInput, Items } from "../src/index.js"
import {
  createLayoutStore,
  type LayoutRecord,
  persist,
  type Persistence,
} from "../src/persistence/index.js"
import { randomiser } from "./support.js"

/**
 * Two grids, each held by an owner that follows one rule, and a user who drags,
 * resizes and moves items between them. Every edit leaves a mark in the item's
 * data, so a refused edit that gets saved anyway is a mark no owner ever held.
 */
interface Mark {
  readonly mark: string
}
type Row = ItemInput<Mark>
type Rule = "accept" | "never" | "clamp"

const SEEDS = 150
const STEPS = 30
const RULES: readonly Rule[] = ["accept", "accept", "never", "clamp"]

/** At most a third of the width, so that it stays the same rule at any width. */
const clamp = (item: Row, columns: number): Row =>
  item.w! > Math.max(1, columns / 3)
    ? { ...item, w: Math.max(1, Math.floor(columns / 3)) }
    : item

/** Answers the list it is told like a `useState` setter, by one fixed rule. */
class Owner {
  settings: GridSettings = { columns: 12, rowHeight: 40, animate: false }
  readonly held = new Set<string>()
  readonly connection: GridConnection<Mark>
  /** Told something, and has not rendered since. */
  told = false
  #list: readonly Row[] = []

  constructor(
    readonly rule: Rule,
    list: readonly Row[],
    readonly persistence: Persistence<Mark> | undefined,
  ) {
    this.list = list
    this.connection = connectGrid<Mark>(document.createElement("div"), {
      settings: this.settings,
      items: list,
      persistence,
      outlets: createOutlets<Mark>(),
      emit: (next) => {
        this.told = true
        this.#answer(next)
      },
    })
  }

  get grid(): Grid<Mark> {
    return this.connection.grid
  }

  get list(): readonly Row[] {
    return this.#list
  }

  set list(list: readonly Row[]) {
    this.#list = list

    for (const { data } of list) if (data) this.held.add(data.mark)
  }

  #answer(next: Items<Mark>): void {
    if (this.rule !== "never") {
      const { columns = 12 } = this.settings

      this.list =
        this.rule === "clamp" ? next.map((item) => clamp(item, columns)) : next
    }
  }

  render(): void {
    this.told = false
    this.connection.update({
      settings: this.settings,
      items: this.list,
      persistence: this.persistence,
    })
  }
}

class World {
  readonly owners: [Owner, Owner]
  readonly saved: LayoutRecord<Mark>[] = []
  /** Ids that should exist somewhere: nothing may be lost or duplicated. */
  readonly expected = new Set<string>()
  readonly #random: (below: number) => number
  #count = 0

  constructor(seed: number) {
    const random = (this.#random = randomiser(seed * 7919))
    const store = createLayoutStore<Mark>({
      data: (value) => value as Mark,
      remote: {
        load: async () => undefined,
        save: async (_key, record) =>
          void this.saved.push(structuredClone(record) as LayoutRecord<Mark>),
      },
    })
    const make = (name: string): Owner => {
      const rows = Array.from({ length: 1 + random(3) }, (_, slot) => ({
        id: `${name}${slot}`,
        x: slot * 4,
        y: 0,
        w: 2 + random(3),
        h: 1,
        data: this.#mark(),
      }))
      const persistence =
        random(3) === 0
          ? undefined
          : persist<Mark>({ store, key: name, drafts: false })

      rows.forEach(({ id }) => this.expected.add(id))

      return new Owner(RULES[random(RULES.length)]!, rows, persistence)
    }

    this.owners = [make("a"), make("b")]
  }

  /** Owners render before the user does anything else, in either order. */
  async settle(): Promise<void> {
    for (let round = 0; round < 6; round++) {
      const owners = this.#random(2) ? this.owners : this.owners.toReversed()

      owners.filter(({ told }) => told).forEach((owner) => owner.render())
      await Promise.resolve()
    }

    assert.ok(!this.owners.some(({ told }) => told), "answers never settle")
    await vi.advanceTimersByTimeAsync(2000)
  }

  async step(): Promise<void> {
    const random = this.#random
    const index = random(2)
    const owner = this.owners[index]!
    const { grid } = owner
    const other = this.owners[1 - index]!.grid
    const id = grid.items[random(Math.max(1, grid.items.length))]?.id ?? "none"
    const drag = (): void =>
      this.#gesture(grid, "drag", id, { x: random(10), y: random(6) })
    const moves = [
      drag,
      drag,
      () =>
        this.#gesture(grid, "resize", id, {
          w: 1 + random(8),
          h: 1 + random(4),
        }),
      () => this.#transfer(grid, other, id),
      () => this.#transfer(grid, other, id),
      () => grid.update(id, { data: this.#mark() }),
      // Items the app adds are left for the grid to place.
      () =>
        this.#edit(owner, [
          ...owner.list,
          { id: `n${this.#count++}`, w: 2, h: 1, data: this.#mark() },
        ]),
      () =>
        this.#edit(owner, owner.list.toSpliced(random(owner.list.length), 1)),
      // An owner that never answers keeps describing the old width: its choice.
      () =>
        this.#edit(
          owner,
          owner.list,
          owner.rule === "never"
            ? owner.settings
            : { ...owner.settings, columns: [4, 6, 12][random(3)]! },
        ),
      // What `responsive()` does: the grid changes its own width.
      () => grid.configure({ columns: [1, 6, 12][random(3)]! }),
    ]

    moves[random(moves.length)]!()
    await this.settle()
  }

  #gesture(grid: Grid<Mark>, kind: "drag" | "resize", id: string, to: object) {
    const session = grid.begin(kind, id)

    session?.preview(to)

    if (this.#random(4) === 0) session?.cancel()
    else session?.commit()
  }

  #transfer(from: Grid<Mark>, to: Grid<Mark>, id: string): void {
    const leaving = from.begin("drag", id)
    const arriving = leaving && to.begin("drag", leaving.item)

    arriving?.preview({ x: this.#random(8), y: this.#random(8) })

    if (!arriving?.commit(leaving)) {
      arriving?.cancel()
      leaving?.cancel()
    }
  }

  #mark(): Mark {
    return { mark: `m${this.#count++}` }
  }

  /** The app changes its own list or settings, and renders. */
  #edit(owner: Owner, list: readonly Row[], settings = owner.settings): void {
    for (const { id } of owner.list) this.expected.delete(id)

    for (const { id } of list) this.expected.add(id)
    owner.list = list
    owner.settings = settings
    owner.render()
  }

  check(): void {
    for (const owner of this.owners) {
      const got = owner.grid.itemsFor(owner.settings.columns!)

      assert.deepEqual(
        got.map(({ id }) => id),
        owner.list.map(({ id }) => id),
      )

      // An owner that refuses keeps the layout it had, whatever the grid made of it.
      if (owner.rule === "accept" || owner.rule === "clamp") {
        assert.deepEqual(
          got.map(({ x, y, w, h }) => [x, y, w, h]),
          owner.list.map(({ x, y, w, h }) => [x, y, w, h]),
        )
      }
    }

    const present = this.owners.flatMap(({ list }) => list.map(({ id }) => id))
    const held = new Set(this.owners.flatMap((owner) => [...owner.held]))

    assert.deepEqual(present.toSorted(), [...this.expected].toSorted())

    for (const { snapshot } of this.saved) {
      for (const { data } of snapshot.items) {
        assert.ok(
          held.has(data!.mark),
          `saved ${data!.mark}, which no owner took`,
        )
      }
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

/** Plays one seed; returns what went wrong, with enough to replay it. */
async function play(seed: number): Promise<string | undefined> {
  const world = new World(seed)

  try {
    // Stored layouts are on screen before anyone edits.
    await world.settle()

    for (let step = 0; step < STEPS; step++) {
      await world.step()
      world.check()
    }
  } catch (error) {
    return `seed ${seed}: ${String(error)}`
  } finally {
    world.owners.forEach(({ connection }) => connection.destroy())
  }

  return undefined
}

it("keeps owners and grids in step, and saves only what owners accepted", async () => {
  const failures: string[] = []

  for (let seed = 0; seed < SEEDS && failures.length < 5; seed++) {
    const failure = await play(seed)

    if (failure) failures.push(failure)
  }

  expect(failures).toEqual([])
}, 30_000)
