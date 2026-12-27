<script lang="ts" generics="T = unknown">
  import type { Grid, GridItem } from "@relayweave/grids"
  import type { Outlet, Outlets } from "@relayweave/grids/adapter"
  import { type Snippet, untrack } from "svelte"
  import Portal from "./Portal.svelte"

  interface Props {
    outlets: Outlets<T>
    item?: Snippet<[GridItem<T>, Grid<T>]> | undefined
  }

  let { outlets, item: content }: Props = $props()
  let list = $state.raw<readonly Outlet<T>[]>(
    untrack(() => outlets.snapshot().outlets),
  )

  $effect.pre(() => {
    list = outlets.snapshot().outlets

    return outlets.subscribe(() => {
      list = outlets.snapshot().outlets
    })
  })
</script>

{#each list as outlet (outlet.key)}
  <Portal target={outlet.element}>
    {@render content?.(outlet.item, outlet.grid)}
  </Portal>
{/each}
