import { defer } from "@relayweave/grids/defer"
import { drag } from "@relayweave/grids/drag"
import { responsive } from "@relayweave/grids/responsive"
import { Grid, GridGroup, type ItemInput } from "@relayweave/grids-react"
import "@relayweave/grids/styles.css"
import { useState } from "react"
import { demoItems, type Widget } from "../demo-items"

// Dragging arrives with the grid; resizing and keyboard load on first use.
const plugins = [
  drag<Widget>(),
  defer<Widget>(() =>
    import("@relayweave/grids/resize").then((module) => module.resize()),
  ),
  defer<Widget>(() =>
    import("@relayweave/grids/keyboard").then((module) => module.keyboard()),
  ),
  // Narrow screens show one column; `columns` is what the layout is written for.
  responsive<Widget>({ breakpoints: { 0: 1, 400: 12 } }),
]

let added = 0

function Card({ title, note }: Widget) {
  const [count, setCount] = useState(0)

  return (
    <article className="widget">
      <h2>{title}</h2>
      <p>{note}</p>
      <button type="button" onClick={() => setCount(count + 1)}>
        Clicked {count}
      </button>
    </article>
  )
}

export function App() {
  const [left, setLeft] = useState<readonly ItemInput<Widget>[]>(demoItems)
  const [columns, setColumns] = useState(12)
  const [right, setRight] = useState<readonly ItemInput<Widget>[]>([
    {
      id: "visitor",
      w: 6,
      h: 2,
      data: { title: "Visitor", note: "Drag me across; my count survives." },
    },
  ])

  return (
    <GridGroup<Widget>
      renderItem={(item) => item.data && <Card {...item.data} />}
    >
      <div className="tools">
        <button
          type="button"
          onClick={() =>
            setLeft([
              ...left,
              {
                id: `added-${++added}`,
                w: 3,
                h: 2,
                data: { title: "Added", note: "From React state." },
              },
            ])
          }
        >
          Add widget
        </button>
        <button type="button" onClick={() => setColumns(6)}>
          Use 6 columns
        </button>
        <output>
          {left.length} left, {right.length} right
        </output>
      </div>
      <div className="columns">
        <Grid
          id="left"
          items={left}
          columns={columns}
          onItemsChange={setLeft}
          rowHeight={80}
          plugins={plugins}
        />
        <Grid
          id="right"
          items={right}
          onItemsChange={setRight}
          rowHeight={80}
          minRows={4}
          plugins={plugins}
        />
      </div>
    </GridGroup>
  )
}
