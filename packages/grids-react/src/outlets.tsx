"use client"

import type { Grid, GridItem } from "@relayweave/grids"
import type { Outlet, Outlets, Published } from "@relayweave/grids/adapter"
import { memo, type ReactNode, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"

export type RenderItem<T = unknown> = (
  item: GridItem<T>,
  grid: Grid<T>,
) => ReactNode

interface SlotProps<T> {
  readonly outlet: Outlet<T>
  readonly renderItem: RenderItem<T>
}

/** Re-renders only when its own item, or the render function, changed. */
const Slot = memo(function Slot<T>({ outlet, renderItem }: SlotProps<T>) {
  return renderItem(outlet.item, outlet.grid)
}) as <T>(props: SlotProps<T>) => ReactNode

const NOTHING: Published<never, never> = { outlets: [], view: undefined }

/**
 * Renders what the grids published. The render function comes from the same
 * snapshot as the items, so it is never asked about an item its owner has
 * already dropped.
 */
export function OutletList<T>({
  outlets,
}: {
  readonly outlets: Outlets<T, RenderItem<T>>
}): ReactNode {
  const { outlets: list, view } = useSyncExternalStore(
    outlets.subscribe,
    outlets.snapshot,
    () => NOTHING,
  )

  if (!view) return null

  return list.map((outlet) =>
    createPortal(
      <Slot outlet={outlet} renderItem={view} />,
      outlet.element,
      String(outlet.key),
    ),
  )
}
