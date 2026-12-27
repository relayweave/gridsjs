/** A cell-space rectangle. `x`/`w` count columns, `y`/`h` count rows. */
export interface Rect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** How one item behaves on paper. Read by the `print` plugin. */
export interface PrintOptions {
  readonly hide?: boolean
  readonly breakBefore?: boolean
  /** Allow the item to be split across pages (long tables, sections). */
  readonly breakInside?: boolean
  readonly orientation?: "portrait" | "landscape"
}

/** A grid living inside an item. Read by the `nested` plugin. */
export interface NestedLayout<TData = unknown> {
  /** `"inherit"` (default) tracks the parent item's width in columns. */
  readonly columns?: number | "inherit"
  readonly items: readonly ItemInput<TData>[]
  /** Column count `items` were arranged at. Written by the grid. */
  readonly arrangedAt?: number
  /** Arrangements at other column counts. Written by the grid. */
  readonly layouts?: ColumnLayouts
}

/** Item rectangles by column count, then by item id. */
export type ColumnLayouts = Readonly<
  Record<string, Readonly<Record<string, Rect>>>
>

/** Everything about an item except its name and place. */
export interface ItemTraits<TData = unknown> {
  readonly minW?: number
  readonly maxW?: number
  readonly minH?: number
  readonly maxH?: number
  /** Never displaced by other items. The user can still drag it. */
  readonly locked?: boolean
  /** `false` stops the user moving it. */
  readonly draggable?: boolean
  /** `false` stops the user resizing it. */
  readonly resizable?: boolean
  /** Track content height; a number caps the rows. Needs the `autoHeight` plugin. */
  readonly autoHeight?: boolean | number
  readonly grid?: NestedLayout<TData>
  readonly print?: PrintOptions
  /** Your payload. The library never looks inside. */
  readonly data?: TData
}

/**
 * One widget. Items are immutable plain data: every change produces a new
 * object, and an unchanged item keeps its identity across layouts.
 */
export interface GridItem<TData = unknown> extends ItemTraits<TData>, Rect {
  readonly id: string
}

/** What callers write: geometry is optional, and a missing `x` or `y` auto-places. */
export interface ItemInput<TData = unknown>
  extends ItemTraits<TData>, Partial<Rect> {
  readonly id: string
}

/** An {@link ItemInput} whose `id` may be generated. */
export interface NewItem<TData = unknown>
  extends ItemTraits<TData>, Partial<Rect> {
  readonly id?: string
}

/** What {@link Grid.update} accepts: anything but the `id`. */
export type ItemPatch<TData = unknown> = ItemTraits<TData> & Partial<Rect>

export type Items<TData = unknown> = readonly GridItem<TData>[]

/**
 * - `move`: user drag; may trade places with a neighbour.
 * - `resize`: user resize; never reorders what is above.
 * - `place`: programmatic; lands exactly there and pushes others down.
 */
export type PlacementKind = "move" | "resize" | "place"

export interface Placement {
  /** Index of the moving item in the layout. */
  readonly index: number
  readonly target: Rect
  readonly kind: PlacementKind
  /** Where it started. Absent when it came from outside this layout. */
  readonly origin?: Rect
}

/**
 * A packing strategy: how items settle, and how they make room.
 *
 * Both functions are pure, return overlap-free layouts in the same array order,
 * and hand back the same array when nothing changed.
 */
export interface Packer {
  settle<T>(items: Items<T>, columns: number): Items<T>
  /** `undefined` rejects the placement. */
  move<T>(
    items: Items<T>,
    placement: Placement,
    columns: number,
  ): Items<T> | undefined
}

/** Projects a layout onto another column count. The packer settles the result. */
export type Relayout = <T>(
  items: Items<T>,
  from: number,
  to: number,
) => Items<T>

/**
 * Everything needed to restore a layout, safe to JSON-encode when item `data` is.
 *
 * It describes the arrangement, not the screen: the same layout gives the same
 * snapshot on a phone and on a desktop.
 */
export interface GridSnapshot<T = unknown> {
  readonly version: 1
  /** The widest column count anyone arranged, which `items` are laid out for. */
  readonly columns: number
  readonly items: Items<T>
  /** Arrangements made at other column counts. */
  readonly layouts: ColumnLayouts
}

/** What `grid.load` accepts: a snapshot, or one with partial items. */
export type SnapshotInput<T = unknown> = Omit<GridSnapshot<T>, "items"> & {
  readonly items: readonly ItemInput<T>[]
}
