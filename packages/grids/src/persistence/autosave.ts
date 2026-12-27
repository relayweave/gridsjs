import { attempt } from "../core/guard.js"
import type { Grid } from "../core/types.js"
import { GridError } from "../layout/parse.js"
import { Desk } from "./desk.js"
import { type Bases, type Draft, DraftBox } from "./draft.js"
import type {
  Persistence,
  PersistenceState,
  PersistOptions,
} from "./persist.js"
import { Observable } from "./observable.js"
import { Patience } from "./patience.js"
import { LayoutError, type LayoutRecord, type StoredLayout } from "./store.js"

/** The remote as we last saw it. */
interface Seen {
  /** `null` when nothing is stored. */
  readonly digest: string | null
  readonly revision: string | undefined
}

/**
 * - `open`: for a grid that does not show its layout yet.
 * - `discard`: replace whatever is on screen.
 * - `check`: find out what the remote has, keeping local work.
 */
type Reading = "open" | "discard" | "check"

/**
 * - `soon`: like any other.
 * - `leaving`: with a request that outlives the page.
 * - `forced`: whatever the remote has. Someone decided that for this one save;
 *   it says nothing about later ones.
 */
type Saving = "soon" | "leaving" | "forced"

type Activity = Reading | "save"

/** How often `flush` follows a layout that keeps changing under its hands. */
const FLUSH_ROUNDS = 5
const FAREWELLS = 3

const asLayoutError = (error: unknown): LayoutError =>
  error instanceof LayoutError
    ? error
    : new LayoutError("unavailable", String(error), error)

/** May this work replace what the remote has, without losing anyone's changes? */
const buildsOn = (bases: Bases, digest: string | null): boolean =>
  bases.includes(digest) || (digest === null && bases.length === 0)

/**
 * Keeps local work and a remote in step.
 *
 * What is true (the remote as last seen, what local work builds on, whether there
 * is any) is kept apart from what is wanted (a read, a save). Every event only
 * changes those, and {@link #next} alone decides on the one request that may be
 * under way. The status people see is derived, never set.
 */
export class Autosave<T, M> implements Persistence<T, M> {
  readonly name = "persistence"
  readonly inherit = false
  readonly key: string
  readonly #options: PersistOptions<T, M>
  readonly #drafts: DraftBox<T, M>
  readonly #patience: Patience
  readonly #state: Observable<PersistenceState<M>>
  #desk: Desk<T> | undefined
  #meta: M | undefined

  // What is true
  /** `undefined` until read: what we cannot see we must not overwrite. */
  #seen: Seen | undefined
  /** The remote has named a revision before, so it can tell us of conflicts. */
  #revises = false
  /** Our last save was not given one: look again before the next. */
  #outdated = false
  #bases: Bases = []
  /** Counts changes people made; compare to see if there were any since. */
  #edits = 0
  #dirty = false
  /** Metadata set before there was a layout to put it next to. */
  #metaWaits = false
  /** What was on screen when it last matched the remote. */
  #clean: LayoutRecord<T, M> | undefined
  /** Unsaved work of a grid that is gone. */
  #left: LayoutRecord<T, M> | undefined
  #trouble: LayoutError | undefined
  #draftQueued = false

  // What is wanted
  #reading: Reading | undefined
  #saving: Saving | undefined
  /** Saves still to be tried for a grid that is gone. */
  #farewells = 0

  // What is happening
  #activity: Activity | undefined
  #running: Promise<void> | undefined

