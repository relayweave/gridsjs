import {
  createGrid,
  free,
  type GridSnapshot,
  gravity,
  type Packer,
} from "@relayweave/grids"
import { autoHeight } from "@relayweave/grids/auto-height"
import { drag } from "@relayweave/grids/drag"
import { keyboard } from "@relayweave/grids/keyboard"
import { dense, flow } from "@relayweave/grids/layout"
import { nested, nestItems } from "@relayweave/grids/nested"
import { print } from "@relayweave/grids/print"
import "@relayweave/grids/print.css"
import { resize } from "@relayweave/grids/resize"
import { responsive } from "@relayweave/grids/responsive"
import "@relayweave/grids/styles.css"
import { dragSource, dropZone } from "@relayweave/grids/transfer"
import { demoItems, type Widget } from "../demo-items"

const PACKERS: Readonly<Record<string, Packer>> = { gravity, free, flow, dense }

document.querySelector("#app")!.innerHTML = `
  <div class="tools">
    <button id="add">Add widget</button>
    <label>Packing
      <select id="packing">
        ${Object.keys(PACKERS)
          .map((name) => `<option>${name}</option>`)
          .join("")}
      </select>
    </label>
    <label><input type="checkbox" id="readonly" /> Read only</label>
    <button id="save">Save</button>
    <button id="load" disabled>Restore</button>
    <span class="chip" id="chip">Drag me in</span>
    <span class="bin" id="bin">Drop here to remove</span>
  </div>
  <div id="board"></div>`

const find = <E extends HTMLElement>(id: string): E =>
  document.querySelector<E>(`#${id}`)!
const dnd = drag<Widget>({ combine: nestItems, rotateKey: "r" })

const board = createGrid<Widget>(find("board"), {
  items: [
    ...demoItems,
    {
      id: "group",
      x: 3,
      y: 2,
      w: 6,
      h: 2,
      autoHeight: true,
      grid: {
        items: [
          { id: "in-1", w: 3, data: { title: "Nested", note: "I can leave." } },
          { id: "in-2", w: 3, data: { title: "Also nested", note: "Me too." } },
        ],
      },
    },
  ],
  rowHeight: 80,
  render(item, content) {
    const widget = document.createElement("article")
    const title = document.createElement("h2")
    const note = document.createElement("p")

    widget.className = "widget"
    title.textContent = item.data?.title ?? item.id
    note.textContent = item.data?.note ?? ""
    widget.append(title, note)
    content.append(widget)
  },
  plugins: [
    responsive({ breakpoints: { 0: 1, 560: 6, 960: 12 } }),
    nested(),
    dnd,
    resize({ handles: ["e", "s", "se"] }),
    keyboard({ messages: { label: (item) => item.data?.title ?? "Group" } }),
    autoHeight(),
    print(),
  ],
})

dragSource(dnd, find("chip"), {
  item: () => ({
    w: 3,
    h: 2,
    data: { title: "From the palette", note: "Freshly made." },
  }),
})
dropZone(dnd, find("bin"), { onDrop() {} })

let saved: GridSnapshot<Widget> | undefined
let count = 0

find("add").addEventListener("click", () => {
  count++
  board.add({ w: 3, h: 2, data: { title: `Widget ${count}`, note: "Added." } })
})
find("packing").addEventListener("change", (event) => {
  const name = (event.target as HTMLSelectElement).value

  board.configure({ packing: PACKERS[name] ?? gravity })
})
find("readonly").addEventListener("change", (event) => {
  board.configure({ readonly: (event.target as HTMLInputElement).checked })
})
find("save").addEventListener("click", () => {
  saved = board.save()
  find<HTMLButtonElement>("load").disabled = false
})
find("load").addEventListener("click", () => {
  if (saved) board.load(saved)
})
