<script lang="ts">
  import { Grid, type ItemInput } from "../src/index.js"
  import Counter from "./Counter.svelte"

  type Label = { label: string }

  let { user }: { user: string } = $props()
  // svelte-ignore state_referenced_locally
  let items = $state<ItemInput<Label>[]>([
    { id: "shared", w: 6, data: { label: user } },
  ])
</script>

<Grid bind:items>
  {#snippet item({ data })}<Counter label="{user}:{data?.label}" />{/snippet}
</Grid>
