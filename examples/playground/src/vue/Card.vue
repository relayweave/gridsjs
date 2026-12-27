<script setup lang="ts">
import { ref } from "vue"

defineProps<{ title: string; note: string }>()

const count = ref(0)
</script>

<template>
  <article class="widget">
    <h2>{{ title }}</h2>
    <p>{{ note }}</p>
    <button type="button" @click="count++">Clicked {{ count }}</button>
  </article>
</template>
