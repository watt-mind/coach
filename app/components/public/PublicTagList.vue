<script setup lang="ts">
  defineProps<{ items: string[] }>()
</script>

<template>
  <ul class="flex flex-wrap gap-2">
    <li
      v-for="item in items"
      :key="item"
      class="max-w-full rounded-lg border border-accented px-3 py-1.5 font-medium break-words text-highlighted"
    >
      {{ item }}
    </li>
  </ul>
</template>
