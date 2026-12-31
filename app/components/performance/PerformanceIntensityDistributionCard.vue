<template>
  <UiFold :title="t('intensity_dist_title')" :summary="summary" section-id="distribution">
    <div class="mb-3 flex items-center justify-end gap-2">
      <USelect
        v-model="period"
        :aria-label="$t({ key: 'time_period', ns: 'a11y' })"
        :items="periodOptions"
        class="w-36"
        size="xs"
        color="neutral"
        variant="outline"
      />
      <UButton
        :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
        icon="i-ph-gear-six-bold"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="$emit('settings')"
      />
    </div>
    <div v-if="error && !pending" class="space-y-2 py-4">
      <p class="text-sm text-muted" role="alert">{{ t('pmc_load_error') }}</p>
      <UButton size="sm" color="neutral" variant="outline" @click="refresh()">
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>
    <WeeklyZoneChart
      v-else
      v-model:type="zoneType"
      :source="{ data, pending }"
      :settings="settings"
    />
  </UiFold>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { useTranslate } from '@tolgee/vue'
  import WeeklyZoneChart, { type WeeklyZonesResponse } from '~/components/WeeklyZoneChart.vue'

  const { t } = useTranslate('performance')

  const props = defineProps<{
    settings: any
    periodOptions: Array<{ label: string; value: number | string }>
    sport?: string
    tags?: string[]
  }>()

  const period = defineModel<number | string>('period', { required: true })

  defineEmits(['settings'])

  const fetchPage = usePageFetch()
  const { data, pending, error, refresh } = usePageData<any>(
    () => `weekly-zones:${period.value}:${props.sport}:${joinTagQuery(props.tags)}`,
    () =>
      fetchPage('/api/analytics/weekly-zones', {
        query: { weeks: period.value, sport: props.sport, tags: joinTagQuery(props.tags) }
      })
  )

  const zoneType = ref<'power' | 'hr' | null>(null)

  // Share of the time spent in zones 1 and 2, of the measurement the chart shows: the picked one,
  // or else power, or else heart rate.
  const easyShare = computed(() => {
    const types = zoneType.value ? [zoneType.value] : (['power', 'hr'] as const)
    for (const type of types) {
      const zones = (data.value?.weeks ?? []).map(
        (week: Record<string, any>): number[] => week[`${type}Zones`]
      )
      const total = zones.flat().reduce((sum: number, value: number) => sum + value, 0)
      if (!total) continue
      const easy = zones.reduce(
        (sum: number, week: number[]) => sum + (week[0] || 0) + (week[1] || 0),
        0
      )
      return Math.round((easy / total) * 100)
    }
    return null
  })

  const summary = computed(() => {
    const label = props.periodOptions.find((option) => option.value === period.value)?.label ?? ''
    if (easyShare.value === null) return label
    return `${t.value('intensity_easy_share', { share: easyShare.value })} · ${label}`
  })
</script>
