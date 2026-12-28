<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { ChartMetric } from '#shared/workout-render-model'
  import WorkoutTimeline from '~/components/WorkoutTimeline.vue'
  import { getWorkIntervalRows, type PlannedBlock } from '~/utils/workout-execution'

  const props = defineProps<{
    workoutId: string
    recording?: Record<string, unknown> | null
    activityType?: string | null
    metric: ChartMetric
    plannedBlocks: PlannedBlock[]
    intervals: any[]
    formatValue: (value: number, metric: ChartMetric) => string
  }>()

  const { t } = useTranslate('workout')

  const VISIBLE_ROWS = 6
  const showAll = ref(false)

  function formatDifference(value: number, reference: number): string {
    const isPace = props.metric === 'pace'
    const difference = isPace
      ? Math.round((value / reference - 1) * 100)
      : Math.round(value) - Math.round(reference)
    const sign = difference > 0 ? '+' : difference < 0 ? '−' : '±'
    const unit = { power: ' W', hr: ' bpm', pace: '%' }[props.metric]
    return `${sign}${Math.abs(difference)}${unit}`
  }

  function formatLength(seconds: number): string {
    const rounded = Math.round(seconds)
    return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
  }

  const rows = computed(() =>
    getWorkIntervalRows(props.intervals, props.plannedBlocks, props.metric)
  )
  const visibleRows = computed(() =>
    showAll.value ? rows.value : rows.value.slice(0, VISIBLE_ROWS)
  )
  const hasTargets = computed(() => rows.value.some(({ target }) => target))
  const hasHeartRate = computed(
    () => props.metric !== 'hr' && rows.value.some(({ heartRate }) => heartRate)
  )

  const isSimilar = (a: number, b: number, tolerance: number) => Math.abs(a / b - 1) <= tolerance

  // Comparing the first with the last interval only says something when both had the same job.
  const lastAgainstFirst = computed(() => {
    const first = rows.value[0]
    const last = rows.value.at(-1)
    if (!first || !last || first === last) return null
    if (!isSimilar(last.duration, first.duration, 0.15)) return null
    if (first.target && last.target && !isSimilar(last.target, first.target, 0.03)) return null
    return formatDifference(last.average, first.average)
  })
</script>

<template>
  <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
    <h2 class="mb-3 text-lg font-semibold text-highlighted">{{ t('execution_title') }}</h2>
    <WorkoutTimeline
      :recording="recording"
      :workout-id="workoutId"
      :activity-type="activityType"
      :execution-metric="metric"
      :planned-blocks="plannedBlocks"
      :format-value="formatValue"
    />
    <UButton
      icon="i-ph-selection-bold"
      size="sm"
      variant="outline"
      color="neutral"
      class="mt-3"
      :to="`/workouts/${workoutId}/map`"
    >
      {{ t('section_analysis_open') }}
    </UButton>

    <div v-if="rows.length" class="mt-4 border-t border-default pt-4">
      <table class="w-full text-sm tabular-nums">
        <thead>
          <tr class="text-left text-muted">
            <th scope="col" class="pb-2 font-normal">{{ t('execution_interval') }}</th>
            <th scope="col" class="pb-2 text-right font-normal">{{ t('execution_average') }}</th>
            <th v-if="hasTargets" scope="col" class="pb-2 text-right font-normal">
              {{ t('execution_target') }}
            </th>
            <th
              v-if="hasHeartRate"
              scope="col"
              class="hidden pb-2 text-right font-normal sm:table-cell"
            >
              {{ t('intervals_card_hr') }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default">
          <tr v-for="row in visibleRows" :key="row.number">
            <td class="py-2 text-highlighted">
              {{ row.number }}
              <span class="ml-2 text-muted">{{ formatLength(row.duration) }}</span>
            </td>
            <td class="py-2 text-right font-semibold text-highlighted">
              {{ formatValue(row.average, metric) }}
            </td>
            <td v-if="hasTargets" class="py-2 text-right text-muted">
              <template v-if="row.target">
                {{ formatValue(row.target, metric) }}
                <span class="ml-2 text-default">{{
                  formatDifference(row.average, row.target)
                }}</span>
              </template>
            </td>
            <td v-if="hasHeartRate" class="hidden py-2 text-right text-muted sm:table-cell">
              {{ row.heartRate ? formatValue(row.heartRate, 'hr') : '–' }}
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="lastAgainstFirst" class="mt-2 text-sm text-muted">
        {{ t('execution_first_last') }}
        <span class="font-medium tabular-nums text-highlighted">{{ lastAgainstFirst }}</span>
      </p>
      <UButton
        v-if="rows.length > VISIBLE_ROWS && !showAll"
        color="neutral"
        variant="ghost"
        size="sm"
        class="mt-2 -ml-2"
        @click="showAll = true"
      >
        {{ t('execution_show_all', { count: rows.length }) }}
      </UButton>
    </div>
  </section>
</template>
