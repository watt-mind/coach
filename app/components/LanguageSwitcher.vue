<script setup lang="ts">
  import { useTolgee, useTranslate } from '@tolgee/vue'
  import { LOCALE_COOKIE_NAME } from '#shared/ui-locale'
  import {
    isLocalizedPublicPath,
    publicPathForLocale,
    splitLocalePath
  } from '#shared/public-locale'

  const { t } = useTranslate('common')
  const tolgee = useTolgee(['language'])
  const route = useRoute()
  const localeCookie = useCookie(LOCALE_COOKIE_NAME, { maxAge: 60 * 60 * 24 * 365 })

  const languageOptions = [
    { value: 'de', label: 'Deutsch' },
    { value: 'en', label: 'English' },
    { value: 'es', label: 'Español' },
    { value: 'fr', label: 'Français' },
    { value: 'hu', label: 'Magyar' },
    { value: 'it', label: 'Italiano' },
    { value: 'ja', label: '日本語' },
    { value: 'nl', label: 'Nederlands' },
    { value: 'ru', label: 'Русский' },
    { value: 'zh', label: '中文' }
  ]

  async function changeLanguage(language: string) {
    localeCookie.value = language
    await tolgee.value.changeLanguage(language)

    // A public page has one address per language, so the address changes with it.
    const { path } = splitLocalePath(route.path)
    if (isLocalizedPublicPath(path)) {
      await navigateTo(
        { path: publicPathForLocale(path, language), query: route.query, hash: route.hash },
        { replace: true }
      )
    }
  }
</script>

<template>
  <USelect
    :model-value="tolgee.getLanguage() || 'en'"
    :items="languageOptions"
    value-key="value"
    label-key="label"
    class="min-w-32"
    variant="ghost"
    :aria-label="t('nav.language')"
    :ui="{ item: 'cursor-pointer' }"
    @update:model-value="(language: string) => void changeLanguage(language)"
  />
</template>
