<template>
  <div class="h-full w-full relative flex items-center justify-center min-h-[300px]">
    <div
      v-if="!hasScores"
      class="flex items-center justify-center h-full text-muted font-medium text-xs"
    >
      {{ t('chart_empty') }}
    </div>
    <div v-else class="w-full h-full">
      <Radar :data="chartData" :options="chartOptions" :height="320" />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { Radar } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    RadialLinearScale,
    PointElement,
    LineElement,
    Filler,
    Tooltip,
    Legend
  } from 'chart.js'

  const { t } = useTranslate('performance')

  ChartJS.register(RadialLinearScale, PointElement, LineElement, Filler, Tooltip, Legend)

  const props = defineProps<{
    scores: Record<string, number | null | undefined>
    type: 'workout' | 'nutrition'
  }>()

  const theme = useTheme()

  const labels = computed(() => {
    if (props.type === 'workout') {
      return [
        t.value('score_overall'),
        t.value('score_technical'),
        t.value('score_effort'),
        t.value('score_pacing'),
        t.value('score_execution')
      ]
    } else {
      return [
        t.value('score_overall'),
        t.value('score_balance'),
        t.value('score_quality'),
        t.value('score_adherence'),
        t.value('score_hydration')
      ]
    }
  })

  const scoreKeys = computed(() => {
    if (props.type === 'workout') {
      return ['overall', 'technical', 'effort', 'pacing', 'execution']
    } else {
      return ['overall', 'macroBalance', 'quality', 'adherence', 'hydration']
    }
  })

  const chartColor = computed(() =>
    props.type === 'workout' ? chartColors.blue : chartColors.green
  )

  const hasScores = computed(() => {
    return Object.values(props.scores).some(
      (score) => score != null && score !== undefined && score > 0
    )
  })

  const chartData = computed(() => ({
    labels: labels.value,
    datasets: [
      {
        label:
          props.type === 'workout'
            ? t.value('score_workout_performance')
            : t.value('score_nutrition_performance'),
        // A dimension without a score is left out, not drawn as 0
        data: scoreKeys.value.map((key) => props.scores[key] || null),
        backgroundColor: chartColor.value + '26', // ~15% opacity
        borderColor: chartColor.value,
        borderWidth: 2,
        pointBackgroundColor: chartColor.value,
        pointBorderColor: theme.colors.value.chartTooltip.backgroundColor,
        pointHoverBackgroundColor: theme.colors.value.chartTooltip.backgroundColor,
        pointHoverBorderColor: chartColor.value,
        pointRadius: 3,
        pointHoverRadius: 6,
        tension: 0.1
      }
    ]
  }))

  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: 10
    },
    plugins: {
      legend: {
        display: false
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        titleFont: { size: 12, weight: 500 },
        bodyFont: { size: 12 },
        callbacks: {
          label: (context: any) => {
            return `${context.label}: ${formatNumber(context.parsed.r, 1)}/10`
          }
        }
      }
    },
    scales: {
      r: {
        min: 0,
        max: 10,
        beginAtZero: true,
        grid: {
          circular: true
        },
        angleLines: {
          color: theme.colors.value.chartGrid
        },
        ticks: {
          display: false,
          stepSize: 2
        },
        pointLabels: {
          font: {
            size: 12,
            weight: 500
          },
          padding: 5
        }
      }
    }
  }))
</script>
