import type { ContentHandle, Grid } from "../core/types.js"
import type { GridItem } from "../layout/types.js"

/** One item's content element, for a framework to render into. */
export interface Outlet<T = unknown> {
  /** Stable for as long as the element lives, even across grids. */
  readonly key: number
  readonly item: GridItem<T>
  readonly element: HTMLElement
  readonly grid: Grid<T>
}

/** What a framework renders: the outlets, and what it renders them with. */
export interface Published<T = unknown, V = never> {
  readonly outlets: readonly Outlet<T>[]
  readonly view: V | undefined
}

export interface Outlets<T = unknown, V = never> {
  /** Pass as the grid's `render`. Share it between grids to share outlets. */
  render(
    item: GridItem<T>,
    element: HTMLElement,
    grid: Grid<T>,
  ): ContentHandle<T>
  /** Immutable: the same object until something changes. */
  snapshot(): Published<T, V>
  /**
   * Set what renders the outlets, such as a render function. It is published
   * together with the outlets, so a renderer written for one layout is never
   * handed the outlets of another.
   */
  show(view: V): void
  /** Publish now, rather than before the browser paints. */
  flush(): void
  /**
   * Keep what is published as it is until the returned function is called, for
   * a grid that is waiting for its owner to agree to a change: until then the
   * owner's renderer does not know about it.
   */
  hold(): () => void
  subscribe(listener: () => void): () => void
}

/**
 * Turns the grid's imperative rendering into a list a framework can render.
 *
 * However many items a layout change touches, the list changes once, in a
 * microtask: after the grid is done and before the browser paints.
 */
export function createOutlets<T = unknown, V = never>(): Outlets<T, V> {
  const listeners = new Set<() => void>()
  const current = new Map<number, Outlet<T>>()
  let view: V | undefined
  let published: Published<T, V> = { outlets: [], view }
  let queued = false
  let holds = 0
  let nextKey = 0

  const due = (): boolean => queued && holds === 0
  const announce = (): void => {
    queued = false
    published = { outlets: [...current.values()], view }

    for (const listener of listeners) listener()
  }

  const publish = (): void => {
    if (queued) return
    queued = true
    queueMicrotask(() => due() && announce())
  }

  return {
    render(item, element, grid) {
      const key = nextKey++

      current.set(key, { key, item, element, grid })
      publish()

      return {
        update(changed, owner) {
          current.set(key, { key, item: changed, element, grid: owner })
          publish()
        },
        destroy() {
          current.delete(key)
          publish()
        },
      }
    },
    snapshot: () => published,
    show(next) {
      if (next === view) return
      view = next
      publish()
    },
    flush() {
      if (due()) announce()
    },
    hold() {
      let held = true

      holds++

      return () => {
        if (!held) return
        held = false
        holds--
        queueMicrotask(() => due() && announce())
      }
    },
    subscribe(listener) {
      listeners.add(listener)

      return () => void listeners.delete(listener)
    },
  }
}
