<script setup lang="ts">
  defineProps<{ title: string; intro?: string | null }>()
</script>

<template>
  <section class="brand-surface public-section bg-default">
    <div class="public-wrap">
      <h2 class="public-heading break-words">{{ title }}</h2>
      <p v-if="intro" class="public-lead mt-4 break-words">{{ intro }}</p>
      <div class="mt-8">
        <slot />
      </div>
    </div>
  </section>
</template>
