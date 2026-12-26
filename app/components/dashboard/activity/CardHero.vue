<template>
  <div
    v-press
    class="group cursor-pointer pb-4"
    @click="
      () => {
        void $emit('click')
      }
    "
  >
    <div class="flex justify-between items-start">
      <div class="flex flex-col gap-1">
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-heart-bold" class="size-5 shrink-0 text-primary" />
          <h3
            class="text-sm font-medium text-highlighted transition-colors group-hover:text-primary"
          >
            {{ item.type === 'wellness' ? t('activity_wellness_check') : item.title }}
          </h3>
          <UiDataAttribution
            v-if="item.source === 'garmin'"
            provider="garmin"
            :device-name="item.deviceName"
            mode="minimal"
          />
        </div>
        <span class="text-xs font-medium text-muted ml-7">{{ dateLabel }}</span>
      </div>

      <!-- Primary Metric: Recovery -->
      <div v-if="recoveryMetric" class="text-right">
        <div class="text-xl font-semibold leading-none tabular-nums text-highlighted">
          {{ recoveryMetric.value }}
        </div>
        <div class="text-xs mt-1 text-muted">
          {{ t('activity_card_recovery') }}
        </div>
      </div>
    </div>

    <!-- Secondary Metrics -->
    <div class="flex items-center gap-4 sm:gap-6 ml-7 mt-3 flex-wrap">
      <div v-for="metric in secondaryMetrics" :key="metric.label" class="flex flex-col gap-0.5">
        <div class="flex items-center gap-1.5">
          <span class="text-xs font-medium text-muted leading-none">{{
            metricLabel(metric.label)
          }}</span>
        </div>
        <span class="text-xs font-medium text-highlighted">{{
          activityDetailValue(metric.label, String(metric.value))
        }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { computed } from 'vue'
  import { activityDetailValue } from '~/utils/activity-detail'

  const props = defineProps<{
    item: any
    dateLabel: string
  }>()

  const { t } = useTranslate('dashboard')

  // The API names metrics in English; these are the ones it sends for a wellness entry.
  const METRIC_KEYS: Record<string, string> = {
    Sleep: 'activity_metric_sleep',
    Stress: 'activity_metric_stress',
    Fatigue: 'activity_metric_fatigue',
    Mood: 'activity_metric_mood'
  }
  const metricLabel = (label: string) => (METRIC_KEYS[label] ? t.value(METRIC_KEYS[label]!) : label)

  defineEmits(['click'])

  const recoveryMetric = computed(() => {
    return props.item.details.find((d: any) => d.label === 'Recovery')
  })

  const secondaryMetrics = computed(() => {
    // Filter out Recovery and limit to 4 items
    // Common labels: Sleep, HRV, RHR, Stress
    const desiredOrder = ['Sleep', 'HRV', 'RHR', 'Stress']
    return props.item.details
      .filter((d: any) => d.label !== 'Recovery')
      .sort((a: any, b: any) => {
        const indexA = desiredOrder.indexOf(a.label)
        const indexB = desiredOrder.indexOf(b.label)
        return (indexA === -1 ? 999 : indexA) - (indexB === -1 ? 999 : indexB)
      })
      .slice(0, 4)
  })
</script>
