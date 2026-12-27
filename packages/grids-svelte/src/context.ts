import type { Outlets } from "@relayweave/grids/adapter"
import { getContext, setContext } from "svelte"

const GROUP = Symbol("relayweave-grid-group")

export function provideGroup<T>(outlets: Outlets<T>): void {
  setContext(GROUP, outlets)
}

/** The enclosing group's outlets. Its item type is the group's promise. */
export function injectGroup<T>(): Outlets<T> | undefined {
  return getContext(GROUP)
}
