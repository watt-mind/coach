<template>
  <UDashboardPanel id="ai-logs">
    <template #header>
      <UDashboardNavbar :title="t('ai_logs_list_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-4 sm:p-6 space-y-6">
        <div>
          <h2 class="text-2xl font-bold tracking-tight text-highlighted">
            {{ t('ai_logs_list_heading') }}
          </h2>
          <p class="text-muted mt-1">{{ t('ai_logs_list_subtitle') }}</p>
        </div>

        <ClientOnly>
          <SettingsAiUsageHistory />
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
