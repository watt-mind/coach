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
        <div>
          <p class="text-sm text-muted">{{ t('metric_modal_current_value') }}</p>
          <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p class="text-3xl font-semibold tabular-nums tracking-tight text-highlighted">
              {{ displayValue
              }}<span v-if="displayUnit" class="ml-1 text-lg text-muted">{{ displayUnit }}</span>
            </p>
            <UBadge v-if="rating" :color="ratingColor" variant="soft" class="capitalize">
              {{ rating }}
            </UBadge>
          </div>
          <dl
            v-if="hasComparisonStats"
            class="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-default pt-4 sm:grid-cols-4"
          >
            <div v-for="stat in comparisonStats" :key="stat.label">
              <dt class="text-xs text-muted">{{ stat.label }}</dt>
              <dd class="mt-0.5 text-base font-semibold tabular-nums text-highlighted">
                {{ formatComparisonValue(stat.value) }}
              </dd>
              <dd v-if="stat.delta != null" class="text-xs tabular-nums text-muted">
                {{ stat.delta >= 0 ? '↑' : '↓' }} {{ formatDelta(stat.delta, stat.inPoints) }}
              </dd>
            </div>
          </dl>
        </div>

        <!-- Metric Explanation -->
        <div v-if="metricInfo.description" class="max-w-prose space-y-2">
          <h4 class="text-sm font-semibold text-highlighted">
            {{ t('metric_modal_understanding') }}
          </h4>
          <p class="text-sm leading-relaxed text-default">
            {{ metricInfo.description }}
          </p>
          <p v-if="metricInfo.coachingTip" class="text-sm leading-relaxed text-muted">
            {{ metricInfo.coachingTip }}
          </p>
        </div>

        <!-- Dynamic Visualization (Chart) -->
        <div v-if="hasStreamData && streamData.length > 0" class="space-y-4">
          <h4 class="text-sm font-semibold text-highlighted">
            {{ t('metric_modal_timeline') }}
          </h4>
          <div class="h-[280px] w-full">
            <ClientOnly>
              <BaseStreamChart
                :label="streamLabel"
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
          <h4 class="text-sm font-semibold text-highlighted">
            {{
              history.activityType
                ? t('metric_modal_previous', { type: activityTypeLabel(history.activityType) })
                : t('metric_modal_previous_same_type')
            }}
          </h4>
          <div class="space-y-4">
            <div class="h-[220px] w-full">
              <ClientOnly>
                <BaseStreamChart
                  :label="t('metric_modal_trend', { metric: metricInfo.label })"
                  :data-points="historyChartValues"
                  :labels="historyChartLabels"
                  :color="chartColor"
                  :y-axis-label="historyUnit"
                  height-class="h-full"
                  :x-axis-label="t('metric_modal_date')"
                  x-axis-type="category"
                />
              </ClientOnly>
            </div>

            <div class="divide-y divide-default border-t border-default">
              <NuxtLink
                v-for="point in history.points"
                :key="point.workoutId"
                :to="`/workouts/${point.workoutId}`"
                class="flex items-center gap-4 py-3 justify-between hover:bg-muted transition-colors"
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
  </UModal>
</template>

