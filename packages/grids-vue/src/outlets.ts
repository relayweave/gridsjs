import type { Grid, GridItem } from "@relayweave/grids"
import type { Outlet, Outlets } from "@relayweave/grids/adapter"
import {
  defineComponent,
  h,
  type InjectionKey,
  onScopeDispose,
  type PropType,
  type ShallowRef,
  shallowRef,
  Teleport,
  type VNode,
} from "vue"

export type ItemSlot<T = unknown> = (props: {
  item: GridItem<T>
  grid: Grid<T>
}) => unknown

export const GROUP: InjectionKey<Outlets> = Symbol("relayweave-grid-group")

export function useOutletList<T>(
  outlets: Outlets<T>,
): Readonly<ShallowRef<readonly Outlet<T>[]>> {
  const list = shallowRef(outlets.snapshot().outlets)

  onScopeDispose(
    outlets.subscribe(() => {
      list.value = outlets.snapshot().outlets
    }),
  )

  return list
}

/**
 * One widget's content. A component of its own, so that a slot which throws
 * loses only this widget, and a change to one item renders only that item.
 */
const Widget = defineComponent({
  name: "GridItem",
  props: {
    outlet: { type: Object as PropType<Outlet>, required: true },
    // The function itself: when the parent gives a new one, widgets render again.
    slot: Function as PropType<ItemSlot | undefined>,
  },
  setup(props) {
    return () => {
      const { item, grid } = props.outlet

      return props.slot?.({ item, grid }) as VNode[] | undefined
    }
  },
})

/** One teleport per item, into the element the grid made for it. */
export function renderOutlets(
  outlets: readonly Outlet[],
  slot: ItemSlot | undefined,
): VNode[] {
  return outlets.map((outlet) =>
    h(Teleport, { key: outlet.key, to: outlet.element }, [
      h(Widget, { outlet, slot }),
    ]),
  )
}
