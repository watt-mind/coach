<template>
  <div class="efficiency-trend-chart h-full w-full">
    <USkeleton v-if="loading" class="h-52 w-full" />

    <p v-else-if="trends.length === 0" class="py-6 text-center text-sm text-muted">
      {{ total ? t('efficiency_none_comparable') : t('chart_no_efficiency') }}
    </p>

    <div v-else class="h-full flex flex-col">
      <!-- Chart Area -->
      <div class="relative h-52 sm:h-72">
        <Line
          :key="`efficiency-${chartSettings.smooth}-${chartSettings.yScale}`"
          :data="chartData"
          :options="chartOptions"
          :plugins="[ChartDataLabels]"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import { ChartDataLabels } from '~/utils/chart-data-labels'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler,
    TimeScale
  } from 'chart.js'
  import 'chartjs-adapter-date-fns'

  const { t } = useTranslate('performance')

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler,
    TimeScale
  )

  const props = defineProps<{
    trends: any[]
    loading: boolean
    /** Meters per heartbeat for runs without power. */
    metric?: 'power' | 'pace' | null
    /** Sessions that have the values, also those that can't be compared. */
    total?: number
    settings?: any
  }>()

  const theme = useTheme()
  const { formatDateTime, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()

  const chartSettings = computed(() => ({
    smooth: true,
    showPoints: true,
    showLabels: false,
    yScale: 'dynamic',
    yMin: 0,
    ...props.settings
  }))

  const isPace = computed(() => props.metric === 'pace')

  // Chart data
  const chartData = computed(() => {
    return {
      datasets: [
        {
          label: t.value(isPace.value ? 'efficiency_meters_per_beat' : 'chart_efficiency_factor'),
          data: props.trends.map((t: any) => ({
            x: t.timestamp || t.date,
            y: isPace.value ? t.metersPerBeat : t.efficiencyFactor,
            workoutId: t.workoutId,
            date: t.date
          })),
          borderColor: chartColors.purple,
          backgroundColor: 'transparent',
          borderWidth: 3,
          pointRadius: () => (chartSettings.value.showPoints || props.trends.length === 1 ? 3 : 0),
          pointHoverRadius: 5,
          tension: chartSettings.value.smooth ? 0.4 : 0,
          fill: false
        }
      ]
    }
  })

  const spansYears = computed(() => {
    const points = chartData.value.datasets[0]!.data
    return (
      points.length > 1 &&
      formatDateTime(points[0]!.x, 'yyyy') !== formatDateTime(points.at(-1)!.x, 'yyyy')
    )
  })

  // Chart options
  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: { top: 10 }
    },
    plugins: {
      legend: {
        display: false
      },
      datalabels: {
        display: (context: any) => {
          if (!chartSettings.value.showLabels) return false
          if (context.datasetIndex !== 0) return false

          // If too many points for the current width, hide labels to avoid overlap
          const numPoints = context.dataset.data.length
          const chartWidth = context.chart.width
          if (chartWidth > 0 && chartWidth < numPoints * 40) return false

          return true
        },
        color: theme.colors.value.chartText,
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 4,
        font: { size: 12, weight: 500 },
        formatter: (value: any) => (value?.y == null ? '' : formatNumber(value.y, 2))
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        borderWidth: 1,
        padding: 12,
        titleFont: { size: 12, weight: 'bold' as const },
        bodyFont: { size: 12 },
        displayColors: true,
        boxPadding: 4,
        callbacks: {
          title: function (context: any) {
            const point = context[0]?.raw
            const timestamp = point?.x
            return timestamp ? formatDateTime(timestamp, 'MMM d, yyyy h:mm a') : ''
          },
          label: function (context: any) {
            const value = formatNumber(context.parsed.y, 2)
            return isPace.value
              ? `${t.value('efficiency_meters_per_beat')}: ${value}`
              : t.value('chart_efficiency_value', { value })
          }
        }
      }
    },
    scales: {
      x: {
        type: 'time' as const,
        time: {
          unit: 'day' as const,
          tooltipFormat: 'MMM d, yyyy h:mm a',
          displayFormats: {
            day: 'MMM d'
          }
        },
        grid: {
          display: false
        },
        ticks: {
          font: { size: 12, weight: 500 },
          maxRotation: 0,
          callback: (value: number | string) =>
            formatLocalizedDate(new Date(Number(value)), {
              month: 'short',
              day: 'numeric',
              year: spansYears.value ? 'numeric' : undefined,
              timeZone: timezone.value
            }),
          autoSkip: true,
          maxTicksLimit: 8
        },
        border: { display: false }
      },
      y: {
        min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
        position: 'right' as const,
        grid: {
          drawTicks: false
        },
        ticks: {
          font: { size: 12, weight: 500 },
          maxTicksLimit: 6
        },
        border: { display: false }
      }
    },
    interaction: {
      mode: 'index' as const,
      intersect: false
    }
  }))
</script>

<style scoped>
  .efficiency-trend-chart {
    width: 100%;
  }
</style>
