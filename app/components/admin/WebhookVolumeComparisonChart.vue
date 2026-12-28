<script setup lang="ts">
  import { Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    Title,
    Tooltip,
    Legend,
    LineElement,
    PointElement,
    CategoryScale,
    LinearScale,
    Filler,
    type ChartOptions
  } from 'chart.js'

  ChartJS.register(
    Title,
    Tooltip,
    Legend,
    LineElement,
    PointElement,
    CategoryScale,
    LinearScale,
    Filler
  )

  const props = defineProps<{
    data: {
      today: number[]
      average: number[]
    }
  }>()

  const chartData = computed(() => {
    const labels = Array.from({ length: 24 }, (_, i) => `${i.toString().padStart(2, '0')}:00`)

    return {
      labels,
      datasets: [
        {
          label: 'Today',
          borderColor: chartColors.blue,
          backgroundColor: chartAlpha('blue', 0.12),
          data: props.data.today,
          fill: true,
          tension: 0.4
        },
        {
          label: '3-Day Average',
          borderColor: chartColors.gray,
          backgroundColor: 'transparent',
          data: props.data.average,
          borderDash: [5, 5],
          tension: 0.4,
          pointRadius: 0
        }
      ]
    }
  })

  const { colors } = useTheme()

  const chartOptions = computed<ChartOptions<'line'>>(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index',
        intersect: false
      },
      scales: {
        x: {
          grid: {
            display: false
          }
        },
        y: {
          beginAtZero: true,
          grid: { color: colors.value.chartGrid }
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
    <Line :data="chartData" :options="chartOptions" />
  </div>
</template>
