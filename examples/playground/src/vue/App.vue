<script setup lang="ts">
import { drag } from "@relayweave/grids/drag"
import { keyboard } from "@relayweave/grids/keyboard"
import { resize } from "@relayweave/grids/resize"
import { responsive } from "@relayweave/grids/responsive"
import "@relayweave/grids/styles.css"
import { Grid, type ItemInput } from "@relayweave/grids-vue"
import { ref } from "vue"
import { demoItems, type Widget } from "../demo-items"
import Card from "./Card.vue"

// Narrow screens show one column; `columns` is what the layout is written for.
const plugins = [
  drag<Widget>(),
  resize<Widget>(),
  keyboard<Widget>(),
  responsive<Widget>({ breakpoints: { 0: 1, 400: 12 } }),
]
const columns = ref(12)
const items = ref<ItemInput<Widget>[]>([...demoItems])

function rename() {
  const [first] = items.value

  if (first?.data) {
    items.value[0] = { ...first, data: { ...first.data, title: "Renamed" } }
  }
}
</script>

<template>
  <div class="tools">
    <button
      type="button"
      @click="
        items.push({
          id: String(items.length),
          w: 3,
          h: 2,
          data: { title: 'Added', note: 'From Vue state.' },
        })
      "
    >
      Add widget
    </button>
    <button type="button" @click="rename">Rename first</button>
    <button type="button" @click="columns = 6">Use 6 columns</button>
    <output>{{ items.map((item) => item.x).join(",") }}</output>
  </div>
  <Grid
    id="board"
    v-model:items="items"
    :columns="columns"
    :row-height="80"
    :plugins="plugins"
  >
    <template #item="{ item }">
      <Card v-if="item.data" v-bind="item.data" />
    </template>
  </Grid>
</template>
