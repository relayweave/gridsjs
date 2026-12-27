<script lang="ts">
  import { Grid, type ItemInput } from "../src/index.js"

  type Label = { label: string }

  let items = $state<ItemInput<Label>[]>([
    { id: "a", x: 0, y: 0, w: 6, h: 1, data: { label: "one" } },
    { id: "b", x: 6, y: 0, w: 6, h: 1, data: { label: "two" } },
  ])
  const labels = $derived(new Map(items.map((item) => [item.id, item.data])))

  export const probe = {
    drop() {
      items = items.slice(1)
    },
  }
</script>

<Grid bind:items>
  {#snippet item({ id })}{labels.get(id)!.label.toUpperCase()}{/snippet}
</Grid>
