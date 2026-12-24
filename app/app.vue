<script setup lang="ts">
  import { useTolgee } from '@tolgee/vue'

  const tolgee = useTolgee(['language'])
  const colorMode = useColorMode()

  const color = computed(() => (colorMode.value === 'dark' ? '#1b1718' : 'white'))

  const { isOpen, options } = useUpgradeModal()

  useHead({
    // Several pages already carry the brand in their own title, so only add it when missing.
    titleTemplate: (title?: string) =>
      !title || title === 'Coach Watts'
        ? 'Coach Watts'
        : /\bCoach Watts$/.test(title)
          ? title
          : `${title} - Coach Watts`,
    meta: [
      { charset: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { key: 'theme-color', name: 'theme-color', content: color }
    ],
    link: [
      { rel: 'icon', href: '/favicon.ico' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      { rel: 'manifest', href: '/manifest.json' }
    ],
    htmlAttrs: {
      lang: () => tolgee.value.getLanguage() || 'en'
    }
  })
</script>

<template>
  <UApp>
    <ImpersonationBanner />
    <ClientOnly>
      <CoachingBanner />
    </ClientOnly>
    <NuxtRouteAnnouncer />
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <ClientOnly>
      <UpgradeModal v-model:open="isOpen" v-bind="options" />
    </ClientOnly>
  </UApp>
</template>
