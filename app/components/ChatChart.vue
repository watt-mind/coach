<template>
  <div class="my-4 bg-muted rounded-lg p-4 border border-default">
    <div v-if="chartType === 'line'" style="height: 250px">
      <Line :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'area'" style="height: 250px">
      <Line :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'bar'" style="height: 250px">
      <Bar :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'stackedBar'" style="height: 250px">
      <Bar :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'doughnut'" style="height: 250px">
      <Doughnut :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'radar'" style="height: 250px">
      <Radar :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'scatter'" style="height: 250px">
      <Scatter :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'bubble'" style="height: 250px">
      <Bubble :data="chartData as any" :options="chartOptions" />
    </div>
    <div v-else-if="chartType === 'mixed'" style="height: 250px">
      <Bar :data="chartData as any" :options="chartOptions" />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { chartColors, chartLineColor } from '~/utils/chart-colors'
  import { Line, Bar, Doughnut, Radar, Scatter, Bubble } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    RadialLinearScale,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    RadialLinearScale,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  interface ChartDataProp {
    type:
      'line' | 'bar' | 'doughnut' | 'radar' | 'scatter' | 'area' | 'stackedBar' | 'bubble' | 'mixed'
    title: string
    labels?: string[]
    datasets: Array<{
      label: string
      data: number[] | Array<{ x: number; y: number; r?: number }>
      type?: 'line' | 'bar'
      color?: string
      backgroundColor?: string | string[]
      borderColor?: string | string[]
      borderWidth?: number
      tension?: number
      fill?: boolean
      pointRadius?: number
      pointHoverRadius?: number
      yAxisID?: string
      borderDash?: number[]
    }>
    options?: any
  }

  const props = defineProps<{
    chartData: ChartDataProp
  }>()

  const theme = useTheme()

  const chartType = computed(() => props.chartData.type)
  const isScatterLike = computed(
    () => chartType.value === 'scatter' || chartType.value === 'bubble'
  )
  const isStackedBar = computed(() => chartType.value === 'stackedBar')
  const isArea = computed(() => chartType.value === 'area')
  const isLine = computed(() => chartType.value === 'line' || isArea.value)
  const isMixed = computed(() => chartType.value === 'mixed')

  const chartData = computed(() => {
    // Vibrant, distinct color palette with good contrast
    const defaultColors = [
      chartColors.blue, // blue
      chartColors.red, // red
      chartColors.green, // green
      isLine.value ? chartLineColor('amber') : chartColors.amber,
      chartColors.purple, // purple
      chartColors.pink, // pink
      chartColors.cyan, // sky
      chartColors.orange, // orange
      chartColors.cyan, // teal
      chartColors.indigo,
      chartColors.gray,
      chartColors.red // rose
    ]

    return {
      labels: props.chartData.labels || [],
      datasets: props.chartData.datasets.map((dataset, index) => {
        const color =
          dataset.color || defaultColors[index % defaultColors.length] || chartColors.blue
        const defaultBorderColor =
          props.chartData.type === 'doughnut'
            ? theme.colors.value.chartTooltip.backgroundColor
            : color

        // For doughnut charts, use different colors for each segment
        const defaultBackgroundColor =
          props.chartData.type === 'doughnut'
            ? dataset.data.map((_, i) => defaultColors[i % defaultColors.length])
            : isArea.value && color.startsWith('#')
              ? `${color}33`
              : color

        return {
          label: dataset.label,
          type: isMixed.value ? dataset.type || 'bar' : undefined,
          data: dataset.data,
          borderColor: dataset.borderColor || defaultBorderColor,
          backgroundColor: dataset.backgroundColor || defaultBackgroundColor,
          borderWidth: dataset.borderWidth ?? (props.chartData.type === 'doughnut' ? 3 : 2),
          tension: dataset.tension ?? 0.4,
          fill: dataset.fill ?? isArea.value,
          pointRadius:
            dataset.pointRadius ??
            (chartType.value === 'line' || chartType.value === 'area' ? 3 : undefined),
          pointHoverRadius:
            dataset.pointHoverRadius ??
            (chartType.value === 'line' || chartType.value === 'area' ? 5 : undefined),
          yAxisID: dataset.yAxisID,
          borderDash: dataset.borderDash
        }
      })
    }
  })

  const chartOptions = computed(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true,
        position: 'top' as const,
        labels: {
          padding: 15,
          font: {
            size: 12
          }
        }
      },
      title: {
        display: true,
        text: props.chartData.title,
        color: theme.colors.value.chartTooltip.titleColor,
        font: {
          size: 14,
          weight: 600
        },
        padding: {
          bottom: 15
        }
      },
      tooltip: {
        ...theme.colors.value.chartTooltip
      }
    },
    scales:
      props.chartData.type !== 'doughnut' && props.chartData.type !== 'radar'
        ? {
            x: {
              type: isScatterLike.value ? ('linear' as const) : ('category' as const),
              position: isScatterLike.value ? ('bottom' as const) : undefined,
              stacked: isStackedBar.value,
              grid: {
                display: props.chartData.type !== 'bar' && props.chartData.type !== 'stackedBar'
              },
              ticks: {
                font: {
                  size: 12
                }
              }
            },
            y: {
              type: isScatterLike.value ? ('linear' as const) : undefined,
              stacked: isStackedBar.value,
              ticks: {
                font: {
                  size: 12
                }
              }
            }
          }
        : undefined,
    ...props.chartData.options
  }))
</script>
