<template>
  <div
    class="flex flex-col items-center px-4 py-12 text-center"
    :class="!flat && 'rounded-xl border border-default bg-default'"
  >
    <UIcon :name="icon" class="size-8 text-muted" />
    <h3 class="mt-3 text-base font-semibold text-highlighted">{{ title }}</h3>
    <p v-if="description" class="mt-1 max-w-sm text-sm text-muted">{{ description }}</p>
    <div v-if="$slots.default" class="mt-4 flex flex-wrap justify-center gap-2">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
  /** A list with nothing in it: what is missing and the next step. */
  defineProps<{
    icon: string
    title: string
    description?: string
    /** Inside a card, which already draws the surface. */
    flat?: boolean
  }>()
</script>
