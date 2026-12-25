<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <h2 class="mb-3 text-base font-semibold text-highlighted">{{ t('highlights_header') }}</h2>
    <div class="grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4">
      <UiStatCard
        flat
        :label="t('highlights_total_distance')"
        :value="distanceValue(data?.period.totalDistance)"
        :unit="distanceUnit"
      />
      <UiStatCard
        flat
        :label="t('highlights_total_duration')"
        :value="formatDuration(data?.period.totalDuration)"
        :unit="t('highlights_hours')"
      />
      <UiStatCard
        flat
        :label="t('highlights_training_load')"
        :value="Math.round(data?.period.totalTSS || 0)"
        :unit="t('highlights_points')"
      />
      <UiStatCard
        flat
        :label="t('highlights_load_ratio')"
        :value="hasRatio ? data!.load.workloadRatio.toFixed(2) : '–'"
      >
        <template #badge>
          <UBadge :color="ratio.color" size="sm" variant="subtle" class="ml-1">
            {{ ratio.label }}
          </UBadge>
          <UTooltip :text="t('highlights_load_ratio_help')">
            <UIcon
              name="i-ph-info-bold"
              class="size-4 shrink-0 self-center text-dimmed"
              tabindex="0"
              role="img"
              :aria-label="t('highlights_load_ratio_help')"
            />
          </UTooltip>
        </template>
      </UiStatCard>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  interface ActivityHighlightsResponse {
    period: { totalDuration: number; totalDistance: number; totalTSS: number }
    load: { workloadRatio: number; hasEnoughHistory: boolean }
  }

  const props = defineProps<{
    period: number | string
    sport?: string
    tags?: string[]
  }>()

  const { t } = useTranslate('performance')
  const { distanceValue, distanceUnit } = useDistanceUnits()

  const { data } = await useFetch<ActivityHighlightsResponse, Error, string & {}>(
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

  // After one or two weeks the long-term load is still near zero, and any session looks risky.
  const hasRatio = computed(() =>
    Boolean(data.value?.load.workloadRatio && data.value.load.hasEnoughHistory)
  )

  const ratio = computed(() => {
    if (!hasRatio.value) {
      return { color: 'neutral' as const, label: t.value('highlights_too_little_data') }
    }
    const value = data.value!.load.workloadRatio
    if (value > 1.5) return { color: 'error' as const, label: t.value('highlights_high_risk') }
    if (value < 0.8) return { color: 'warning' as const, label: t.value('highlights_low_load') }
    if (value > 1.3) return { color: 'warning' as const, label: t.value('highlights_caution') }
    return { color: 'primary' as const, label: t.value('highlights_optimal') }
  })
</script>
