<script lang="ts" generics="T = unknown">
  import type {
    Grid,
    GridChange,
    GridItem,
    GridPlugin,
    GridSettings,
    ItemInput,
  } from "@relayweave/grids"
  import {
    connectGrid,
    copyItems,
    createOutlets,
    type GridConnection,
    type GridProps,
    pickSettings,
    reserveSpace,
  } from "@relayweave/grids/adapter"
  import type { Persistence } from "@relayweave/grids/persistence"
  import { type Snippet, tick, untrack } from "svelte"
  import { injectGroup } from "./context.js"
  import OutletList from "./OutletList.svelte"

  interface Props extends GridSettings {
    /**
     * The layout, at `columns` wide. Use `bind:items`: without `bind:`, changes
     * people make stay inside the grid.
     */
    items?: readonly ItemInput<T>[] | undefined
    /** Required unless the grid sits in a `<GridGroup>`. */
    item?: Snippet<[GridItem<T>, Grid<T>]> | undefined
    /** Read once, on mount. */
    plugins?: readonly GridPlugin<NoInfer<T>>[] | undefined
    /**
     * Loads and saves the layout. To show another layout, such as another user's,
     * give the grid a `{#key}`, so that nothing of the old one is left.
     */
    persistence?: Persistence<NoInfer<T>> | undefined
    /** The underlying grid, once mounted. */
    grid?: Grid<T> | undefined
    onchange?: ((change: GridChange<T>) => void) | undefined
    class?: string | undefined
    style?: string | undefined
  }

  let {
    items = $bindable(),
    item,
    plugins,
    persistence,
    grid = $bindable(),
    onchange,
    class: className = "",
    style = "",
    ...rest
  }: Props = $props()

  const group = injectGroup<T>()
  const outlets = group ?? createOutlets<T>()
  const settings = $derived(pickSettings(rest))
  let element: HTMLElement
  let connection: GridConnection<T> | undefined
  // What comes in and what goes out are copied apart, each against its own.
  let copied: readonly ItemInput<T>[] | undefined
  let sent: readonly ItemInput<T>[] | undefined

  // Plain copies, so the grid's items and Svelte's never share an object, and
  // unchanged ones keep their identity from one pass to the next.
  const list = $derived.by(() => (copied = items && copyItems(items, copied)))

  const reserved = untrack(() =>
    Object.entries(reserveSpace(rest, items ?? []))
      .map(([name, value]) => `${name}: ${value}`)
      .join("; "),
  )

  const currentProps = (): GridProps<T> => ({
    settings,
    items: list,
    persistence,
  })

  $effect(() => {
    const connected = untrack(() =>
      connectGrid<T>(element, {
        ...currentProps(),
        plugins,
        outlets,
        emit(next, change) {
          try {
            sent = copyItems(next, sent)
            items = sent

            if (change) onchange?.(change)
          } finally {
            // Even if the owner ignored it, which puts the grid back.
            void tick().then(() => connection?.update(currentProps()))
          }
        },
      }),
    )

    connection = connected
    grid = connected.grid

    return () => {
      connection = undefined
      grid = undefined
      connected.destroy()
    }
  })

  // One effect, so props that change together are applied together, and before
  // the template renders what they changed.
  $effect.pre(() => {
    const next = currentProps()

    untrack(() => {
      connection?.update(next)
      outlets.flush()
    })
  })

</script>

<!-- Svelte rewrites whole attributes, so caller styles go on a wrapper. -->
<div class={className} {style}>
  <div bind:this={element} class="rg-grid" style={reserved}></div>
</div>
{#if !group}
  <OutletList {outlets} {item} />
{/if}
