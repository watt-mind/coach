<template>
  <div class="w-full">
    <div
      v-if="loading"
      class="flex h-52 flex-col items-center justify-center gap-4 sm:h-[300px]"
      role="status"
    >
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-primary" />
      <p class="text-xs font-medium text-muted">{{ t('pace_curve_loading') }}</p>
    </div>

    <div v-else-if="hasFailed" class="flex h-24 flex-col items-center justify-center gap-3">
      <p class="text-center text-sm text-muted">{{ t('pace_curve_load_failed') }}</p>
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-ph-arrows-clockwise-bold"
        @click="load()"
      >
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <div v-else-if="!curves?.allTime.length" class="flex h-24 items-center justify-center">
      <p class="text-center text-sm text-muted">{{ t('pace_curve_empty') }}</p>
    </div>

    <div v-else>
      <div class="relative h-52 sm:h-[300px]">
        <ClientOnly>
          <Line
            v-if="isActive"
            :data="chartData"
            :options="chartOptions"
            :plugins="[bandsPlugin]"
            :destroy-delay="0"
          />
        </ClientOnly>
      </div>

      <table class="mt-3 w-full text-right text-sm tabular-nums">
        <thead>
          <tr class="text-muted">
            <th scope="col" class="py-1 text-left font-medium">{{ t('pace_curve_time') }}</th>
            <th
              v-for="column in comparison"
              :key="column.label"
              scope="col"
              class="py-1 font-medium"
            >
              {{ column.label }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default border-t border-default">
          <tr v-for="row in comparisonRows" :key="row.key">
            <th scope="row" class="py-2 text-left font-medium text-muted">{{ row.label }}</th>
            <td
              v-for="column in comparison"
              :key="column.label"
              class="py-2"
              :class="row.key === 'current' && 'font-semibold text-highlighted'"
            >
              {{ column[row.key] }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Tooltip,
    Legend
  } from 'chart.js'
  import { freshnessBandsPlugin, freshnessColor, worstFreshness } from '~/utils/curve-freshness'
  import { convertPaceSeconds } from '~/utils/metrics'
  import { personalBestTime } from '~/utils/personal-bests'

  interface PacePoint {
    distance: number
    seconds: number
    bestDate: string | null
    lastValidatingDate: string | null
    freshnessState: string
  }

  ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend)

  const props = defineProps<{
    days: number | string
    sport?: string
    tags?: string[]
  }>()

  const { t } = useTranslate('performance')
  const { formatRelativeTime } = useFormat()
  const { units, distanceUnit } = useDistanceUnits()
  const theme = useTheme()

  const isActive = ref(true)
  const loading = ref(true)
  const hasFailed = ref(false)
  const curves = ref<{ current: PacePoint[]; allTime: PacePoint[] } | null>(null)

  const bandsPlugin = freshnessBandsPlugin(() => true)

  // Only the answer for the latest selection may be shown
  let latestRequest = 0

  async function load() {
    const request = ++latestRequest
    const isLatest = () => isActive.value && request === latestRequest
    loading.value = true
    hasFailed.value = false
    try {
      const data = await $fetch<any, string & {}>('/api/workouts/pace-curve', {
        query: { days: props.days, sport: props.sport, tags: joinTagQuery(props.tags) }
      })
      if (isLatest()) curves.value = data
    } catch (error) {
      console.error('Error fetching pace curve:', error)
      if (isLatest()) hasFailed.value = true
    } finally {
      if (isLatest()) loading.value = false
    }
  }

  watch(() => [props.days, props.sport, props.tags?.join(',')], load)
  onMounted(load)
  onBeforeUnmount(() => {
    isActive.value = false
  })

  /** Races by the names runners use for them, in both units. */
  function distanceLabel(meters: number) {
    if (meters < 1000) return `${meters} m`
    if (meters === 1609) return '1 mi'
    return `${formatNumber(meters / 1000, meters % 1000 ? 1 : 0)} km`
  }

  const pointAt = (points: PacePoint[] | undefined, distance: number) =>
    points?.find((point) => point.distance === distance)

  /** Seconds per kilometer or mile, as the athlete reads pace. */
  const paceOf = (point?: PacePoint) =>
    point ? convertPaceSeconds(point.seconds / (point.distance / 1000), units.value) : null

  const paceText = (seconds: number) =>
    `${personalBestTime(Math.round(seconds))}/${distanceUnit.value}`

  const comparison = computed(() =>
    [1000, 5000, 10000, 21097].map((distance) => {
      const now = pointAt(curves.value?.current, distance)?.seconds
      const best = pointAt(curves.value?.allTime, distance)?.seconds
      const difference = now && best ? now - best : null
      return {
        label: distanceLabel(distance),
        current: now ? personalBestTime(now) : '–',
        best: best ? personalBestTime(best) : '–',
        difference:
          difference === null ? '–' : `${difference > 0 ? '+' : ''}${personalBestTime(difference)}`
      }
    })
  )

  const comparisonRows = computed(() => [
    { key: 'current' as const, label: t.value('chart_current_period') },
    { key: 'best' as const, label: t.value('chart_all_time_best') },
    { key: 'difference' as const, label: t.value('power_curve_difference') }
  ])

  // The period is part of all time, so every distance is there
  const distances = computed(() => curves.value?.allTime.map((point) => point.distance) ?? [])

  const chartData = computed(() => {
    const current = distances.value.map((distance) => pointAt(curves.value?.current, distance))
    const states = current.map((point) => point?.freshnessState)

    return {
      labels: distances.value.map(distanceLabel),
      datasets: [
        {
          label: t.value('chart_current_period'),
          data: current.map(paceOf),
          freshnessStates: states.map((state) => state || 'unknown'),
          borderColor: freshnessColor(worstFreshness([undefined, ...states])),
          backgroundColor: 'transparent',
          borderWidth: 3,
          pointRadius: 3,
          pointHoverRadius: 6,
          pointBackgroundColor: (ctx: any) => freshnessColor(states[ctx.dataIndex]),
          pointBorderColor: theme.colors.value.chartTooltip.backgroundColor,
          pointBorderWidth: 1.5,
          segment: {
            borderColor: (ctx: any) =>
              freshnessColor(worstFreshness([states[ctx.p0DataIndex], states[ctx.p1DataIndex]]))
          }
        },
        {
          label: t.value('chart_all_time_best'),
          data: distances.value.map((distance) => paceOf(pointAt(curves.value?.allTime, distance))),
          borderColor: theme.colors.value.chartMuted,
          backgroundColor: 'transparent',
          borderWidth: 1.5,
          borderDash: [5, 5],
          pointRadius: 0,
          pointHoverRadius: 0
        }
      ]
    } as any
  })

  /** Whole steps of a clock between the pace labels: 4:00, 4:30, 5:00. */
  const paceStep = computed(() => {
    const paces: number[] = chartData.value.datasets.flatMap((set: any) =>
      set.data.filter((pace: number | null) => pace !== null)
    )
    const range = Math.max(...paces) - Math.min(...paces)
    return [5, 10, 15, 30, 60, 120, 300].find((step) => range / step <= 5) ?? 600
  })

  function tooltipLines(context: any) {
    const points = context.datasetIndex === 0 ? curves.value?.current : curves.value?.allTime
    const point = pointAt(points, distances.value[context.dataIndex]!)
    if (!point) return ''

    const reached = point.bestDate ? ` · ${formatRelativeTime(point.bestDate)}` : ''
    const result = `${context.dataset.label}: ${paceText(paceOf(point)!)} (${personalBestTime(point.seconds)})${reached}`

    // The freshness colors judge the last near-best effort, which can be another one
    if (
      context.datasetIndex !== 0 ||
      !point.lastValidatingDate ||
      point.lastValidatingDate === point.bestDate
    ) {
      return result
    }
    return [
      result,
      t.value('chart_last_near_best', { time: formatRelativeTime(point.lastValidatingDate) })
    ]
  }

  const chartOptions = computed(
    () =>
      ({
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 20, right: 10, bottom: 0, left: 0 } },
        plugins: {
          legend: {
            display: true,
            position: 'bottom',
            labels: {
              font: { size: 12, weight: 500 },
              usePointStyle: true,
              boxWidth: 6,
              padding: 20
            }
          },
          datalabels: { display: false },
          tooltip: {
            ...theme.colors.value.chartTooltip,
            titleFont: { size: 12, weight: 500 },
            bodyFont: { size: 12 },
            displayColors: true,
            mode: 'index',
            intersect: false,
            callbacks: { label: tooltipLines }
          }
        },
        scales: {
          x: {
            offset: true,
            grid: { display: false },
            ticks: { font: { size: 12, weight: 500 } },
            border: { display: false }
          },
          y: {
            position: 'right',
            // Faster is higher, as with power
            reverse: true,
            grid: { drawTicks: false },
            ticks: {
              font: { size: 12, weight: 500 },
              stepSize: paceStep.value,
              callback: (value: any) => paceText(value)
            },
            border: { display: false }
          }
        },
        interaction: { mode: 'nearest', axis: 'x', intersect: false }
      }) as any
  )
</script>
