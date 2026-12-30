<template>
  <UiFold :title="t('settings_modal_efficiency')" :summary="summary" section-id="efficiency">
    <div class="flex justify-end">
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
    <template v-else>
      <EfficiencyTrendChart
        :trends="trends"
        :loading="pending"
        :settings="settings"
        :metric="data?.metric"
        :total="data?.total"
      />
      <p v-if="data?.total && !pending" class="mt-3 text-xs text-muted">
        {{
          t(data.metric === 'pace' ? 'efficiency_basis_pace' : 'efficiency_basis_power', {
            sport: activityTypeLabel(data.sport),
            shown: trends.length,
            total: data.total
          })
        }}
      </p>
    </template>
  </UiFold>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { useTranslate } from '@tolgee/vue'
  import EfficiencyTrendChart from '~/components/EfficiencyTrendChart.vue'
  import { useEnumLabel } from '~/composables/useEnumLabel'

  const props = defineProps<{
    settings: any
    period: number | string
    periodLabel: string
    sport?: string
    tags?: string[]
  }>()

  defineEmits(['settings'])

  const { t } = useTranslate('performance')
  const { enumLabel, activityTypeLabel } = useEnumLabel()

  const { data, pending, error, refresh } = (useFetch as any)('/api/scores/efficiency-trends', {
    server: false,
    lazy: true,
    query: computed(() => ({
      days: props.period,
      sport: props.sport,
      tags: joinTagQuery(props.tags)
    }))
  }) as { data: Ref<any>; pending: Ref<boolean>; error: Ref<unknown>; refresh: () => Promise<void> }

  const trends = computed<any[]>(() => data.value?.trends ?? [])

  // The average of the last few efforts against the first few.
  const direction = computed(() => {
    const size = Math.min(3, Math.floor(trends.value.length / 3))
    if (!size) return null
    const average = (values: any[]) =>
      values.reduce((sum, item) => sum + (item.metersPerBeat ?? item.efficiencyFactor), 0) /
      values.length
    const start = average(trends.value.slice(0, size))
    const change = (average(trends.value.slice(-size)) - start) / start
    if (change > 0.02) return 'IMPROVING'
    return change < -0.02 ? 'DECLINING' : 'STABLE'
  })

  const summary = computed(() =>
    [
      direction.value && enumLabel(direction.value),
      data.value?.sport && activityTypeLabel(data.value.sport),
      props.periodLabel
    ]
      .filter(Boolean)
      .join(' · ')
  )
</script>
