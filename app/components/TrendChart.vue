<template>
  <div class="h-full w-full relative min-h-[300px]">
    <div v-if="!hasValues" class="flex items-center justify-center h-full text-sm text-muted">
      {{ t('chart_empty') }}
    </div>
    <component
      :is="chartComponent"
      v-else
      :key="`trend-${type}-${chartSettings.type}-${chartSettings.smooth}-${chartSettings.showPoints}-${chartSettings.yScale}`"
      :data="chartData"
      :options="chartOptions"
      :plugins="plugins"
      :height="300"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { Bar, Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    BarElement,
    CategoryScale,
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
    LinearScale,
    BarElement,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  const props = defineProps<{
    data: any[]
    type: 'workout' | 'nutrition'
    settings?: any
    plugins?: any[]
  }>()

  const theme = useTheme()
  const { formatDate: baseFormatDate, formatDateUTC } = useFormat()

  const chartSettings = computed(() => ({
    type: 'line',
    smooth: true,
    showPoints: false,
    showLabels: false,
    yScale: 'dynamic',
    yMin: 0,
    ...props.settings
  }))

  const chartComponent = computed(() => (chartSettings.value.type === 'bar' ? Bar : Line))

  const metrics = computed(() => {
    if (props.type === 'workout') {
      return [
        {
          key: 'overallScore',
          label: t.value('score_overall'),
          color: chartLineColor('amber')
        },
        {
          key: 'technicalScore',
          label: t.value('score_technical'),
          color: chartColors.blue
        },
        {
          key: 'effortScore',
          label: t.value('score_effort'),
          color: chartColors.red
        },
        {
          key: 'pacingScore',
          label: t.value('score_pacing'),
          color: chartColors.green
        },
        {
          key: 'executionScore',
          label: t.value('score_execution'),
          color: chartColors.purple
        }
      ]
    } else {
      return [
        {
          key: 'overallScore',
          label: t.value('score_overall'),
          color: chartLineColor('amber')
        },
        {
          key: 'macroBalanceScore',
          label: t.value('score_macro_balance'),
          color: chartColors.blue
        },
        {
          key: 'qualityScore',
          label: t.value('score_quality'),
          color: chartColors.green
        },
        {
          key: 'adherenceScore',
          label: t.value('score_adherence'),
          color: chartColors.purple
        },
        {
          key: 'hydrationScore',
          label: t.value('score_hydration'),
          color: chartColors.cyan
        }
      ]
    }
  })

  const hasValues = computed(() =>
    (props.data || []).some((item) => metrics.value.some((metric) => item[metric.key]))
  )

  const scoredDays = computed(
    () =>
      (props.data || []).filter(
        (item) => !item.isGhost && metrics.value.some((metric) => item[metric.key])
      ).length
  )

  const chartData = computed(() => {
    if (!props.data || props.data.length === 0) {
      return { labels: [], datasets: [] }
    }

    const isBar = chartSettings.value.type === 'bar'
    // Nutrition days are calendar dates at UTC midnight; workouts happened at a time.
    const formatDay = props.type === 'nutrition' ? formatDateUTC : baseFormatDate
    const spansYears =
      formatDay(props.data[0].date, 'yyyy') !== formatDay(props.data.at(-1).date, 'yyyy')
    const labels = props.data.map((item) =>
      formatDay(item.date, spansYears ? 'MMM d, yyyy' : 'MMM d')
    )

    const datasets = metrics.value.map((metric) => ({
      type: (isBar ? 'bar' : 'line') as 'bar' | 'line',
      label: metric.label,
      // Days without a workout or a meal hold no score of their own; the line passes over them.
      data: props.data.map((item) => (item.isGhost ? null : item[metric.key] || null)),
      spanGaps: true,
      borderColor: metric.color,
      backgroundColor: isBar ? `${metric.color}33` : 'transparent',
      fill: false,
      tension: isBar ? 0 : chartSettings.value.smooth ? 0.4 : 0,
      borderWidth: isBar ? 1 : 2,
      borderRadius: isBar ? 3 : 0,
      pointRadius: () => {
        if (isBar) return 0
        return chartSettings.value.showPoints || scoredDays.value < 2 ? 3 : 0
      },
      pointHoverRadius: isBar ? 0 : 6,
      pointBackgroundColor: metric.color,
      pointBorderColor: theme.colors.value.chartTooltip.backgroundColor,
      pointBorderWidth: 1.5
    }))

    return { labels, datasets } as any
  })

  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: {
        top: 10,
        bottom: 5
      }
    },
    interaction: {
      mode: 'index' as const,
      intersect: false
    },
    plugins: {
      legend: {
        display: true,
        position: 'bottom' as const,
        labels: {
          font: { size: 12, weight: 500 },
          usePointStyle: true,
          boxWidth: 6,
          padding: 15
        }
      },
      datalabels: {
        display: (context: any) => {
          if (!chartSettings.value.showLabels) return false
          // Only show for primary metric (index 0) if enabled
          if (context.datasetIndex !== 0) return false

          // If too many points for the current width, hide labels to avoid overlap
          const numPoints = context.chart.data.labels.length
          const chartWidth = context.chart.width
          if (chartWidth > 0 && chartWidth < numPoints * 40) return false

          return true
        },
        align: 'top' as const,
        anchor: 'end' as const,
        offset: 4,
        font: {
          size: 12,
          weight: 500
        },
        formatter: (value: any) => (value == null ? '' : formatNumber(value, 1))
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        titleFont: { size: 12, weight: 500 },
        bodyFont: { size: 12 },
        displayColors: true,
        boxPadding: 4,
        callbacks: {
          label: (context: any) => {
            if (context.parsed.y == null) return ''
            return `${context.dataset.label}: ${formatNumber(context.parsed.y, 1)}/10`
          }
        }
      }
    },
    scales: {
      x: {
        grid: {
          display: false
        },
        ticks: {
          font: {
            size: 12,
            weight: 500
          },
          maxTicksLimit: 7,
          maxRotation: 0,
          autoSkip: true
        },
        border: {
          display: false
        }
      },
      y: {
        beginAtZero: false,
        min: chartSettings.value.yScale === 'fixed' ? chartSettings.value.yMin || 0 : undefined,
        max: 10.5, // Slight padding for icons/labels
        position: 'right' as const,
        ticks: {
          stepSize: 2,
          font: {
            size: 12,
            weight: 500
          },
          callback: (val: any) => (val % 2 === 0 ? val : '')
        },
        grid: {
          drawTicks: false
        },
        border: {
          display: false
        }
      }
    }
  }))
</script>
