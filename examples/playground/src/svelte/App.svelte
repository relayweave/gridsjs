<script lang="ts">
  import { drag } from "@relayweave/grids/drag"
  import { keyboard } from "@relayweave/grids/keyboard"
  import { resize } from "@relayweave/grids/resize"
  import { responsive } from "@relayweave/grids/responsive"
  import "@relayweave/grids/styles.css"
  import { Grid, type ItemInput } from "@relayweave/grids-svelte"
  import { demoItems, type Widget } from "../demo-items"
  import Card from "./Card.svelte"

  // Narrow screens show one column; `columns` is what the layout is written for.
  const plugins = [
    drag<Widget>(),
    resize<Widget>(),
    keyboard<Widget>(),
    responsive<Widget>({ breakpoints: { 0: 1, 400: 12 } }),
  ]
  let columns = $state(12)
  let items = $state<ItemInput<Widget>[]>([...demoItems])

  function add() {
    items.push({
      id: String(items.length),
      w: 3,
      h: 2,
      data: { title: "Added", note: "From Svelte state." },
    })
  }

  function rename() {
    const [first] = items

    if (first?.data) {
      items[0] = { ...first, data: { ...first.data, title: "Renamed" } }
    }
  }
</script>

<div class="tools">
  <button type="button" onclick={add}>Add widget</button>
  <button type="button" onclick={rename}>Rename first</button>
  <button type="button" onclick={() => (columns = 6)}>Use 6 columns</button>
  <output>{items.map((item) => item.x).join(",")}</output>
</div>
<Grid bind:items {columns} rowHeight={80} {plugins}>
  {#snippet item({ data })}
    {#if data}<Card {...data} />{/if}
  {/snippet}
</Grid>
