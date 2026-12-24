<template>
  <div class="h-full w-full relative">
    <div v-if="loading" class="flex flex-col justify-center items-center h-[300px]">
      <div class="relative w-12 h-12 mb-6">
        <div class="absolute inset-0 rounded-full border-2 border-primary-500/20 animate-ping" />
        <div class="absolute inset-0 rounded-full border-t-2 border-primary-500 animate-spin" />
      </div>
      <p
        class="font-mono text-[9px] font-black uppercase tracking-[0.3em] text-zinc-500 animate-pulse"
      >
        {{ t('chart_auditing_power') }}
      </p>
    </div>

    <div
      v-else-if="!powerData || !chartData.datasets.length"
      class="flex flex-col items-center justify-center h-[300px] bg-white/[0.02] dark:bg-black rounded-2xl border border-dashed border-white/10"
    >
      <UIcon name="i-heroicons-bolt-slash" class="w-10 h-10 mb-4 text-zinc-600 opacity-40" />
      <p
        class="font-mono text-[9px] text-zinc-500 font-black uppercase tracking-[0.2em] leading-relaxed text-center"
      >
        {{ t('chart_power_unavailable') }}
      </p>
    </div>

    <div v-else class="h-[300px] relative">
      <ClientOnly>
        <Line
          v-if="isChartActive"
          :key="`power-curve-${chartSettings.smooth}-${chartSettings.yScale}`"
          :data="chartData"
          :options="chartOptions"
          :plugins="[freshnessBandsPlugin, ChartDataLabels]"
          :height="300"
          :destroy-delay="0"
        />
      </ClientOnly>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import ChartDataLabels from 'chartjs-plugin-datalabels'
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

    // If provided, fetches aggregate data for a period (Performance Page mode)
    days?: number | string
    sport?: string
    tags?: string[]
    settings?: any
  }>()

  const theme = useTheme()
  const loading = ref(true)
  const powerData = ref<any>(null)

  const chartSettings = computed(() => ({
    smooth: true,
    showLabels: true,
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
        if (state === 'fresh') return 'rgba(59, 130, 246, 0.08)'
        if (state === 'aging') return 'rgba(245, 158, 11, 0.08)'
        if (state === 'stale') return 'rgba(239, 68, 68, 0.08)'
        return 'rgba(100, 116, 139, 0.06)'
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

  // Fetch power curve data
  async function fetchPowerCurve() {
    loading.value = true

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
          tags: props.tags?.join(',')
        }
      }

      const data = await $fetch<any, string & {}>(endpoint, { query })
      if (!isChartActive.value) return
      powerData.value = data
    } catch (e: any) {
      console.error('Error fetching power curve:', e)
      if (isChartActive.value) {
        powerData.value = null
      }
    } finally {
      if (isChartActive.value) {
        loading.value = false
      }
    }
  }

  // Watch for prop changes to refetch
  watch(
    () => [props.days, props.sport, props.tags?.join(',')],
    () => {
      if (!props.workoutId) {
        fetchPowerCurve()
      }
    }
  )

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

        if (state === 'fresh') return '#3b82f6' // blue
        if (state === 'aging') return '#f59e0b' // amber
        if (state === 'stale') return '#ef4444' // red
        return '#64748b' // slate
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
            pointBorderColor: theme.isDark.value ? '#111827' : '#ffffff',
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
            borderColor: theme.isDark.value
              ? 'rgba(148, 163, 184, 0.5)'
              : 'rgba(100, 116, 139, 0.4)',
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
            borderColor: theme.colors.value.get('blue', 500),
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
          color: '#94a3b8',
          font: { size: 10, weight: 'bold' as const },
          usePointStyle: true,
          boxWidth: 6,
          padding: 20,
          generateLabels: (chart: any) => {
            const generate = Legend.defaults?.labels?.generateLabels
            const original = generate ? generate(chart) : []
            return original.map((label: any) => ({
              ...label,
              text: label.text.toUpperCase()
            }))
          }
        }
      },
      datalabels: {
        display: (context: any) => {
          if (!chartSettings.value.showLabels) return false
          // Only show for certain key durations or peaks to avoid clutter
          const duration = context.chart.data.labels[context.dataIndex]
          const keyDurations = ['1s', '5s', '30s', '1m', '5m', '20m', '1h']
          return context.datasetIndex === 0 && keyDurations.includes(duration)
        },
        color: '#94a3b8',
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 8,
        font: { size: 10, weight: 'bold' as const },
        formatter: (value: any) => `${value}W`
      },
      tooltip: {
        backgroundColor: theme.isDark.value ? '#111827' : '#ffffff',
        titleColor: theme.isDark.value ? '#f3f4f6' : '#111827',
        bodyColor: theme.isDark.value ? '#d1d5db' : '#374151',
        borderColor: theme.isDark.value ? '#374151' : '#e5e7eb',
        borderWidth: 1,
        padding: 12,
        titleFont: { size: 12, weight: 'bold' as const },
        bodyFont: { size: 11 },
        displayColors: true,
        mode: 'index' as const,
        intersect: false,
        callbacks: {
          label: function (context: any) {
            if (context.datasetIndex !== 0) {
              return `${context.dataset.label}: ${context.parsed.y}W`
            }

            const duration = context.dataset?.durations?.[context.dataIndex] || null
            const point =
              duration !== null
                ? powerData.value?.current?.find((p: any) => p.duration === duration)
                : null

            if (!point) {
              return `${context.dataset.label}: ${context.parsed.y}W`
            }

            const freshness = point.freshnessState || 'unknown'
            const age =
              typeof point.daysSince === 'number' ? `${point.daysSince}d since validation` : 'n/a'
            return `${context.dataset.label}: ${context.parsed.y}W (${freshness.toUpperCase()}, ${age})`
          }
        }
      }
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: '#94a3b8',
          font: { size: 10, weight: 'bold' as const },
          maxTicksLimit: 10
        },
        border: { display: false }
      },
      y: {
        position: 'right' as const,
        min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
        grid: {
          color: theme.isDark.value ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)',
          drawTicks: false
        },
        ticks: {
          color: '#94a3b8',
          font: { size: 10, weight: 'bold' as const },
          maxTicksLimit: 6,
          callback: (value: any) => `${value}W`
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
