<template>
  <UModal v-model:open="isOpen" :title="t('week_zones_title')" :description="t('week_zones_desc')">
    <template #body>
      <div v-if="weekData" class="space-y-6">
        <!-- Week Info -->
        <div class="text-sm text-toned">
          {{
            t('week_zones_summary', {
              week: weekData.weekNumber,
              count: weekData.completedWorkouts
            })
          }}
          <p v-if="weekData.markedDone?.length">
            {{
              t('week_zones_marked_done', {
                count: weekData.markedDone.length,
                time: formatTime(markedDoneDuration)
              })
            }}
          </p>
        </div>

        <!-- Summary Stats -->
        <div class="grid grid-cols-3 gap-4 pt-4 border-b border-default pb-4">
          <div class="text-center">
            <div class="text-xs text-muted mb-1">{{ t('week_zones_duration') }}</div>
            <div class="text-xl font-semibold text-highlighted">
              {{ formatTime(weekData.totalDuration) }}
            </div>
            <div class="text-xs text-muted">
              {{ t('week_zones_target', { value: formatTime(weekData.plannedDuration || 0) }) }}
            </div>
          </div>
          <div class="text-center">
            <div class="text-xs text-muted mb-1">{{ t('week_zones_distance') }}</div>
            <div class="text-xl font-semibold text-highlighted">
              {{ distanceText(weekData.totalDistance) }}
            </div>
            <div class="text-xs text-muted">
              {{ t('week_zones_target', { value: distanceText(weekData.plannedDistance) }) }}
            </div>
          </div>
          <div class="text-center">
            <div class="text-xs text-muted mb-1">TSS</div>
            <div class="text-xl font-semibold text-highlighted">
              {{ formatNumber(weekData.totalTSS) }}
            </div>
            <div class="text-xs text-muted">
              {{ t('week_zones_target', { value: formatNumber(weekData.plannedTss || 0) }) }}
            </div>
          </div>
        </div>

        <p
          v-if="weekData.fitness != null"
          class="border-b border-default pb-4 text-center text-sm tabular-nums text-toned"
        >
          {{ t('week_fitness') }} {{ Math.round(weekData.fitness) }}
          <template v-if="weekData.form != null">
            · {{ t('week_form') }} {{ weekData.form > 0 ? '+' : ''
            }}{{ Math.round(weekData.form) }}, {{ weekData.formStatus }}
            <span class="mt-0.5 block text-xs text-muted">{{ weekData.formHint }}</span>
          </template>
        </p>

        <!-- Zone Distribution Chart -->
        <div>
          <h3 class="text-base font-semibold text-highlighted mb-3">
            {{
              zoneType === 'hr'
                ? t('week_zones_hr_distribution')
                : t('week_zones_power_distribution')
            }}
          </h3>
          <CalendarRecordingError v-if="streamsError" @retry="$emit('retry-streams')" />
          <USkeleton v-else-if="streamsLoading" class="h-32 w-full" />
          <div v-else class="space-y-3">
            <div v-for="(zone, index) in zoneBreakdown" :key="index" class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium w-8">{{ zone.name }}</span>
                <div class="text-toned">
                  <span :class="{ 'font-semibold text-highlighted': zone.actualTime > 0 }">
                    {{ formatTime(zone.actualTime) }}
                  </span>
                </div>
              </div>
              <div
                class="relative w-full h-6 bg-elevated rounded overflow-hidden"
                role="img"
                :aria-label="`${zone.name}: ${t('week_zones_actual', { time: formatTime(zone.actualTime) })}, ${t('week_zones_planned', { time: formatTime(zone.plannedTime) })}`"
              >
                <!-- Planned Bar (Background) -->
                <UTooltip
                  v-if="zone.plannedPerc > 0"
                  :text="t('week_zones_planned', { time: formatTime(zone.plannedTime) })"
                  class="absolute top-0 left-0 h-full bg-accented transition-all opacity-50"
                  :style="{ width: zone.plannedPerc + '%' }"
                >
                  <div class="w-full h-full" />
                </UTooltip>
                <!-- Actual Bar (Foreground) -->
                <UTooltip
                  v-if="zone.actualPerc > 0"
                  :text="t('week_zones_actual', { time: formatTime(zone.actualTime) })"
                  class="absolute top-0 left-0 h-full transition-all opacity-90"
                  :style="{
                    width: zone.actualPerc + '%',
                    backgroundColor: zone.color,
                    zIndex: 10
                  }"
                >
                  <div class="w-full h-full" />
                </UTooltip>
              </div>
            </div>
          </div>
        </div>

        <!-- Workout Type Breakdown -->
        <div v-if="workoutTypeBreakdown.length > 0">
          <h3 class="text-base font-semibold text-highlighted mb-3">
            {{ t('week_zones_by_type') }}
          </h3>
          <div class="space-y-2">
            <div
              v-for="type in workoutTypeBreakdown"
              :key="type.type"
              class="flex items-center justify-between p-3 bg-muted rounded-lg"
            >
              <div class="flex items-center gap-2">
                <UiSportIcon :type="type.type" size="sm" />
                <span class="font-medium">{{
                  type.type === 'Unknown' ? t('week_zones_unknown') : type.type
                }}</span>
              </div>
              <div class="text-right">
                <div class="font-semibold">{{ formatTime(type.duration) }}</div>
                <div class="text-xs text-muted">
                  {{ t('week_zones_type_count', { count: type.count }) }}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              void closeModal()
            }
          "
          >{{ t('week_zones_close') }}</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import CalendarRecordingError from './activities/CalendarRecordingError.vue'
  import { usesGeneralFtp } from '#shared/workout-support-matrix'
  import { plannedPowerZone, plannedZoneSeconds } from './activities/plannedZoneSeconds'
  import { useTranslate } from '@tolgee/vue'
  import { useZoneDistribution, zoneWorkoutSettings } from '~/composables/useZoneDistribution'
  import { getPreferredMetric } from '~/utils/sportSettings'
  import { hasReadings } from '../../shared/zone-times'
  import { getZoneColor } from '~/utils/zone-colors'

  const { t } = useTranslate('activities')
  const zoneLabel = useZoneLabel()

  const { distanceText } = useDistanceUnits()

  const userStore = useUserStore()

  const props = defineProps<{
    modelValue: boolean
    weekData: {
      weekNumber: number
      completedWorkouts: number
      /** Those of them that were marked done without a recording. */
      markedDone?: { duration?: number }[]
      totalDuration: number
      plannedDuration?: number
      totalDistance: number
      plannedDistance?: number
      totalTSS: number
      plannedTss?: number
      workoutIds: string[]
      activities: any[]
      plannedActivities?: any[]
      fitness?: number | null
      form?: number | null
      formStatus?: string
      formHint?: string
    } | null
    userZones: any
    streamsError?: boolean
    streams: any[]
    streamsLoading?: boolean
    ftp?: number
  }>()

  const emit = defineEmits<{
    'retry-streams': []
    'update:modelValue': [value: boolean]
  }>()

  const isOpen = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value)
  })

  const aggregatedZones = ref<number[]>([])
  const aggregatedPlannedZones = ref<number[]>([])
  const zoneType = ref<'hr' | 'power' | 'pace'>('hr')

  const zoneBreakdown = computed(() => {
    if (!props.userZones) return []

    const zones = zoneType.value === 'hr' ? props.userZones.hrZones : props.userZones.powerZones

    // Scale calculation: based on the maximum total duration of either Actual or Planned for the week
    // This allows bars to be comparable on the same timeline scale.
    // However, if one week is huge, 100% might be too big?
    // Usually we scale to the Max of (AllActualTimes U AllPlannedTimes) * 1.1?
    // Or just use Total Duration of the week as the denominator?
    // Using Total Duration (Actual vs Planned) works for "Distribution", but not for "Volume Comparison".
    // "Volume Comparison" (Progress bar style) is what the user asked for ("bar above...").
    // So we need a common denominator.
    // Let's use Math.max(totalActualDuration, totalPlannedDuration) of the *whole week*.
    const maxWeekDuration = Math.max(
      props.weekData?.totalDuration || 1,
      props.weekData?.plannedDuration || 1
    )

    return zones.map((zone: any, index: number) => {
      const actualTime = aggregatedZones.value[index] || 0
      const plannedTime = aggregatedPlannedZones.value[index] || 0

      return {
        name: zoneLabel(zone.name),
        actualTime,
        plannedTime,
        actualPerc: (actualTime / maxWeekDuration) * 100,
        plannedPerc: (plannedTime / maxWeekDuration) * 100,
        color: getZoneColor(index)
      }
    })
  })

  const markedDoneDuration = computed(() =>
    (props.weekData?.markedDone ?? []).reduce((sum, { duration }) => sum + (duration || 0), 0)
  )

  const workoutTypeBreakdown = computed(() => {
    if (!props.weekData) return []

    const typeMap = new Map<string, { count: number; duration: number }>()

    props.weekData.activities.forEach((activity) => {
      const type = activity.type || 'Unknown'
      const existing = typeMap.get(type) || { count: 0, duration: 0 }
      typeMap.set(type, {
        count: existing.count + 1,
        duration: existing.duration + (activity.duration || 0)
      })
    })

    return Array.from(typeMap.entries())
      .map(([type, data]) => ({ type, ...data }))
      .sort((a, b) => b.duration - a.duration)
  })

  function formatTime(seconds: number): string {
    if (!seconds) return '0m'
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)

    if (hours > 0) {
      return `${hours}h ${minutes}m`
    }
    return `${minutes}m`
  }

  function closeModal() {
    isOpen.value = false
  }

  function calculatePlannedZones() {
    const zones = props.userZones.powerZones
    const settingsOf = (workout: any) =>
      zoneWorkoutSettings(workout, {
        sportSettings: userStore.profile?.sportSettings,
        userFtp: props.ftp
      })
    return plannedZoneSeconds(
      // As for recordings: another sport counts only with power zones of its own
      (props.weekData?.plannedActivities ?? []).filter(
        (workout) => usesGeneralFtp(workout.type) || settingsOf(workout).powerZones?.length
      ),
      (workout) => {
        const { ftp, powerZones } = settingsOf(workout)
        // The rows are cycling zones, which a ride without zones of its own takes
        return { ftp, powerZones: powerZones?.length ? powerZones : undefined }
      },
      (watts) => plannedPowerZone(watts, zones),
      zones
    )
  }
  // The same reading of targets as the summary of the plan, in the heart rate zones of the rows,
  // which the recordings are counted in as well
  function calculatePlannedHrZones() {
    const result = new Array<number>(8).fill(0)
    const { hrZones } = props.userZones
    const zones = useZoneDistribution(
      (props.weekData?.plannedActivities ?? []).filter((workout) => workout.status !== 'skipped'),
      { sportSettings: userStore.profile?.sportSettings, userFtp: props.ftp },
      'heartRate',
      hrZones
    ).filter((zone) => zone.name !== 'Strength')
    const last = Math.min(result.length, hrZones?.length || result.length) - 1
    zones.forEach(({ duration }, index) => (result[Math.min(index, last)]! += duration))
    return result
  }

  function sampleDuration(stream: any, index: number) {
    const covered = stream.sampleSeconds?.[index]
    if (covered != null) return covered
    const time = stream.time
    if (!Array.isArray(time) || index >= time.length || time.length < 2) return 1
    const start = Math.min(index, time.length - 2)
    const seconds = time[start + 1] - time[start]
    return !Number.isFinite(seconds) || seconds > 300 ? 1 : Math.max(0, seconds)
  }

  /**
   * The time of a recording in the zones of the rows. `own` was counted in the zones of its sport,
   * so it only stands in for a recording without readings.
   */
  function zoneTimes(stream: any, shown: unknown, own: unknown, readings: unknown, zones: any[]) {
    if (Array.isArray(shown) && shown.length > 0) return shown.slice(0, 8) as number[]
    // An empty list: the athlete has no zones for this sport.
    if (Array.isArray(shown)) return null
    const result = new Array<number>(8).fill(0)
    if (hasReadings(readings) && zones?.length) {
      readings.forEach((value: number | null, index: number) => {
        if (value === null || value === undefined) return
        const zone = getZoneIndex(value, zones)
        if (zone >= 0 && zone < 8) result[zone]! += sampleDuration(stream, index)
      })
      return result
    }
    if (!Array.isArray(own) || own.length === 0) return null
    const last = Math.min(8, zones?.length || 8) - 1
    own.forEach((duration: number, index: number) => (result[Math.min(index, last)]! += duration))
    return result
  }

  function aggregateZones() {
    if (import.meta.server) return
    if (!props.weekData || !props.weekData.workoutIds || props.weekData.workoutIds.length === 0) {
      // Even if no completed workouts, we might have planned ones
      // But we need to initialize
      aggregatedZones.value = new Array(8).fill(0)
      const plannedPower = calculatePlannedZones()
      // Default to power if we have planned power
      zoneType.value = plannedPower.some((v) => v > 0) ? 'power' : 'hr'
      aggregatedPlannedZones.value =
        zoneType.value === 'power' ? plannedPower : calculatePlannedHrZones()
      return
    }

    // Aggregate Actuals
    const hrZoneTimes = new Array(8).fill(0)
    const powerZoneTimes = new Array(8).fill(0)
    let hasHrData = false
    let hasPowerData = false

    props.streams.forEach((stream) => {
      if (!stream) return

      const hr = zoneTimes(
        stream,
        stream.displayHrZoneTimes,
        stream.hrZoneTimes,
        stream.heartrate,
        props.userZones.hrZones
      )
      if (hr) {
        // Zero samples give zones without any time in them
        hasHrData ||= hr.some((duration) => duration > 0)
        hr.forEach((duration, index) => (hrZoneTimes[index] += duration))
      }

      const power = zoneTimes(
        stream,
        stream.displayPowerZoneTimes,
        stream.powerZoneTimes,
        stream.watts,
        props.userZones.powerZones
      )
      if (power) {
        hasPowerData ||= power.some((duration) => duration > 0)
        power.forEach((duration, index) => (powerZoneTimes[index] += duration))
      }
    })

    const plannedZones = calculatePlannedZones()
    aggregatedPlannedZones.value = plannedZones

    // Auto-select zone type: respect preference
    const hasPlannedPower = plannedZones.some((v) => v > 0)

    zoneType.value = getPreferredMetric(props.userZones, {
      hasHr: hasHrData,
      hasPower: hasPowerData || hasPlannedPower
    })

    if (zoneType.value === 'power') {
      aggregatedZones.value = powerZoneTimes
    } else {
      aggregatedZones.value = hrZoneTimes
      aggregatedPlannedZones.value = calculatePlannedHrZones()
    }
  }

  function getZoneIndex(value: number, zones: any[]): number {
    if (!zones?.length) return -1

    for (let i = 0; i < zones.length; i++) {
      const zone = zones[i]
      if (value >= zone.min && value <= zone.max) {
        return i
      }
    }

    if (value > zones[zones.length - 1].max) {
      return zones.length - 1
    }

    return -1
  }

  watch(
    () => [
      props.modelValue,
      props.userZones,
      props.streams,
      props.weekData,
      props.streamsLoading,
      props.ftp,
      userStore.profile?.sportSettings
    ],
    ([isOpen]) => {
      if (isOpen && !props.streamsLoading && props.weekData && props.userZones) {
        aggregateZones()
      }
    },
    { immediate: true }
  )
</script>
