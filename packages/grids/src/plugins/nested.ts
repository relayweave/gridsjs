import { createGrid } from "../core/grid.js"
import type {
  ContentHandle,
  Grid,
  GridChange,
  GridOptions,
  GridPlugin,
  GridSettings,
  SnapshotInput,
} from "../core/types.js"
import { report } from "../core/guard.js"
import { toHandle } from "../core/handle.js"
import { newId } from "../core/id.js"
import { changedSettings, pickSettings } from "../core/settings.js"
import { GridError } from "../layout/parse.js"
import type { GridItem, ItemInput } from "../layout/types.js"

export interface NestedOptions<T = unknown> {
  /**
   * Options for the grid inside `item`. Anything left out is inherited from the
   * parent grid, plugins included.
   */
  options?(
    item: GridItem<T>,
    parent: Grid<T>,
  ): Omit<GridOptions<T>, "items" | "columns">
}

/** Grids inside items: any item with a `grid` renders one. */
export function nested<T = unknown>(
  options: NestedOptions<T> = {},
): GridPlugin<T> {
  return {
    name: "nested",
    setup(grid, hooks) {
      hooks.decorate((next) => (item, content) => {
        if (item.grid) return new NestedGrid(grid, item, content, options)
        const handle = toHandle(next(item, content, grid))

        return {
          update: (changed, owner) =>
            changed.grid ? false : handle.update?.(changed, owner),
          destroy: () => handle.destroy?.(),
        }
      })
    },
  }
}

const columnsOf = (item: GridItem): number => {
  const columns = item.grid?.columns ?? "inherit"

  return columns === "inherit" ? item.w : columns
}

/** The child's layout as stored in its parent item, ready to load. */
function storedLayout<T>(item: GridItem<T>): SnapshotInput<T> {
  const { items, arrangedAt, layouts = {} } = item.grid!

  return { version: 1, columns: arrangedAt ?? columnsOf(item), items, layouts }
}

/** What a child takes over from its parent, unless told otherwise. */
function childSettings(
  parent: Grid,
  own: GridSettings,
  item: GridItem,
): GridSettings {
  const {
    minRows: _min,
    maxRows: _max,
    ...shared
  } = pickSettings(parent.options)
  const settings = { ...shared, minRows: 1, ...pickSettings(own) }
  // Sharing out a height needs one to share. A child that would share its
  // parent's, or an item that sizes to its content, has none to offer.
  const circular =
    settings.rowHeight === "fill" &&
    (own.rowHeight === undefined || Boolean(item.autoHeight))

  return circular
    ? { ...settings, rowHeight: parent.metrics.rowHeight }
    : settings
}

/**
 * The child grid owns its layout while on screen, and every edit is written back
 * to `item.grid`, so the parent's items are always the whole tree.
 */
class NestedGrid<T> implements ContentHandle<T> {
  readonly #parent: Grid<T>
  readonly #own: GridSettings
  readonly #element: HTMLElement
  #child!: Grid<T>
  /** Marks what the parent does to the child, so it is not reported back. */
  readonly #origin = {}
  #stops: (() => void)[] = []
  #current: GridItem<T>
  #settings: GridSettings

  constructor(
    parent: Grid<T>,
    item: GridItem<T>,
    content: HTMLElement,
    options: NestedOptions<T>,
  ) {
    const own = options.options?.(item, parent) ?? {}
    const { render, plugins } = { ...parent.options, ...own }

    this.#parent = parent
    this.#own = own
    this.#current = item
    this.#settings = this.#wanted(item)
    this.#element = content.ownerDocument.createElement("div")
    this.#element.classList.add("rg-nested")
    content.append(this.#element)

    try {
      this.#child = createGrid<T>(this.#element, {
        ...this.#settings,
        ...(render ? { render } : {}),
        ...(plugins ? { plugins } : {}),
        parent,
      })
      // Before the first load, which draws content that may edit the child.
      this.#stops = [
        this.#child.on("change", (change) => this.#save(change)),
        parent.on("settings", () => this.#follow()),
        parent.on("metrics", () => this.#follow()),
      ]
      this.#child.load(storedLayout(item), { origin: this.#origin })
    } catch (error) {
      // The renderer never gets a handle for a half-built child.
      this.destroy()

      throw error
    }
  }

  update(next: GridItem<T>): false | undefined {
    if (!next.grid) return false
    const replaced = next.grid !== this.#current.grid

    this.#current = next
    this.#child.batch(() => {
      this.#follow()

      if (replaced)
        this.#child.load(storedLayout(next), { origin: this.#origin })
    })

    return undefined
  }

  destroy(): void {
    for (const stop of this.#stops) stop()
    // Missing when creating the grid itself failed.
    this.#child?.destroy()
    this.#element.remove()
  }

  #wanted(item: GridItem<T>): GridSettings {
    return {
      ...childSettings(this.#parent, this.#own, item),
      columns: columnsOf(item),
    }
  }

  /** Take on whatever the parent or its item changed about the child. */
  #follow(): void {
    const next = this.#wanted(this.#current)
    const changed = changedSettings(this.#settings, next)

    this.#settings = next

    if (changed) this.#child.configure(changed, { origin: this.#origin })
  }

  /** Write the child's edit into the parent's tree. */
  #save(change: GridChange<T>): void {
    // A new column count is only a view of the same arrangement.
    if (change.origin === this.#origin || change.source === "columns") return
    const { id } = this.#current
    const stored = this.#parent.get(id)

    // The group is gone, and this child is about to be.
    if (!stored) return

    if (stored.grid !== this.#current.grid) {
      // Inside a batch the parent may hold a layout we have not been shown yet.
      // Writing ours over it would undo that without anyone noticing.
      report(new GridError(`"${id}" was given another layout meanwhile`))

      return
    }

    const { columns: arrangedAt, items, layouts } = this.#child.save()
    const grid = { ...this.#current.grid, items, arrangedAt, layouts }
    const source = change.source === "content" ? "content" : "nested"
    const { transfer } = change

    // Recognised on its way back, so it is not loaded into the child again.
    this.#current = { ...this.#current, grid }
    this.#parent.update(id, { grid }, { source, transfer })
    this.#current = this.#parent.get(id) ?? this.#current
  }
}

/**
 * Merge two items into a nested grid. Pass as `drag({ combine: nestItems })` to
 * let users build groups by resting one item on another.
 */
export function nestItems<T>(
  target: ItemInput<T>,
  dragged: ItemInput<T>,
): ItemInput<T> {
  const { x: _x, y: _y, ...unplaced } = dragged
  const neighbours = target.grid?.items ?? [target]
  // Ids are only unique within one grid, and this one may come from elsewhere.
  const taken = neighbours.some(({ id }) => id === dragged.id)
  const loose = taken ? { ...unplaced, id: newId() } : unplaced

  if (target.grid) {
    return {
      ...target,
      // Other arrangements place the newcomer by themselves.
      grid: { ...target.grid, items: [...target.grid.items, loose] },
    }
  }

  const { x = 0, y = 0, w = 1, h = 1 } = target
  const extra = Math.min(dragged.h ?? 1, h)

  return {
    id: `${target.id}:group`,
    x,
    y,
    w,
    h: h + extra,
    autoHeight: true,
    grid: { items: [{ ...target, x: 0, y: 0 }, loose] },
  }
}
