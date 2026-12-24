<template>
  <div class="h-full">
    <div v-if="!hasScores" class="text-center py-8 text-gray-500 dark:text-gray-400">
      <p class="text-sm">{{ t('score_no_scores') }}</p>
    </div>

    <div v-else class="h-full">
      <Bar :data="chartData" :options="chartOptions" />
    </div>
  </div>
</template>

<script setup lang="ts">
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
  const colorMode = useColorMode()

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
  const barColor = computed(() =>
    colorMode.value === 'dark' ? 'rgb(161, 161, 170)' : 'rgb(82, 82, 91)'
  )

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
        backgroundColor: colorMode.value === 'dark' ? 'rgb(31, 41, 55)' : 'rgb(255, 255, 255)',
        titleColor: colorMode.value === 'dark' ? 'rgb(229, 231, 235)' : 'rgb(17, 24, 39)',
        bodyColor: colorMode.value === 'dark' ? 'rgb(209, 213, 219)' : 'rgb(55, 65, 81)',
        borderColor: colorMode.value === 'dark' ? 'rgb(75, 85, 99)' : 'rgb(229, 231, 235)',
        borderWidth: 1,
        padding: 12,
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
          color: colorMode.value === 'dark' ? 'rgb(156, 163, 175)' : 'rgb(107, 114, 128)',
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
          color: colorMode.value === 'dark' ? 'rgb(156, 163, 175)' : 'rgb(107, 114, 128)',
          font: {
            size: 11
          }
        },
        grid: {
          color: colorMode.value === 'dark' ? 'rgba(75, 85, 99, 0.2)' : 'rgba(229, 231, 235, 0.5)'
        },
        border: {
          display: false
        }
      }
    }
  }))
</script>
