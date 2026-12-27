<script lang="ts">
  import { Grid, type ItemInput } from "../src/index.js"

  let items = $state<ItemInput[]>([{ id: "a", w: 6 }])
  let gap = $state({ row: 10, column: 10 })

  export const probe = {
    get gap() {
      return gap
    },
  }
</script>

<Grid bind:items {gap} />
