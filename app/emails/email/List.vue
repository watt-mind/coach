<script setup lang="ts">
  /** Empty entries are left out. */
  defineProps<{ items: Array<string | undefined> }>()
</script>

<template>
  <ul
    class="cw-text"
    style="margin: 0 0 16px; padding: 0 0 0 20px; font-size: 16px; line-height: 1.6; color: #333d37"
  >
    <li v-for="item in items.filter(Boolean)" :key="item" style="margin: 0 0 6px">{{ item }}</li>
  </ul>
</template>
