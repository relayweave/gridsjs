<script lang="ts">
  import type { Grid as GridInstance } from "@relayweave/grids"
  import { Grid, GridGroup, type ItemInput } from "../src/index.js"
  import Counter from "./Counter.svelte"

  type Label = { label: string }

  let left = $state<ItemInput<Label>[]>([
    { id: "a", x: 0, y: 0, w: 6, h: 1, data: { label: "one" } },
    { id: "b", x: 6, y: 0, w: 6, h: 1, data: { label: "two" } },
  ])
  let right = $state<ItemInput<Label>[]>([])
  let first = $state.raw<GridInstance<Label>>()
  let second = $state.raw<GridInstance<Label>>()

  export const probe = {
    get left() {
      return left
    },
    get right() {
      return right
    },
    get first() {
      return first!
    },
    get second() {
      return second!
    },
  }
</script>

<GridGroup>
  <Grid bind:items={left} bind:grid={first} />
  <Grid bind:items={right} bind:grid={second} />
  {#snippet item({ data })}<Counter label={(data as Label | undefined)?.label ?? ""} />{/snippet}
</GridGroup>