<script setup lang="ts">
  import {
    isRunningCadenceFamily,
    resolveCadenceUnit,
    toCanonicalCadence,
    toCanonicalCadenceStream
  } from '#shared/cadence'
  import { currentDateLocale } from '~/utils/date-locale'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import {
    convertDistance,
    convertElevation,
    convertPaceSeconds,
    convertVelocity,
    formatActivityPace,
    formatTemperature,
    getDistanceUnitLabel,
    getElevationUnitLabel,
    getPaceUnitLabel,
    getVelocityUnitLabel,
    isRideWorkoutType,
    metricDefinitions,
    type MetricDefinition
  } from '~/utils/metrics'
  import { metricTooltipKeys, metricTooltips } from '~/utils/tooltips'
  import { toStreamReadings } from '#shared/stream-readings'
  import BaseStreamChart from '../charts/streams/BaseStreamChart.vue'
  const { t } = useTranslate('workout')
  const { activityTypeLabel } = useEnumLabel()
  const { t: tt } = useTranslate('workout-tooltips')
  const { formatLocalizedDate } = useLocalizedDate()
  const { timezone } = useFormat()
  const userStore = useUserStore()

  const props = defineProps<{
    modelValue: boolean
    /** Stable identifier: selects the history, the definition and the stream. */
    metricKey: string
    /** Translated name to show in place of the definition's label. */
    label?: string
    value: string | number
    /** The value in the unit of the history. Without it the number is read from the text. */
    numericValue?: number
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
      description: tooltipKey ? tt.value(tooltipKey) : '',
      coachingTip: undefined
    }
  })

  const metricInfo = computed(() => ({
    ...metricDefinition.value,
    label: props.label || metricDefinition.value.label
  }))

  const modalDescription = computed(() =>
    hasComparisonStats.value ? t.value('metric_modal_description') : undefined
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

  /** What the timeline draws, which is not always the metric: TSS shows the power behind it. */
  const streamLabel = computed(() => {
    if (streamKey.value === 'watts') return t.value('timeline_watts')
    if (streamKey.value === 'heartrate') return t.value('timeline_heartrate')
    if (streamKey.value === 'cadence') return t.value('timeline_cadence')
    return metricInfo.value.label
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
        // A gap, not a ratio of 0, where the heart rate sensor sent nothing
        if (!Number.isFinite(hr) || hr <= 0) return null
        if (!Number.isFinite(power)) return 0
        return Number((power / hr).toFixed(3))
      })
    }

    if (!streamKey.value) return []
    if (streamKey.value === 'cadence') {
      return toCanonicalCadenceStream(props.streams.cadence || [], props.activityType)
    }
    if (streamKey.value === 'heartrate') {
      return toStreamReadings(props.streams.heartrate, 'heartrate')
    }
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

  /** A speed without a unit of its own is in meters per second. */
  const isRawVelocity = computed(
    () => showVelocityAsSpeed.value && (!props.unit || props.unit === 'm/s')
  )

  function normalizeVelocityValue(value: number) {
    return convertVelocity(value, distanceUnits.value)
  }

  type HistoryDisplay = {
    unit: string
    digits?: number
    convert: (value: number) => number
    format?: (value: number) => string
    /** A percentage of a temperature says nothing: its zero point is arbitrary. */
    hasNoRatio?: boolean
  }

  /** How to show the history of metrics that are stored in another unit than they are read in. */
  const historyDisplay = computed((): HistoryDisplay | null => {
    const units = distanceUnits.value
    switch (normalizedMetricKey.value) {
      case 'duration':
      case 'elapsed time':
      case 'timer time':
        return { unit: 'min', convert: (seconds) => seconds / 60, format: formatSeconds }
      case 'distance':
        return {
          unit: getDistanceUnitLabel(units),
          digits: 2,
          convert: (meters) => convertDistance(meters, units)
        }
      case 'elevation':
      case 'total ascent':
      case 'total descent':
        return {
          unit: getElevationUnitLabel(units),
          convert: (meters) => convertElevation(meters, units)
        }
      case 'average pace':
        return {
          unit: `min${getPaceUnitLabel(units, props.activityType)}`,
          convert: (secondsPerKm) =>
            convertPaceSeconds(secondsPerKm, units, props.activityType) / 60,
          format: (secondsPerKm) => formatActivityPace(secondsPerKm, units, props.activityType)
        }
      case 'avg temp':
      case 'avg temperature': {
        const isFahrenheit = userStore.profile?.temperatureUnits === 'Fahrenheit'
        return {
          unit: isFahrenheit ? '°F' : '°C',
          convert: (celsius) => (isFahrenheit ? (celsius * 9) / 5 + 32 : celsius),
          format: (celsius) => formatTemperature(celsius, isFahrenheit ? 'Fahrenheit' : 'Celsius'),
          hasNoRatio: true
        }
      }
      case 'work > ftp':
      case "w'":
      case "w' bal depletion":
        return { unit: 'kJ', digits: 1, convert: (joules) => joules / 1000 }
      default:
        return null
    }
  })

  function formatSeconds(value: number) {
    const total = Math.round(value)
    const hours = Math.floor(total / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    const parts = [hours && `${hours}h`, (hours || minutes) && `${minutes}m`, `${total % 60}s`]
    return parts.filter(Boolean).join(' ')
  }

  function convertHistoryValue(value: number) {
    if (historyDisplay.value) return historyDisplay.value.convert(value)
    return showVelocityAsSpeed.value ? normalizeVelocityValue(value) : value
  }

  function formatConvertedValue(value: number) {
    const normalized = showVelocityAsSpeed.value ? normalizeVelocityValue(value) : value
    return formatNumber(normalized, Number.isInteger(normalized) ? 0 : 1)
  }

  const chartUnit = computed(() => {
    if (props.unit) return props.unit
    if (isPowerHrRatioMetric.value) return 'W/bpm'
    if (streamKey.value === 'heartrate') return 'bpm'
    if (streamKey.value === 'watts') return 'W'
    if (streamKey.value === 'velocity') {
      return showVelocityAsSpeed.value ? getVelocityUnitLabel(distanceUnits.value) : 'm/s'
    }
    if (streamKey.value === 'cadence') return resolveCadenceUnit(props.activityType)
    return ''
  })

  /** The load metrics are points. They are drawn from watts or heart rate, but not measured in them. */
  const isLoadMetric = computed(() => /tss|load|trimp/.test(normalizedMetricKey.value))
  const historyUnit = computed(
    () =>
      historyDisplay.value?.unit || displayUnit.value || (isLoadMetric.value ? '' : chartUnit.value)
  )

  const chartColor = computed(() => {
    if (isPowerHrRatioMetric.value) return chartColors.orange // orange
    if (streamKey.value === 'heartrate') return chartColors.red // pink/red
    if (streamKey.value === 'watts') return chartColors.purple // purple
    if (streamKey.value === 'velocity') return chartColors.blue // blue
    return chartColors.blue
  })

  type HistoryPoint = {
    cadenceScale?: number
    workoutId: string
    date: string
    title: string
    value: number
  }

  const history = ref<{
    activityType: string | null
    currentDate: string | null
    /** The latest activities, for the list and the chart. */
    points: HistoryPoint[]
    /** All activities of the last 45 days, for the averages. */
    periodPoints: Pick<HistoryPoint, 'date' | 'value'>[]
  }>({
    activityType: null,
    currentDate: null,
    points: [],
    periodPoints: []
  })

  const comparisonStats = computed(() => [
    { label: t.value('metric_modal_avg_7d'), value: avg7d.value, ...change7d.value },
    { label: t.value('metric_modal_avg_45d'), value: avg45d.value, ...change45d.value },
    { label: t.value('metric_modal_min_45d'), value: min45d.value, delta: null, inPoints: false },
    { label: t.value('metric_modal_max_45d'), value: max45d.value, delta: null, inPoints: false }
  ])

  const historyChartPoints = computed(() => [...history.value.points].reverse())
  const historyChartValues = computed(() =>
    historyChartPoints.value.map((p) => convertHistoryValue(p.value))
  )
  const historyChartLabels = computed(() =>
    historyChartPoints.value.map((p) => {
      return formatLocalizedDate(p.date, {
        month: 'short',
        day: 'numeric',
        timeZone: timezone.value
      })
    })
  )

  function formatHistoryDate(value: string) {
    return formatLocalizedDate(value, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone.value
    })
  }

  function formatHistoryValue(value: number) {
    if (historyDisplay.value) {
      const { convert, digits, format, unit } = historyDisplay.value
      return format?.(value) ?? `${formatNumber(convert(value), digits)} ${unit}`
    }
    const rounded = formatConvertedValue(value)
    return historyUnit.value ? `${rounded} ${historyUnit.value}` : rounded
  }

  function parseCurrentValue(raw: string | number): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw
    if (typeof raw !== 'string') return null
    // The text is written the way the interface language writes numbers: 1.234,5 in German.
    const parts = new Intl.NumberFormat(currentDateLocale().code).formatToParts(1234567.8)
    const group = parts.find((part) => part.type === 'group')?.value ?? ','
    const decimal = parts.find((part) => part.type === 'decimal')?.value ?? '.'
    const plain = raw.replaceAll(group, '').replaceAll(decimal, '.')
    const numeric = Number(plain.replace(/[^0-9.+-]/g, ''))
    return Number.isFinite(numeric) ? numeric : null
  }

  /** Elapsed days, as the server counts them: the zone of the device changes nothing. */
  function getValuesInDays(days: number): number[] {
    const anchor = history.value.currentDate ? new Date(history.value.currentDate) : new Date()
    const from = new Date(anchor.getTime() - days * 24 * 60 * 60 * 1000)
    return history.value.periodPoints
      .filter((point) => {
        const d = new Date(point.date)
        return d >= from && d < anchor
      })
      .map((point) => point.value)
      .filter((v) => Number.isFinite(v))
  }

  function computeAverageInDays(days: number): number | null {
    const values = getValuesInDays(days)
    if (!values.length) return null
    return values.reduce((sum, v) => sum + v, 0) / values.length
  }

  /** In the unit that is shown, like the averages it is compared with. */
  const currentNumericValue = computed(() => {
    if (props.numericValue != null) return convertHistoryValue(props.numericValue)
    const numeric = parseCurrentValue(props.value)
    return numeric !== null && isRawVelocity.value ? normalizeVelocityValue(numeric) : numeric
  })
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

  /**
   * A percentage of a value that can be below zero, such as Form, points the wrong way or says
   * nothing: these are compared in points.
   */
  function changeFrom(average: number | null) {
    const none = { delta: null, inPoints: false }
    if (currentNumericValue.value === null || average === null) return none
    if (historyDisplay.value?.hasNoRatio) return none
    const converted = convertHistoryValue(average)
    const difference = currentNumericValue.value - converted
    if (/\btsb\b/.test(normalizedMetricKey.value) || converted < 0) {
      return { delta: difference, inPoints: true }
    }
    return converted ? { delta: (difference / converted) * 100, inPoints: false } : none
  }

  const change7d = computed(() => changeFrom(avg7d.value))
  const change45d = computed(() => changeFrom(avg45d.value))
  const delta7d = computed(() => change7d.value.delta)

  const hasComparisonStats = computed(
    () =>
      avg7d.value !== null ||
      avg45d.value !== null ||
      min45d.value !== null ||
      max45d.value !== null
  )

  function formatComparisonValue(value: number | null) {
    return value === null ? '-' : formatHistoryValue(value)
  }

  function formatDelta(value: number, inPoints: boolean) {
    return `${formatNumber(Math.abs(value), 1)}${inPoints ? '' : '%'}`
  }

  const emptyHistory = () => ({
    activityType: null,
    currentDate: null,
    points: [],
    periodPoints: []
  })
  // Only the answer asked for last may fill the modal
  let latestFetch = 0

  function withCanonicalCadence<T extends { value: number; cadenceScale?: number }>(
    points: T[]
  ): T[] {
    if (streamKey.value !== 'cadence') return points
    const isRunning = isRunningCadenceFamily(props.activityType)
    return points.map((point) => ({
      ...point,
      value: point.cadenceScale
        ? point.value * point.cadenceScale
        : toCanonicalCadence(point.value, isRunning)!
    }))
  }

  async function fetchMetricHistory() {
    const request = ++latestFetch
    history.value = emptyHistory()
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
      if (request !== latestFetch) return
      history.value = {
        activityType: (result as any)?.activityType || null,
        currentDate: (result as any)?.currentDate || null,
        points: withCanonicalCadence((result as any)?.points || []),
        periodPoints: withCanonicalCadence((result as any)?.periodPoints || [])
      }
    } catch (e: any) {
      if (request === latestFetch) history.value = emptyHistory()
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
    if (!isRawVelocity.value) return props.value
    const numeric = parseCurrentValue(props.value)
    return numeric === null ? props.value : formatConvertedValue(numeric)
  })

  const displayUnit = computed(() => {
    if (isRawVelocity.value) {
      return getVelocityUnitLabel(distanceUnits.value)
    }
    return props.unit
  })

  const displayStreamData = computed(() => {
    if (!showVelocityAsSpeed.value) return streamData.value
    return streamData.value.map((value: number) => normalizeVelocityValue(value))
  })
</script>
