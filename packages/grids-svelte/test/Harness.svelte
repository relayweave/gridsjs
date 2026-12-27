<script lang="ts">
  import type { Grid as GridInstance } from "@relayweave/grids"
  import { nested } from "@relayweave/grids/nested"
  import type { Persistence } from "@relayweave/grids/persistence"
  import { Grid, type ItemInput, persistenceState } from "../src/index.js"

  let { persistence }: { persistence: Persistence<{ label: string }> } =
    $props()
  const stored = persistenceState(() => persistence)
  const plugins = [nested<{ label: string }>()]

  let grid = $state.raw<GridInstance<{ label: string }>>()
  let items = $state<ItemInput<{ label: string }>[]>([
    { id: "a", x: 0, y: 0, w: 6, h: 1, data: { label: "one" } },
    { id: "b", x: 6, y: 0, w: 6, h: 1, data: { label: "two" } },
  ])

  export const probe = {
    get grid() {
      return grid!
    },
    get items() {
      return items
    },
  }
</script>

<output>{stored.current.status}</output>
<Grid bind:items bind:grid {persistence} {plugins}>
  {#snippet item({ data })}{data?.label}{/snippet}
</Grid>
