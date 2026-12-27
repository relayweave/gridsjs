<script lang="ts">
  import { onMount, type Snippet } from "svelte"

  let { target, children }: { target: HTMLElement; children: Snippet } =
    $props()
  let node: HTMLElement

  onMount(() => {
    target.append(node)

    return () => node.remove()
  })
</script>

<!-- The outer element stays put, so Svelte always finds what it created. -->
<div hidden>
  <div bind:this={node} style="display: contents">{@render children()}</div>
</div>
