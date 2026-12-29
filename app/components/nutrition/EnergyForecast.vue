<script setup lang="ts">
  /** The estimated fuel level around now, or over every day the server projected. */
  import { useTranslate } from '@tolgee/vue'
  import { useIntervalFn, useNow } from '@vueuse/core'

  const props = defineProps<{
    points: any[]
    journeyEvents?: any[]
    workouts?: any[]
    loading?: boolean
    highlightedDate?: string | null
    settings?: any
    intakeConfidence?: { measuredDays: number; totalDays: number; level: string } | null
    workoutsWithoutStart: any[]
  }>()

  defineEmits<{ 'open-settings': [] }>()

  const { t } = useTranslate('nutrition')

  const HOUR = 60 * 60 * 1000

  const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 60_000) })

  const range = ref<'day' | 'all'>('day')
  const dayCount = computed(() => new Set(props.points.map((point) => point.dateKey)).size)
  const ranges = computed(() => [
    { label: t.value('range_hours', { count: 24 }), value: 'day' },
    { label: t.value('range_days', { count: dayCount.value }), value: 'all' }
  ])

  const shownPoints = computed<any[]>((shown) => {
    if (range.value === 'all') return props.points
    const time = now.value.getTime()
    const around = props.points.filter(
      ({ timestamp }) => timestamp >= time - 8 * HOUR && timestamp <= time + 16 * HOUR
    )
    const next = around.length ? around : props.points
    // The same points again must not redraw the chart every minute.
    const isSame = shown?.length === next.length && next.every((point, i) => point === shown[i])
    return isSame ? shown : next
  })

  const levelNow = computed(() => {
    const time = now.value.getTime()
    const point = props.points.findLast(({ timestamp }) => timestamp <= time)
    return Number.isFinite(point?.level) ? Math.round(point.level) : null
  })

  const isCalibrating = computed(() => props.intakeConfidence?.level === 'inferred')
  // A guess stays closed until the athlete asks for it.
  const showsGuess = ref(false)
  const showsChart = computed(() => props.loading || !isCalibrating.value || showsGuess.value)

  /** Most days are inferred from the plan. An assumed curve must not read as a measured one. */
  const confidenceNote = computed(() => {
    const confidence = props.intakeConfidence
    if (!confidence?.totalDays || confidence.level === 'measured') return ''
    return t.value(confidence.level === 'inferred' ? 'intake_inferred' : 'intake_partial', {
      measured: confidence.measuredDays,
      total: confidence.totalDays
    })
  })
</script>

<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <div class="flex items-start justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold text-highlighted">{{ t('fuel_levels_title') }}</h2>
        <p v-if="isCalibrating" class="text-sm text-muted">{{ t('fuel_level_calibrating') }}</p>
        <p v-else-if="levelNow !== null" class="text-sm tabular-nums text-muted">
          {{ t('fuel_level_now', { percent: levelNow }) }}
        </p>
      </div>
      <UButton
        v-if="!showsChart && !loading"
        color="neutral"
        variant="outline"
        size="sm"
        class="shrink-0"
        @click="showsGuess = true"
      >
        {{ t('fuel_level_show_estimate') }}
      </UButton>
      <div v-else-if="!loading" class="flex shrink-0 items-center gap-1">
        <UTabs v-model="range" :items="ranges" :content="false" size="xs" class="w-auto" />
        <UButton
          :aria-label="$t({ key: 'a11y_settings', ns: 'common' })"
          icon="i-ph-gear-six-bold"
          color="neutral"
          variant="ghost"
          size="sm"
          @click="$emit('open-settings')"
        />
      </div>
    </div>

    <USkeleton v-if="loading" class="mt-4 h-[200px] w-full sm:h-[240px]" />
    <ClientOnly v-else-if="showsChart && points.length">
      <NutritionMultiDayEnergyChart
        :key="`${range}-${JSON.stringify(settings)}`"
        class="mt-4"
        :points="shownPoints"
        :journey-events="journeyEvents"
        :workouts="workouts"
        :highlighted-date="highlightedDate"
        :settings="settings"
      />
      <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span class="inline-flex items-center gap-1.5">
          <span class="w-4 border-t-2 border-dashed border-data-blue" />
          {{ t('horizon_legend_projected') }}
        </span>
        <template v-if="range === 'day'">
          <span class="inline-flex items-center gap-1.5">
            <span class="size-2.5 rounded-full bg-data-green" />{{ t('chart_food_logged') }}
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="size-2.5 rounded-full border-2 border-data-green" />
            {{ t('chart_planned_meal') }}
          </span>
        </template>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rotate-45 bg-data-orange" />{{ t('horizon_legend_workout') }}
        </span>
      </div>
    </ClientOnly>
    <p v-else-if="showsChart" class="mt-4 text-sm text-muted">{{ t('horizon_empty') }}</p>

    <p
      v-if="showsChart && confidenceNote"
      class="mt-3 text-sm text-muted"
      data-testid="intake-confidence"
    >
      {{ confidenceNote }}
    </p>
    <NutritionMissingStartTimes :workouts="workoutsWithoutStart" class="mt-2" />
  </section>
</template>
