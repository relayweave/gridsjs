<script lang="ts">
  import { Grid } from "@relayweave/grids-svelte"

  const items = [
    { id: "sales", x: 0, y: 0, w: 4, h: 2, data: { title: "Sales figures" } },
  ]
</script>

<Grid {items} rowHeight={80}>
  {#snippet item({ data })}
    <p>{data?.title}</p>
  {/snippet}
</Grid>
