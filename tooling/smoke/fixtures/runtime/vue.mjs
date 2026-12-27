import { Grid } from "@relayweave/grids-vue"
import { createSSRApp, h } from "vue"
import { renderToString } from "vue/server-renderer"

const app = createSSRApp({
  render: () =>
    h(
      Grid,
      {
        items: [
          {
            id: "sales",
            x: 0,
            y: 0,
            w: 4,
            h: 2,
            data: { title: "Sales figures" },
          },
        ],
        rowHeight: 80,
      },
      { item: ({ item }) => h("p", item.data?.title) },
    ),
})
const html = await renderToString(app)

// Items come alive on the client; the server holds the grid's height open.
if (!html.includes("--rg-reserved")) {
  throw new Error(`the server markup reserves no space:\n${html}`)
}

console.log("vue rendered on the server")
