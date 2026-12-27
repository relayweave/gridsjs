import { overlaps, rowCount, sameRect } from "../layout/geometry.js"
import { GridError, parseItem } from "../layout/parse.js"
import { parseItems } from "../layout/place.js"
import type {
  GridItem,
  ItemInput,
  ItemPatch,
  Items,
  NewItem,
  Packer,
  Rect,
} from "../layout/types.js"
import { ColumnMemory } from "./column-memory.js"
import { diff } from "./diff.js"
import { Emitter } from "./emitter.js"
import { attempt } from "./guard.js"
import { newId } from "./id.js"
import { newcomers } from "./newcomers.js"
import { patched, withMerged, withNew, without } from "./operations.js"
import { Pending } from "./pending.js"
import { discard, type ItemRecord, Renderer } from "./renderer.js"
import { LayoutSession, type Outcome, type SessionHost } from "./session.js"
import {
  type Arrangement,
  type Cause,
  columnsOf,
  checkSettings,
  isPassive,
  packingOf,
  relayoutOf,
  type State,
  withItems,
} from "./state.js"
import type {
  ChangeOptions,
  Grid,
  GridEvents,
  GridMetrics,
  GridOptions,
  GridSettings,
  GridSnapshot,
  Session,
  SessionKind,
  SnapshotInput,
  Transfer,
} from "./types.js"
import { Viewport, type ViewportSettings } from "./viewport.js"

const cellsOf = (options: GridSettings): ViewportSettings => ({
  columns: columnsOf(options),
  rowHeight: options.rowHeight ?? "square",
  gap: options.gap ?? 10,
})

class DomGrid<T> implements Grid<T>, SessionHost<T> {
  readonly element: HTMLElement
  readonly parent: Grid<T> | undefined
  #state: State<T>
  /** Lookup by id, built on first use after a change. */
  #byId:
    | { readonly items: Items<T>; readonly map: Map<string, GridItem<T>> }
    | undefined
  #session: LayoutSession<T> | undefined
  /** Set while a batch is collecting changes. */
  #batch: Pending<T> | undefined
  #phase: "starting" | "live" | "destroyed" = "starting"
  #painting: "no" | "once" | "again" = "no"
  /** Cell geometry when items were last put in place. */
  #painted: GridMetrics | undefined
  #announced: GridMetrics | undefined
  readonly #emitter = new Emitter<GridEvents<T>>()
  readonly #viewport: Viewport
  readonly #renderer: Renderer<T>
  readonly #cleanups: (() => void)[] = []

