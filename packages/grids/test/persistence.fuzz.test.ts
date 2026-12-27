import assert from "node:assert/strict"

import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { createGrid, type Grid } from "../src/index.js"
import {
  createLayoutStore,
  type DraftStorage,
  LayoutError,
  type LayoutRecord,
  type LayoutRemote,
  persist,
  type Persistence,
} from "../src/persistence/index.js"
import { randomiser } from "./support.js"

/**
 * Every edit leaves a mark in the item's data, so losing work means losing a mark.
 * Two devices, a server that checks revisions, and every way a network or a page
 * can fail us.
 */
type Marks = readonly string[]

const SEEDS = 400
const STEPS = 40
const marksIn = (record: LayoutRecord | undefined): Marks =>
  (record?.snapshot.items[0]?.data ?? []) as Marks
const missing = (from: Marks, all: Marks): Marks =>
  from.filter((mark) => !all.includes(mark))

class Server {
  stored: { record: LayoutRecord; revision: string } | undefined
  /** Marks that someone decided to give up. */
  readonly dropped = new Set<string>()
  /** A save silently removed someone's work. */
  violated = false
  #revision = 0

  save(record: LayoutRecord, expected: string | null | undefined): string {
    const current = this.stored?.revision ?? null

    if (expected !== undefined && expected !== current) {
      throw new LayoutError("conflict", "changed")
    }

    const lost = missing(marksIn(this.stored?.record), marksIn(record))

    if (expected === undefined) lost.forEach((mark) => this.dropped.add(mark))

    // Not thrown here: that would pass for a network that failed.
    if (missing(lost, [...this.dropped]).length > 0) this.violated = true
    const revision = String(++this.#revision)

    this.stored = { record: structuredClone(record), revision }

    return revision
  }
}

/** One browser on one machine: its storage outlives its pages. */
class Device {
  readonly #server: Server
  readonly #random: (below: number) => number
  readonly #used: (Grid<Marks> | undefined)[] = []
  readonly #entries = new Map<string, string>()
  offline = false
  /** The next save arrives, but its answer does not. */
  loseAnswer = false
  /** Ends the current page: nothing it started gets through any more. */
  #page = { alive: true }
  grid!: Grid<Marks>
  layout!: Persistence<Marks>

  constructor(server: Server, random: (below: number) => number) {
    this.#server = server
    this.#random = random
    this.visit()
  }

  /** The network as one page sees it, for as long as that page lives. */
  #remote(page: { readonly alive: boolean }): LayoutRemote {
    const travel = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, this.#random(400)))

      if (!page.alive) await new Promise(() => {})

      if (this.offline) throw new LayoutError("unavailable", "offline")
    }

    return {
      load: async () => {
        await travel()
        const { stored } = this.#server

        await travel()

        return stored
      },
      save: async (_key, record, { revision }) => {
        await travel()
        const answer = { revision: this.#server.save(record, revision) }

        if (this.loseAnswer) {
          this.loseAnswer = false

          throw new LayoutError("unavailable", "connection reset")
        }

        await travel()

        return answer
      },
    }
  }

  /** The storage as one page sees it, for as long as that page lives. */
  #storage(page: { readonly alive: boolean }): DraftStorage {
    const entries = this.#entries