  constructor(options: PersistOptions<T, M>) {
    if (options.key === "") throw new GridError("a layout needs a key")
    const { store, key, drafts, debounce = 1000, maxWait = 10_000 } = options

    this.key = key
    this.#options = options
    this.#meta = options.meta
    this.#drafts = new DraftBox(store, key, drafts, (error) =>
      this.#report(error),
    )
    this.#patience = new Patience(debounce, maxWait, () => this.#resume())
    this.#state = new Observable(this.#describe())
  }

  get state(): PersistenceState<M> {
    return this.#state.value
  }

  subscribe(listener: () => void): () => void {
    return this.#state.subscribe(listener)
  }

  setup(grid: Grid<T>): () => void {
    return this.connect(grid)
  }

  connect(grid: Grid<T>): () => void {
    if (this.#desk) {
      throw new GridError(`"${this.key}" is already attached to another grid`)
    }

    const desk = new Desk<T>(grid, {
      changed: () => this.#changed(),
      reverted: () => {
        if (!this.#dirty) this.#clean = this.#record()
      },
      leaving: () => this.#leaving(),
      online: () => this.#resume(),
    })

    this.#desk = desk
    this.#patience.cancel()

    // What the grid before this one had seen, this one has not.
    if (!this.#left) this.#bases = []
    this.#seen = this.#left && this.#seen
    this.#clean = undefined
    this.#outdated = false
    this.#reading = "open"
    desk.hold(true)
    this.#next()

    return () => this.#disconnect(desk)
  }

  readonly setMeta = (meta: M): void => {
    this.#meta = meta

    if (this.#desk?.live) this.#changed()
    else {
      this.#metaWaits = true
      this.#publish()
    }
  }

  async flush(): Promise<PersistenceState<M>> {
    await this.#idle()

    for (let round = 0; round < FLUSH_ROUNDS && this.#sendable; round++) {
      this.#saving ??= "soon"
      this.#next()
      await this.#idle()

      // Only what changed during the request is worth another one.
      if (this.#trouble) break
    }

    return this.state
  }

  async reload(): Promise<PersistenceState<M>> {
    if (this.#desk) {
      this.#reading = "discard"
      this.#saving = undefined
      this.#metaWaits = false
      this.#patience.cancel()
      this.#next()
      await this.#idle()
    }

    return this.state
  }

  async overwrite(): Promise<PersistenceState<M>> {
    // Until a layout is on screen there is nothing anyone could mean by this.
    if (this.#desk ? this.#desk.live : this.#left) {
      this.#dirty = true
      this.#reading = undefined
      this.#saving = "forced"
      this.#next()
      await this.#idle()
    }

    return this.state
  }

  // Deciding

  /** Saving would replace something this work does not build on. */
  get #blocked(): boolean {
    return this.#seen !== undefined && !buildsOn(this.#bases, this.#seen.digest)
  }

  get #sendable(): boolean {
    return this.#dirty && !this.#blocked && this.#record() !== undefined
  }

  /** Start whatever has to happen now, unless something is under way. */
  #next(): void {
    if (this.#activity) {
      this.#publish()

      return
    }

    // What is about to be thrown away is not worth saving first.
    const saving = this.#reading === "discard" ? undefined : this.#saving
    const forced = saving === "forced" && this.#record() !== undefined

    this.#saving = undefined

    if (saving && (forced || this.#sendable)) {
      if (this.#seen || forced) {
        this.#start("save", () => this.#save(saving))

        return
      }

      // We do not know what is there: find out first.
      this.#reading ??= "check"
    }

    const reading = this.#reading

    this.#reading = undefined

    if (reading) this.#start(reading, () => this.#read(reading))
    else this.#publish()
  }

  #start(activity: Activity, run: () => Promise<void>): void {
    this.#activity = activity
    this.#patience.cancel()
    this.#publish()
    this.#running = run().then(() => {
      this.#activity = undefined
      this.#next()
    })
  }

  async #idle(): Promise<void> {
    while (this.#activity) await this.#running
  }

  /** The wait is over, or we are back online: pick up where we left off. */
  #resume(): void {
    if (this.#sendable) this.#saving ??= "soon"
    else if (this.#patience.failing) this.#reading ??= "check"
    this.#next()
  }

  #changed(): void {
    this.#edits++
    this.#dirty = true
    this.#queueDraft()

    // A retry has its own, longer, pace; and a conflict waits for a decision.
    const known = this.#seen !== undefined || this.#outdated

    if (known && !this.#blocked && !this.#patience.failing) {
      this.#patience.wait()
    }

    this.#publish()
  }

  #leaving(): void {
    this.#saving ??= "leaving"
    this.#next()
  }

  #disconnect(desk: Desk<T>): void {
    if (this.#desk !== desk) return

    if (desk.live) {
      this.#left = this.#dirty ? this.#record() : undefined
      this.#writeDraft()
      this.#farewells = FAREWELLS
    }

    this.#desk = undefined
    this.#reading = undefined
    desk.leave()
    this.#patience.cancel()

    if (this.#left) this.#saving ??= "leaving"
    this.#next()
  }

  // Reading

  async #read(reading: Reading): Promise<void> {
    const desk = this.#desk

    // Deferred, so that a grid is complete before anything is put into it.
    await undefined

    if (reading !== "check" && this.#desk !== desk) return

    if (reading === "discard") {
      desk?.hold(true)
      this.#drafts.claim()
    }

    try {
      const stored = await this.#options.store.load(this.key, {
        signal: reading === "check" ? undefined : desk?.signal,
      })

      // For a grid that has left, or that wants more than this by now.
      if (this.#desk !== desk || this.#reading) return
      this.#reconcile(stored, reading)
    } catch (error) {
      if (this.#desk !== desk) return
      this.#unreadable(error)
    } finally {
      if (this.#desk === desk) desk?.hold(false)
    }
  }

  /** Offline, or broken: still show the work that was not saved. */
  #unreadable(error: unknown): void {
    const desk = this.#desk

    if (desk && !desk.live) {
      const draft = this.#drafts.read()

      // It shows its own layout, so nothing we knew before applies to it.
      this.#seen = undefined
      this.#bases = []

      if (draft) this.#showDraft(draft)
      else desk.showInitial(this.#options.initial)
    } else if (asLayoutError(error).kind !== "unavailable") {
      // Something else is there now, which we cannot make sense of.
      this.#seen = undefined
    }

    this.#failed(error)
  }

  #reconcile(stored: StoredLayout<T, M> | undefined, reading: Reading): void {
    const { onConflict = "ask" } = this.#options
    const digest = stored?.digest ?? null
    const local = reading === "discard" ? undefined : this.#localWork()

    // What was on screen back then matched a version that is no more.
    if (this.#seen?.digest !== digest) this.#clean = undefined
    this.#saw({ digest, revision: stored?.revision })
    this.#trouble = undefined
    this.#patience.succeed()

    if (!local || local.digest === digest) {
      this.#adopt(stored, {
        shown: local !== undefined && this.#desk?.live === true,
      })

      return
    }

    const safe = buildsOn(local.bases, digest) || onConflict === "local"

    if (!safe && onConflict === "remote") {
      this.#adopt(stored, { shown: false })

      return
    }

    if (this.#desk && !this.#desk.live) this.#showDraft(local)
    this.#dirty = true

    if (safe) {
      this.#bases = [digest]
      this.#writeDraft()

      if (this.#desk) this.#patience.wait()
      else if (this.#farewells-- > 0) this.#saving = "leaving"
    } else {
      this.#failed(
        new LayoutError(
          "conflict",
          `"${this.key}" changed both here and remotely`,
        ),
      )
    }
  }

  /** Work the remote does not have, on screen or from an earlier visit. */
  #localWork(): Draft<T, M> | undefined {
    if (!this.#desk?.live && !this.#left) return this.#drafts.read()

    return this.#dirty
      ? { ...this.#options.store.prepare(this.#record()!), bases: this.#bases }
      : undefined
  }

  /** Take the remote's version as the truth, showing it unless we already do. */
  #adopt(
    stored: StoredLayout<T, M> | undefined,
    { shown }: { readonly shown: boolean },
  ): void {
    const desk = this.#desk
    const metaIsNewer = this.#metaWaits && desk !== undefined

    if (!shown) {
      if (stored) desk?.show(stored.record.snapshot)
      else desk?.showInitial(this.#options.initial)

      if (!metaIsNewer) {
        this.#meta = stored ? stored.record.meta : this.#options.meta
      }
    }

    this.#bases = [stored?.digest ?? null]
    this.#settled(this.#record())

    // Set while the layout was still on its way.
    if (metaIsNewer) {
      this.#metaWaits = false
      this.#clean = undefined
      this.#changed()
    }
  }

  #showDraft({ record, bases }: Draft<T, M>): void {
    this.#desk?.show(record.snapshot)

    if (!this.#metaWaits) this.#meta = record.meta
    this.#metaWaits = false
    this.#left = undefined
    this.#clean = undefined
    this.#bases = bases
    this.#dirty = true
  }

  // Saving

  async #save(saving: Saving): Promise<void> {
    const { store } = this.#options
    const record = this.#record()!
    const edits = this.#edits
    const seen = this.#seen
    const before = this.#bases
    const forced = saving === "forced"

    this.#trouble = undefined

    try {
      const { digest } = store.prepare(record)

      if (!forced && this.#unchanged(digest)) {
        this.#settled(record)

        return
      }

      // It may arrive even if we never hear back, so remember it beforehand.
      // Forced, it may also replace the version we know of, if we have to retry.
      const replaced = forced && seen ? [seen.digest] : []

      this.#bases = [...new Set([...before, ...replaced, digest])]
      this.#writeDraft()
      const { revision } = await store.save(this.key, record, {
        keepalive: saving === "leaving",
        revision: forced ? undefined : expected(seen),
      })

      this.#saved(record, { digest, revision }, edits)
    } catch (error) {
      await this.#saveFailed(asLayoutError(error), before, forced)
    }
  }

  #saved(record: LayoutRecord<T, M>, seen: Seen, edits: number): void {
    this.#patience.succeed()
    this.#bases = [seen.digest]

    // It gives revisions, just not for this save: look before the next one.
    this.#outdated = this.#revises && seen.revision === undefined
    this.#saw(this.#outdated ? undefined : seen)

    if (this.#edits === edits) this.#settled(record)
    else {
      this.#clean = record
      this.#writeDraft()

      if (this.#desk) this.#patience.wait()
      // Work that was left behind has no later occasion.
      else this.#saving ??= "leaving"
    }
  }

  async #saveFailed(
    error: LayoutError,
    before: Bases,
    forced: boolean,
  ): Promise<void> {
    if (error.kind === "conflict") {
      if (forced) this.#bases = before

      // Perhaps with our own save, whose answer got lost. Reading tells.
      await this.#resolve(error)

      return
    }

    // Without an answer it may still have arrived.
    if (error.kind !== "unavailable") this.#bases = before
    this.#writeDraft()
    this.#failed(error)
  }

  async #resolve(conflict: LayoutError): Promise<void> {
    const known = this.#seen

    try {
      const stored = await this.#options.store.load(this.key)

      const same =
        (stored?.digest ?? null) === known?.digest &&
        stored?.revision === known?.revision

      if (same) {
        // Nothing has changed there, yet it refuses: insisting is futile.
        this.#failed(new LayoutError("refused", conflict.message, conflict))
      } else if (this.#reading === "open" || this.#reading === "discard") {
        // The next read is about to sort this out by itself.
        this.#seen = undefined
      } else this.#reconcile(stored, "check")
    } catch (error) {
      if (asLayoutError(error).kind !== "unavailable") this.#seen = undefined
      this.#failed(error)
    }
  }

  /** Same content as the remote, and nothing on its way there that could differ. */
  #unchanged(digest: string): boolean {
    if (this.#bases.length !== 1 || !this.#seen) return false
    const [base] = this.#bases

    if (base !== this.#seen.digest) return false

    // Loading may repair a layout. That alone is not worth a save.
    return digest === base || digest === this.#cleanDigest()
  }

  #cleanDigest(): string | undefined {
    try {
      return this.#clean && this.#options.store.prepare(this.#clean).digest
    } catch {
      // It never was fit to be stored, so it says nothing about what is now.
      return undefined
    }
  }

  #settled(record: LayoutRecord<T, M> | undefined): void {
    this.#dirty = false
    this.#left = undefined
    this.#clean = record
    this.#drafts.clear()
  }

  // Drafts

  /** Writes to storage are synchronous, so a burst in one task shares one. */
  #queueDraft(): void {
    if (this.#draftQueued) return
    this.#draftQueued = true
    queueMicrotask(() => {
      if (this.#draftQueued) this.#writeDraft()
    })
  }

  #writeDraft(): void {
    this.#draftQueued = false
    const record = this.#record()

    if (this.#dirty && record) this.#drafts.write(record, this.#bases)
  }

  // Describing

  #saw(seen: Seen | undefined): void {
    this.#seen = seen
    this.#revises ||= seen?.revision !== undefined
  }

  #record(): LayoutRecord<T, M> | undefined {
    if (!this.#desk?.live) return this.#left
    const { snapshot } = this.#desk

    return this.#meta === undefined
      ? { snapshot }
      : { snapshot, meta: this.#meta }
  }

  #failed(error: unknown): void {
    const trouble = asLayoutError(error)

    this.#trouble = trouble
    this.#report(trouble)

    if (trouble.kind !== "unavailable") this.#patience.succeed()
    else if (this.#desk) this.#patience.fail()
  }

  #report(error: unknown): void {
    attempt(() => this.#options.onError?.(error), undefined)
  }

  #describe(): PersistenceState<M> {
    const about = { meta: this.#meta, unsaved: this.#dirty }
    const activity = this.#activity

    // Also while the work of the grid before this one is still being saved.
    if (activity === "discard" || this.#desk?.live === false) {
      return { ...about, status: "loading" }
    }

    if (activity === "save") return { ...about, status: "saving" }

    if (this.#trouble) {
      const conflict = this.#trouble.kind === "conflict"

      return {
        ...about,
        status: conflict ? "conflict" : "failed",
        error: this.#trouble,
      }
    }

    if (this.#dirty) return { ...about, status: "pending" }

    return { ...about, status: this.#desk ? "saved" : "idle" }
  }

  #publish(): void {
    this.#state.value = this.#describe()
  }
}

/** What to tell the remote about the version we build on. */
function expected(seen: Seen | undefined): string | null | undefined {
  return seen?.digest === null ? null : seen?.revision
}
