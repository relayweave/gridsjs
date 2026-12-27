import { drag } from "@relayweave/grids/drag"
import type { Persistence } from "@relayweave/grids/persistence"
import {
  Grid,
  type GridInstance,
  type ItemInput,
} from "@relayweave/grids-react"
import { useRef } from "react"

interface Widget {
  title: string
}

const defaults: ItemInput<Widget>[] = [
  { id: "a", x: 0, y: 0, w: 4, h: 2, data: { title: "A" } },
]
const plugins = [drag<Widget>()]

/** Forwards optional props, as a wrapper component does. */
export function Board(props: {
  persistence?: Persistence<Widget> | undefined
  gap?: number | undefined
}) {
  const instance = useRef<GridInstance<Widget>>(null)

  return (
    <Grid<Widget>
      ref={instance}
      defaultItems={defaults}
      plugins={plugins}
      persistence={props.persistence}
      gap={props.gap}
      renderItem={(item) => <p>{item.data?.title}</p>}
    />
  )
}
