<template>
  <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
    <UiStatCard
      v-for="key in metricOrder"
      :key="key"
      :label="metricCards[key].label"
      :value="metricValueLabel(key)"
      :unit="metricValueLabel(key) !== '-' ? metricCards[key].unit : ''"
      :icon="metricCards[key].icon"
      :icon-class="metricCards[key].iconClass"
      clickable
      @click="
        () => {
          void emit('open-metric', key)
        }
      "
    >
      <template v-if="metricTrend(key)">
        <UIcon :name="metricTrend(key)!.icon" class="size-3" :class="metricTrend(key)!.color" />
        <span :class="metricTrend(key)!.color">{{ trendLabel(key) }}</span>
      </template>
      <span v-else class="text-muted">{{ t('metrics_no_baseline') }}</span>
    </UiStatCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { TrendType } from '~/composables/useTrend'

  const { t } = useTranslate('workout')

  type MetricKey = 'totalWorkouts' | 'analyzedWorkouts' | 'avgScore' | 'totalHours'
  type TrendItem = { previous: number; type?: TrendType }

  const props = defineProps<{
    totalWorkouts: number
    analyzedWorkouts: number
    avgScore: number | null
    totalHours: number
    trends?: {
      totalWorkouts?: TrendItem
      analyzedWorkouts?: TrendItem
      avgScore?: TrendItem
      totalHours?: TrendItem
    }
  }>()

  const emit = defineEmits<{
    'open-metric': [metric: MetricKey]
  }>()

  const { calculateTrend } = useTrend()

  const metricOrder: MetricKey[] = ['totalWorkouts', 'analyzedWorkouts', 'avgScore', 'totalHours']

  const metricCards = computed(() => ({
    totalWorkouts: {
      label: t.value('metrics_total_workouts'),
      icon: 'i-ph-chart-bar-bold',
      iconClass: 'text-info',
      unit: ''
    },
    analyzedWorkouts: {
      label: t.value('metrics_ai_analyzed'),
      icon: 'i-ph-sparkle-bold',
      iconClass: 'text-success',
      unit: ''
    },
    avgScore: {
      label: t.value('metrics_avg_score'),
      icon: 'i-ph-star-bold',
      iconClass: 'text-warning',
      unit: ''
    },
    totalHours: {
      label: t.value('metrics_total_volume'),
      icon: 'i-ph-clock-bold',
      iconClass: 'text-muted',
      unit: 'h'
    }
  }))

  function metricValue(key: MetricKey): number | null {
    if (key === 'totalWorkouts') return props.totalWorkouts
    if (key === 'analyzedWorkouts') return props.analyzedWorkouts
    if (key === 'avgScore') return props.avgScore
    return props.totalHours
  }

  function metricValueLabel(key: MetricKey): string {
    const value = metricValue(key)
    if (value === null) return '-'
    if (key === 'avgScore') return formatNumber(value, Number.isInteger(value) ? 0 : 1)
    // Under ten hours a whole number hides most of the training: 32 minutes read "1 h".
    if (key === 'totalHours') return formatNumber(value, value < 10 ? 1 : 0)
    return formatNumber(value)
  }

  function metricTrend(key: MetricKey) {
    const current = metricValue(key)
    const previous = props.trends?.[key]?.previous
    if (current === null || typeof previous !== 'number' || previous <= 0) return null
    return calculateTrend(current, previous, props.trends?.[key]?.type || 'higher-is-better', 1)
  }

  function trendLabel(key: MetricKey): string {
    const trend = metricTrend(key)
    if (!trend) return t.value('metrics_no_baseline')
    const sign = trend.percent > 0 ? '+' : ''
    return t.value('metrics_vs_prev', { percent: `${sign}${Math.round(trend.percent)}` })
  }
</script>
