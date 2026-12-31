<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <h2 class="mb-3 text-base font-semibold text-highlighted">{{ t('highlights_header') }}</h2>
    <div class="grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4">
      <UiStatCard
        flat
        :loading="pending"
        :label="t('highlights_total_distance')"
        :value="data ? distanceValue(data.period.totalDistance) : '–'"
        :unit="distanceUnit"
      />
      <UiStatCard
        flat
        :loading="pending"
        :label="t('highlights_total_duration')"
        :value="formatDuration(data?.period.totalDuration)"
        :unit="t('highlights_hours')"
      />
      <UiStatCard
        flat
        :loading="pending"
        :label="t('highlights_training_load')"
        :value="formatNumber(data?.period.totalTSS)"
        :unit="t('highlights_points')"
      />
      <UiStatCard
        flat
        :loading="pending"
        :label="t('highlights_load_ratio')"
        :value="hasRatio ? formatNumber(data!.load.workloadRatio, 2) : '–'"
      >
        <template v-if="data" #badge>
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
    <div v-if="error" class="mt-3 flex flex-wrap items-center gap-2">
      <p class="text-sm text-muted" role="alert">{{ t('pmc_load_error') }}</p>
      <UButton size="sm" color="neutral" variant="outline" @click="refresh()">
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { useTranslate } from '@tolgee/vue'

  interface ActivityHighlightsResponse {
    period: { totalDuration: number; totalDistance: number; totalTSS: number }
    load: { chronicLoad: number; workloadRatio: number; hasEnoughHistory: boolean }
  }

  const props = defineProps<{
    period: number | string
    sport?: string
    tags?: string[]
  }>()

  const { t } = useTranslate('performance')
  const { distanceValue, distanceUnit } = useDistanceUnits()

  const fetchPage = usePageFetch()
  const { data, pending, error, refresh } = usePageData<ActivityHighlightsResponse>(
    () => `highlights:${props.period}:${props.sport}:${joinTagQuery(props.tags)}`,
    () =>
      fetchPage('/api/activity/highlights', {
        query: { days: props.period, sport: props.sport, tags: joinTagQuery(props.tags) }
      })
  )

  const formatDuration = (seconds: number | undefined) => {
    if (seconds === undefined) return '–'
    if (!seconds) return '0'
    return formatNumber(seconds / 3600, 1)
  }

  // After one or two weeks the long-term load is still near zero, and any session looks risky.
  // A ratio of 0 is a week off; it is unknown only without any long-term load.
  const hasRatio = computed(() =>
    Boolean(data.value?.load.chronicLoad && data.value.load.hasEnoughHistory)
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
