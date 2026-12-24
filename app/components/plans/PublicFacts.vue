<script setup lang="ts">
  /** The key facts of a plan or an event: a row of labels and values under the page title. */
  defineProps<{ items: Array<{ label: string; text: string; note?: string }> }>()
</script>

<template>
  <dl
    class="grid grid-cols-2 gap-x-6 gap-y-5 border-t border-accented pt-5 sm:grid-cols-3 lg:flex lg:flex-wrap lg:gap-x-14"
  >
    <div v-for="item in items" :key="item.label" class="min-w-0">
      <dt class="text-sm text-muted">{{ item.label }}</dt>
      <dd class="mt-1 text-lg font-semibold text-highlighted [overflow-wrap:anywhere] lg:text-xl">
        {{ item.text }}
      </dd>
      <dd v-if="item.note" class="mt-0.5 text-sm text-muted">{{ item.note }}</dd>
    </div>
  </dl>
</template>
