<!--
  @component
  Renders the items of every `<Grid>` inside it, so a widget keeps its state
  when it is dragged from one grid to another.
-->
<script lang="ts" generics="T = unknown">
  import type { Grid, GridItem } from "@relayweave/grids"
  import { createOutlets } from "@relayweave/grids/adapter"
  import type { Snippet } from "svelte"
  import { provideGroup } from "./context.js"
  import OutletList from "./OutletList.svelte"

  interface Props {
    item: Snippet<[GridItem<T>, Grid<T>]>
    children?: Snippet
  }

  let { item, children }: Props = $props()
  const outlets = createOutlets<T>()

  provideGroup(outlets)
</script>

{@render children?.()}
<OutletList {outlets} {item} />
