<template>
  <div class="bg-default rounded-xl p-6 border border-default">
    <!-- Loading State -->
    <div v-if="loading" class="flex flex-col items-center justify-center py-12">
      <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4" />
      <p class="text-xs font-medium text-muted">
        {{ t('intervals_card_loading') }}
      </p>
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="text-center py-12">
      <UIcon name="i-ph-warning-bold" class="w-12 h-12 text-error mx-auto mb-4" />
      <p class="text-sm font-semibold text-error">
        {{ error }}
      </p>
    </div>

    <!-- Data Display -->
    <div v-else-if="data" class="space-y-12">
      <!-- Visual Chart -->
      <div v-if="chartConfig" class="space-y-6">
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('intervals_card_chart_title') }}
        </h3>
        <div class="h-64 relative">
          <Line
            v-if="isChartActive"
            :data="chartConfig.data"
            :options="chartConfig.options"
            :height="250"
            :destroy-delay="0"
          />
        </div>
      </div>

      <!-- Metrics Overview Cards -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
        <!-- Intervals Count -->
        <div class="group transition-all">
          <div
            class="text-xs font-semibold mb-4"
            :class="isSteadySession ? 'text-default' : 'text-primary'"
          >
            {{ effortCardLabel }}
          </div>
          <!-- A steady session always has exactly one block, so "1" would be a useless
               headline. Lead with the duration instead - that is the number the athlete
               actually cares about on a continuous ride. -->
          <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
            {{ isSteadySession ? formatBlockDuration(effortCardDuration) : effortCardCount }}
          </div>
          <div v-if="!isSteadySession" class="text-xs font-medium text-muted mt-2">
            {{ t('intervals_card_duration', { duration: formatDuration(effortCardDuration) }) }}
          </div>
          <div v-else class="text-xs font-semibold text-default mt-2">
            {{ steadySubLabel }}
          </div>
        </div>

        <!-- Best Effort (Context Aware) -->
        <div v-if="bestEffort" class="group transition-all">
          <div class="text-xs font-semibold text-warning mb-4">
            {{ t('intervals_card_peak_5min') }}
          </div>
          <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
            {{ String(formatValue(bestEffort.value, bestEffort.metric)).split(' ')[0]
            }}<span class="text-xs ml-1 text-muted">{{
              String(formatValue(bestEffort.value, bestEffort.metric)).split(' ')[1]
            }}</span>
          </div>
          <div class="text-xs font-medium text-muted mt-2 tabular-nums">
            {{ formatTime(bestEffort.start_time) }} - {{ formatTime(bestEffort.end_time) }}
          </div>
        </div>

        <!-- HR Recovery -->
        <div v-if="data.recovery" class="group transition-all">
          <div class="text-xs font-semibold text-success mb-4">
            {{ t('intervals_card_recovery') }}
          </div>
          <div class="flex items-baseline gap-2">
            <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
              {{ data.recovery.drops > 0 ? `-${data.recovery.drops}` : 0 }}
            </div>
            <span class="text-xs font-medium text-muted">bpm / min</span>
          </div>
          <div class="text-xs font-medium text-muted mt-2 tabular-nums">
            {{ data.recovery.peakHr }} bpm → {{ data.recovery.recoveryHr }} bpm
          </div>
        </div>
      </div>

      <!-- Intervals Table -->
      <div class="space-y-6">
        <div
          data-mouse-shortcut
          class="flex justify-between items-center group cursor-pointer"
          @click="
            () => {
              showTable = !showTable
            }
          "
        >
          <div class="flex items-center gap-3">
            <h3 class="text-base font-semibold text-highlighted">
              <button type="button" class="text-left" :aria-expanded="showTable">
                {{ t('intervals_card_event_log') }}
              </button>
            </h3>
            <UIcon
              :name="showTable ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
              class="w-4 h-4 text-muted group-hover:text-primary transition-colors"
            />
          </div>
          <div
            class="px-2 py-0.5 rounded border border-default bg-elevated font-medium text-2xs text-muted"
          >
            {{ t('intervals_card_audit_mode', { metric: metricName(data.detectionMetric) }) }}
          </div>
        </div>

        <div v-if="showTable" class="overflow-x-auto">
          <table class="min-w-full divide-y divide-default">
            <thead class="bg-default">
              <tr>
                <th scope="col" class="px-3 py-3 sm:px-6 text-left text-xs font-medium text-muted">
                  {{ t('intervals_card_metric') }}
                </th>
                <th scope="col" class="px-3 py-3 sm:px-6 text-left text-xs font-medium text-muted">
                  {{ t('intervals_card_start') }}
                </th>
                <th scope="col" class="px-3 py-3 sm:px-6 text-left text-xs font-medium text-muted">
                  {{ t('intervals_card_col_duration') }}
                </th>
                <th scope="col" class="px-3 py-3 sm:px-6 text-left text-xs font-medium text-muted">
                  {{ t('intervals_card_avg_power') }}
                </th>
                <th scope="col" class="px-3 py-3 sm:px-6 text-left text-xs font-medium text-muted">
                  {{ t('intervals_card_avg_hr') }}
                </th>
              </tr>
            </thead>
            <tbody class="bg-default divide-y divide-default">
              <tr
                v-for="(interval, index) in data.intervals"
                :key="index"
                :class="
                  interval.type === 'WORK'
                    ? 'bg-primary/[0.02]'
                    : interval.type === 'STEADY'
                      ? 'bg-data-cyan/5'
                      : ''
                "
                class="hover:bg-muted transition-colors"
              >
                <td class="px-3 py-3 sm:px-6 whitespace-nowrap">
                  <div
                    class="inline-block px-2 py-0.5 rounded border font-semibold text-2xs"
                    :class="[
                      interval.type === 'WORK'
                        ? 'border-primary/25 text-primary bg-primary/5'
                        : interval.type === 'STEADY'
                          ? 'border-default text-default bg-elevated'
                          : interval.type === 'RECOVERY'
                            ? 'border-default text-info bg-elevated'
                            : 'border-default text-muted bg-muted'
                    ]"
                  >
                    {{ intervalTypeName(interval.type) }}
                  </div>
                </td>
                <td
                  class="px-3 py-3 sm:px-6 whitespace-nowrap tabular-nums text-xs font-medium text-muted tabular-nums"
                >
                  {{ formatTime(interval.start_time) }}
                </td>
                <td
                  class="px-3 py-3 sm:px-6 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
                >
                  {{ formatDuration(getIntervalSeconds(interval)) }}
                </td>
                <td
                  class="px-3 py-3 sm:px-6 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
                >
                  <span v-if="interval.avg_power"
                    >{{ Math.round(interval.avg_power)
                    }}<span class="text-xs ml-1 text-muted font-medium">W</span></span
                  >
                  <span v-else class="text-toned">-</span>
                </td>
                <td
                  class="px-3 py-3 sm:px-6 whitespace-nowrap text-sm font-semibold text-highlighted tabular-nums"
                >
                  <span v-if="interval.avg_heartrate"
                    >{{ Math.round(interval.avg_heartrate) }}
                    <span class="text-xs ml-1 text-muted font-medium">bpm</span></span
                  >
                  <span v-else class="text-toned">-</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Peak Efforts Grid -->
      <div v-if="peakEfforts.length > 0" class="pt-10 border-t border-default">
        <h3 class="text-base font-semibold text-highlighted mb-8">
          {{ t('intervals_card_peaks') }}
        </h3>
        <div class="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
          <div v-for="peak in peakEfforts" :key="peak.duration" class="transition-all group">
            <div
              class="text-2xs font-medium text-muted mb-3 group-hover:text-primary transition-colors"
            >
              {{ peak.duration_label }}
            </div>
            <div class="text-xl font-semibold text-highlighted tracking-tight tabular-nums">
              {{ formatValue(peak.value, peak.metric).split(' ')[0]
              }}<span class="text-2xs ml-1 text-muted">{{
                formatValue(peak.value, peak.metric).split(' ')[1]
              }}</span>
            </div>
            <div class="text-2xs font-medium text-muted mt-2 tabular-nums">
              {{ formatTime(peak.start_time) }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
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
  import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'
  import {
    convertVelocity,
    getVelocityUnitLabel,
    formatActivityPace,
    formatVelocity,
    isRideWorkoutType
  } from '~/utils/metrics'
  import { getIntervalSeconds } from '~/utils/workout-execution'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('workout')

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

  const isChartActive = ref(true)

  onBeforeUnmount(() => {
    isChartActive.value = false
  })

  const props = defineProps<{
    workoutId: string
    publicToken?: string
    /** The unit of the workout's owner on a shared page. Otherwise the reader is the owner. */
    ownerUnits?: string | null
    /** The answer of the intervals endpoint, when the page already has it. */
    analysis?: Record<string, any> | null
  }>()

  const theme = useTheme()
  const userStore = useUserStore()
  const distanceUnits = computed(
    () => props.ownerUnits || userStore.profile?.distanceUnits || 'Kilometers'
  )

  const loading = ref(true)
  const error = ref<string | null>(null)
  const data = ref<any>(null)
  const showTable = ref(false)

  // Fetch interval data
  async function fetchIntervals() {
    if (props.analysis) {
      data.value = props.analysis
      error.value = null
      loading.value = false
      return
    }
    loading.value = true
    error.value = null
    try {
      const endpoint = props.publicToken
        ? `/api/share/workouts/${props.publicToken}/intervals`
        : `/api/workouts/${props.workoutId}/intervals`

      const result = await $fetch<any, string & {}>(endpoint)
      data.value = props.analysis ?? result
    } catch (e: any) {
      if (props.analysis) return
      console.error('Error fetching intervals:', e)
      error.value = serverError(e) || t.value('intervals_card_load_failed')
    } finally {
      loading.value = false
    }
  }

  // Chart Configuration
  const chartConfig = computed(() => {
    if (!data.value?.chartData) return null

    const isDark = import.meta.client && document.documentElement.classList.contains('dark')
    const metric = data.value.detectionMetric || 'power'

    // The metric the intervals were found in; provider laps name none, then the best recorded one
    const recorded = data.value.chartData
    const shown =
      [metric, 'power', 'pace', 'heartrate'].find((key) => recorded[key]?.length) ?? 'power'
    let datasetLabel = t.value('intervals_card_power')
    let datasetData = recorded[shown] ?? []
    let color: string = chartColors.purple // Purple
    let unit = 'W'

    if (shown === 'heartrate') {
      datasetLabel = t.value('intervals_card_hr')
      color = chartColors.red // Red
      unit = 'bpm'
    } else if (shown === 'pace') {
      datasetLabel = isRideWorkoutType(data.value.workoutType)
        ? t.value('detail_velocity')
        : t.value('intervals_card_pace')
      color = chartColors.blue // Blue
      unit = getVelocityUnitLabel(distanceUnits.value)
      datasetData = datasetData.map((speed: number | null) =>
        speed == null ? null : convertVelocity(speed, distanceUnits.value)
      )
    }

    // Create annotations for intervals.
    // The chart series is downsampled, and `formatTime` collapses everything past the
    // first hour to whole minutes, so label strings are ambiguous/duplicated and the
    // annotation plugin cannot resolve them. Resolve the category index instead.
    const chartTimes: number[] = data.value.chartData.time || []
    const indexForTime = (seconds: number) => {
      if (!chartTimes.length) return 0
      let lo = 0
      let hi = chartTimes.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if ((chartTimes[mid] as number) < seconds) lo = mid + 1
        else hi = mid
      }
      return lo
    }

    const annotations: any = {}

    if (data.value.intervals) {
      data.value.intervals.forEach((interval: any, index: number) => {
        // STEADY is the whole-session block emitted for a continuous ride/run; it is
        // the athlete's entire effort, so it has to be shaded too - just in its own
        // hue so it never reads as a work rep.
        const shading =
          interval.type === 'WORK'
            ? isDark
              ? chartAlpha('green', 0.1)
              : chartAlpha('green', 0.2) // Green tint
            : interval.type === 'STEADY'
              ? isDark
                ? chartAlpha('cyan', 0.18)
                : chartAlpha('cyan', 0.22) // Cyan tint - a STEADY box covers the whole
              : null // trace, so it needs enough alpha to read against the black panel

        if (shading) {
          annotations[`box${index}`] = {
            type: 'box',
            xMin: indexForTime(interval.start_time),
            xMax: indexForTime(interval.end_time),
            backgroundColor: shading,
            // No `drawTime` here on purpose: `ensureChartJsAnnotationDefaults` now merges
            // into the plugin's defaults instead of replacing them, so the plugin's own
            // `afterDatasetsDraw` default applies (CW-422). One source of truth.
            borderWidth: 0
          }
        }
      })
    }

    return {
      data: {
        labels: data.value.chartData.time.map((t: number) => formatTime(t)),
        datasets: [
          {
            label: datasetLabel,
            data: datasetData,
            borderColor: color,
            backgroundColor: `${color}1a`,
            borderWidth: 1.5,
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: true,
            tension: 0.2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index' as const,
          intersect: false
        },
        plugins: {
          annotation: {
            annotations
          },
          legend: {
            display: true,
            labels: {}
          },
          tooltip: {
            callbacks: {
              label: function (context: any) {
                const { y } = context.parsed
                const value =
                  shown === 'pace'
                    ? formatPace(recorded[shown][context.dataIndex] ?? y)
                    : `${formatNumber(y)} ${unit}`
                return `${context.dataset.label}: ${value}`
              },
              afterBody: function (tooltipItems: any[]) {
                // Find if we are hovering over an interval
                const index = tooltipItems[0].dataIndex
                const time = data.value.chartData.time[index]

                const interval = data.value.intervals.find(
                  (i: any) =>
                    i.start_time <= time &&
                    i.end_time >= time &&
                    (i.type === 'WORK' || i.type === 'STEADY')
                )

                if (interval) {
                  const lines = [
                    '',
                    t.value(
                      interval.type === 'STEADY'
                        ? 'intervals_card_tip_steady'
                        : 'intervals_card_tip_interval',
                      { duration: formatDuration(getIntervalSeconds(interval)) }
                    )
                  ]
                  if (interval.avg_power)
                    lines.push(
                      t.value('intervals_card_tip_power', { value: Math.round(interval.avg_power) })
                    )
                  if (interval.avg_heartrate)
                    lines.push(
                      t.value('intervals_card_tip_hr', {
                        value: Math.round(interval.avg_heartrate)
                      })
                    )
                  return lines
                }
                return []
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
              maxTicksLimit: 8
            }
          },
          y: {
            grid: {
              color: theme.colors.value.chartGrid
            },
            ticks:
              shown === 'pace'
                ? { callback: (value: string | number) => formatNumber(value, 1) + ' ' + unit }
                : {}
          }
        }
      }
    }
  })

  // Computed properties for display logic
  const workIntervals = computed(() => {
    return data.value?.intervals.filter((i: any) => i.type === 'WORK') || []
  })

  const totalWorkDuration = computed(() => {
    return workIntervals.value.reduce((sum: number, i: any) => sum + getIntervalSeconds(i), 0)
  })

  // STEADY is the single whole-session block the engine emits for a continuous
  // endurance ride/run. It is deliberately counted separately from WORK (folding it
  // in would undo CW-383) but it must not leave the summary reading "0 intervals".
  const steadyIntervals = computed(() => {
    return data.value?.intervals?.filter((i: any) => i.type === 'STEADY') || []
  })

  const totalSteadyDuration = computed(() => {
    return steadyIntervals.value.reduce((sum: number, i: any) => sum + getIntervalSeconds(i), 0)
  })

  const isSteadySession = computed(
    () => workIntervals.value.length === 0 && steadyIntervals.value.length > 0
  )

  const effortCardLabel = computed(() =>
    isSteadySession.value
      ? t.value('intervals_card_steady_blocks', { count: steadyIntervals.value.length })
      : t.value('intervals_card_work')
  )

  const effortCardCount = computed(() =>
    isSteadySession.value ? steadyIntervals.value.length : workIntervals.value.length
  )

  const effortCardDuration = computed(() =>
    isSteadySession.value ? totalSteadyDuration.value : totalWorkDuration.value
  )

  const steadySubLabel = computed(() =>
    steadyIntervals.value.length > 1
      ? t.value('intervals_card_continuous_blocks', { count: steadyIntervals.value.length })
      : t.value('intervals_card_continuous')
  )

  const bestEffort = computed(() => {
    if (!data.value?.peaks) return null

    // Prefer Power > Pace > HR
    const peaks =
      data.value.peaks.power.length > 0
        ? data.value.peaks.power
        : data.value.peaks.pace.length > 0
          ? data.value.peaks.pace
          : data.value.peaks.heartrate

    // The card names five minutes; the peaks below list what a shorter recording has
    return peaks.find((p: any) => p.duration === 300) ?? null
  })

  const peakEfforts = computed(() => {
    if (!data.value?.peaks) return []
    return data.value.peaks.power.length > 0
      ? data.value.peaks.power
      : data.value.peaks.pace.length > 0
        ? data.value.peaks.pace
        : data.value.peaks.heartrate
  })

  const hasPace = computed(() => {
    return data.value?.intervals.some((i: any) => i.avg_pace)
  })

  // Helper functions
  function intervalTypeName(type: string) {
    const known = ['WORK', 'STEADY', 'RECOVERY', 'WARMUP', 'COOLDOWN']
    return known.includes(type) ? t.value(`intervals_type_${type.toLowerCase()}`) : type
  }

  function metricName(metric: string) {
    const keys: Record<string, string> = { power: 'power', heartrate: 'hr', pace: 'pace' }
    return keys[metric] ? t.value(`intervals_card_${keys[metric]}`) : metric
  }

  function getIntervalColor(type: string) {
    switch (type) {
      case 'WORK':
        return 'primary'
      case 'STEADY':
        return 'cyan'
      case 'RECOVERY':
        return 'neutral'
      case 'WARMUP':
        return 'warning'
      case 'COOLDOWN':
        return 'info'
      default:
        return 'neutral'
    }
  }

  function formatDuration(seconds: number) {
    const total = Math.round(seconds)
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  /**
   * Headline duration for the steady card. `formatTime` floors the minutes, which makes a
   * 1:14:59 block read "1h 14m" next to the workout header's "1:15:00"; round instead.
   */
  function formatBlockDuration(seconds: number) {
    const totalMins = Math.round(seconds / 60)
    const hours = Math.floor(totalMins / 60)
    const mins = totalMins % 60
    return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`
  }

  function formatTime(seconds: number) {
    const total = Math.round(seconds)
    const mins = Math.floor(total / 60)
    const secs = total % 60
    if (mins > 60) {
      const hours = Math.floor(mins / 60)
      const remainingMins = mins % 60
      return `${hours}h ${remainingMins}m`
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatValue(val: number, metric: string): string {
    if (metric === 'power') return `${Math.round(val)} W`
    if (metric === 'heartrate') return `${Math.round(val)} bpm`
    if (metric === 'pace') return formatPace(val)
    return String(val)
  }

  function formatPace(mps: number): string {
    if (!mps) return '-'
    if (isRideWorkoutType(data.value?.workoutType)) return formatVelocity(mps, distanceUnits.value)
    return formatActivityPace(1000 / mps, distanceUnits.value, data.value?.workoutType)
  }

  watch(
    () => props.analysis,
    () => void fetchIntervals()
  )

  onMounted(() => {
    fetchIntervals()
  })
</script>
