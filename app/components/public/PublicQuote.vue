<script setup lang="ts">
  defineProps<{ quote: string; name: string; role?: string | null }>()
</script>

<template>
  <figure class="border-t border-accented pt-5">
    <blockquote class="text-lg leading-relaxed break-words text-highlighted">
      “{{ quote }}”
    </blockquote>
    <figcaption class="mt-3">
      <span class="font-semibold text-highlighted">{{ name }}</span>
      <span v-if="role" class="block text-sm text-muted">{{ role }}</span>
    </figcaption>
  </figure>
</template>
