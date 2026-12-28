<template>
  <div class="h-full w-full relative">
    <div v-if="loading" class="flex h-52 flex-col items-center justify-center sm:h-[300px]">
      <div class="relative w-12 h-12 mb-6">
        <div class="absolute inset-0 rounded-full border-2 border-primary/25 animate-ping" />
        <div class="absolute inset-0 rounded-full border-t-2 border-primary animate-spin" />
      </div>
      <p class="text-xs font-medium text-muted animate-pulse">
        {{ t('chart_auditing_power') }}
      </p>
    </div>

    <div v-else-if="hasFailed" class="flex h-24 flex-col items-center justify-center gap-3">
      <p class="text-sm text-muted text-center">{{ t('chart_load_failed') }}</p>
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-ph-arrows-clockwise-bold"
        @click="fetchPowerCurve()"
      >
        {{ $t({ key: 'retry', ns: 'common' }) }}
      </UButton>
    </div>

    <div v-else-if="!hasPowerData" class="flex h-24 items-center justify-center">
      <p class="text-sm text-muted text-center">{{ t('chart_empty') }}</p>
    </div>

    <div v-else>
      <div class="relative h-52 sm:h-[300px]">
        <ClientOnly>
          <Line
            v-if="isChartActive"
            :key="`power-curve-${chartSettings.smooth}-${chartSettings.yScale}`"
            :data="chartData"
            :options="chartOptions"
            :plugins="[freshnessBandsPlugin, ChartDataLabels]"
            :destroy-delay="0"
          />
        </ClientOnly>
      </div>

      <table v-if="comparison.length" class="mt-3 w-full text-right text-sm tabular-nums">
        <thead>
          <tr class="text-muted">
            <th scope="col" class="py-1 text-left font-medium">W</th>
            <th v-for="point in comparison" :key="point.label" scope="col" class="py-1 font-medium">
              {{ point.label }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default border-t border-default">
          <tr v-for="row in comparisonRows" :key="row.key">
            <th scope="row" class="py-2 text-left font-medium text-muted">{{ row.label }}</th>
            <td
              v-for="point in comparison"
              :key="point.label"
              class="py-2"
              :class="row.key === 'current' && 'font-semibold text-highlighted'"
            >
              {{ point[row.key] }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { joinTagQuery } from '#shared/tag-query'
  import { chartAlpha, chartColors, chartLineColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import { ChartDataLabels } from '~/utils/chart-data-labels'
  import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'
  import {
    Chart as ChartJS,
    CategoryScale,
    LogarithmicScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'

  const { t } = useTranslate('performance')
  const { formatRelativeTime } = useFormat()

  ChartJS.register(
    CategoryScale,
    LogarithmicScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  ensureChartJsAnnotationDefaults()

  const isChartActive = ref(true)

  const props = defineProps<{
    // If provided, fetches data for a specific workout
    workoutId?: string
    publicToken?: string
    /** Changes when the recording of the workout does. */
    recordingVersion?: string | null

    // If provided, fetches aggregate data for a period (Performance Page mode)
    days?: number | string
    sport?: string
    tags?: string[]
    settings?: any
  }>()

  const theme = useTheme()
  const loading = ref(true)
  const hasFailed = ref(false)
  const powerData = ref<any>(null)

  const chartSettings = computed(() => ({
    smooth: true,
    // The comparison has its table; a single workout labels the curve itself.
    showLabels: Boolean(props.workoutId),
    showFreshnessBands: true,
    yScale: 'dynamic',
    yMin: 0,
    ...props.settings
  }))

  const freshnessBandsPlugin = {
    id: 'freshnessBands',
    beforeDatasetsDraw(chart: any) {
      if (!chartSettings.value.showFreshnessBands) return

      const dataset = chart?.data?.datasets?.[0]
      const states = dataset?.freshnessStates
      if (!Array.isArray(states) || states.length === 0) return

      const meta = chart.getDatasetMeta(0)
      const points = meta?.data || []
      if (!points.length) return

      const { ctx, chartArea } = chart
      if (!chartArea) return

      const colorForState = (state: string) => {
        if (state === 'fresh') return chartAlpha('blue', 0.08)
        if (state === 'aging') return chartAlpha('amber', 0.08)
        if (state === 'stale') return chartAlpha('red', 0.08)
        return chartAlpha('gray', 0.06)
      }

      ctx.save()
      for (let i = 0; i < points.length; i++) {
        const point = points[i]
        if (!point) continue

        const x = point.x
        const prevX = points[i - 1]?.x
        const nextX = points[i + 1]?.x
        const left = prevX !== undefined ? (prevX + x) / 2 : chartArea.left
        const right = nextX !== undefined ? (x + nextX) / 2 : chartArea.right

        ctx.fillStyle = colorForState(states[i])
        ctx.fillRect(left, chartArea.top, right - left, chartArea.bottom - chartArea.top)
      }
      ctx.restore()
    }
  }

  // Format duration labels (e.g., 60s -> 1m)
  const formatDurationLabel = (seconds: number) => {
    if (seconds < 60) return `${seconds}s`
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
    return `${Math.floor(seconds / 3600)}h`
  }

  // Only the answer for the latest selection may be shown
  let latestRequest = 0

  // Fetch power curve data
  async function fetchPowerCurve() {
    const request = ++latestRequest
    loading.value = true
    hasFailed.value = false

    try {
      let endpoint = ''
      let query = {}

      if (props.publicToken) {
        endpoint = `/api/share/workouts/${props.publicToken}/power-curve`
      } else if (props.workoutId) {
        endpoint = `/api/workouts/${props.workoutId}/power-curve`
      } else {
        // Performance Page Mode
        endpoint = `/api/workouts/power-curve`
        query = {
          days: props.days || 90,
          sport: props.sport,
          tags: joinTagQuery(props.tags)
        }
      }

      const data = await $fetch<any, string & {}>(endpoint, { query })
      if (!isChartActive.value || request !== latestRequest) return
      powerData.value = data
    } catch (e: any) {
      console.error('Error fetching power curve:', e)
      if (isChartActive.value && request === latestRequest) {
        powerData.value = null
        hasFailed.value = true
      }
    } finally {
      if (isChartActive.value && request === latestRequest) {
        loading.value = false
      }
    }
  }

  // The streams of a workout can be replaced under the same ID
  watch(() => props.recordingVersion, fetchPowerCurve)

  // Watch for prop changes to refetch
  watch(
    () => [props.days, props.sport, props.tags?.join(',')],
    () => {
      if (!props.workoutId) {
        fetchPowerCurve()
      }
    }
  )

  const hasPowerData = computed(() =>
    chartData.value.datasets.some((set: any) => set.data.some((value: any) => value))
  )

  const comparison = computed(() => {
    const { current, allTime } = powerData.value ?? {}
    if (!current || !allTime) return []
    const wattsAt = (points: any[], duration: number) =>
      points.find((point) => point.duration === duration)?.watts || null
    return [5, 60, 300, 1200].map((duration) => {
      const now = wattsAt(current, duration)
      const best = wattsAt(allTime, duration)
      const difference = now && best ? now - best : null
      return {
        label: formatDurationLabel(duration),
        current: now ? `${now}` : '–',
        best: best ? `${best}` : '–',
        difference:
          difference === null ? '–' : `${difference > 0 ? '+' : ''}${Math.round(difference)}`
      }
    })
  })

  const comparisonRows = computed(() => [
    { key: 'current' as const, label: t.value('chart_current_period') },
    { key: 'best' as const, label: t.value('chart_all_time_best') },
    { key: 'difference' as const, label: t.value('power_curve_difference') }
  ])

  // Chart data computed property
  const chartData = computed(() => {
    if (!powerData.value) return { labels: [], datasets: [] }

    // Handle Multi-Dataset Format (Performance Page)
    if (powerData.value.current && powerData.value.allTime) {
      // Extract unique durations from both datasets and sort
      const allDurations = new Set([
        ...powerData.value.current.map((p: any) => p.duration),
        ...powerData.value.allTime.map((p: any) => p.duration)
      ])
      const durations = Array.from(allDurations).sort((a: any, b: any) => a - b)
      const labels = durations.map((d: any) => formatDurationLabel(d))

      // Map data to match sorted durations
      const mapData = (sourceData: any[]) => {
        return durations.map((d: any) => {
          const point = sourceData.find((p: any) => p.duration === d)
          return point ? point.watts : null
        })
      }

      const currentByDuration = new Map<number, any>(
        powerData.value.current.map((point: any) => [point.duration, point])
      )

      const getStateRank = (state: string | undefined) => {
        if (state === 'stale') return 3
        if (state === 'aging') return 2
        if (state === 'fresh') return 1
        return 0
      }

      const freshnessColorForIndex = (index: number) => {
        const duration = durations[index]
        const point = currentByDuration.get(duration)
        const state = point?.freshnessState

        if (state === 'fresh') return chartColors.blue // blue
        if (state === 'aging') return chartLineColor('amber')
        if (state === 'stale') return chartColors.red // red
        return chartColors.gray
      }

      const segmentColor = (p0Index: number, p1Index: number) => {
        const p0Duration = durations[p0Index]
        const p1Duration = durations[p1Index]
        const p0State = currentByDuration.get(p0Duration)?.freshnessState
        const p1State = currentByDuration.get(p1Duration)?.freshnessState
        return getStateRank(p0State) >= getStateRank(p1State)
          ? freshnessColorForIndex(p0Index)
          : freshnessColorForIndex(p1Index)
      }

      const overallWorstIndex = durations.reduce(
        (worstIdx: number, _duration: number, idx: number) => {
          return getStateRank(currentByDuration.get(durations[idx])?.freshnessState) >
            getStateRank(currentByDuration.get(durations[worstIdx])?.freshnessState)
            ? idx
            : worstIdx
        },
        0
      )

      return {
        labels,
        datasets: [
          {
            label: t.value('chart_current_period'),
            data: mapData(powerData.value.current),
            durations,
            freshnessStates: durations.map(
              (d: any) => currentByDuration.get(d)?.freshnessState || 'unknown'
            ),
            borderColor: freshnessColorForIndex(overallWorstIndex),
            backgroundColor: 'transparent',
            borderWidth: 3,
            pointRadius: 3,
            pointHoverRadius: 6,
            pointBackgroundColor: (ctx: any) => freshnessColorForIndex(ctx.dataIndex),
            pointBorderColor: theme.colors.value.chartTooltip.backgroundColor,
            pointBorderWidth: 1.5,
            tension: chartSettings.value.smooth ? 0.4 : 0,
            fill: false,
            zIndex: 10,
            segment: {
              borderColor: (ctx: any) => segmentColor(ctx.p0DataIndex, ctx.p1DataIndex)
            }
          },
          {
            label: t.value('chart_all_time_best'),
            data: mapData(powerData.value.allTime),
            borderColor: theme.colors.value.chartMuted,
            backgroundColor: 'transparent',
            borderWidth: 1.5,
            borderDash: [5, 5],
            pointRadius: 0,
            pointHoverRadius: 0,
            tension: chartSettings.value.smooth ? 0.4 : 0,
            fill: false,
            zIndex: 5
          }
        ]
      }
    }

    // Handle Single Workout Format (Legacy/Detailed View)
    if (powerData.value.powerCurve) {
      const curve = powerData.value.powerCurve
      const labels = curve.map((point: any) => point.durationLabel)
      const powers = curve.map((point: any) => point.power)

      return {
        labels,
        datasets: [
          {
            label: t.value('chart_max_power'),
            data: powers,
            borderColor: chartColors.blue,
            backgroundColor: 'transparent',
            borderWidth: 3,
            pointRadius: 0,
            pointHoverRadius: 6,
            tension: chartSettings.value.smooth ? 0.4 : 0,
            fill: false
          }
        ]
      }
    }

    return { labels: [], datasets: [] }
  })

  // Chart options
  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: { top: 20, right: 10, bottom: 0, left: 0 }
    },
    plugins: {
      legend: {
        display: true,
        position: 'bottom' as const,
        labels: {
          font: { size: 12, weight: 500 },
          usePointStyle: true,
          boxWidth: 6,
          padding: 20
        }
      },
      datalabels: {
        display: (context: any) => {
          if (!chartSettings.value.showLabels) return false
          // Only show for certain key durations or peaks to avoid clutter
          const duration = context.chart.data.labels[context.dataIndex]
          const keyDurations = ['1s', '5s', '30s', '1m', '5m', '20m', '1h']
          // 'auto' leaves out a label that would overlap another one.
          return context.datasetIndex === 0 && keyDurations.includes(duration) ? 'auto' : false
        },
        // The first and last label point inwards, so the edges don't cut them.
        align: (context: any) => {
          if (context.dataIndex === 0) return -60
          return context.dataIndex === context.dataset.data.length - 1 ? 'left' : 'top'
        },
        clamp: true,
        offset: 8,
        font: { size: 12, weight: 500 },
        formatter: (value: any) => `${value} W`
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        titleFont: { size: 12, weight: 500 },
        bodyFont: { size: 12 },
        displayColors: true,
        mode: 'index' as const,
        intersect: false,
        callbacks: {
          label: function (context: any) {
            if (context.datasetIndex !== 0) {
              return `${context.dataset.label}: ${context.parsed.y} W`
            }

            const duration = context.dataset?.durations?.[context.dataIndex] || null
            const point =
              duration !== null
                ? powerData.value?.current?.find((p: any) => p.duration === duration)
                : null

            if (!point) {
              return `${context.dataset.label}: ${context.parsed.y} W`
            }

            const reached = point.bestDate ? ` · ${formatRelativeTime(point.bestDate)}` : ''
            const result = `${context.dataset.label}: ${context.parsed.y} W${reached}`

            // The freshness colors judge the last near-best effort, which can be another one
            if (!point.lastValidatingDate || point.lastValidatingDate === point.bestDate) {
              return result
            }
            return [
              result,
              t.value('chart_last_near_best', {
                time: formatRelativeTime(point.lastValidatingDate)
              })
            ]
          }
        }
      }
    },
    scales: {
      x: {
        offset: true,
        grid: { display: false },
        ticks: {
          font: { size: 12, weight: 500 },
          maxTicksLimit: 10
        },
        border: { display: false }
      },
      y: {
        position: 'right' as const,
        min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
        grid: {
          drawTicks: false
        },
        ticks: {
          font: { size: 12, weight: 500 },
          maxTicksLimit: 6,
          callback: (value: any) => `${value} W`
        },
        border: { display: false }
      }
    },
    interaction: {
      mode: 'nearest' as const,
      axis: 'x' as const,
      intersect: false
    }
  }))

  // Load data on mount
  onMounted(() => {
    fetchPowerCurve()
  })

  onBeforeUnmount(() => {
    isChartActive.value = false
  })
</script>

<style scoped>
  .power-curve-chart {
    width: 100%;
  }
</style>
