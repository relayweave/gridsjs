<script lang="ts">
  import { Grid, type ItemInput } from "../src/index.js"

  type Label = { label: string }

  let items = $state<ItemInput<Label>[]>([
    { id: "a", x: 0, y: 0, w: 6, h: 1, data: { label: "one" } },
    { id: "b", x: 6, y: 0, w: 6, h: 1, data: { label: "two" } },
  ])
</script>

<Grid bind:items rowHeight={40} class="board">
  {#snippet item({ data })}{data?.label}{/snippet}
</Grid>
