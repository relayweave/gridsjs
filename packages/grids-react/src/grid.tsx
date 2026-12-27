"use client"

import type {
  Grid as GridInstance,
  GridChange,
  GridItem,
  GridPlugin,
  GridSettings,
  ItemInput,
} from "@relayweave/grids"
import {
  connectGrid,
  createOutlets,
  type GridConnection,
  type Outlets,
  pickSettings,
  reserveSpace,
} from "@relayweave/grids/adapter"
import type { Persistence } from "@relayweave/grids/persistence"
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  startTransition,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react"
import { useGroup } from "./group.js"
import { whenGone } from "./keep.js"
import { OutletList, type RenderItem } from "./outlets.js"

export interface GridProps<T = unknown> extends GridSettings {
  /** The layout, at `columns` wide. Pair with `onItemsChange`. */
  readonly items?: readonly ItemInput<T>[] | undefined
  /** Starting layout when the grid keeps its own state. */
  readonly defaultItems?: readonly ItemInput<T>[] | undefined
  /** Called with the next layout. Ignoring it reverts the change. */
  readonly onItemsChange?:
    | ((items: readonly GridItem<T>[], change?: GridChange<T>) => void)
    | undefined
  /** Required unless the grid sits in a `<GridGroup>`. */
  readonly renderItem?: RenderItem<T> | undefined
  /** Read once, on mount. Create them outside the component. */
  readonly plugins?: readonly GridPlugin<NoInfer<T>>[] | undefined
  /**
   * Loads and saves the layout. To show another layout, such as another user's,
   * give the grid a `key`, so that nothing of the old one is left.
   */
  readonly persistence?: Persistence<NoInfer<T>> | undefined
  readonly ref?: Ref<GridInstance<T>> | undefined
  readonly id?: string | undefined
  readonly className?: string | undefined
  readonly style?: CSSProperties | undefined
}

/** A connection that outlives the effect that made it: see `whenGone`. */
interface Held<T> {
  readonly connection: GridConnection<T>
  readonly outlets: Outlets<T, RenderItem<T>>
  cancel?: () => void
}

export function Grid<T = unknown>(props: GridProps<T>): ReactNode {
  const { items, renderItem, persistence, ref } = props
  const { id, className, style } = props
  const group = useGroup<T>()
  const [own] = useState(() => createOutlets<T, RenderItem<T>>())
  const outlets = group ?? own
  const element = useRef<HTMLDivElement>(null)
  const held = useRef<Held<T>>(undefined)
  const latest = useRef(props)
  const [, reconcile] = useReducer((count: number) => count + 1, 0)
  const [reserved] = useState(() =>
    reserveSpace(props, props.items ?? props.defaultItems ?? []),
  )

  useLayoutEffect(() => {
    latest.current = props
  })

  useLayoutEffect(() => {
    const host = element.current!
    let current = held.current

    current?.cancel?.()

    // Hidden and shown again keeps the grid; a new group does not.
    if (current && current.outlets !== outlets) {
      current.connection.destroy()
      current = undefined
    }

    current ??= {
      outlets,
      connection: connectGrid<T>(host, {
        settings: pickSettings(latest.current),
        items: latest.current.items,
        initial: latest.current.defaultItems,
        plugins: latest.current.plugins,
        persistence: latest.current.persistence,
        outlets,
        emit(next, change) {
          try {
            latest.current.onItemsChange?.(next, change)
          } finally {
            // Even if the owner ignored it, which puts the grid back. As a
            // transition, so that an update the owner made in one is seen too.
            startTransition(reconcile)
          }
        },
      }),
    }
    held.current = current
    const kept = current

    return () => {
      kept.cancel = whenGone(host, () => {
        kept.connection.destroy()

        if (held.current === kept) held.current = undefined
      })
    }
  }, [outlets])

  useLayoutEffect(() => {
    held.current?.connection.update({
      settings: pickSettings(props),
      items,
      persistence,
    })

    if (!group && renderItem) own.show(renderItem)
  })

  useImperativeHandle(ref, () => held.current!.connection.grid, [outlets])

  return (
    <>
      <div
        ref={element}
        id={id}
        className={className ? `rg-grid ${className}` : "rg-grid"}
        style={{ ...reserved, ...style }}
      />
      {group ? null : <OutletList outlets={own} />}
    </>
  )
}
