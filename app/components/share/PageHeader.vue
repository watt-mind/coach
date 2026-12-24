<!-- Top of a shared page: who shared it, what it is, and its date. -->
<template>
  <section class="brand-surface bg-default">
    <div class="public-wrap py-8 lg:py-12">
      <div class="flex items-center gap-2 text-sm text-muted">
        <UAvatar v-if="image !== undefined" :src="image || undefined" :alt="name || ''" size="xs" />
        <span>{{ byline }}</span>
      </div>
      <h1 class="public-title mt-4 max-w-[24ch] break-words">{{ title }}</h1>
      <div
        v-if="$slots.default"
        class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-muted empty:hidden"
      >
        <slot />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
  defineProps<{
    byline: string
    title: string
    /** `null` shows the placeholder, leaving it out shows no picture. */
    image?: string | null
    name?: string | null
  }>()
</script>
