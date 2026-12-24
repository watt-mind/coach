<template>
  <span class="inline-flex shrink-0">
    <img
      src="/media/logo-lettering-light.svg"
      alt="Coach Watts"
      width="688"
      height="55"
      :loading="loading"
      decoding="async"
      class="w-auto object-contain dark:hidden"
      :class="lightClass"
    />
    <img
      src="/media/coach_watts_text_cropped.webp"
      alt="Coach Watts"
      width="702"
      height="135"
      :loading="loading"
      decoding="async"
      class="hidden w-auto object-contain dark:block"
      :class="darkClass"
    />
  </span>
</template>

<script setup lang="ts">
  /**
   * The lettering logo. Light mode shows only the letters; dark mode the version on its plate.
   * The plate and tagline make the dark file taller, so each version gets its own height class.
   */
  withDefaults(
    defineProps<{
      lightClass?: string
      darkClass?: string
      loading?: 'eager' | 'lazy'
    }>(),
    { lightClass: 'h-3.5', darkClass: 'h-7', loading: 'eager' }
  )
</script>