  constructor(element: HTMLElement, options: GridOptions<T>) {
    checkSettings(options)
    Viewport.check(cellsOf(options))
    const columns = columnsOf(options)

    this.element = element
    this.parent = options.parent
    this.#state = {
      items: packingOf(options).settle(
        parseItems(options.items ?? [], columns),
        columns,
      ),
      options,
      memory: ColumnMemory.blank,
    }
    element.classList.add("rg-grid")
    element.toggleAttribute("data-readonly", options.readonly === true)
    this.#viewport = new Viewport(element, cellsOf(options), () => {
      this.#painted = this.metrics
      this.#tellMetrics()
    })
    this.#renderer = new Renderer(this, options.render)
    this.#setUpPlugins()

    // Not if a plugin destroyed it.
    if (this.#phase !== "starting") return
    this.#phase = "live"
    this.#paint()
    this.#announced = this.metrics
  }

  get items(): Items<T> {
    return this.#state.items
  }

  get view(): Items<T> {
    return this.#session?.view ?? this.items
  }

  get options(): Readonly<GridOptions<T>> {
    return this.#state.options
  }

  get columns(): number {
    return columnsOf(this.options)
  }

  get rows(): number {
    return Math.max(this.options.minRows ?? 0, rowCount(this.view))
  }

  get metrics(): GridMetrics {
    return this.#viewport.metrics
  }

  get packing(): Packer {
    return packingOf(this.options)
  }

  get rowLimit(): number {
    // A list we were given may already be taller. That must not block edits that
    // make it no worse.
    return Math.max(this.options.maxRows ?? Infinity, rowCount(this.items))
  }

  get collecting(): boolean {
    return this.#batch !== undefined
  }

  get(id: string): GridItem<T> | undefined {
    const { items } = this

    if (this.#byId?.items !== items) {
      this.#byId = { items, map: new Map(items.map((item) => [item.id, item])) }
    }

    return this.#byId.map.get(id)
  }

  add(input: NewItem<T>): GridItem<T> | undefined {
    const id = input.id ?? newId()

    if (this.get(id)) throw new GridError(`duplicate item id "${id}"`)
    const { inputs, sizes } = newcomers(this.#state, [{ ...input, id }])
    const next = withNew(this, inputs[0]!)

    if (!next) return undefined

    this.#arrange(
      next,
      { source: "api" },
      {
        deliberate: input.x !== undefined && input.y !== undefined,
        sizes,
      },
    )

    return this.get(id)
  }

  update(
    id: string,
    patch: ItemPatch<T>,
    { source = "api", origin, transfer }: ChangeOptions = {},
  ): boolean {
    const current = this.get(id)
    const next = current && patched(this, current, patch)

    if (!next) return false
    this.#arrange(next, { source, origin, transfer })

    return true
  }

  remove(id: string): boolean {
    if (!this.get(id)) return false
    this.#arrange(without(this, id), { source: "api" }, { deliberate: false })

    return true
  }

  setItems(
    list: readonly ItemInput<T>[],
    { source = "api", origin }: ChangeOptions = {},
  ): boolean {
    if (list === this.items) return false
    const { columns } = this
    const { inputs, sizes } = newcomers(this.#state, list)
    const wanted = parseItems(inputs, columns, this.items)
    const deliberate = inputs.some((input, index) => {
      const known = this.get(input.id)

      return known
        ? !sameRect(known, wanted[index]!)
        : input.x !== undefined && input.y !== undefined
    })

    return this.#arrange(
      this.packing.settle(wanted, columns),
      { source, origin },
      { deliberate: deliberate && !isPassive(source), sizes },
    )
  }

  batch(run: () => void): void {
    const outer = this.#batch
    const before = this.#state
    const session = this.#session
    const batch = outer ?? new Pending(before)
    const undo = batch.checkpoint()

    this.#batch = batch

    try {
      run()
    } catch (error) {
      const attempted = this.#state

      undo()
      this.#state = before

      // It holds an item of a layout that never was.
      if (this.#session && this.#session !== session) this.#end(batch, false)
      this.#renderer.doubt(diff(before.items, attempted.items))

      throw error
    } finally {
      this.#batch = outer

      if (!outer) this.#publish(batch)
    }
  }

  arrange(packer: Packer = this.packing): boolean {
    const { columns } = this
    const tidied = packer.settle(this.items, columns)

    // Our own packer has the last word, or the next change would shift things.
    return this.#arrange(this.packing.settle(tidied, columns), {
      source: "api",
    })
  }

  fits(input: NewItem<T>): boolean {
    const { inputs } = newcomers(this.#state, [{ ...input, id: newId() }])

    return withNew(this, inputs[0]!) !== undefined
  }

  isFree(rect: Rect): boolean {
    return !this.items.some((item) => overlaps(item, rect))
  }

  configure(
    settings: GridSettings,
    { source, origin }: ChangeOptions = {},
  ): void {
    const options = { ...this.options, ...settings }
    const from = this.columns
    const to = columnsOf(options)

    checkSettings(options)
    Viewport.check(cellsOf(options))

    if (from !== to) {
      const { items, memory } = this.#state
      const move = { from, to, relayout: relayoutOf(options) }
      const projected = memory.project(items, move)

      this.#change(
        {
          options,
          items: packingOf(options).settle(projected, to),
          memory: memory.after(items, move),
        },
        { source: source ?? "columns", origin },
        settings,
      )

      return
    }

    const items = packingOf(options).settle(this.items, to)
    const next = withItems(this.#state, items, { deliberate: false })

    this.#change(
      { ...next, options },
      { source: source ?? "api", origin },
      settings,
    )
  }

  itemsFor(columns: number): Items<T> {
    const from = this.columns
    const to = columnsOf({ columns })

    if (to === from) return this.items
    const { items, memory, options } = this.#state
    const move = { from, to, relayout: relayoutOf(options) }

    return this.packing.settle(memory.project(items, move), to)
  }

  save(): GridSnapshot<T> {
    const { items, memory } = this.#state
    const columns = memory.widest(this.columns)

    return {
      version: 1,
      columns,
      items: this.itemsFor(columns),
      layouts: memory.save(items, this.columns),
    }
  }

  load(
    snapshot: SnapshotInput<T>,
    { source = "load", origin }: ChangeOptions = {},
  ): void {
    const { options } = this
    const from = columnsOf(snapshot)
    const to = this.columns
    const stored = this.packing.settle(parseItems(snapshot.items, from), from)
    const memory = ColumnMemory.of(stored, from, snapshot.layouts)
    const move = { from, to, relayout: relayoutOf(options) }
    const next =
      from === to
        ? { options, items: stored, memory }
        : {
            options,
            items: this.packing.settle(memory.project(stored, move), to),
            memory: memory.after(stored, move),
          }
    // Same positions, same objects: whoever watches `items` sees no change.
    const { items } = withItems(this.#state, next.items, { deliberate: false })

    this.#change({ ...next, items }, { source, origin, always: true })
  }

  elementOf(id: string): HTMLElement | undefined {
    return this.#renderer.get(id)?.element
  }

  itemFrom(node: Node | null): GridItem<T> | undefined {
    // Not `instanceof`: the node may belong to another window's realm.
    const start = node?.nodeType === 1 ? (node as Element) : node?.parentElement
    let element = start?.closest(".rg-item")

    while (element && element.parentElement !== this.element) {
      element = element.parentElement?.closest(".rg-item")
    }

    const id = (element as HTMLElement | null | undefined)?.dataset["gridId"]

    return id === undefined ? undefined : this.get(id)
  }

  locate(clientX: number, clientY: number): { x: number; y: number } {
    const { element, metrics } = this
    const box = element.getBoundingClientRect()
    const scaleX = box.width / element.offsetWidth || 1
    const scaleY = box.height / element.offsetHeight || 1
    const { direction } = getComputedStyle(element)
    const left =
      (clientX - box.left) / scaleX - element.clientLeft + element.scrollLeft
    const top =
      (clientY - box.top) / scaleY - element.clientTop + element.scrollTop

    return {
      x:
        (direction === "rtl" ? metrics.width - left : left) /
        (metrics.columnPitch || 1),
      y: top / (metrics.rowPitch || 1),
    }
  }

  begin(kind: SessionKind, input: string | NewItem<T>): Session<T> | undefined {
    const blocked = this.#phase !== "live" || this.options.readonly === true

    if (blocked || this.#session) return undefined
    const foreign = typeof input !== "string"
    const item = foreign ? this.#visitor(input) : this.get(input)

    if (!item) return undefined
    this.#viewport.measure()
    const session = new LayoutSession(this, kind, item, foreign)

    this.#session = session
    this.element.dataset["active"] = kind
    this.#paint()
    this.#tellMetrics()
    this.#emitter.emit(["start", { kind, item }])

    return session.over ? undefined : session
  }

  on<K extends keyof GridEvents<T>>(
    type: K,
    listener: (event: GridEvents<T>[K]) => void,
  ): () => void {
    return this.#emitter.on(type, listener)
  }

  destroy(): void {
    if (this.#phase === "destroyed") return
    this.#phase = "destroyed"
    const pending = new Pending(this.#state)

    if (this.#session) this.#end(pending, false)

    for (const cleanup of this.#cleanups.toReversed()) {
      attempt(cleanup, undefined)
    }

    this.#renderer.destroy()
    this.#viewport.destroy()
    this.element.classList.remove("rg-grid")
    this.element.removeAttribute("data-readonly")
    pending.announce(this.#state, this.#emitter)
    this.#emitter.emit(["destroy", undefined])
    this.#emitter.clear()
  }

  // SessionHost

  show(session: LayoutSession<T>): void {
    const { kind, item, view } = session

    if (this.#batch) return
    this.#paint()
    this.#emitter.emit(["preview", { kind, item, items: view }])
  }

  finish(
    session: LayoutSession<T>,
    outcome: Outcome<T>,
  ): GridItem<T> | undefined {
    const from =
      outcome.type === "cancel" ? undefined : this.#origin(session, outcome)
    const result =
      from && this.#entangled(outcome, from)
        ? undefined
        : this.#resolve(session, outcome, from?.session)

    if (from && result) this.#receive({ ...result, outcome }, from)
    else this.#conclude(session, result)

    return result?.id === undefined ? undefined : this.get(result.id)
  }

  #setUpPlugins(): void {
    try {
      for (const plugin of this.options.plugins ?? []) {
        if (this.parent && plugin.inherit === false) continue
        const cleanup = plugin.setup(this, {
          onItem: (attach) => this.#renderer.onItem(attach),
          decorate: (wrap) => this.#renderer.decorate(wrap, plugin.name),
        })

        // Setup may have destroyed the grid, which then missed this one.
        if (cleanup && this.#phase === "destroyed") attempt(cleanup, undefined)
        else if (cleanup) this.#cleanups.push(cleanup)

        if (this.#phase === "destroyed") return
      }
    } catch (error) {
      // A plugin that cannot start is a mistake in the setup, so say so, but give
      // the element back in the state we found it.
      this.destroy()

      throw error
    }
  }

  // Changing state

  #arrange(
    items: Items<T>,
    cause: Cause,
    arrangement: Arrangement = { deliberate: !isPassive(cause.source) },
  ): boolean {
    const next = withItems(this.#state, items, arrangement)

    if (next === this.#state) return false
    this.#change(next, cause)

    return true
  }

  /** The way every change by a caller goes: state, then screen, then listeners. */
  #change(next: State<T>, cause: Cause, settings?: GridSettings): void {
    if (this.#phase === "destroyed") return
    const pending = this.#batch ?? new Pending(this.#state)

    this.#state = next
    pending.note(cause, settings)

    if (!this.#batch) this.#publish(pending)
  }

  /**
   * Put the current state on screen and tell everyone. What renderers do in
   * response is announced after the change they are responding to.
   */
  #publish(
    pending: Pending<T>,
    still?: string,
    beforePaint?: () => void,
  ): void {
    this.#emitter.hold(() => {
      const { options } = this
      const session = this.#session

      if (options !== pending.before.options && this.#phase !== "destroyed") {
        this.element.toggleAttribute("data-readonly", options.readonly === true)
        this.#viewport.configure(cellsOf(options))
      }

      const lost = session && !session.foreign && !this.get(session.item.id)

      if (session && (lost || options.readonly)) this.#end(pending, false)
      pending.announce(this.#state, this.#emitter)
      beforePaint?.()
      this.#paint(still)
      this.#tellMetrics()
    })
  }

  #tellMetrics(): void {
    if (this.#phase !== "live" || this.metrics === this.#announced) return
    this.#announced = this.metrics
    this.#emitter.emit(["metrics", this.metrics])
  }

  // Sessions

  /** The session an item arrives from, with the grid that runs it. */
  #origin(
    session: LayoutSession<T>,
    { from }: { readonly from: Session<T> | undefined },
  ): { grid: DomGrid<T>; session: LayoutSession<T> } | undefined {
    if (!from) return undefined
    const grid = from instanceof LayoutSession ? from.host : undefined
    const valid =
      session.foreign &&
      grid instanceof DomGrid &&
      grid !== this &&
      grid.#session === from &&
      !(from as LayoutSession<T>).foreign

    if (!valid) {
      throw new GridError("`from` must be the session holding this item")
    }

    if (batching(this as Grid) || batching(grid as Grid)) {
      throw new GridError("items cannot move between grids inside a batch")
    }

    return { grid, session: from as LayoutSession<T> }
  }

  /** One grid lives inside the item that would move into, or out of, the other. */
  #entangled(
    outcome: Outcome<T>,
    { grid, session }: { grid: DomGrid<T>; session: LayoutSession<T> },
  ): boolean {
    const intoItself = grid.elementOf(session.item.id)?.contains(this.element)
    const intoParent =
      outcome.type === "merge" &&
      this.elementOf(outcome.targetId)?.contains(grid.element)

    return intoItself === true || intoParent === true
  }

  /**
   * The layout a session ends with, and the item it is about: without an `id`
   * when that item was removed. `undefined` when there is nothing to keep.
   */
  #resolve(
    session: LayoutSession<T>,
    outcome: Outcome<T>,
    from: LayoutSession<T> | undefined,
  ): { items: Items<T>; id?: string } | undefined {
    if (outcome.type === "cancel") return undefined

    // It may have been edited since it was picked up.
    if (from) session.item = { ...from.item, id: session.item.id }

    if (outcome.type === "merge") {
      return withMerged(this, { ...outcome, draggedId: session.previewId })
    }

    const { id: wanted } = session.item

    if (!session.rect) {
      return session.foreign ? undefined : { items: without(this, wanted) }
    }

    const id = session.foreign && this.get(wanted) ? newId() : wanted
    const items = session.view.map((item) =>
      item.id === session.previewId ? { ...item, id } : item,
    )

    return { items: session.foreign ? items : session.view, id }
  }

  /** End a session of our own, with the layout it leaves behind. */
  #conclude(
    session: LayoutSession<T>,
    result: { items: Items<T>; id?: string } | undefined,
  ): void {
    const pending = this.#batch ?? new Pending(this.#state)
    const next = result
      ? withItems(this.#state, result.items, { deliberate: true, ...result })
      : this.#state
    const committed = next !== this.#state

    this.#state = next

    if (committed) {
      pending.note({ source: session.foreign ? "transfer" : session.kind })
    }

    this.#end(pending, committed, result?.id)

    if (!this.#batch) this.#publish(pending, session.item.id)
  }

  /**
   * Take an item over from another grid. Both grids are in their final state
   * before anyone else's code runs, so nothing it does can lose the item.
   */
  #receive(
    result: { items: Items<T>; id?: string; outcome: Outcome<T> },
    {
      grid,
      session: { item },
    }: { grid: DomGrid<T>; session: LayoutSession<T> },
  ): void {
    const id = result.id!
    // At full width, in case the other grid is on a small screen just now.
    const size = grid.save().items.find((each) => each.id === item.id)!
    const next = withItems(this.#state, result.items, {
      deliberate: true,
      sizes: new Map([[id, size]]),
      ...result,
    })
    const rest = withItems(grid.#state, without(grid, item.id), {
      deliberate: false,
    })
    const index = grid.items.indexOf(item)
    const transfer = { from: grid, to: this, item, index } as Transfer
    const cause = { source: "transfer", transfer } as const
    const arrival = new Pending(this.#state)
    const departure = new Pending(grid.#state)

    this.#state = next
    grid.#state = rest
    arrival.note(cause)
    departure.note(cause)
    this.#end(arrival, true, id)
    grid.#end(departure, true)
    const record = grid.#renderer.detach(item.id)

    // When one grid is inside the other, its news changes the other as well. Held
    // open, that becomes part of the one change we announce last.
    this.#batch = arrival
    grid.#publish(departure)
    this.#batch = undefined
    // Only now does its content hear of the new home, so that whatever it does in
    // response is announced after the move.
    this.#publish(arrival, id, () => {
      if (record) this.#adopt(grid, record, id, result.outcome)
    })
  }

  /** Keep an item's live element when we would have rendered it the same way. */
  #adopt(
    grid: DomGrid<T>,
    record: ItemRecord<T>,
    id: string,
    { type }: Outcome<T>,
  ): void {
    const item = this.get(id)

    grid.#renderer.letGo(record)
    // A nested grid reports to the grid it was created in, so build a new one.
    const plain = item && !item.grid && !record.item.grid

    if (plain && type === "commit" && this.#renderer.accepts(grid.#renderer)) {
      this.#renderer.adopt(record, item)
    } else discard(record)
  }

  /** Let go of the session. Whoever holds it hears once all is settled. */
  #end(pending: Pending<T>, committed: boolean, id?: string): void {
    const session = this.#session!
    const item = this.get(id ?? session.item.id) ?? session.item

    session.end()
    this.#session = undefined
    delete this.element.dataset["active"]
    pending.end({ session, item, committed })
  }

  #visitor(input: NewItem<T>): GridItem<T> {
    const start = { x: 0, y: 0, w: 1, h: 1 }

    return parseItem({ ...input, id: input.id ?? newId() }, this.columns, start)
      .item
  }

  // Screen

  /** Renderers and plugins may change the grid while we draw; then draw again. */
  #paint(still?: string): void {
    // A batch may still be undone. It paints once, at its end.
    if (this.#phase !== "live" || this.#batch) return

    if (this.#painting !== "no") {
      this.#painting = "again"

      return
    }

    try {
      do {
        this.#painting = "once"
        this.#draw(still)
        // A renderer may even have destroyed us.
      } while (
        (this.#painting as string) === "again" &&
        (this.#phase as string) === "live"
      )
    } finally {
      this.#painting = "no"
    }
  }

  #draw(still?: string): void {
    const session = this.#session
    // The keyboard moves the item itself; pointers hold it above a placeholder.
    const held =
      session && (session.foreign || session.kind !== "keyboard")
        ? session
        : undefined
    const from = this.#painted ?? this.metrics

    // Rows that share a fixed height would shrink under the pointer, which then
    // points further down, which adds more rows.
    if (!session || this.options.rowHeight !== "fill") {
      // Never shrink mid-gesture: the page would scroll under the pointer.
      this.#viewport.setRows(
        Math.max(this.rows, session ? rowCount(this.items) : 0),
      )
    }

    const view = session?.foreign
      ? this.view.filter((item) => item.id !== session.previewId)
      : this.view

    this.#painted = this.metrics
    this.#renderer.showPlaceholder(held?.rect)
    this.#renderer.sync(view, {
      from,
      to: this.#painted,
      held: held?.foreign ? undefined : held?.item.id,
      still,
      preview: session !== undefined,
    })
  }
}

/** Is this grid, or one it lives in, collecting changes that may be undone? */
function batching(grid: Grid): boolean {
  for (let each: Grid | undefined = grid; each; each = each.parent) {
    if (each instanceof DomGrid && each.collecting) return true
  }

  return false
}

/** Turn an element into a grid. */
export function createGrid<T = unknown>(
  element: HTMLElement,
  options: GridOptions<T> = {},
): Grid<T> {
  if (element.querySelector(":scope > .rg-probe")) {
    throw new GridError("this element already holds a grid")
  }

  return new DomGrid(element, options)
}
