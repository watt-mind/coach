<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    Filler,
    LinearScale,
    LineElement,
    PointElement,
    Tooltip,
    type ChartData,
    type ChartOptions
  } from 'chart.js'
  import type { ChartMetric } from '#shared/workout-render-model'
  import { chartAlpha, chartLineColor, type ChartColor } from '~/utils/chart-colors'
  import { getPlannedValueAt, smoothOverTime, type PlannedBlock } from '~/utils/workout-execution'
  import { extremaIndices } from './sampleTimeline'

  ChartJS.register(Filler, LinearScale, LineElement, PointElement, Tooltip)

  const props = defineProps<{
    streams: Record<string, any>
    metric: ChartMetric
    plannedBlocks: PlannedBlock[]
    formatValue: (value: number, metric: ChartMetric) => string
  }>()

  const { t } = useTranslate('workout')
  const theme = useTheme()

  const SMOOTHING_SECONDS = 30
  const TICK_MINUTES = [1, 2, 5, 10, 15, 20, 30, 60, 120, 240]
  const MAX_TICKS = 5
  const PLAN_TAIL_STEP = 10

  const showHeartRate = ref(true)
  const isChartActive = ref(true)
  onBeforeUnmount(() => {
    isChartActive.value = false
  })

  const time = computed<number[]>(() => props.streams.time ?? [])

  function readings(key: string): (number | null)[] {
    const values: unknown[] = props.streams[key] ?? []
    return time.value.map((_, index) => {
      const value = values[index]
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    })
  }

  // 0 bpm means that the sensor sent nothing.
  const heartRate = computed(() => readings('heartrate').map((value) => value || null))
  const hasHeartRateLine = computed(
    () => props.metric !== 'hr' && heartRate.value.some((value) => value !== null)
  )

  const recorded = computed(() => {
    if (props.metric === 'hr') return heartRate.value
    const values = readings(props.metric === 'power' ? 'watts' : 'velocity')
    return smoothOverTime(time.value, values, SMOOTHING_SECONDS)
  })

  const targetPower = computed(() => {
    if (props.metric !== 'power' || props.plannedBlocks.length) return []
    const key = props.streams.target_power?.length ? 'target_power' : 'targetPower'
    return readings(key).some((value) => value) ? readings(key) : []
  })
  const hasPlan = computed(() => props.plannedBlocks.length > 0 || targetPower.value.length > 0)

  const recordedEnd = computed(() => time.value.at(-1) ?? 0)
  const chartEnd = computed(() => Math.max(recordedEnd.value, props.plannedBlocks.at(-1)?.end ?? 0))

  // Smoothed over every sample first, then thinned out for drawing
  const drawn = computed(() => {
    const indices = extremaIndices(time.value.length, [
      recorded.value,
      heartRate.value,
      targetPower.value
    ])
    const times = indices.map((i) => time.value[i]!)
    // Planned steps begin and end between samples too
    const edges = props.plannedBlocks
      .flatMap(({ start, end }) => [start, end])
      .filter((x) => x > (times[0] ?? 0) && x < recordedEnd.value)
    const tail: number[] = []
    for (let x = recordedEnd.value + 1; x <= chartEnd.value; x += PLAN_TAIL_STEP) tail.push(x)
    const xs = [...new Set([...times, ...edges])].sort((a, b) => a - b)
    let at = 0
    // The sample that holds at each drawn time
    const samples = xs.map((x) => {
      while (at + 1 < indices.length && times[at + 1]! <= x) at++
      return indices[at]!
    })
    return { xs, samples, tail: targetPower.value.length ? [] : tail }
  })

  const plannedPoints = computed(() => {
    const { xs, samples, tail } = drawn.value
    if (targetPower.value.length) {
      return xs.map((x, i) => ({ x, y: targetPower.value[samples[i]!]! }))
    }
    return [...xs, ...tail].map((x) => ({
      x,
      y: getPlannedValueAt(props.plannedBlocks, x) as number
    }))
  })

  const pointsOf = (values: (number | null)[]) =>
    drawn.value.xs.map((x, i) => ({ x, y: values[drawn.value.samples[i]!] as number }))

  const METRIC_COLOR: Record<ChartMetric, ChartColor> = { power: 'purple', hr: 'red', pace: 'blue' }
  const lineColor = (name: ChartColor) => chartLineColor(name)
  const color = computed(() => lineColor(METRIC_COLOR[props.metric]))

  const metricLabel = computed(
    () =>
      ({
        power: t.value('intervals_card_power'),
        hr: t.value('intervals_card_hr'),
        pace: t.value('timeline_velocity')
      })[props.metric]
  )

  const chartData = computed(
    () =>
      ({
        datasets: [
          {
            label: metricLabel.value,
            data: pointsOf(recorded.value),
            borderColor: color.value,
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.2,
            order: 1
          },
          ...(hasHeartRateLine.value && showHeartRate.value
            ? [
                {
                  label: t.value('intervals_card_hr'),
                  data: pointsOf(heartRate.value),
                  yAxisID: 'heartRate',
                  borderColor: lineColor('red'),
                  borderWidth: 1,
                  pointRadius: 0,
                  tension: 0.2,
                  order: 2
                }
              ]
            : []),
          ...(hasPlan.value
            ? [
                {
                  label: t.value('execution_planned'),
                  data: plannedPoints.value,
                  borderColor: chartAlpha('gray', 0.7),
                  backgroundColor: chartAlpha('gray', 0.25),
                  borderWidth: 1,
                  pointRadius: 0,
                  stepped: true,
                  fill: 'start',
                  order: 3
                }
              ]
            : [])
        ]
      }) as ChartData<'line'>
  )

  const lowestValue = computed(() => {
    if (props.metric === 'power') return 0
    const values = recorded.value
      .filter((value): value is number => value !== null)
      .sort((a, b) => a - b)
    const typicalLow = values[Math.floor(values.length * 0.05)] ?? 0
    const plannedLow = props.plannedBlocks.map(({ from, to }) => Math.min(from, to))
    return Math.floor(Math.min(typicalLow, ...plannedLow) * 0.9 * 10) / 10
  })

  const tickSeconds = computed(() => {
    const minutes = chartEnd.value / 60
    return 60 * (TICK_MINUTES.find((step) => minutes / step <= MAX_TICKS) ?? 480)
  })

  function formatClock(seconds: number, withSeconds: boolean) {
    const rounded = Math.round(seconds)
    const hours = Math.floor(rounded / 3600)
    const minutes = Math.floor((rounded % 3600) / 60)
    const pad = (value: number) => String(value).padStart(2, '0')
    if (withSeconds) {
      const rest = `${pad(minutes)}:${pad(rounded % 60)}`
      return hours ? `${hours}:${rest}` : rest
    }
    return `${hours}:${pad(minutes)}`
  }

  const chartOptions = computed(
    () =>
      ({
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        parsing: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            ...theme.colors.value.chartTooltip,
            callbacks: {
              title: ([item]) => (item ? formatClock(item.parsed.x ?? 0, true) : ''),
              label: ({ dataset, parsed }) => {
                const metric = 'yAxisID' in dataset && dataset.yAxisID ? 'hr' : props.metric
                return `${dataset.label}: ${props.formatValue(parsed.y ?? 0, metric)}`
              }
            }
          }
        },
        scales: {
          x: {
            type: 'linear',
            min: 0,
            max: chartEnd.value,
            grid: { display: false },
            ticks: {
              stepSize: tickSeconds.value,
              includeBounds: false,
              maxRotation: 0,
              callback: (value) => formatClock(Number(value), false)
            }
          },
          y: {
            min: lowestValue.value,
            grid: { color: theme.colors.value.chartGrid },
            ticks: {
              maxTicksLimit: 5,
              callback: (value) => props.formatValue(Number(value), props.metric)
            }
          },
          ...(hasHeartRateLine.value && showHeartRate.value
            ? {
                heartRate: {
                  position: 'right',
                  grace: '10%',
                  grid: { display: false },
                  ticks: { maxTicksLimit: 4, color: lineColor('red'), precision: 0 }
                }
              }
            : {})
        }
      }) as ChartOptions<'line'>
  )
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
      <span class="flex items-center gap-2">
        <span class="h-0.5 w-4 rounded-full" :style="{ backgroundColor: color }" />
        {{ metricLabel }}
      </span>
      <span v-if="hasPlan" class="flex items-center gap-2">
        <span class="h-3 w-4 rounded-sm border border-accented bg-elevated" />
        {{ t('execution_planned') }}
      </span>
      <USwitch
        v-if="hasHeartRateLine"
        v-model="showHeartRate"
        size="sm"
        :label="t('intervals_card_hr')"
        class="sm:ml-auto"
      />
    </div>
    <div class="mt-3 h-52 sm:h-72">
      <Line v-if="isChartActive" :data="chartData" :options="chartOptions" :destroy-delay="0" />
    </div>
    <p v-if="plannedBlocks.length" class="mt-2 text-xs text-muted">
      {{ t('execution_aligned') }}
    </p>
  </div>
</template>
