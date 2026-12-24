<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-base font-semibold text-highlighted">{{ t('bests_header') }}</h2>
      <ULink
        to="/performance/bests"
        class="inline-flex min-h-8 items-center gap-1 text-sm font-medium text-primary hover:underline"
      >
        {{ t('bests_summary_full_case') }}
        <UIcon name="i-ph-arrow-right-bold" class="size-3.5" />
      </ULink>
    </div>

    <ul class="mt-2 divide-y divide-default">
      <li v-for="item in summaryItems" :key="item.id">
        <ULink to="/performance/bests" class="flex items-center gap-3 py-2.5">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm text-muted">
              {{ item.label }} · {{ formatType(item.pb.type) }}
            </span>
          </span>
          <span class="text-lg font-semibold tabular-nums text-highlighted">
            {{ formatValue(item.pb) }}
            <span v-if="item.pb.unit !== 's'" class="text-sm font-normal text-muted">
              {{ item.pb.unit === 'm' ? elevationUnit : item.pb.unit }}
            </span>
          </span>
          <span class="w-24 text-right text-sm tabular-nums text-muted">
            {{
              formatLocalizedDate(item.pb.date, { month: 'short', day: 'numeric', year: '2-digit' })
            }}
          </span>
        </ULink>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('performance')
  const { formatLocalizedDate } = useLocalizedDate()
  const { elevationUnit, elevationValue } = useDistanceUnits()

  const props = defineProps<{
    personalBests: any[]
  }>()

  // The first type that exists stands for its sport.
  const PREFERRED: Record<string, string[]> = {
    RUN: ['RUN_5K', 'RUN_1K'],
    CYCLE: ['POWER_20M', 'POWER_60M'],
    SWIM: []
  }

  const summaryItems = computed(() => {
    const categories = [
      { id: 'RUN', label: t.value('bests_summary_running') },
      { id: 'CYCLE', label: t.value('bests_summary_cycling') },
      { id: 'SWIM', label: t.value('bests_summary_swimming') }
    ]
    return categories.flatMap((category) => {
      const bests = props.personalBests.filter((pb) => pb.category === category.id)
      if (!bests.length) return []
      const preferred = PREFERRED[category.id]!.map((type) =>
        bests.find((pb) => pb.type === type)
      ).find(Boolean)
      return [{ ...category, pb: preferred ?? bests[0] }]
    })
  })

  function formatValue(pb: any) {
    if (pb.unit === 'm') return `${elevationValue(pb.value)}`
    if (pb.unit === 's') {
      const mins = Math.floor(pb.value / 60)
      const secs = Math.floor(pb.value % 60)
      return `${mins}:${secs.toString().padStart(2, '0')}`
    }
    return `${Math.round(pb.value)}`
  }

  function formatType(type: string) {
    return type
      .replace(/_/g, ' ')
      .replace('RUN ', '')
      .replace(/POWER (.*)/, (_, value) => t.value('bests_summary_peak', { value }))
      .replace('ELEVATION GAIN', t.value('bests_summary_max_climb'))
  }
</script>
