<script setup lang="ts">
  defineProps<{
    title: string
    intro?: string | null
    eyebrow?: string | null
    /** Content under the heading instead of beside it. */
    wide?: boolean
  }>()
</script>

<template>
  <section class="public-section">
    <div
      class="public-wrap grid gap-8"
      :class="
        wide ? 'grid-cols-1' : '@4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @4xl:gap-x-[6vw]'
      "
    >
      <div class="min-w-0">
        <p v-if="eyebrow" class="mb-3 font-semibold text-primary">{{ eyebrow }}</p>
        <h2 class="public-heading break-words">{{ title }}</h2>
        <p v-if="intro" class="public-lead mt-4 break-words">{{ intro }}</p>
        <slot name="aside" />
      </div>
      <div class="min-w-0">
        <slot />
      </div>
    </div>
  </section>
</template>
