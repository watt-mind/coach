<template>
  <span class="inline-flex shrink-0">
    <img
      v-if="!onDark"
      :src="lightLettering"
      alt="Coach Watts"
      width="688"
      height="55"
      decoding="async"
      class="w-auto object-contain dark:hidden"
      :class="sizeClass"
    />
    <img
      :src="darkLettering"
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
  // Part of the page instead of a file of its own: the logo is there with the first drawing.
  import darkLettering from '~/assets/brand/logo-lettering-dark.svg?inline'
  import lightLettering from '~/assets/brand/logo-lettering-light.svg?inline'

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
