<script lang="ts">
  import Board from "./Board.svelte"

  let user = $state("alice")

  export const probe = {
    set user(next: string) {
      user = next
    },
  }
</script>

{#key user}
  <Board {user} />
{/key}
