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
            <span class="block text-sm text-muted">
              {{ item.label }} · {{ personalBestLabel(tp, item.pb.type) }}
            </span>
          </span>
          <span class="text-lg font-semibold tabular-nums text-highlighted">
            {{ formatValue(item.pb) }}
            <span v-if="item.pb.unit !== 's'" class="text-sm font-normal text-muted">
              {{ item.pb.unit === 'm' ? elevationUnit : item.pb.unit }}
            </span>
          </span>
          <span class="shrink-0 text-right text-sm tabular-nums text-muted">
            {{ bestDate(item.pb.date) }}
          </span>
        </ULink>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { personalBestLabel, personalBestTime } from '~/utils/personal-bests'

  const { t } = useTranslate('performance')
  const { t: tp } = useTranslate('profile')
  const { formatLocalizedDate } = useLocalizedDate()
  const { formatUserDate, timezone } = useFormat()
  const { elevationUnit, elevationValue } = useDistanceUnits()

  const props = defineProps<{
    personalBests: any[]
  }>()

  // The first type that exists stands for its sport.
  const PREFERRED: Record<string, string[]> = {
    RUN: ['RUN_5K', 'RUN_1K', 'RUN_POWER_20M'],
    CYCLE: ['POWER_20M', 'POWER_60M'],
    SWIM: [],
    WHEELCHAIR: ['WHEELCHAIR_POWER_20M'],
    HANDCYCLE: ['HANDCYCLE_POWER_20M']
  }

  const summaryItems = computed(() => {
    const categories = [
      { id: 'RUN', label: t.value('bests_summary_running') },
      { id: 'CYCLE', label: t.value('bests_summary_cycling') },
      { id: 'SWIM', label: t.value('bests_summary_swimming') },
      { id: 'WHEELCHAIR', label: t.value('bests_summary_wheelchair') },
      { id: 'HANDCYCLE', label: t.value('bests_summary_handcycle') }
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

  /** The year shows only for a best of an earlier year. */
  function bestDate(date: string) {
    const yearOf = (value: string | Date) => formatUserDate(value, timezone.value, 'yyyy')
    return formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      year: yearOf(date) === yearOf(new Date()) ? undefined : 'numeric',
      timeZone: timezone.value
    })
  }

  function formatValue(pb: any) {
    if (pb.unit === 'm') return formatNumber(elevationValue(pb.value))
    if (pb.unit === 's') return personalBestTime(pb.value)
    return `${Math.round(pb.value)}`
  }
</script>
