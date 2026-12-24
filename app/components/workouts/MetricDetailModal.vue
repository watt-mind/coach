<template>
  <UModal
    v-model:open="isOpen"
    :title="metricInfo.label"
    :ui="{ content: 'sm:max-w-3xl' }"
    :description="modalDescription"
  >
    <template #body>
      <div class="space-y-6">
        <!-- Header: Value & Rating -->
        <div class="flex items-center justify-between">
          <div class="flex flex-col">
            <span class="text-xs font-medium text-muted mb-1">
              {{ t('metric_modal_current_value') }}
            </span>
            <div class="text-3xl font-semibold text-highlighted tabular-nums tracking-tight">
              {{ displayValue
              }}<span v-if="displayUnit" class="text-lg ml-1 text-muted">{{ displayUnit }}</span>
            </div>
            <div
              v-if="hasComparisonStats"
              class="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
            >
              <div class="rounded-lg border border-default px-3 py-2 bg-muted">
                <div class="text-xs font-medium text-muted">
                  {{ t('metric_modal_avg_7d') }}
                </div>
                <div class="mt-1 flex items-center gap-2">
                  <span class="text-sm font-semibold text-highlighted">
                    {{ formatComparisonValue(avg7d) }}
                  </span>
                  <span
                    v-if="delta7d !== null"
                    class="text-xs font-semibold"
                    :class="delta7d >= 0 ? 'text-success' : 'text-error'"
                  >
                    {{ delta7d >= 0 ? '↑' : '↓' }} {{ formatPercent(delta7d) }}
                  </span>
                </div>
              </div>
              <div class="rounded-lg border border-default px-3 py-2 bg-muted">
                <div class="text-xs font-medium text-muted">
                  {{ t('metric_modal_avg_45d') }}
                </div>
                <div class="mt-1 flex items-center gap-2">
                  <span class="text-sm font-semibold text-highlighted">
                    {{ formatComparisonValue(avg45d) }}
                  </span>
                  <span
                    v-if="delta45d !== null"
                    class="text-xs font-semibold"
                    :class="delta45d >= 0 ? 'text-success' : 'text-error'"
                  >
                    {{ delta45d >= 0 ? '↑' : '↓' }} {{ formatPercent(delta45d) }}
                  </span>
                </div>
              </div>
              <div class="rounded-lg border border-default px-3 py-2 bg-muted">
                <div class="text-xs font-medium text-muted">
                  {{ t('metric_modal_min_45d') }}
                </div>
                <div class="mt-1 flex items-center gap-2">
                  <span class="text-sm font-semibold text-highlighted">
                    {{ formatComparisonValue(min45d) }}
                  </span>
                </div>
              </div>
              <div class="rounded-lg border border-default px-3 py-2 bg-muted">
                <div class="text-xs font-medium text-muted">
                  {{ t('metric_modal_max_45d') }}
                </div>
                <div class="mt-1 flex items-center gap-2">
                  <span class="text-sm font-semibold text-highlighted">
                    {{ formatComparisonValue(max45d) }}
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div v-if="rating" class="text-right">
            <UBadge
              :color="ratingColor"
              variant="soft"
              size="md"
              class="font-semibold capitalize text-xs px-3 py-1"
            >
              {{ rating }}
            </UBadge>
            <div class="text-xs font-medium text-muted mt-2">
              {{ t('metric_modal_assessment') }}
            </div>
          </div>
        </div>

        <!-- Metric Explanation -->
        <div class="bg-muted rounded-xl p-5 border border-default">
          <h4 class="text-sm font-semibold text-primary mb-3 flex items-center gap-2">
            <UIcon name="i-lucide-info" class="w-4 h-4" />
            {{ t('metric_modal_understanding') }}
          </h4>
          <p class="text-sm font-medium text-default leading-relaxed">
            {{ metricInfo.description }}
          </p>
          <div v-if="metricInfo.coachingTip" class="mt-4 pt-4 border-t border-default">
            <p class="text-2xs text-muted">
              <span class="font-medium mr-1 text-xs text-muted">Coach Watts:</span>
              {{ metricInfo.coachingTip }}
            </p>
          </div>
        </div>

        <!-- Dynamic Visualization (Chart) -->
        <div v-if="hasStreamData && streamData.length > 0" class="space-y-4">
          <h4 class="text-sm font-semibold text-highlighted flex items-center gap-2">
            <UIcon name="i-lucide-chart-column" class="w-4 h-4" />
            {{ t('metric_modal_timeline') }}
          </h4>
          <div class="h-[280px] w-full bg-default rounded-xl border border-default p-4">
            <ClientOnly>
              <BaseStreamChart
                :label="metricInfo.label"
                :data-points="displayStreamData"
                :labels="timeData"
                :color="chartColor"
                :y-axis-label="chartUnit"
                height-class="h-full"
                :x-axis-label="t('metric_modal_elapsed_time')"
              />
            </ClientOnly>
          </div>
          <p class="text-xs text-muted font-medium text-center">
            {{ t('metric_modal_distribution_hint') }}
          </p>
        </div>

        <!-- Historical Comparison -->
        <div v-if="history.points.length > 0" class="space-y-4">
          <h4 class="text-sm font-semibold text-highlighted flex items-center gap-2">
            <UIcon name="i-lucide-clock" class="w-4 h-4" />
            {{
              history.activityType
                ? t('metric_modal_previous', { type: history.activityType })
                : t('metric_modal_previous_same_type')
            }}
          </h4>
          <div class="space-y-4">
            <div class="h-[220px] w-full bg-default rounded-xl border border-default p-4">
              <ClientOnly>
                <BaseStreamChart
                  :label="t('metric_modal_trend', { metric: metricInfo.label })"
                  :data-points="historyChartValues"
                  :labels="historyChartLabels"
                  :color="chartColor"
                  :y-axis-label="chartUnit"
                  height-class="h-full"
                  :x-axis-label="t('metric_modal_date')"
                  x-axis-type="category"
                />
              </ClientOnly>
            </div>

            <div class="bg-muted rounded-xl border border-default divide-y divide-default">
              <NuxtLink
                v-for="point in history.points"
                :key="point.workoutId"
                :to="`/workouts/${point.workoutId}`"
                class="px-4 py-3 flex items-center justify-between hover:bg-muted transition-colors"
              >
                <div class="min-w-0">
                  <div class="text-sm font-semibold text-highlighted truncate">
                    {{ point.title }}
                  </div>
                  <div class="text-xs text-muted font-medium">
                    {{ formatHistoryDate(point.date) }}
                  </div>
                </div>
                <div class="text-right">
                  <div class="text-base font-semibold text-highlighted tabular-nums">
                    {{ formatHistoryValue(point.value) }}
                  </div>
                  <div class="text-xs text-primary font-semibold">
                    {{ t('metric_modal_open') }}
                  </div>
                </div>
              </NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('metric_modal_close')"
        color="neutral"
        variant="outline"
        class="font-semibold text-xs"
        @click="
          () => {
            isOpen = false
          }
        "
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import {
    convertVelocity,
    getVelocityUnitLabel,
    isRideWorkoutType,
    metricDefinitions,
    type MetricDefinition
  } from '~/utils/metrics'
  import { metricTooltipKeys, metricTooltips } from '~/utils/tooltips'
  import BaseStreamChart from '../charts/streams/BaseStreamChart.vue'
  const { t } = useTranslate('workout')
  const { t: tt } = useTranslate('workout-tooltips')
  const { formatLocalizedDate } = useLocalizedDate()
  const userStore = useUserStore()

  const props = defineProps<{
    modelValue: boolean
    /** Stable identifier: selects the history, the definition and the stream. */
    metricKey: string
    /** Translated name to show in place of the definition's label. */
    label?: string
    value: string | number
    unit?: string
    rating?: string
    ratingColor?: 'success' | 'warning' | 'error' | 'neutral'
    workoutId: string
    streams?: any
    activityType?: string | null
  }>()

  const emit = defineEmits(['update:modelValue'])

  const isOpen = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
  })

  const metricAliases: Record<string, string> = {
    'Average Power': 'Avg Power',
    'Normalized Power': 'Norm Power',
    Decoupling: 'Aerobic Decoupling',
    'CTL (Fitness)': 'Fitness (CTL)',
    'ATL (Fatigue)': 'Fatigue (ATL)',
    'TSB (Form)': 'Form (TSB)',
    'IF (Intensity Factor)': 'Intensity Factor'
  }

  const normalizedMetricKey = computed(() => props.metricKey.trim().toLowerCase())

  const isPowerHrRatioMetric = computed(
    () =>
      normalizedMetricKey.value === 'power/hr ratio' ||
      normalizedMetricKey.value === 'power hr ratio'
  )

  function translateDefinition(definition: MetricDefinition) {
    return {
      label: t.value(definition.labelKey),
      description: t.value(definition.descriptionKey),
      coachingTip: t.value(definition.coachingTipKey)
    }
  }

  const metricDefinition = computed(() => {
    const direct = metricDefinitions[props.metricKey]
    if (direct) return translateDefinition(direct)

    const aliasKey = metricAliases[props.metricKey]
    if (aliasKey && metricDefinitions[aliasKey]) {
      return {
        ...translateDefinition(metricDefinitions[aliasKey]),
        label: props.metricKey
      }
    }

    const tooltipName = metricTooltips[props.metricKey] ? props.metricKey : aliasKey
    const tooltipKey = tooltipName ? metricTooltipKeys[tooltipName] : undefined

    return {
      label: props.metricKey || t.value('metric_modal_fallback_label'),
      description: tooltipKey ? tt.value(tooltipKey) : t.value('metric_modal_no_context'),
      coachingTip: undefined
    }
  })

  const metricInfo = computed(() => ({
    ...metricDefinition.value,
    label: props.label || metricDefinition.value.label
  }))

  const modalDescription = computed(() =>
    t.value('metric_modal_description', { metric: metricInfo.value.label })
  )

  const streamKey = computed(() => {
    if (isPowerHrRatioMetric.value) return null

    const key = normalizedMetricKey.value
    if (key.includes('hr')) return 'heartrate'
    if (key.includes('cadence')) return 'cadence'
    if (key.includes('power') || key === 'np' || key === 'tss' || key.includes('load'))
      return 'watts'
    if (
      key.includes('pace') ||
      key.includes('speed') ||
      key.includes('consistency') ||
      key.includes('velocity')
    )
      return 'velocity'
    return null
  })

  const hasStreamData = computed(() => {
    if (isPowerHrRatioMetric.value) {
      const watts = props.streams?.watts
      const heartrate = props.streams?.heartrate
      return (
        Array.isArray(watts) && Array.isArray(heartrate) && watts.length > 0 && heartrate.length > 0
      )
    }

    return !!streamKey.value
  })

  const streamData = computed(() => {
    if (!props.streams) return []

    if (isPowerHrRatioMetric.value) {
      const watts = Array.isArray(props.streams.watts) ? props.streams.watts : []
      const heartrate = Array.isArray(props.streams.heartrate) ? props.streams.heartrate : []
      const len = Math.min(watts.length, heartrate.length)
      if (len === 0) return []

      return Array.from({ length: len }, (_, index) => {
        const power = Number(watts[index])
        const hr = Number(heartrate[index])
        if (!Number.isFinite(power) || !Number.isFinite(hr) || hr <= 0) return 0
        return Number((power / hr).toFixed(3))
      })
    }

    if (!streamKey.value) return []
    return props.streams[streamKey.value] || []
  })

  const timeData = computed(() => {
    if (!props.streams?.time) return []

    if (isPowerHrRatioMetric.value) {
      return props.streams.time.slice(0, streamData.value.length)
    }

    return props.streams.time
  })

  const distanceUnits = computed(() => userStore.profile?.distanceUnits || 'Kilometers')
  const showVelocityAsSpeed = computed(
    () => streamKey.value === 'velocity' && isRideWorkoutType(props.activityType)
  )

  function normalizeVelocityValue(value: number) {
    return convertVelocity(value, distanceUnits.value)
  }

  function formatConvertedValue(value: number) {
    const normalized = showVelocityAsSpeed.value ? normalizeVelocityValue(value) : value
    return Number.isInteger(normalized) ? normalized.toString() : normalized.toFixed(1)
  }

  const chartUnit = computed(() => {
    if (props.unit) return props.unit
    if (isPowerHrRatioMetric.value) return 'W/bpm'
    if (streamKey.value === 'heartrate') return 'bpm'
    if (streamKey.value === 'watts') return 'W'
    if (streamKey.value === 'velocity') {
      return showVelocityAsSpeed.value ? getVelocityUnitLabel(distanceUnits.value) : 'm/s'
    }
    if (streamKey.value === 'cadence') return 'rpm'
    return ''
  })

  const chartColor = computed(() => {
    if (isPowerHrRatioMetric.value) return chartColors.orange // orange
    if (streamKey.value === 'heartrate') return chartColors.red // pink/red
    if (streamKey.value === 'watts') return chartColors.purple // purple
    if (streamKey.value === 'velocity') return chartColors.blue // blue
    return chartColors.blue
  })

  type HistoryPoint = {
    workoutId: string
    date: string
    title: string
    value: number
  }

  const history = ref<{
    activityType: string | null
    currentDate: string | null
    points: HistoryPoint[]
  }>({
    activityType: null,
    currentDate: null,
    points: []
  })

  const historyChartPoints = computed(() => [...history.value.points].reverse())
  const historyChartValues = computed(() =>
    historyChartPoints.value.map((p) =>
      showVelocityAsSpeed.value ? normalizeVelocityValue(p.value) : p.value
    )
  )
  const historyChartLabels = computed(() =>
    historyChartPoints.value.map((p) => {
      return formatLocalizedDate(p.date, { month: 'short', day: 'numeric' })
    })
  )

  function formatHistoryDate(value: string) {
    return formatLocalizedDate(value, { month: 'short', day: 'numeric', year: 'numeric' })
  }

  function formatHistoryValue(value: number) {
    const rounded = formatConvertedValue(value)
    return chartUnit.value ? `${rounded} ${chartUnit.value}` : rounded
  }

  function parseCurrentValue(raw: string | number): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw
    if (typeof raw !== 'string') return null
    const numeric = Number(raw.replace(/[^0-9.+-]/g, ''))
    return Number.isFinite(numeric) ? numeric : null
  }

  function computeAverageInDays(days: number): number | null {
    const anchor = history.value.currentDate ? new Date(history.value.currentDate) : new Date()
    const from = new Date(anchor)
    from.setDate(anchor.getDate() - days)
    const values = history.value.points
      .filter((point) => {
        const d = new Date(point.date)
        return d >= from && d < anchor
      })
      .map((point) => point.value)
      .filter((v) => Number.isFinite(v))

    if (!values.length) return null
    return values.reduce((sum, v) => sum + v, 0) / values.length
  }

  function getValuesInDays(days: number): number[] {
    const anchor = history.value.currentDate ? new Date(history.value.currentDate) : new Date()
    const from = new Date(anchor)
    from.setDate(anchor.getDate() - days)
    return history.value.points
      .filter((point) => {
        const d = new Date(point.date)
        return d >= from && d < anchor
      })
      .map((point) => point.value)
      .filter((v) => Number.isFinite(v))
  }

  const currentNumericValue = computed(() => parseCurrentValue(props.value))
  const avg7d = computed(() => computeAverageInDays(7))
  const avg45d = computed(() => computeAverageInDays(45))
  const min45d = computed(() => {
    const values = getValuesInDays(45)
    if (!values.length) return null
    return Math.min(...values)
  })
  const max45d = computed(() => {
    const values = getValuesInDays(45)
    if (!values.length) return null
    return Math.max(...values)
  })

  const delta7d = computed(() => {
    if (currentNumericValue.value === null || avg7d.value === null || avg7d.value === 0) return null
    return ((currentNumericValue.value - avg7d.value) / avg7d.value) * 100
  })

  const delta45d = computed(() => {
    if (currentNumericValue.value === null || avg45d.value === null || avg45d.value === 0)
      return null
    return ((currentNumericValue.value - avg45d.value) / avg45d.value) * 100
  })

  const hasComparisonStats = computed(
    () =>
      avg7d.value !== null ||
      avg45d.value !== null ||
      min45d.value !== null ||
      max45d.value !== null
  )

  function formatComparisonValue(value: number | null) {
    if (value === null) return '-'
    const rounded = formatConvertedValue(value)
    return chartUnit.value ? `${rounded} ${chartUnit.value}` : rounded
  }

  function formatPercent(value: number) {
    return `${Math.abs(value).toFixed(1)}%`
  }

  async function fetchMetricHistory() {
    if (!props.workoutId || !props.metricKey) return

    try {
      const result = await $fetch<any, string & {}>(
        `/api/workouts/${props.workoutId}/metric-history`,
        {
          query: {
            metricKey: props.metricKey,
            limit: 12
          }
        }
      )
      history.value = {
        activityType: (result as any)?.activityType || null,
        currentDate: (result as any)?.currentDate || null,
        points: ((result as any)?.points || []) as HistoryPoint[]
      }
    } catch (e: any) {
      history.value = { activityType: null, currentDate: null, points: [] }
    }
  }

  watch(
    () => [isOpen.value, props.metricKey, props.workoutId],
    ([open]) => {
      if (!open) return
      fetchMetricHistory()
    },
    { immediate: true }
  )

  const displayValue = computed(() => {
    if (!showVelocityAsSpeed.value) return props.value
    if (props.unit && props.unit !== 'm/s') return props.value
    const numeric = parseCurrentValue(props.value)
    return numeric === null ? props.value : formatConvertedValue(numeric)
  })

  const displayUnit = computed(() => {
    if (showVelocityAsSpeed.value && (!props.unit || props.unit === 'm/s')) {
      return getVelocityUnitLabel(distanceUnits.value)
    }
    return props.unit
  })

  const displayStreamData = computed(() => {
    if (!showVelocityAsSpeed.value) return streamData.value
    return streamData.value.map((value: number) => normalizeVelocityValue(value))
  })
</script>
