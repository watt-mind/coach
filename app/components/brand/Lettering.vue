<template>
  <span class="inline-flex shrink-0">
    <img
      v-if="!onDark"
      src="/media/logo-lettering-light.svg"
      alt="Coach Watts"
      width="688"
      height="55"
      decoding="async"
      class="w-auto object-contain dark:hidden"
      :class="sizeClass"
    />
    <img
      src="/media/logo-lettering-dark.svg"
      alt="Coach Watts"
      width="688"
      height="55"
      decoding="async"
      class="w-auto object-contain"
      :class="[sizeClass, !onDark && 'hidden dark:block']"
    />
  </span>
</template>

<script setup lang="ts">
  /** The lettering logo: dark letters on light pages, white and bright green on dark ones. */
  withDefaults(
    defineProps<{
      sizeClass?: string
      /** The surface is dark in both modes, such as the menu. */
      onDark?: boolean
    }>(),
    { sizeClass: 'h-3.5', onDark: false }
  )
</script>
