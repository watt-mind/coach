<template>
  <ClientOnly>
    <UButton
      :icon="isDark ? 'i-ph-moon-bold' : 'i-ph-sun-bold'"
      color="neutral"
      variant="ghost"
      :aria-label="isDark ? t('theme_to_light') : t('theme_to_dark')"
      @click="
        () => {
          isDark = !isDark
        }
      "
    />
    <template #fallback>
      <div class="w-8 h-8" />
    </template>
  </ClientOnly>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  const colorMode = useColorMode()

  const isDark = computed({
    get() {
      return colorMode.value === 'dark'
    },
    set() {
      colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark'
    }
  })
</script>
