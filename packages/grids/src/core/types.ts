import type {
  GridItem,
  GridSnapshot,
  ItemInput,
  ItemPatch,
  Items,
  NewItem,
  Packer,
  Rect,
  Relayout,
  SnapshotInput,
} from "../layout/types.js"

/** A CSS length such as `"4rem"`, or a number of pixels. */
export type Length = number | string

/**
 * - `"square"` keeps cells as tall as they are wide.
 * - `"fill"` divides the container's own height between the rows.
 */
export type RowHeight = Length | "square" | "fill"

export type Gap = Length | { readonly row: Length; readonly column: Length }

export interface AnimationOptions {
  readonly duration?: number
  readonly easing?: string
}

/** What a renderer hands back so the grid can keep its content alive. */
export interface ContentHandle<T = unknown> {
  /** Called with the new item after it changed. Return `false` to re-render. */
  update?(item: GridItem<T>, grid: Grid<T>): void | false
  destroy?(): void
}

/** A handle, just a cleanup function, or nothing. */
export type ContentResult<T = unknown> = ContentHandle<T> | (() => void) | void

// Declared as a method so that a renderer for any data fits every grid.
export type ContentRenderer<T = unknown> = {
  render(
    item: GridItem<T>,
    element: HTMLElement,
    grid: Grid<T>,
  ): ContentResult<T>
}["render"]

/**
 * The settings that can change after creation, via {@link Grid.configure}. An
 * explicit `undefined` means the default.
 */
export interface GridSettings {
  /** Default 12. */
  columns?: number | undefined
  /** Default `"square"`. Percentages are not supported; see `"fill"`. */
  rowHeight?: RowHeight | undefined
  /** Space between items. Default 10. */
  gap?: Gap | undefined
  /** Default `gravity`. */
  packing?: Packer | undefined
  /** Rows to reserve even when empty. */
  minRows?: number | undefined
  /**
   * Rows that people, `add` and `update` may fill. Lists you supply yourself are
   * always shown whole.
   */
  maxRows?: number | undefined
  /** `false` disables; reduced-motion preferences are always honoured. */
  animate?: boolean | AnimationOptions | undefined
  /** Block every user interaction. The API keeps working. */
  readonly?: boolean | undefined
  /** How a layout adapts to a column count it has not seen. Default `scaleColumns`. */
  relayout?: Relayout | undefined
}

export interface GridOptions<T = unknown> extends GridSettings {
  items?: readonly ItemInput<T>[]
  /** Fills an item's content element. */
  render?(
    item: GridItem<T>,
    element: HTMLElement,
    grid: Grid<T>,
  ): ContentResult<T>
  /** Items decide the payload type; plugins only have to accept it. */
  plugins?: readonly GridPlugin<NoInfer<T>>[]
  /** The grid this one lives in. Set by `nested`. */
  parent?: Grid<NoInfer<T>>
}

/** Who is making a change, and why. */
export interface ChangeOptions {
  readonly source?: ChangeSource
  /** Handed back in the `change` event, so you can recognise your own. */
  readonly origin?: unknown
  /** The move this change is a consequence of, when reporting for another grid. */
  readonly transfer?: Transfer | undefined
}

/** One item moving from one grid to another. */
export interface Transfer {
  readonly from: Grid
  readonly to: Grid
  /** The item as it was in `from`, and where in its list. */
  readonly item: GridItem
  readonly index: number
}

export type ChangeSource =
  | "api"
  | "columns"
  | "content"
  | "drag"
  | "keyboard"
  | "load"
  | "nested"
  | "resize"
  /** An owner did not accept a change, so the previous layout was put back. */
  | "revert"
  | "transfer"

export interface GridChange<T = unknown> {
  readonly items: Items<T>
  readonly added: Items<T>
  readonly removed: Items<T>
  readonly updated: readonly {
    readonly item: GridItem<T>
    readonly previous: GridItem<T>
  }[]
  readonly source: ChangeSource
  /** What the caller passed as {@link ChangeOptions.origin}. */
  readonly origin?: unknown
  /** The same object in the events of both grids an item moved between. */
  readonly transfer?: Transfer | undefined
}

export type SessionKind = "drag" | "resize" | "keyboard"

export interface GridEvents<T = unknown> {
  /**
   * The committed layout changed. Fires once per operation, batch or gesture, and
   * after every `load`, which can change layouts of other column counts only.
   */
  change: GridChange<T>
  /** A user interaction began. */
  start: { readonly kind: SessionKind; readonly item: GridItem<T> }
  /** The uncommitted layout changed while interacting. */
  preview: {
    readonly kind: SessionKind
    readonly item: GridItem<T>
    readonly items: Items<T>
  }
  /** The interaction finished, after any `change`. */
  end: {
    readonly kind: SessionKind
    readonly item: GridItem<T>
    readonly committed: boolean
  }
  columns: { readonly columns: number; readonly previous: number }
  metrics: GridMetrics
  /** {@link Grid.configure} was called with these settings. */
  settings: GridSettings
  destroy: void
}

/** Resolved pixel geometry of the cells. */
export interface GridMetrics {
  /** Container width in CSS pixels, before any transform. */
  readonly width: number
  readonly columnWidth: number
  readonly rowHeight: number
  readonly columnGap: number
  readonly rowGap: number
  /** Distance between the starts of two neighbouring columns. */
  readonly columnPitch: number
  readonly rowPitch: number
  readonly rtl: boolean
}

