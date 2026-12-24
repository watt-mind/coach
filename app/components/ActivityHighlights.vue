<template>
  <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 px-4 sm:px-0 sm:gap-4">
    <UiStatCard
      :label="t('highlights_total_distance')"
      :value="distanceValue(data?.period.totalDistance)"
      :unit="distanceUnit"
      icon="i-heroicons-map"
      icon-class="text-blue-500"
    />
    <UiStatCard
      :label="t('highlights_total_duration')"
      :value="formatDuration(data?.period.totalDuration)"
      :unit="t('highlights_hours')"
      icon="i-heroicons-clock"
      icon-class="text-emerald-500"
    />
    <UiStatCard
      :label="t('highlights_training_load')"
      :value="Math.round(data?.period.totalTSS || 0)"
      :unit="t('highlights_points')"
      icon="i-heroicons-bolt"
      icon-class="text-purple-500"
    />
    <UiStatCard
      :label="t('highlights_load_ratio')"
      :value="data?.load.workloadRatio?.toFixed(2) || '0.00'"
    >
      <template #icon>
        <UTooltip :text="t('highlights_load_ratio_help')">
          <UIcon name="i-heroicons-information-circle" class="size-4 shrink-0 text-dimmed" />
        </UTooltip>
      </template>
      <template #badge>
        <UBadge
          :color="getACWRBadgeColor(data?.load.workloadRatio)"
          size="sm"
          variant="subtle"
          class="ml-1"
        >
          {{ getACWRStatus(data?.load.workloadRatio) }}
        </UBadge>
      </template>
    </UiStatCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('performance')

  const { distanceValue, distanceUnit } = useDistanceUnits()
  interface ActivityHighlightsResponse {
    period: {
      days: number
      totalDuration: number
      totalDistance: number
      totalTSS: number
      workoutCount: number
      avgTSS: number
    }
    load: {
      acuteLoad: number
      chronicLoad: number
      workloadRatio: number
    }
  }

  const props = defineProps<{
    period: number | string
    sport?: string
    tags?: string[]
  }>()

  const { data, refresh } = await useFetch<ActivityHighlightsResponse, Error, string & {}>(
    '/api/activity/highlights',
    {
      query: computed(() => ({
        days: props.period,
        sport: props.sport,
        tags: props.tags?.join(',')
      }))
    }
  )

  const formatDuration = (seconds: number | undefined) => {
    if (!seconds) return '0'
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    return `${hours}:${minutes.toString().padStart(2, '0')}`
  }

  const getACWRBadgeColor = (ratio: number | undefined) => {
    if (!ratio) return 'neutral'
    if (ratio >= 0.8 && ratio <= 1.3) return 'primary'
    if (ratio > 1.5) return 'error'
    if (ratio < 0.8) return 'warning'
    return 'orange' as any
  }

  const getACWRStatus = (ratio: number | undefined) => {
    if (!ratio) return t.value('highlights_no_data')
    if (ratio >= 0.8 && ratio <= 1.3) return t.value('highlights_optimal')
    if (ratio > 1.5) return t.value('highlights_high_risk')
    if (ratio < 0.8) return t.value('highlights_low_load')
    return t.value('highlights_caution')
  }
</script>
