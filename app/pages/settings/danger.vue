<template>
  <div class="space-y-6">
    <UCard :ui="{ ...profileSettingsCardUi, body: 'hidden' }">
      <template #header>
        <h2 class="text-xl font-bold uppercase tracking-tight text-error">
          {{ t('danger_zone_header') }}
        </h2>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          {{ t('danger_zone_description') }}
        </p>
      </template>
    </UCard>
    <SettingsDangerZone />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  const { t } = useTranslate('settings')

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('danger_zone_header'),
      meta: [{ name: 'description', content: t.value('danger_zone_description') }]
    }))
  )
</script>