export type { GridSnapshot, SnapshotInput }

/**
 * An in-progress change to one item. Every preview is computed from the committed
 * layout, so the result depends on where the item is, never on the path it took,
 * and cancelling is exact.
 */
export interface Session<T = unknown> {
  /** The item as committed now, or as described when it came from outside. */
  readonly item: GridItem<T>
  /**
   * Where the item sits in the current preview. `undefined` while withdrawn, or
   * while there is no room for an item from outside.
   */
  readonly rect: Rect | undefined
  /** Aborted when the session ends, including when its item is removed. */
  readonly signal: AbortSignal
  /** Try a target. Returns whether the previewed layout changed. */
  preview(target: Partial<Rect>): boolean
  /** Take the item out of the preview; `close` also closes the gap it leaves. */
  withdraw(close: boolean): void
  /**
   * Keep the preview, and return the item as committed. Committing a withdrawn
   * item removes it.
   *
   * For an item from outside, pass the session holding it in its own grid as
   * `from`: it leaves there and arrives here in one step, so it can never be lost
   * or duplicated. With no room for it, nothing changes in either grid.
   */
  commit(from?: Session<T>): GridItem<T> | undefined
  /**
   * End by replacing item `targetId` with `merged`, which contains the dragged
   * item. Returns `undefined`, changing nothing, if the result does not fit.
   */
  merge(
    targetId: string,
    merged: ItemInput<T>,
    from?: Session<T>,
  ): GridItem<T> | undefined
  cancel(): void
}

/** Something a plugin keeps on an item's element, for as long as that exists. */
export interface ItemAttachment<T = unknown> {
  /** Called with the new item after it changed. */
  update?(item: GridItem<T>, grid: Grid<T>): void
  destroy?(): void
}

export interface PluginHooks<T = unknown> {
  /** Attach something to every current and future item element. */
  onItem(
    attach: (
      item: GridItem<T>,
      element: HTMLElement,
    ) => ItemAttachment<T> | (() => void) | void,
  ): void
  /** Wrap how content is rendered. The last plugin to wrap runs first. */
  decorate(wrap: (next: ContentRenderer<T>) => ContentRenderer<T>): void
}

/** `setup` may run once per grid, so keep per-grid state inside it. */
export interface GridPlugin<in T = unknown> {
  readonly name: string
  /** `false` keeps nested grids from inheriting this plugin. */
  readonly inherit?: boolean
  setup(grid: Grid<T>, hooks: PluginHooks<T>): (() => void) | void
}

/**
 * Covariant, like an array: a `Grid<Chart>` can be passed where any grid will do,
 * which is what lets one plugin serve every grid.
 */
export interface Grid<out T = unknown> {
  readonly element: HTMLElement
  /** The committed layout. A new array whenever anything changed. */
  readonly items: Items<T>
  /** What is on screen: the preview while interacting, else {@link items}. */
  readonly view: Items<T>
  readonly columns: number
  readonly rows: number
  readonly metrics: GridMetrics
  readonly options: Readonly<GridOptions<T>>
  /** The grid this one is nested in. */
  readonly parent: Grid<T> | undefined

  get(id: string): GridItem<T> | undefined
  /** `undefined` when `maxRows` leaves no room. */
  add(input: NewItem<T>): GridItem<T> | undefined
  /** `false` when the item is unknown or the change does not fit. */
  update(id: string, patch: ItemPatch<T>, options?: ChangeOptions): boolean
  remove(id: string): boolean
  /** Reconcile to a list, by id. Returns whether anything changed. */
  setItems(inputs: readonly ItemInput<T>[], options?: ChangeOptions): boolean
  /**
   * Group operations into one render and one `change`. If `run` throws, everything
   * is put back: items, settings and every remembered layout.
   */
  batch(run: () => void): void
  /** Settle once with a packer, e.g. `arrange(dense)` to close gaps. */
  arrange(packer?: Packer): boolean
  /** Would this item fit within `maxRows`? */
  fits(input: NewItem<T>): boolean
  isFree(rect: Rect): boolean

  /** Change settings; an explicit `undefined` restores the default. */
  configure(settings: GridSettings, options?: ChangeOptions): void
  /**
   * The layout as it is, or would be, at another column count. Lets you read the
   * desktop arrangement while a phone is showing one column.
   */
  itemsFor(columns: number): Items<T>
  save(): GridSnapshot<T>
  /** Trusts its input; pass stored data through `parseSnapshot` first. */
  load(snapshot: SnapshotInput<T>, options?: ChangeOptions): void

  elementOf(id: string): HTMLElement | undefined
  /** The item of this grid (not a nested one) that contains a DOM node. */
  itemFrom(node: Node | null): GridItem<T> | undefined
  /** Fractional cell coordinates of a viewport point; RTL and scale aware. */
  locate(clientX: number, clientY: number): { x: number; y: number }

  /** Start an interaction. `undefined` while another one is running. */
  begin(kind: SessionKind, item: string | NewItem<T>): Session<T> | undefined

  on<K extends keyof GridEvents<T>>(
    type: K,
    listener: (event: GridEvents<T>[K]) => void,
  ): () => void
  destroy(): void
}
