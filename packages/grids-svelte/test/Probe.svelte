<script lang="ts">
  import type { Grid as GridInstance } from "@relayweave/grids"
  import { nested } from "@relayweave/grids/nested"
  import { Grid, type ItemInput } from "../src/index.js"

  type Label = { label: string }

  let {
    start,
    raw = false,
    count = () => {},
  }: {
    start?: ItemInput<Label>[] | undefined
    raw?: boolean
    count?: (label: string) => void
  } = $props()
  // The owner's own state, deep or shallow, bound or left undefined.
  // svelte-ignore state_referenced_locally
  let deep = $state<ItemInput<Label>[] | undefined>(raw ? undefined : start)
  // svelte-ignore state_referenced_locally
  let shallow = $state.raw<ItemInput<Label>[] | undefined>(raw ? start : undefined)
  let grid = $state.raw<GridInstance<Label>>()
  const grids: GridInstance<Label>[] = []
  const plugins = [
    nested<Label>(),
    { name: "spy", setup: (made: GridInstance<Label>) => void grids.push(made) },
  ]

  export const probe = {
    get items() {
      return raw ? shallow : deep
    },
    set items(next) {
      if (raw) shallow = next
      else deep = next
    },
    get grid() {
      return grid!
    },
    grids,
  }
</script>

{#if raw}
  <Grid bind:items={shallow} bind:grid {plugins}>
    {#snippet item({ data })}{count(data?.label ?? "")}{data?.label}{/snippet}
  </Grid>
{:else}
  <Grid bind:items={deep} bind:grid {plugins}>
    {#snippet item({ data })}{count(data?.label ?? "")}{data?.label}{/snippet}
  </Grid>
{/if}