    return {
      getItem: (name) => entries.get(name) ?? null,
      setItem: (name, text) => void (page.alive && entries.set(name, text)),
      removeItem: (name) => void (page.alive && entries.delete(name)),
    }
  }

  /** Open the page afresh. */
  visit(): void {
    this.#page.alive = false
    this.#page = { alive: true }
    this.layout = persist<Marks>({
      store: createLayoutStore<Marks>({
        remote: this.#remote(this.#page),
        data: (value) => value as Marks,
      }),
      key: "home",
      drafts: this.#storage(this.#page),
    })
    this.mount()
  }

  mount(): void {
    this.#used.push(this.grid)
    this.grid = createGrid<Marks>(document.createElement("div"), {
      rowHeight: 10,
      animate: false,
      items: [{ id: "a", data: [] }],
      plugins: [this.layout],
    })
  }

  /** Pages that crashed were never cleaned up; now is the time. */
  dispose(): void {
    this.#page.alive = false

    for (const grid of [...this.#used, this.grid]) grid?.destroy()
  }

  get marks(): Marks {
    return this.grid.get("a")?.data ?? []
  }

  edit(mark: string): boolean {
    // Whatever is done before the layout is there is replaced by it.
    if (this.layout.state.status === "loading") return false

    return this.grid.update("a", { data: [...this.marks, mark] })
  }

  /** Give up everything the server has that we do not, now or by the retry. */
  async overwrite(): Promise<void> {
    const { stored } = this.#server

    missing(marksIn(stored?.record), this.marks).forEach((mark) =>
      this.#server.dropped.add(mark),
    )
    await advance(this.layout.overwrite())
  }

  /** Give up everything of ours that the server does not have. */
  async drop(ours: Marks): Promise<void> {
    const { status } = await advance(this.layout.reload())

    if (status === "saved") {
      missing(ours, this.marks).forEach((mark) =>
        this.#server.dropped.add(mark),
      )
    }
  }
}

async function advance<R>(work: Promise<R>): Promise<R> {
  const pending = Symbol("pending")

  for (let i = 0; i < 400; i++) {
    const outcome = await Promise.race([
      work,
      vi.advanceTimersByTimeAsync(100).then(() => pending),
    ])

    if (outcome !== pending) break
  }

  return work
}

async function play(seed: number): Promise<string | undefined> {
  const random = randomiser(seed * 104_729)
  const server = new Server()
  const devices = [new Device(server, random), new Device(server, random)]
  const made = new Set<string>()
  const log: string[] = []

  try {
    for (let step = 0; step < STEPS; step++) {
      const index = random(2)
      const device = devices[index]!
      const edit = (): void => {
        if (device.edit(`${index}.${step}`)) made.add(`${index}.${step}`)
      }

      const moves = [
        edit,
        edit,
        edit,
        () => vi.advanceTimersByTimeAsync(random(300)),
        () => vi.advanceTimersByTimeAsync(random(3000)),
        () => vi.advanceTimersByTimeAsync(random(3000)),
        () => void (device.offline = random(2) === 0),
        () => void (device.loseAnswer = true),
        () => device.visit(),
        () => {
          device.grid.destroy()
          device.mount()
        },
        () => window.dispatchEvent(new Event("pagehide")),
        () => advance(device.layout.flush()),
        () => void device.layout.flush(),
        () =>
          random(3)
            ? undefined
            : device.drop(
                [...made].filter((mark) => mark.startsWith(`${index}.`)),
              ),
        () => (random(3) ? undefined : device.overwrite()),
      ]
      const move = random(moves.length)

      log.push(`${index}:${move}`)
      await moves[move]!()
      assert.ok(!server.violated, "a save silently removed someone's work")
    }

    // Everyone back online, one after the other.
    for (const device of devices) {
      device.offline = false
      window.dispatchEvent(new Event("online"))
      await vi.advanceTimersByTimeAsync(150_000)
      assert.ok(!server.violated, "a save silently removed someone's work")
      const { status, unsaved, error } = device.layout.state

      assert.ok(
        ["saved", "conflict"].includes(status),
        `ended as ${status}: ${String(error)}`,
      )
      assert.equal(unsaved, status === "conflict")

      if (status === "saved") {
        const other = devices[1 - devices.indexOf(device)]!
        const last = marksIn(server.stored?.record)
        const behind = missing(last, device.marks)

        // Only what the other device did since may be unknown here.
        assert.deepEqual(
          missing(device.marks, [...last, ...server.dropped]),
          [],
        )
        assert.deepEqual(
          missing(
            behind,
            [...made].filter((mark) =>
              mark.startsWith(`${devices.indexOf(other)}.`),
            ),
          ),
          [],
        )
      }
    }

    const kept = [
      ...marksIn(server.stored?.record),
      ...devices.flatMap((device) => device.marks),
      ...server.dropped,
    ]

    assert.deepEqual(missing([...made], kept), [], "work was lost")
  } catch (error) {
    return `seed ${seed}: ${log.join(" ")}: ${String(error)}`
  } finally {
    for (const device of devices) device.dispose()
  }

  return undefined
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

it("never loses or silently overwrites work", async () => {
  const failures: string[] = []

  for (let seed = 0; seed < SEEDS && failures.length < 5; seed++) {
    const failure = await play(seed)

    if (failure) failures.push(failure)
  }

  expect(failures).toEqual([])
}, 60_000)
