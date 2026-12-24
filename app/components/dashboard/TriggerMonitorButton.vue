<template>
  <UTooltip :text="t('navbar_tasks_tooltip')" :content="{ side: 'bottom' }">
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      icon="i-ph-queue-bold"
      :aria-label="
        activeRunCount > 0 ? `${t('navbar_tasks')}, ${activeRunCount}` : t('navbar_tasks')
      "
      @click="
        () => {
          void toggle()
        }
      "
    >
      <template v-if="activeRunCount > 0" #trailing>
        <UBadge color="primary" size="xs" :ui="{ base: 'rounded-full' }" class="-ml-1">
          {{ activeRunCount }}
        </UBadge>
      </template>
    </UButton>
  </UTooltip>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const { activeRunCount } = useUserRunsState()
  const { toggle } = useTriggerMonitor()
</script>
