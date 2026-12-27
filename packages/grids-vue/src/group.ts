import { createOutlets } from "@relayweave/grids/adapter"
import { defineComponent, provide, type SlotsType, type VNodeProps } from "vue"
import {
  GROUP,
  type ItemSlot,
  renderOutlets,
  useOutletList,
} from "./outlets.js"

const RawGridGroup = defineComponent({
  name: "GridGroup",
  slots: Object as SlotsType<{
    default?: Record<string, never>
    item?: Parameters<ItemSlot>[0]
  }>,
  setup(_props, { slots }) {
    const outlets = createOutlets()
    const list = useOutletList(outlets)

    provide(GROUP, outlets)

    return () => [
      slots.default?.({}),
      ...renderOutlets(list.value, slots.item as ItemSlot | undefined),
    ]
  },
})

/** Restores the item type that `defineComponent` cannot carry. */
interface GridGroupComponent {
  new <T = unknown>(): {
    $props: VNodeProps
    $slots: { default?: () => unknown; item?: ItemSlot<T> }
  }
}

/**
 * Renders the items of every `<Grid>` inside it, so a widget keeps its state
 * when it is dragged from one grid to another.
 */
export const GridGroup = RawGridGroup as unknown as GridGroupComponent
