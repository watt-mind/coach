<script setup lang="ts">
  /** The way back up from a plan or a sport. The page itself is not in the list. */
  defineProps<{ items: Array<{ label: string; to: string }> }>()
</script>

<template>
  <nav class="-mt-3 mb-3 flex flex-wrap items-center gap-x-2 text-sm text-muted">
    <template v-for="(item, index) in items" :key="item.to">
      <span v-if="index" aria-hidden="true">/</span>
      <NuxtLink
        :to="item.to"
        class="inline-flex min-h-11 items-center underline-offset-4 hover:text-highlighted hover:underline"
        >{{ item.label }}</NuxtLink
      >
    </template>
  </nav>
</template>
