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
  copyItems,
  createOutlets,
  type GridConnection,
  type Outlets,
  pickSettings,
  reserveSpace,
} from "@relayweave/grids/adapter"
import type { Persistence } from "@relayweave/grids/persistence"
import {
  computed,
  defineComponent,
  h,
  inject,
  markRaw,
  nextTick,
  onBeforeUnmount,
  onMounted,
  type PropType,
  shallowRef,
  toRaw,
  type VNodeProps,
  watch,
} from "vue"
import {
  GROUP,
  type ItemSlot,
  renderOutlets,
  useOutletList,
} from "./outlets.js"

export interface GridProps<T = unknown> extends GridSettings {
  /** The layout, at `columns` wide. Use `v-model:items`. */
  items?: readonly ItemInput<T>[] | undefined
  /** Read once, on mount. */
  plugins?: readonly GridPlugin<NoInfer<T>>[] | undefined
  /**
   * Loads and saves the layout. To show another layout, such as another user's,
   * give the grid a `key`, so that nothing of the old one is left.
   */
  persistence?: Persistence<NoInfer<T>> | undefined
  "onUpdate:items"?: ((items: GridItem<T>[]) => void) | undefined
  onChange?: ((change: GridChange<T>) => void) | undefined
}

export interface GridSlots<T = unknown> {
  item?: ItemSlot<T>
}

/** Restores the item type that `defineComponent` cannot carry. */
interface GridComponent {
  new <T = unknown>(
    props: GridProps<T>,
  ): {
    $props: GridProps<T> & VNodeProps
    $slots: GridSlots<T>
    /** The underlying grid, once mounted. */
    readonly grid: GridInstance<T> | undefined
  }
}

const RawGrid = defineComponent({
  name: "Grid",
  props: {
    items: Array as PropType<readonly ItemInput[]>,
    plugins: Array as PropType<readonly GridPlugin[]>,
    persistence: Object as PropType<Persistence>,
    columns: Number,
    rowHeight: [Number, String] as PropType<GridSettings["rowHeight"]>,
    gap: [Number, String, Object] as PropType<GridSettings["gap"]>,
    packing: Object as PropType<GridSettings["packing"]>,
    minRows: Number,
    maxRows: Number,
    animate: {
      type: [Boolean, Object] as PropType<GridSettings["animate"]>,
      default: undefined,
    },
    readonly: { type: Boolean, default: undefined },
    relayout: Function as PropType<GridSettings["relayout"]>,
  },
  emits: {
    "update:items": (_items: GridItem[]) => true,
    change: (_change: GridChange) => true,
  },
  setup(props, { emit, expose, slots }) {
    const group = inject<Outlets | undefined>(GROUP, undefined)
    const outlets = group ?? createOutlets()
    const list = group ? undefined : useOutletList(outlets)
    const element = shallowRef<HTMLElement>()
    const connection = shallowRef<GridConnection>()
    const settings = computed(() => pickSettings({ ...props }))
    // What comes in and what goes out are copied apart, each against its own.
    const items = computed<readonly ItemInput[] | undefined>(
      (previous) => props.items && copyItems(props.items, previous),
    )
    let sent: readonly ItemInput[] | undefined
    const reserved = reserveSpace(props, props.items ?? [])
    const sync = (): void => {
      connection.value?.update({
        settings: settings.value,
        items: items.value,
        persistence: toRaw(props.persistence),
      })
      outlets.flush()
    }

    onMounted(() => {
      const connected = connectGrid(element.value!, {
        settings: settings.value,
        items: items.value,
        plugins: toRaw(props.plugins)?.map((plugin) => toRaw(plugin)),
        persistence: toRaw(props.persistence),
        outlets,
        emit(next, change) {
          try {
            sent = copyItems(next, sent)
            emit("update:items", sent as GridItem[])

            if (change) emit("change", change)
          } finally {
            // Even if the owner ignored it, which puts the grid back.
            void nextTick(sync)
          }
        },
      })

      markRaw(connected.grid)
      connection.value = connected
    })
    onBeforeUnmount(() => {
      connection.value?.destroy()
      connection.value = undefined
    })
    // One watcher, so props that change together are applied together, and
    // before this component renders what they changed.
    watch([settings, items, () => props.persistence], sync, { flush: "pre" })
    expose({ grid: computed(() => connection.value?.grid) })

    // The grid's own element holds what the grid puts there, so the rest lives
    // beside it, under a root that attributes, `v-show` and `Transition` can use.
    return () =>
      h("div", [
        h("div", { ref: element, class: "rg-grid", style: reserved }),
        ...(list
          ? renderOutlets(list.value, slots.item as ItemSlot | undefined)
          : []),
      ])
  },
})

export const Grid = RawGrid as unknown as GridComponent
