<script setup lang="ts">
  defineProps<{ title: string; text: string }>()
</script>

<template>
  <section class="brand-surface bg-default">
    <div class="public-wrap py-10 lg:py-16">
      <h1 class="public-title">{{ title }}</h1>
      <p class="public-lead mt-4">{{ text }}</p>
      <div class="mt-8 flex flex-wrap gap-3">
        <slot />
      </div>
    </div>
  </section>
</template>
