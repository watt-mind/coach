<script setup lang="ts">
  import { Bar } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    Title,
    Tooltip,
    Legend,
    BarElement,
    CategoryScale,
    LinearScale,
    TimeScale,
    type ChartOptions
  } from 'chart.js'
  import 'chartjs-adapter-date-fns'

  ChartJS.register(Title, Tooltip, Legend, BarElement, CategoryScale, LinearScale, TimeScale)

  const props = defineProps<{
    data: { timestamp: string; eventType: string; count: number }[]
    period: 'hour' | 'day'
  }>()

  const chartData = computed(() => {
    if (!props.data || props.data.length === 0) return { labels: [], datasets: [] }

    // 1. Get unique sorted timestamps (Labels)
    const timestamps = Array.from(new Set(props.data.map((d) => d.timestamp))).sort()

    // 2. Get unique event types (Datasets)
    const eventTypes = Array.from(new Set(props.data.map((d) => d.eventType))).sort()

    // 3. Create datasets
    const colorOf = createSeriesColors()
    const datasets = eventTypes.map((type) => {
      return {
        label: type,
        backgroundColor: colorOf(type),
        data: timestamps.map((t) => {
          const entry = props.data.find((d) => d.timestamp === t && d.eventType === type)
          return entry ? entry.count : 0
        })
      }
    })

    return {
      labels: timestamps,
      datasets
    }
  })

  const chartOptions = computed<ChartOptions<'bar'>>(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          type: 'time' as const,
          time: {
            unit: props.period,
            tooltipFormat: props.period === 'hour' ? 'MMM d, HH:mm' : 'MMM d',
            displayFormats: {
              hour: 'HH:mm',
              day: 'MMM d'
            }
          },
          stacked: true
        },
        y: {
          beginAtZero: true,
          stacked: true,
          ticks: {
            stepSize: 1
          }
        }
      },
      plugins: {
        legend: {
          position: 'bottom' as const
        }
      }
    }
  })
</script>

<template>
  <div class="h-64">
    <Bar v-if="chartData.labels.length > 0" :data="chartData" :options="chartOptions" />
    <div v-else class="h-full flex items-center justify-center text-muted">
      No data available for this period
    </div>
  </div>
</template>
