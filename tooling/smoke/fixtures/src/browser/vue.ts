import { drag } from "@relayweave/grids/drag"
import { Grid, type ItemInput } from "@relayweave/grids-vue"
import { defineComponent, h } from "vue"

interface Widget {
  title: string
}

const items: ItemInput<Widget>[] = [
  { id: "a", x: 0, y: 0, w: 4, h: 2, data: { title: "A" } },
]
const plugins = [drag<Widget>()]

export const Board = defineComponent({
  setup: () => () =>
    h(
      Grid,
      { items, plugins },
      {
        item: ({ item }: { item: { data?: Widget } }) =>
          h("p", item.data?.title),
      },
    ),
})
