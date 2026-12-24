<script setup lang="ts">
  defineProps<{ items: string[] }>()
</script>

<template>
  <ul>
    <li
      v-for="item in items"
      :key="item"
      class="border-t border-default py-3 text-base break-words text-default"
    >
      {{ item }}
    </li>
  </ul>
</template>
