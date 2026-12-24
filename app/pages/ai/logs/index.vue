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
      <div class="space-y-4">
        <p class="px-1 text-sm text-muted sm:px-0">{{ t('ai_logs_list_subtitle') }}</p>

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
