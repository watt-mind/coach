<template>
  <div class="h-full">
    <div v-if="!hasScores" class="text-center py-8 text-muted">
      <p class="text-sm">{{ t('score_no_scores') }}</p>
    </div>

    <div v-else class="h-full">
      <Bar :data="chartData" :options="chartOptions" />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { chartAlpha } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { Bar } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    Title,
    Tooltip,
    Legend
  } from 'chart.js'

  const { t } = useTranslate('performance')

  ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend)

  interface Props {
    scores: {
      overall?: number | null
      technical?: number | null
      effort?: number | null
      pacing?: number | null
      execution?: number | null
    }
  }

  const props = defineProps<Props>()
  const theme = useTheme()

  const scoreData = computed(() => {
    const data = []
    const labels = []

    if (props.scores.overall != null) {
      labels.push(t.value('score_overall'))
      data.push(props.scores.overall)
    }
    if (props.scores.technical != null) {
      labels.push(t.value('score_technical'))
      data.push(props.scores.technical)
    }
    if (props.scores.effort != null) {
      labels.push(t.value('score_effort'))
      data.push(props.scores.effort)
    }
    if (props.scores.pacing != null) {
      labels.push(t.value('score_pacing'))
      data.push(props.scores.pacing)
    }
    if (props.scores.execution != null) {
      labels.push(t.value('score_execution'))
      data.push(props.scores.execution)
    }

    return { labels, data }
  })

  // One neutral hue: the bars show magnitude. Green, amber and red mean severity in
  // the status pills beside this chart, so the bars use none of them.
  const barColor = computed(() => chartAlpha('gray', 1))

  const hasScores = computed(() => {
    return Object.values(props.scores).some((score) => score != null && score !== undefined)
  })

  const chartData = computed(() => ({
    labels: scoreData.value.labels,
    datasets: [
      {
        data: scoreData.value.data,
        backgroundColor: barColor.value,
        borderRadius: 6,
        barThickness: 40
      }
    ]
  }))

  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false
      },
      tooltip: {
        ...theme.colors.value.chartTooltip,
        displayColors: false,
        callbacks: {
          title: (context: any) => {
            return context[0].label
          },
          label: (context: any) => {
            return t.value('score_value', { value: context.parsed.y })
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
            size: 11,
            weight: 500
          }
        },
        border: {
          display: false
        }
      },
      y: {
        min: 0,
        max: 10,
        ticks: {
          stepSize: 2,
          font: {
            size: 11
          }
        },
        grid: {},
        border: {
          display: false
        }
      }
    }
  }))
</script>
