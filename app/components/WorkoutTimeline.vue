<template>
  <div :class="executionMetric ? '' : 'bg-default rounded-xl p-6 border border-default'">
    <!-- Loading State -->
    <USkeleton v-if="loading && executionMetric" class="h-64 w-full sm:h-80" />
    <div v-else-if="loading" class="flex flex-col items-center justify-center py-12">
      <div
        aria-hidden="true"
        class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4"
      />
      <p class="text-xs font-medium text-muted">
        {{ t('timeline_loading') }}
      </p>
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="text-center py-12">
      <UIcon name="i-ph-warning-bold" class="w-12 h-12 text-error mx-auto mb-4" />
      <p class="text-sm font-semibold text-error">
        {{ error }}
      </p>
    </div>

    <!-- No Data State -->
    <div
      v-else-if="!hasStreamData"
      class="text-center py-12 bg-muted rounded-xl border border-default"
    >
      <UIcon name="i-ph-chart-bar-bold" class="w-12 h-12 text-dimmed mx-auto mb-4" />
      <p class="text-sm font-semibold text-muted">
        {{ t('timeline_pending') }}
      </p>
      <p class="text-xs text-muted font-medium mt-2 max-w-xs mx-auto leading-relaxed">
        {{ t('timeline_pending_desc') }}
      </p>
    </div>

    <!-- Timeline Charts -->
    <div v-else :class="executionMetric ? 'space-y-4' : 'space-y-10'">
      <ExecutionChart
        v-if="executionMetric"
        :streams="(!publicToken && recording) || streamData"
        :metric="executionMetric"
        :planned-blocks="plannedBlocks"
        :format-value="formatValue"
      />

      <!-- Metric Selection Buttons -->
      <div
        class="flex gap-2"
        :class="executionMetric ? '-mx-1 overflow-x-auto px-1 sm:flex-wrap' : 'flex-wrap'"
      >
        <UButton
          v-for="metric in selectableMetrics"
          :key="metric.key"
          :color="selectedMetrics.includes(metric.key) ? 'primary' : 'neutral'"
          :variant="
            selectedMetrics.includes(metric.key) ? (executionMetric ? 'soft' : 'solid') : 'ghost'
          "
          size="xs"
          class="shrink-0 px-3"
          :aria-pressed="selectedMetrics.includes(metric.key)"
          @click="
            () => {
              void toggleMetric(metric.key)
            }
          "
        >
          {{ metric.label }}
        </UButton>
      </div>

      <!-- Compact Stacked Charts -->
      <div v-if="selectedMetrics.length" class="divide-y divide-default">
        <div
          v-for="(metric, index) in selectedMetrics"
          :key="metric"
          class="overflow-hidden py-3 first:pt-0 last:pb-0"
        >
          <div class="px-5 py-3 border-b border-default flex justify-between items-center bg-muted">
            <span class="text-xs font-semibold text-highlighted">
              {{ getMetricLabel(metric) }}
            </span>
            <div
              v-if="hoverIndex !== null && getMetricStreamValues(metric).length > 0"
              class="text-2xs font-semibold tabular-nums"
            >
              <span class="text-muted">{{ formatTime(streamData.time[hoverIndex]) }} •</span>
              <span class="text-primary ml-1">{{
                formatMetricValue(metric, getMetricStreamValues(metric)[hoverIndex])
              }}</span>
              <span class="text-2xs text-muted ml-0.5">{{
                availableMetrics.find((m) => m.key === metric)?.unit
              }}</span>
            </div>
          </div>
          <div class="px-2 py-4" style="height: 150px">
            <Line
              v-if="isChartActive"
              :ref="(el) => setChartRef(index, el)"
              :data="getChartData(metric)"
              :options="getChartOptions(metric, index === selectedMetrics.length - 1) as any"
              :height="120"
              :destroy-delay="0"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { localizeStream } from '~/utils/display-units'
  import { sampleTimeline } from './workouts/detail/sampleTimeline'
  import { resolveCadenceUnit, toCanonicalCadenceStream } from '#shared/cadence'
  import { toStreamReadings } from '#shared/stream-readings'
  import { chartAlpha, chartColors, chartLineColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import type { ChartMetric } from '#shared/workout-render-model'
  import type { PlannedBlock } from '~/utils/workout-execution'
  import ExecutionChart from '~/components/workouts/detail/ExecutionChart.vue'
  import { Line } from 'vue-chartjs'
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'
  import {
    convertElevation,
    convertVelocity,
    getVelocityUnitLabel,
    getDistanceUnitLabel,
    getElevationUnitLabel,
    usesImperialDistance
  } from '~/utils/metrics'
  import { ensureChartJsAnnotationDefaults, safeChartUpdate } from '~/utils/chartjs-annotation'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('workout')

  // Register Chart.js components
  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    Title,
    Tooltip,
    Legend,
    Filler
  )

  ensureChartJsAnnotationDefaults()

  interface Props {
    workoutId: string
    recording?: Record<string, unknown> | null
    publicToken?: string
    /** Sport of the workout, which decides how its cadence reads. */
    activityType?: string | null
    /** The unit of the workout's owner on a shared page. Otherwise the reader is the owner. */
    ownerUnits?: string | null
    ownerTemperatureUnits?: string | null
    /** Leads with one large chart of this metric against the plan; the other streams are optional. */
    executionMetric?: ChartMetric
    plannedBlocks?: PlannedBlock[]
    formatValue?: (value: number, metric: ChartMetric) => string
  }

  const props = withDefaults(defineProps<Props>(), {
    recording: undefined,
    publicToken: undefined,
    activityType: undefined,
    ownerUnits: undefined,
    ownerTemperatureUnits: undefined,
    executionMetric: undefined,
    plannedBlocks: () => [],
    formatValue: (value: number) => formatNumber(value)
  })
  const userStore = useUserStore()
  const distanceUnits = computed(() => props.ownerUnits || userStore.profile?.distanceUnits)

  const loading = ref(true)
  const error = ref<string | null>(null)
  const streamData = ref<any>(null)
  const temperature = computed(() =>
    localizeStream(
      'temp',
      streamData.value?.temp ?? [],
      '°C',
      distanceUnits.value,
      props.publicToken ? props.ownerTemperatureUnits : userStore.profile?.temperatureUnits
    )
  )
  const selectedMetrics = ref<string[]>([])
  const hoverIndex = ref<number | null>(null)
  const chartRefs = ref<any[]>([])
  const isChartActive = ref(true)

  function setChartRef(index: number, el: any) {
    chartRefs.value[index] = el
  }

  onBeforeUnmount(() => {
    isChartActive.value = false
    chartRefs.value = []
  })

  interface Metric {
    key: string
    label: string
    color: string
    unit: string
  }

  const availableMetrics = computed<Metric[]>(() => {
    if (!streamData.value) return []

    const metrics: Metric[] = []

    if (streamData.value.heartrate && streamData.value.heartrate.length > 0) {
      metrics.push({
        key: 'heartrate',
        label: t.value('timeline_heartrate'),
        color: chartColors.red,
        unit: 'bpm'
      })
    }
    if (streamData.value.altitude && streamData.value.altitude.length > 0) {
      metrics.push({
        key: 'altitude',
        label: t.value('timeline_altitude'),
        color: chartColors.green,
        unit: getElevationUnitLabel(distanceUnits.value)
      })
    }
    if (streamData.value.velocity && streamData.value.velocity.length > 0) {
      metrics.push({
        key: 'velocity',
        label: t.value('timeline_velocity'),
        color: chartColors.blue,
        unit: getVelocityUnitLabel(distanceUnits.value)
      })
    }
    if (streamData.value.watts && streamData.value.watts.length > 0) {
      metrics.push({
        key: 'watts',
        label: t.value('timeline_watts'),
        color: chartColors.purple,
        unit: 'W'
      })
    }
    if (streamData.value.cadence && streamData.value.cadence.length > 0) {
      metrics.push({
        key: 'cadence',
        label: t.value('timeline_cadence'),
        color: chartLineColor('amber'),
        unit: resolveCadenceUnit(props.activityType)
      })
    }
    if (streamData.value.grade && streamData.value.grade.length > 0) {
      metrics.push({
        key: 'grade',
        label: t.value('timeline_grade'),
        color: chartColors.gray,
        unit: '%'
      })
    }
    if (streamData.value.distance && streamData.value.distance.length > 0) {
      metrics.push({
        key: 'distance',
        label: t.value('timeline_distance'),
        color: chartColors.gray,
        unit: getDistanceUnitLabel(distanceUnits.value)
      })
    }
    if (streamData.value.moving && streamData.value.moving.length > 0) {
      metrics.push({
        key: 'moving',
        label: t.value('timeline_moving'),
        color: chartColors.gray,
        unit: ''
      })
    }
    if (streamData.value.torque && streamData.value.torque.length > 0) {
      metrics.push({
        key: 'torque',
        label: t.value('timeline_torque'),
        color: chartColors.orange,
        unit: 'N-m'
      })
    }
    if (streamData.value.temp && streamData.value.temp.length > 0) {
      metrics.push({
        key: 'temp',
        label: t.value('timeline_temp'),
        color: chartColors.cyan,
        unit: temperature.value.unit
      })
    }
    if (streamData.value.respiration && streamData.value.respiration.length > 0) {
      metrics.push({
        key: 'respiration',
        label: t.value('timeline_respiration'),
        color: chartColors.pink,
        unit: 'brpm'
      })
    }
    if (streamData.value.hrv && streamData.value.hrv.length > 0) {
      metrics.push({ key: 'hrv', label: 'HRV', color: chartColors.green, unit: 'ms' })
    }
    if (streamData.value.leftRightBalance && streamData.value.leftRightBalance.length > 0) {
      metrics.push({
        key: 'leftRightBalance',
        label: t.value('timeline_lr'),
        color: chartColors.purple,
        unit: '%'
      })
    }
    if (
      (streamData.value.target_power && streamData.value.target_power.length > 0) ||
      (streamData.value.targetPower && streamData.value.targetPower.length > 0)
    ) {
      metrics.push({
        key: 'targetPower',
        label: t.value('timeline_target_power'),
        color: chartColors.green,
        unit: 'W'
      })
    }

    return metrics
  })

  const hasStreamData = computed(() => {
    return streamData.value && availableMetrics.value.length > 0
  })

  const EXECUTION_STREAM: Record<ChartMetric, string> = {
    power: 'watts',
    hr: 'heartrate',
    pace: 'velocity'
  }
  const selectableMetrics = computed(() => {
    const { executionMetric } = props
    if (!executionMetric) return availableMetrics.value
    const drawn = [EXECUTION_STREAM[executionMetric], 'heartrate']
    return availableMetrics.value.filter(({ key }) => !drawn.includes(key))
  })

  let latestRequest = 0
  async function fetchStreamData() {
    const request = ++latestRequest
    loading.value = true
    error.value = null

    try {
      const endpoint = props.publicToken
        ? `/api/share/workouts/${props.publicToken}/streams`
        : `/api/workouts/${props.workoutId}/streams`

      const data =
        !props.publicToken && props.recording !== undefined
          ? sampleTimeline(props.recording)
          : await $fetch<any, string & {}>(endpoint)
      if (request !== latestRequest) return
      // 0 bpm is a dropout of the sensor, not a reading
      streamData.value = data?.heartrate
        ? { ...data, heartrate: toStreamReadings(data.heartrate, 'heartrate') }
        : data

      // Auto-select appropriate metrics:
      // 1. If HR exists, select it (most important for most workouts)
      // 2. Otherwise, select the first 2 available metrics for variety
      if (availableMetrics.value.length > 0 && !props.executionMetric) {
        const hrMetric = availableMetrics.value.find((m) => m.key === 'heartrate')
        if (hrMetric) {
          selectedMetrics.value = ['heartrate']
        } else {
          // No HR, select first 2 metrics (e.g., altitude + velocity for skiing)
          selectedMetrics.value = availableMetrics.value
            .slice(0, Math.min(2, availableMetrics.value.length))
            .map((m) => m.key)
        }
      }
    } catch (e: any) {
      if (request !== latestRequest) return
      console.error('Error fetching stream data:', e)
      error.value = serverError(e) || t.value('timeline_load_failed')
    } finally {
      if (request === latestRequest) loading.value = false
    }
  }

  function toggleMetric(metricKey: string) {
    const index = selectedMetrics.value.indexOf(metricKey)
    if (index > -1) {
      // Without the large chart, at least one stream stays
      if (selectedMetrics.value.length > 1 || props.executionMetric) {
        selectedMetrics.value.splice(index, 1)
      }
    } else {
      // Add if not selected
      selectedMetrics.value.push(metricKey)
    }
  }

  function getMetricLabel(key: string): string {
    const metric = availableMetrics.value.find((m) => m.key === key)
    return metric?.label || key
  }

  function formatTime(seconds: number): string {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    const secs = seconds % 60

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    }
    return `${minutes}:${String(secs).padStart(2, '0')}`
  }

  function formatMetricValue(metricKey: string, value: any): string {
    if (value === null || value === undefined) return '-'
    if (metricKey === 'moving') return value ? '1' : '0'

    const numeric = Number(value)
    if (Number.isNaN(numeric)) return '-'
    if (metricKey === 'distance') return formatNumber(numeric, 2)
    if (metricKey === 'temp' || metricKey === 'velocity') return formatNumber(numeric, 1)
    return formatNumber(numeric)
  }

  function getMetricStreamValues(metricKey: string): any[] {
    if (!streamData.value) return []
    if (metricKey === 'temp') return temperature.value.data
    if (metricKey === 'distance') {
      const rawDistance = streamData.value.distance || []
      const divisor = usesImperialDistance(distanceUnits.value) ? 1609.344 : 1000
      return rawDistance.map((value: unknown) =>
        typeof value === 'number' && Number.isFinite(value) ? value / divisor : value
      )
    }
    if (metricKey === 'velocity') {
      return (streamData.value.velocity || []).map((value: unknown) =>
        typeof value === 'number' ? convertVelocity(value, distanceUnits.value) : value
      )
    }
    if (metricKey === 'altitude') {
      const rawAltitude = streamData.value.altitude || []
      return rawAltitude.map((value: unknown) =>
        typeof value === 'number' && Number.isFinite(value)
          ? convertElevation(value, distanceUnits.value)
          : value
      )
    }
    if (metricKey === 'targetPower') {
      return streamData.value.target_power || streamData.value.targetPower || []
    }
    if (metricKey === 'cadence') {
      return toCanonicalCadenceStream(streamData.value.cadence || [], props.activityType)
    }
    return streamData.value[metricKey] || []
  }

  function getChartData(metricKey: string) {
    const values = getMetricStreamValues(metricKey)
    if (!streamData.value || !values || values.length === 0) {
      return { labels: [], datasets: [] }
    }

    const metric = availableMetrics.value.find((m) => m.key === metricKey)
    if (!metric) return { labels: [], datasets: [] }

    const time = streamData.value.time || []
    return {
      labels: time.map((t: number) => formatTime(t)),
      datasets: [
        {
          label: metric.label,
          data: values,
          borderColor: metric.color,
          backgroundColor: `${metric.color}1a`,
          borderWidth: 1.5,
          pointRadius: 0,
          pointHoverRadius: 0, // Handled by custom plugin
          fill: true,
          tension: 0.2
        }
      ]
    }
  }

  // Custom Chart.js plugin to draw a vertical cursor line
  const cursorLinePlugin = {
    id: 'cursorLine',
    afterDraw: (chart: any) => {
      if (hoverIndex.value === null) return

      const xAxis = chart.scales.x
      const yAxis = chart.scales.y

      if (!xAxis || !yAxis) return

      const x = xAxis.getPixelForValue(hoverIndex.value)

      if (x < xAxis.left || x > xAxis.right) return

      const ctx = chart.ctx
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(x, yAxis.top)
      ctx.lineTo(x, yAxis.bottom)
      ctx.lineWidth = 1
      ctx.strokeStyle = chartAlpha('gray', 0.6)
      ctx.stroke()
      ctx.restore()
    }
  }

  function getChartOptions(metricKey: string, isLastChart: boolean = false) {
    const metric = availableMetrics.value.find((m) => m.key === metricKey)
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false, // Disable animations for performance during sync
      interaction: {
        mode: 'index' as const,
        intersect: false
      },
      onHover: (event: any, elements: any, chart: any) => {
        if (!isChartActive.value) return

        const xAxis = chart.scales.x
        if (!xAxis) return

        const x = event.x
        // Debug logging
        // console.log('Hover X:', x, 'Chart bounds:', xAxis.left, xAxis.right)

        if (x < xAxis.left || x > xAxis.right) {
          // console.log('Out of bounds')
          return
        }

        const index = xAxis.getValueForPixel(x)
        // console.log('Calculated Index:', index)

        if (index !== null && !isNaN(index)) {
          const validIndex = Math.max(0, Math.min(Math.round(index), xAxis.max))

          if (hoverIndex.value !== validIndex) {
            hoverIndex.value = validIndex

            chartRefs.value.forEach((ref) => {
              if (ref?.chart && ref.chart !== chart) {
                safeChartUpdate(ref.chart, 'none')
              }
            })
          }
        }
      },
      plugins: {
        annotation: {
          annotations: {}
        },
        legend: {
          display: false
        },
        tooltip: {
          enabled: false // Disable default tooltip in favor of Live Header
        },
        cursorLine: cursorLinePlugin // Register our custom plugin
      },
      scales: {
        x: {
          display: isLastChart,
          ticks: {
            maxRotation: 0,
            autoSkipPadding: 50,
            font: {
              size: 12
            }
          },
          grid: {
            display: false
          }
        },
        y: {
          display: true,
          position: 'right' as const,
          ticks: {
            font: {
              size: 12
            },
            callback: function (value: any) {
              if (metricKey === 'distance' || metricKey === 'temp' || metricKey === 'velocity') {
                return formatNumber(value, 1)
              }
              return formatNumber(value)
            }
          },
          grid: {
            drawBorder: false
          }
        }
      },
      layout: {
        padding: {
          left: 0,
          right: 0,
          top: 0,
          bottom: isLastChart ? 0 : 0
        }
      }
    }
  }

  // Load data on mount
  onMounted(() => {
    watch(() => [props.workoutId, props.publicToken, props.recording], fetchStreamData, {
      immediate: true
    })
  })
</script>
