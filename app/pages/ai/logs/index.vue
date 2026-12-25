<template>
  <UDashboardPanel id="ai-logs">
    <template #header>
      <UDashboardNavbar :title="t('ai_logs_list_title')" :ui="{ title: 'hidden!' }">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('ai_logs_list_title') }}
          </h1>
          <p class="text-sm text-muted">{{ t('ai_logs_list_subtitle') }}</p>
        </div>

        <ClientOnly>
          <SettingsAiUsageHistory hide-title />
        </ClientOnly>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => t.value('ai_logs_list_title'),
    meta: [
      {
        name: 'description',
        content: () => t.value('ai_logs_list_description')
      }
    ]
  })
</script>
