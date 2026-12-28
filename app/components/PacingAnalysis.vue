<template>
  <div class="bg-default rounded-xl p-6 border border-default">
    <div v-if="loading" class="flex flex-col items-center justify-center py-12 text-toned">
      <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4" />
      <p class="text-xs font-semibold">{{ t('pacing_loading') }}</p>
    </div>

    <div v-else-if="error" class="py-12 text-center">
      <UIcon name="i-ph-warning-bold" class="w-12 h-12 text-error mx-auto mb-4" />
      <p class="text-sm font-semibold text-error">
        {{ error }}
      </p>
      <p class="mt-2 text-xs font-medium text-muted">
        {{ t('pacing_unavailable') }}
      </p>
    </div>

    <div v-else-if="streams" class="space-y-6">
      <!-- Summary Metrics -->
      <div v-if="!isEmpty" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
        <div
          v-if="hasPrimaryMetric"
          v-press
          class="-m-3 p-3 rounded-lg group cursor-pointer hover:bg-muted transition-colors"
          @click="
            () => {
              void emit('open-metric', {
                key: primaryMetricKey,
                label: primaryMetricLabel,
                value: primaryMetricValue,
                numericValue: primaryMetricNumber,
                unit: primaryMetricUnit
              })
            }
          "
        >
          <div class="flex items-center justify-between mb-1">
            <span class="block text-sm text-muted">{{ primaryMetricLabel }}</span>
          </div>
          <span class="text-2xl font-semibold text-highlighted tracking-tight">{{
            formattedPrimaryMetric
          }}</span>
        </div>

        <div
          v-if="hasVariability"
          v-press
          class="-m-3 p-3 rounded-lg group cursor-pointer hover:bg-muted transition-colors"
          @click="
            () => {
              void emit('open-metric', {
                key: 'Consistency Variance',
                label: t('pacing_variance'),
                value: formattedVariabilityValue,
                unit: variabilityUnit
              })
            }
          "
        >
          <div class="flex items-center justify-between mb-1">
            <span class="block text-sm text-muted">{{ t('pacing_variance') }}</span>
          </div>
          <span class="text-2xl font-semibold text-highlighted tracking-tight">
            {{ formattedVariabilityValue }}
            <span class="text-sm font-normal text-muted">
              {{ variabilityUnit }}
            </span>
          </span>
        </div>

        <div
          v-if="streams.pacingStrategy && splitVerdictApplicable"
          v-press
          class="-m-3 p-3 rounded-lg md:col-span-2 lg:col-span-1 group cursor-pointer hover:bg-muted transition-colors"
          @click="
            () => {
              emit('open-metric', {
                key: 'Execution Strategy',
                label: t('pacing_strategy'),
                value: formatStrategy(streams?.pacingStrategy?.strategy ?? '')
              })
            }
          "
        >
          <div class="flex items-center justify-between mb-1">
            <span class="block text-sm text-muted">{{ t('pacing_strategy') }}</span>
          </div>
          <span class="block text-2xl font-semibold text-highlighted tracking-tight">{{
            formatStrategy(streams.pacingStrategy.strategy)
          }}</span>
          <span class="block text-sm text-muted mt-1">{{
            pacingDescriptionText(streams.pacingStrategy, t)
          }}</span>
        </div>

        <!--
          Session shapes whose distance splits are not comparable get an
          explanation in place of the verdict, never a missing tile (CW-436).
        -->
        <div v-else-if="streams.pacingStrategy" class="md:col-span-2 lg:col-span-1">
          <!--
            No magnifying-glass affordance here: every other tile opens a metric
            modal on click, so borrowing the icon on a tile that cannot would read
            as broken rather than as deliberately withheld.
          -->
          <div class="flex items-center justify-between mb-1">
            <span class="block text-sm text-muted">{{ t('pacing_strategy') }}</span>
          </div>
          <span class="block text-2xl font-semibold text-default tracking-tight">{{
            t('pacing_not_graded')
          }}</span>
          <span class="block text-sm text-muted mt-1">{{ t('pacing_not_comparable') }}</span>
        </div>
      </div>

      <p v-if="isEmpty" class="text-sm text-muted">{{ t('pacing_no_recording') }}</p>

      <!-- Lap Splits Table -->
      <div v-if="streams.lapSplits && streams.lapSplits.length > 0">
        <div
          data-mouse-shortcut
          class="flex items-center justify-between mb-4 group cursor-pointer"
          @click="
            () => {
              showSplits = !showSplits
            }
          "
        >
          <div class="flex items-center gap-2">
            <h3 class="text-base font-semibold text-highlighted">
              <button type="button" class="text-left" :aria-expanded="showSplits">
                {{ t('pacing_distance_splits') }}
              </button>
            </h3>
            <UIcon
              :name="showSplits ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
              class="w-4 h-4 text-dimmed group-hover:text-primary transition-colors"
            />
          </div>
        </div>

        <p v-if="showSplits" class="-mt-2 mb-4 text-xs font-medium text-muted">
          {{ t('pacing_splits_note') }}
        </p>

        <div v-if="showSplits" class="overflow-hidden">
          <table class="min-w-full divide-y divide-default">
            <thead class="bg-muted">
              <tr>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('pacing_split') }}
                </th>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('pacing_distance') }}
                </th>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ t('pacing_time') }}
                </th>
                <th class="px-5 py-3 text-left text-xs font-medium text-muted">
                  {{ splitMetricLabel }}
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <tr v-for="split in streams.lapSplits" :key="split.lap">
                <td class="px-5 py-4 text-sm font-semibold text-highlighted">
                  {{ split.lap }}
                </td>
                <td class="px-5 py-4 text-sm font-medium text-toned">
                  {{ formatDistance(split.distance) }}
                </td>
                <td class="px-5 py-4 text-sm font-medium text-toned tabular-nums">
                  {{ formatTime(split.time) }}
                </td>
                <td class="px-5 py-4 text-sm font-semibold text-highlighted tabular-nums">
                  {{ formatSplitMetric(split) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Pacing Strategy Details -->
      <div
        v-if="streams.pacingStrategy && splitVerdictApplicable && hasEnoughSplits"
        class="pt-6 border-t border-default"
      >
        <h3 class="text-base font-semibold text-highlighted mb-4">
          {{ t('pacing_split_strategy') }}
        </h3>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <span class="text-xs font-medium text-muted mb-2 block">{{
              t('pacing_first_half')
            }}</span>
            <span class="text-xl font-semibold text-highlighted tabular-nums">{{
              formatHalfMetric(streams.pacingStrategy.firstHalfPace)
            }}</span>
          </div>
          <div>
            <span class="text-xs font-medium text-muted mb-2 block">{{
              t('pacing_second_half')
            }}</span>
            <span class="text-xl font-semibold text-highlighted tabular-nums">{{
              formatHalfMetric(streams.pacingStrategy.secondHalfPace)
            }}</span>
          </div>
          <div class="tabular-nums">
            <span class="text-xs font-medium text-muted mb-2 block">{{ differenceLabel }}</span>
            <span class="text-xl font-semibold text-highlighted">{{
              formatDifference(streams.pacingStrategy.paceDifference)
            }}</span>
          </div>
        </div>
        <div class="mt-6">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-medium text-muted">{{ t('pacing_integrity') }}</span>
            <span class="text-2xs font-semibold text-highlighted"
              >{{ streams.pacingStrategy.evenness ?? 0 }}/100</span
            >
          </div>
          <div class="h-2 bg-elevated rounded-full overflow-hidden">
            <div
              class="h-full rounded-full bg-primary"
              :style="{ width: (streams.pacingStrategy.evenness ?? 0) + '%' }"
            />
          </div>
        </div>
      </div>

      <!--
        The halves, the delta and the evenness grade are all verdicts drawn from a
        first-half vs second-half comparison, so they are withheld together for a
        session whose distance splits are not comparable. The split rows above and
        the consistency variance measurement are untouched (CW-436).
      -->
      <div
        v-else-if="streams.pacingStrategy && !splitVerdictApplicable"
        class="pt-6 border-t border-default"
      >
        <h3 class="text-base font-semibold text-highlighted mb-4">
          {{ t('pacing_split_strategy') }}
        </h3>
        <div>
          <div class="flex items-start gap-3">
            <UIcon name="i-ph-info-bold" class="w-5 h-5 text-dimmed shrink-0 mt-0.5" />
            <div>
              <p class="text-xs font-semibold text-default mb-2">
                {{ t('pacing_not_graded_session') }}
              </p>
              <p class="text-sm font-medium text-toned leading-relaxed">
                {{ t('pacing_not_graded_desc') }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- Surges Detection -->
      <div v-if="streams.surges && streams.surges.length > 0" class="pt-6 border-t border-default">
        <div class="flex items-center justify-between mb-3">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('pacing_surges') }}
          </h3>
          <UBadge color="neutral" variant="soft" size="sm">
            {{ t('pacing_surges_detected', { count: streams.surges.length }) }}
          </UBadge>
        </div>

        <!-- Visual Timeline -->
        <div
          class="relative h-12 bg-elevated rounded-lg mb-4 overflow-hidden"
          role="img"
          :aria-label="t('pacing_surges_detected', { count: streams.surges.length })"
        >
          <!-- Surge markers -->
          <div
            v-for="(surge, index) in validSurges"
            :key="surge.time ?? index"
            class="absolute top-0 bottom-0 w-0.5 bg-data-amber/60 hover:bg-data-amber transition-all cursor-crosshair"
            :style="{ left: getSurgePosition(surge.time) + '%' }"
            :title="`${formatTime(surge.time)} - +${formatSurgeIncrease(surge.increase)}`"
          />
        </div>

        <!-- Compact Summary Grid -->
        <div class="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div
            v-for="(surge, index) in (streams.surges || [])
              .filter((s) => s && s.time !== undefined)
              .slice(0, 12)"
            :key="index"
            class="group"
          >
            <div class="text-xs font-medium text-muted mb-1 tabular-nums">
              {{ formatTime(surge.time) }}
            </div>
            <div class="text-sm font-semibold text-highlighted tabular-nums">
              +{{ formatSurgeIncrease(surge.increase) }}
            </div>
          </div>
        </div>

        <UButton
          v-if="streams.surges.length > 12 && !showAllSurges"
          color="neutral"
          variant="ghost"
          size="xs"
          class="mt-6"
          @click="
            () => {
              showAllSurges = true
            }
          "
        >
          {{ t('pacing_more_surges', { count: streams.surges.length - 12 }) }}
        </UButton>

        <div
          v-if="showAllSurges && streams.surges.length > 12"
          class="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 mt-3"
        >
          <div
            v-for="(surge, index) in (streams.surges || [])
              .filter((s) => s && s.time !== undefined)
              .slice(12)"
            :key="index + 12"
          >
            <div class="text-xs font-medium text-muted mb-1 tabular-nums">
              {{ formatTime(surge.time) }}
            </div>
            <div class="text-sm font-semibold text-highlighted tabular-nums">
              +{{ formatSurgeIncrease(surge.increase) }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { pacingDescriptionText } from '~/utils/stored-texts'
  import {
    convertPaceSeconds,
    convertVelocity,
    formatActivityPace,
    getVelocityUnitLabel,
    isRideWorkoutType,
    usesImperialDistance
  } from '~/utils/metrics'

  const { t } = useTranslate('workout')

  const { distanceText } = useDistanceUnits()

  const userStore = useUserStore()

  const props = defineProps<{
    workoutId: string
    publicToken?: string
    /** The unit of the workout's owner on a shared page. Otherwise the reader is the owner. */
    ownerUnits?: string | null
    activityType?: string | null
    streamData?: any
    /** Time on the move and distance of the workout, as the overview shows them. */
    movingTimeSec?: number | null
    distanceMeters?: number | null
  }>()

  const emit = defineEmits(['open-metric'])

  const endpoint = computed(() =>
    props.publicToken
      ? `/api/share/workouts/${props.publicToken}/streams`
      : `/api/workouts/${props.workoutId}/streams`
  )

  interface PacingStreams {
    avgPacePerKm: number
    paceVariability: number | null
    pacingStrategy: {
      strategy: string
      description: string
      // Withheld together when the split-strategy verdict does not apply to this
      // session shape (CW-436); the split rows and the variance stay regardless.
      firstHalfPace?: number
      secondHalfPace?: number
      paceDifference?: number
      evenness?: number
      verdictApplicable?: boolean
      verdictWithheldReason?: string | null
    }
    lapSplits: Array<{
      lap: number
      distance: number
      time: number
      pace: string
      paceSeconds: number
      averageSpeed?: number
    }>
    surges: Array<{
      time: number
      increase: number
    }>
    time: number[]
  }

  const hasInitialStreamData = Boolean(
    props.streamData &&
    (Array.isArray(props.streamData.lapSplits) || props.streamData.pacingStrategy)
  )

  const {
    data: streamsData,
    pending: fetchPending,
    error: fetchError
  } = await useFetch<PacingStreams, Error, string & {}>(endpoint, {
    lazy: true,
    immediate: !hasInitialStreamData,
    watch: hasInitialStreamData ? false : [endpoint]
  })
  const streams = computed(
    () => (props.streamData as PacingStreams | null) ?? (streamsData.value as PacingStreams | null)
  )
  const loading = computed(() => !props.streamData && fetchPending.value)

  const error = computed(() => {
    if (fetchError.value) {
      return fetchError.value.message || t.value('pacing_load_failed')
    }
    return null
  })

  const showAllSurges = ref(false)
  const showSplits = ref(false)
  const distanceUnits = computed(
    () => props.ownerUnits || userStore.profile?.distanceUnits || 'Kilometers'
  )
  const isRideWorkout = computed(() => isRideWorkoutType(props.activityType))
  const speedUnit = computed(() => getVelocityUnitLabel(distanceUnits.value))
  const primaryMetricKey = computed(() => (isRideWorkout.value ? 'Average Speed' : 'Average Pace'))
  const primaryMetricLabel = computed(() =>
    t.value(isRideWorkout.value ? 'pacing_avg_speed' : 'pacing_avg_pace')
  )
  const primaryMetricUnit = computed(() => (isRideWorkout.value ? speedUnit.value : undefined))
  const splitMetricLabel = computed(() =>
    t.value(isRideWorkout.value ? 'pacing_speed' : 'pacing_pace')
  )
  const differenceLabel = computed(() =>
    t.value(isRideWorkout.value ? 'pacing_speed_delta' : 'pacing_pace_delta')
  )
  const variabilityUnit = computed(() => (isRideWorkout.value ? speedUnit.value : 'm/s'))
  const validSurges = computed(() => {
    return (streams.value?.surges || []).filter((s) => s && s.time !== undefined)
  })

  /**
   * Whether the split-strategy verdict applies to this session. Decided server-side
   * by `resolveSplitPacingVerdictApplicability` -- the same gate CW-389 applied to
   * the AI prompt -- so this card and the AI analysis never contradict each other
   * about whether pacing was gradeable (CW-436). Responses predating the gate carry
   * no flag and stay graded.
   */
  const splitVerdictApplicable = computed(
    () => streams.value?.pacingStrategy?.verdictApplicable !== false
  )

  const hasEnoughSplits = computed(
    () => streams.value?.pacingStrategy?.strategy !== 'insufficient_data'
  )

  // Calculate surge position as percentage of total workout time
  function getSurgePosition(surgeTime: number): number {
    if (!streams.value?.time || streams.value.time.length === 0) return 0
    const totalTime = streams.value.time[streams.value.time.length - 1]
    if (!totalTime) return 0
    return (surgeTime / totalTime) * 100
  }

  function formatPace(paceMinPerKm: number | null | undefined): string {
    if (!paceMinPerKm) return 'N/A'
    return formatActivityPace(paceMinPerKm * 60, distanceUnits.value, props.activityType)
  }

  function formatPaceSeconds(paceSeconds: number | null | undefined): string {
    if (!paceSeconds) return 'N/A'
    return formatActivityPace(paceSeconds, distanceUnits.value, props.activityType)
  }

  function paceMinPerKmToMps(paceMinPerKm: number | null | undefined): number | null {
    if (!paceMinPerKm || paceMinPerKm <= 0) return null
    return 1000 / (paceMinPerKm * 60)
  }

  function paceSecondsToMps(paceSeconds: number | null | undefined): number | null {
    if (!paceSeconds || paceSeconds <= 0) return null
    return 1000 / paceSeconds
  }

  function formatSpeedFromMps(metersPerSecond: number | null | undefined): string {
    if (!metersPerSecond) return 'N/A'
    const converted = convertVelocity(metersPerSecond, distanceUnits.value)
    return `${formatNumber(converted, 1)} ${speedUnit.value}`
  }

  function formatHalfMetric(paceSeconds: number | null | undefined): string {
    if (!isRideWorkout.value) return formatPaceSeconds(paceSeconds)
    return formatSpeedFromMps(paceSecondsToMps(paceSeconds))
  }

  function formatDifference(paceDifference: number | null | undefined): string {
    if (!paceDifference)
      return isRideWorkout.value ? `${formatNumber(0, 1)} ${speedUnit.value}` : '0 s'
    if (!isRideWorkout.value) {
      // Stored per km, shown beside paces in the athlete's distance unit
      const seconds = convertPaceSeconds(paceDifference, distanceUnits.value, props.activityType)
      return `${seconds > 0 ? '+' : ''}${formatNumber(seconds, 1, { trimZeros: true })} s`
    }

    const secondHalfSpeed = paceSecondsToMps(streams.value?.pacingStrategy?.secondHalfPace)
    const firstHalfSpeed = paceSecondsToMps(streams.value?.pacingStrategy?.firstHalfPace)
    if (!secondHalfSpeed || !firstHalfSpeed) return 'N/A'

    const delta = convertVelocity(secondHalfSpeed - firstHalfSpeed, distanceUnits.value)
    return `${delta > 0 ? '+' : ''}${formatNumber(delta, 1)} ${speedUnit.value}`
  }

  function formatSurgeIncrease(increase: number | null | undefined): string {
    if (!increase)
      return isRideWorkout.value
        ? `${formatNumber(0, 1)} ${speedUnit.value}`
        : `${formatNumber(0, 1)} m/s`
    if (!isRideWorkout.value) return `${formatNumber(increase, 1)} m/s`
    return `${formatNumber(convertVelocity(increase, distanceUnits.value), 1)} ${speedUnit.value}`
  }

  function resolveSplitSpeedMps(split: {
    averageSpeed?: number
    distance: number
    time: number
  }): number | null {
    if (
      typeof split.averageSpeed === 'number' &&
      Number.isFinite(split.averageSpeed) &&
      split.averageSpeed > 0
    ) {
      return split.averageSpeed
    }
    if (split.distance > 0 && split.time > 0) return split.distance / split.time
    return null
  }

  function formatSplitMetric(split: {
    averageSpeed?: number
    distance: number
    time: number
    pace: string
    paceSeconds?: number
  }): string {
    // The stored text is in the unit of the owner, who may not be the one looking
    if (!isRideWorkout.value)
      return split.paceSeconds ? formatPaceSeconds(split.paceSeconds) : split.pace
    return formatSpeedFromMps(resolveSplitSpeedMps(split))
  }

  /** Minutes per kilometer over the moving time. The stored one can include stops. */
  const avgPacePerKm = computed(() => {
    const stored = streams.value?.avgPacePerKm
    if (!stored || !props.movingTimeSec || !props.distanceMeters) return stored
    return props.movingTimeSec / 60 / (props.distanceMeters / 1000)
  })

  const primaryMetricValue = computed(() => {
    if (!avgPacePerKm.value) return 'N/A'
    if (!isRideWorkout.value) return formatPace(avgPacePerKm.value)

    const metersPerSecond = paceMinPerKmToMps(avgPacePerKm.value)
    if (!metersPerSecond) return 'N/A'
    return formatNumber(convertVelocity(metersPerSecond, distanceUnits.value), 1)
  })

  /** As the history has it: meters per second for a ride, else seconds per kilometer. */
  const primaryMetricNumber = computed(() => {
    const pace = avgPacePerKm.value
    if (!pace) return undefined
    return isRideWorkout.value ? (paceMinPerKmToMps(pace) ?? undefined) : pace * 60
  })

  // Without a distance or speed recording there is nothing to show here.
  const hasPrimaryMetric = computed(() => Boolean(avgPacePerKm.value))
  const hasVariability = computed(() => streams.value?.paceVariability != null)

  const isEmpty = computed(
    () =>
      !hasPrimaryMetric.value &&
      !hasVariability.value &&
      !streams.value?.pacingStrategy &&
      !streams.value?.lapSplits?.length
  )

  const formattedPrimaryMetric = computed(() => {
    if (!avgPacePerKm.value) return 'N/A'
    if (!isRideWorkout.value) return formatPace(avgPacePerKm.value)
    return formatSpeedFromMps(paceMinPerKmToMps(avgPacePerKm.value))
  })

  const formattedVariabilityValue = computed(() => {
    if (!streams.value?.paceVariability && streams.value?.paceVariability !== 0) return 'N/A'
    if (!isRideWorkout.value) return formatNumber(streams.value.paceVariability, 2)
    return formatNumber(convertVelocity(streams.value.paceVariability, distanceUnits.value), 2)
  })

  function formatTime(seconds: number): string {
    const total = Math.round(seconds)
    const hours = Math.floor(total / 3600)
    const mins = Math.floor((total % 3600) / 60)
    const secs = total % 60

    if (hours > 0) {
      return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatDistance(meters: number): string {
    if (meters < 1000 && !usesImperialDistance(distanceUnits.value))
      return `${Math.round(meters)} m`
    if (usesImperialDistance(distanceUnits.value)) return `${formatNumber(meters / 1609.344, 2)} mi`
    return distanceText(meters, 2)
  }

  function formatStrategy(strategy: string): string {
    const strategies: Record<string, string> = {
      even: t.value('pacing_even'),
      positive_split: t.value('pacing_positive_split'),
      negative_split: t.value('pacing_negative_split'),
      slightly_uneven: t.value('pacing_slightly_uneven'),
      insufficient_data: t.value('pacing_insufficient'),
      not_graded: t.value('pacing_not_graded')
    }
    return strategies[strategy] || strategy
  }
</script>
