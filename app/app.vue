<script setup lang="ts">
  import { useTolgee } from '@tolgee/vue'
  import { de, en, es, fr, hu, it, ja, nl, ru, zh_cn } from '@nuxt/ui/locale'

  const colorMode = useColorMode()

  const color = computed(() => (colorMode.value === 'dark' ? '#1b1718' : 'white'))

  // The language of the interface, for screen readers, hyphenation and the words that the
  // components of Nuxt UI bring themselves ("Close", "Next page").
  const tolgee = useTolgee(['language'])
  const uiLocales: Record<string, typeof en> = { de, en, es, fr, hu, it, ja, nl, ru, zh: zh_cn }
  const language = computed(() => {
    const current = tolgee.value.getLanguage() ?? 'en'
    return current in uiLocales ? current : 'en'
  })
  const uiLocale = computed(() => uiLocales[language.value] ?? en)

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
      lang: language
    }
  })
</script>

<template>
  <UApp :locale="uiLocale">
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
