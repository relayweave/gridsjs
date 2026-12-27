"use client"

import { createOutlets, type Outlets } from "@relayweave/grids/adapter"
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
} from "react"
import { OutletList, type RenderItem } from "./outlets.js"

const GroupContext = createContext<unknown>(undefined)

export interface GridGroupProps<T = unknown> {
  readonly renderItem: RenderItem<T>
  readonly children?: ReactNode
}

/**
 * Renders the items of every `<Grid>` inside it, so a widget keeps its state
 * when it is dragged from one grid to another.
 */
export function GridGroup<T = unknown>({
  renderItem,
  children,
}: GridGroupProps<T>): ReactNode {
  const [outlets] = useState(() => createOutlets<T, RenderItem<T>>())

  // After the grids inside have told theirs what changed.
  useLayoutEffect(() => {
    outlets.show(renderItem)
  })

  return (
    <GroupContext value={outlets}>
      {children}
      <OutletList outlets={outlets} />
    </GroupContext>
  )
}

/** The enclosing group's outlets. Its item type is the group's promise. */
export function useGroup<T>(): Outlets<T, RenderItem<T>> | undefined {
  return useContext(GroupContext) as Outlets<T, RenderItem<T>> | undefined
}
