<template>
  <UCard v-if="!hasReports && integrationStore.intervalsConnected">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-ph-list-bullets-bold" class="w-5 h-5 text-primary" />
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('analysis_progress_title') }}
        </h3>
      </div>
    </template>
    <ul class="space-y-4">
      <li class="flex items-start gap-3">
        <UIcon name="i-ph-check-circle-bold" class="w-5 h-5 text-primary mt-0.5 flex-shrink-0" />
        <span class="text-sm font-semibold text-default">
          {{ t('analysis_progress_account') }}
        </span>
      </li>
      <li class="flex items-start gap-3">
        <UIcon
          :name="
            integrationStore.intervalsConnected
              ? 'i-ph-check-circle-bold'
              : 'i-ph-circle-notch-bold'
          "
          :class="
            integrationStore.intervalsConnected
              ? 'text-primary w-5 h-5 mt-0.5 flex-shrink-0'
              : 'w-5 h-5 mt-0.5 flex-shrink-0 animate-spin text-dimmed'
          "
        />
        <span
          class="text-sm font-semibold"
          :class="integrationStore.intervalsConnected ? 'text-default' : 'text-muted'"
          >{{ t('data_sync_header') }}</span
        >
      </li>
      <li class="flex items-start gap-3">
        <UIcon
          :name="integrationStore.intervalsConnected ? 'i-ph-check-circle-bold' : 'i-ph-clock-bold'"
          :class="
            integrationStore.intervalsConnected
              ? 'text-primary w-5 h-5 mt-0.5 flex-shrink-0'
              : 'w-5 h-5 mt-0.5 flex-shrink-0 text-dimmed'
          "
        />
        <span
          class="text-sm font-semibold"
          :class="integrationStore.intervalsConnected ? 'text-default' : 'text-muted'"
          >{{ t('analysis_progress_history') }}</span
        >
      </li>
    </ul>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const integrationStore = useIntegrationStore()
  const userStore = useUserStore()

  const hasReports = computed(() => userStore.profile?.hasReports ?? false)
</script>
