<template>
  <div class="space-y-6">
    <header class="px-1 sm:px-0">
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('danger_zone_header') }}
      </h1>
      <p class="text-sm text-muted">
        {{ t('danger_zone_description') }}
      </p>
    </header>
    <SettingsDangerZone />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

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
