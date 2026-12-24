<template>
  <div
    class="bg-white dark:bg-gray-900 rounded-none sm:rounded-xl shadow-none sm:shadow p-6 border-x-0 sm:border-x border-y border-gray-100 dark:border-gray-800"
  >
    <!-- Loading State -->
    <div v-if="loading" class="flex flex-col items-center justify-center py-12">
      <div
        class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary-500 mb-4"
      />
      <p class="text-xs font-black uppercase tracking-widest text-gray-500">
        {{ t('timeline_loading') }}
      </p>
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="text-center py-12">
      <UIcon name="i-heroicons-exclamation-triangle" class="w-12 h-12 text-red-500 mx-auto mb-4" />
      <p class="text-sm font-black text-red-600 dark:text-red-400 uppercase tracking-tight">
        {{ error }}
      </p>
    </div>

    <!-- No Data State -->
    <div
      v-else-if="!hasStreamData"
      class="text-center py-12 bg-gray-50 dark:bg-gray-950 rounded-xl border border-gray-100 dark:border-gray-800"
    >
      <UIcon
        name="i-heroicons-chart-bar"
        class="w-12 h-12 text-gray-300 dark:text-gray-700 mx-auto mb-4"
      />
      <p class="text-sm font-black text-gray-500 uppercase tracking-widest">
        {{ t('timeline_pending') }}
      </p>
      <p
        class="text-[10px] text-gray-400 uppercase font-bold tracking-widest mt-2 max-w-xs mx-auto leading-relaxed"
      >
        {{ t('timeline_pending_desc') }}
      </p>
    </div>

    <!-- Timeline Charts -->
    <div v-else class="space-y-10">
      <!-- Metric Selection Buttons -->
      <div class="flex flex-wrap gap-2">
        <UButton
          v-for="metric in availableMetrics"
          :key="metric.key"
          :color="selectedMetrics.includes(metric.key) ? 'primary' : 'neutral'"
          :variant="selectedMetrics.includes(metric.key) ? 'solid' : 'ghost'"
          size="xs"
          class="font-black uppercase tracking-widest text-[9px] px-3"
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
      <div class="space-y-4">
        <div
          v-for="(metric, index) in selectedMetrics"
          :key="metric"
          class="bg-gray-50 dark:bg-gray-950 rounded-xl border border-gray-100 dark:border-gray-800 overflow-hidden"
        >
          <div
            class="px-5 py-3 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-gray-50/30 dark:bg-gray-900/30"
          >
            <span
              class="text-[9px] font-black text-gray-900 dark:text-white uppercase tracking-widest"
            >
              {{ getMetricLabel(metric) }}
            </span>
            <div
              v-if="hoverIndex !== null && getMetricStreamValues(metric).length > 0"
              class="text-[10px] font-black tabular-nums"
            >
              <span class="text-gray-400">{{ formatTime(streamData.time[hoverIndex]) }} •</span>
              <span class="text-primary-500 ml-1">{{
                formatMetricValue(metric, getMetricStreamValues(metric)[hoverIndex])
              }}</span>
              <span class="text-[8px] text-gray-400 ml-0.5">{{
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
  import { useTranslate } from '@tolgee/vue'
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
  import { convertElevation, getElevationUnitLabel, usesImperialDistance } from '~/utils/metrics'
  import { ensureChartJsAnnotationDefaults, safeChartUpdate } from '~/utils/chartjs-annotation'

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
    publicToken?: string
  }

  const props = defineProps<Props>()
  const userStore = useUserStore()

  const loading = ref(true)
  const error = ref<string | null>(null)
  const streamData = ref<any>(null)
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
        color: 'rgb(239, 68, 68)',
        unit: 'bpm'
      })
    }
    if (streamData.value.altitude && streamData.value.altitude.length > 0) {
      metrics.push({
        key: 'altitude',
        label: t.value('timeline_altitude'),
        color: 'rgb(34, 197, 94)',
        unit: getElevationUnitLabel(userStore.profile?.distanceUnits)
      })
    }
    if (streamData.value.velocity && streamData.value.velocity.length > 0) {
      metrics.push({
        key: 'velocity',
        label: t.value('timeline_velocity'),
        color: 'rgb(59, 130, 246)',
        unit: 'm/s'
      })
    }
    if (streamData.value.watts && streamData.value.watts.length > 0) {
      metrics.push({
        key: 'watts',
        label: t.value('timeline_watts'),
        color: 'rgb(168, 85, 247)',
        unit: 'W'
      })
    }
    if (streamData.value.cadence && streamData.value.cadence.length > 0) {
      metrics.push({
        key: 'cadence',
        label: t.value('timeline_cadence'),
        color: 'rgb(245, 158, 11)',
        unit: 'rpm'
      })
    }
    if (streamData.value.grade && streamData.value.grade.length > 0) {
      metrics.push({
        key: 'grade',
        label: t.value('timeline_grade'),
        color: 'rgb(107, 114, 128)',
        unit: '%'
      })
    }
    if (streamData.value.distance && streamData.value.distance.length > 0) {
      metrics.push({
        key: 'distance',
        label: t.value('timeline_distance'),
        color: 'rgb(75, 85, 99)',
        unit: userStore.distanceUnitLabel
      })
    }
    if (streamData.value.moving && streamData.value.moving.length > 0) {
      metrics.push({
        key: 'moving',
        label: t.value('timeline_moving'),
        color: 'rgb(148, 163, 184)',
        unit: ''
      })
    }
    if (streamData.value.torque && streamData.value.torque.length > 0) {
      metrics.push({
        key: 'torque',
        label: t.value('timeline_torque'),
        color: 'rgb(249, 115, 22)',
        unit: 'N-m'
      })
    }
    if (streamData.value.temp && streamData.value.temp.length > 0) {
      metrics.push({
        key: 'temp',
        label: t.value('timeline_temp'),
        color: 'rgb(6, 182, 212)',
        unit: 'deg'
      })
    }
    if (streamData.value.respiration && streamData.value.respiration.length > 0) {
      metrics.push({
        key: 'respiration',
        label: t.value('timeline_respiration'),
        color: 'rgb(236, 72, 153)',
        unit: 'brpm'
      })
    }
    if (streamData.value.hrv && streamData.value.hrv.length > 0) {
      metrics.push({ key: 'hrv', label: 'HRV', color: 'rgb(132, 204, 22)', unit: 'ms' })
    }
    if (streamData.value.leftRightBalance && streamData.value.leftRightBalance.length > 0) {
      metrics.push({
        key: 'leftRightBalance',
        label: t.value('timeline_lr'),
        color: 'rgb(217, 70, 239)',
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
        color: 'rgb(16, 185, 129)',
        unit: 'W'
      })
    }

    return metrics
  })

  const hasStreamData = computed(() => {
    return streamData.value && availableMetrics.value.length > 0
  })

  // Fetch stream data
  async function fetchStreamData() {
    loading.value = true
    error.value = null

    try {
      const endpoint = props.publicToken
        ? `/api/share/workouts/${props.publicToken}/streams`
        : `/api/workouts/${props.workoutId}/streams`

      const data = await $fetch<any, string & {}>(endpoint)
      streamData.value = data

      // Auto-select appropriate metrics:
      // 1. If HR exists, select it (most important for most workouts)
      // 2. Otherwise, select the first 2 available metrics for variety
      if (availableMetrics.value.length > 0) {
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
      console.error('Error fetching stream data:', e)
      error.value = e.data?.message || t.value('timeline_load_failed')
    } finally {
      loading.value = false
    }
  }

  function toggleMetric(metricKey: string) {
    const index = selectedMetrics.value.indexOf(metricKey)
    if (index > -1) {
      // Remove if already selected (but keep at least one)
      if (selectedMetrics.value.length > 1) {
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
    if (metricKey === 'distance') return numeric.toFixed(2)
    return Math.round(numeric).toString()
  }

  function getMetricStreamValues(metricKey: string): any[] {
    if (!streamData.value) return []
    if (metricKey === 'distance') {
      const rawDistance = streamData.value.distance || []
      const divisor = usesImperialDistance(userStore.profile?.distanceUnits) ? 1609.344 : 1000
      return rawDistance.map((value: unknown) =>
        typeof value === 'number' && Number.isFinite(value) ? value / divisor : value
      )
    }
    if (metricKey === 'altitude') {
      const rawAltitude = streamData.value.altitude || []
      return rawAltitude.map((value: unknown) =>
        typeof value === 'number' && Number.isFinite(value)
          ? convertElevation(value, userStore.profile?.distanceUnits)
          : value
      )
    }
    if (metricKey === 'targetPower') {
      return streamData.value.target_power || streamData.value.targetPower || []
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
          backgroundColor: metric.color.replace('rgb', 'rgba').replace(')', ', 0.1)'),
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
      ctx.strokeStyle = 'rgba(156, 163, 175, 0.5)' // gray-400 with opacity
      ctx.stroke()
      ctx.restore()
    }
  }

  function getChartOptions(metricKey: string, isLastChart: boolean = false) {
    const metric = availableMetrics.value.find((m) => m.key === metricKey)
    const isDark =
      typeof document !== 'undefined' && document.documentElement.classList.contains('dark')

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
            color: isDark ? '#9CA3AF' : '#6B7280',
            maxRotation: 0,
            autoSkipPadding: 50,
            font: {
              size: 11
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
            color: isDark ? '#9CA3AF' : '#6B7280',
            font: {
              size: 11
            },
            callback: function (value: any) {
              if (metricKey === 'distance') {
                return Number(value).toFixed(1)
              }
              return value.toFixed(0)
            }
          },
          grid: {
            color: isDark ? 'rgba(55, 65, 81, 0.3)' : 'rgba(229, 231, 235, 0.5)',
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
    fetchStreamData()
  })
</script>
