<script setup lang="ts">
  import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url'
  import tokens from '~~/shared/colors/tokens.json'
  const colorMode = useColorMode()

  const color = computed(() => tokens[colorMode.value === 'dark' ? 'dark' : 'light'].surface.canvas)

  const { language, uiLocale } = useInterfaceLanguage()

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
      // Text in the fallback font has other widths, so lines would move when the font arrives.
      {
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href: interLatin,
        crossorigin: 'anonymous'
      },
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
    <CookieConsent />
    <ImpersonationBanner />
    <ClientOnly>
      <CoachingBanner />
    </ClientOnly>
    <NuxtLoadingIndicator color="var(--ui-primary)" :height="2" :throttle="150" />
    <NuxtRouteAnnouncer />
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <ClientOnly>
      <UpgradeModal v-model:open="isOpen" v-bind="options" />
    </ClientOnly>
  </UApp>
</template>
