import { Grid } from "@relayweave/grids-react"
import { createElement } from "react"
import { renderToString } from "react-dom/server"

const html = renderToString(
  createElement(Grid, {
    defaultItems: [
      { id: "sales", x: 0, y: 0, w: 4, h: 2, data: { title: "Sales figures" } },
    ],
    rowHeight: 80,
    renderItem: (item) => createElement("p", null, item.data?.title),
  }),
)

// Items come alive on the client; the server holds the grid's height open.
if (!html.includes("--rg-reserved")) {
  throw new Error(`the server markup reserves no space:\n${html}`)
}

console.log("react rendered on the server")
