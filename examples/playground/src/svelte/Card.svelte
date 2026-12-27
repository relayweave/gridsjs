<script lang="ts">
  let { title, note }: { title: string; note: string } = $props()
  let count = $state(0)
</script>

<article class="widget">
  <h2>{title}</h2>
  <p>{note}</p>
  <button type="button" onclick={() => count++}>Clicked {count}</button>
</article>
