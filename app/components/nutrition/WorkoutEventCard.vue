<template>
  <div class="group/window relative pb-6 pl-9 last:pb-0">
    <span
      class="absolute bottom-0 left-[11px] top-6 w-px bg-accented group-last/window:hidden"
      aria-hidden="true"
    />
    <UiSportIcon
      :type="workout.type"
      size="sm"
      :planned="!isCompleted(workout)"
      class="absolute! left-0 top-0"
    />

    <NuxtLink
      :to="isRecorded ? `/workouts/${workout.id}` : `/workouts/planned/${workout.id}`"
      class="group flex items-start gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-primary"
    >
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-semibold text-highlighted group-hover:text-primary">
          {{ workout.title }}
        </span>
        <span class="block text-sm tabular-nums text-muted">{{ details }}</span>
        <span v-if="strategyLabel && !compact" class="block text-sm text-muted">
          {{ strategyLabel }}
        </span>
      </span>

      <span v-if="!compact && hasChart && isWide" class="w-28 shrink-0">
        <MiniWorkoutChart
          v-if="!isRecorded"
          :workout="workout"
          :sport-settings="getActivityZones(workout)"
          :preference="getActivityChartPreference(workout)"
          class="h-8 w-full"
        />
        <!-- Without the profile it would load that too, and its streams again after it. -->
        <MiniZoneChart
          v-else-if="userStore.profile"
          :workout-id="workout.id"
          :user-zones="recordedZones"
        />
      </span>
    </NuxtLink>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useMediaQuery } from '@vueuse/core'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import MiniZoneChart from '~/components/MiniZoneChart.vue'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import { hasMissingPlannedWorkoutStartTime } from '~/utils/nutrition-timeline'
  import { getWorkoutChartPreference } from '~/utils/workoutChartContext'

  const { t } = useTranslate('nutrition')

  const { formatDate, formatDuration } = useFormat()
  const userStore = useUserStore()

  const props = defineProps<{
    workout: any
    fuelState?: number
    /** This session is for gut training, which the fuel state of the day does not say. */
    isGutSession?: boolean
    startTime?: Date | string
    compact?: boolean
  }>()

  function getActivityZones(workout: any) {
    if (!userStore.profile?.sportSettings) return null

    const settings = getSportSettingsForActivity(
      userStore.profile.sportSettings,
      workout.type || ''
    )
    if (!settings) return null

    return {
      ...settings,
      hrZones: settings.hrZones,
      powerZones: settings.powerZones,
      paceZones: settings.paceZones,
      ftp: settings.ftp,
      lthr: settings.lthr,
      maxHr: settings.maxHr,
      thresholdPace: settings.thresholdPace,
      targetPolicy: settings.targetPolicy,
      loadPreference: settings.loadPreference
    }
  }

  function collectStructuredMetricAvailability(workout: any) {
    const hasHr = !!workout.structuredWorkout?.steps?.some((s: any) => s.heartRate)
    const hasPower = !!workout.structuredWorkout?.steps?.some((s: any) => s.power)
    const hasPace = !!workout.structuredWorkout?.steps?.some((s: any) => s.pace)
    return { hasHr, hasPower, hasPace }
  }

  function getActivityChartPreference(workout: any): 'hr' | 'power' | 'pace' {
    return getWorkoutChartPreference(
      workout,
      getActivityZones(workout),
      collectStructuredMetricAvailability(workout)
    )
  }

  /** A plan marked as done has no recording: its id is the plan's. */
  const isRecorded = computed(() => props.workout.source === 'completed')

  // The chart loads its streams for every new object, so a workout that is only read again must
  // not make one, and on a phone there is no chart.
  const workoutType = computed(() => props.workout.type)
  const recordedZones = computed(() => getActivityZones({ type: workoutType.value }))
  const isWide = useMediaQuery('(min-width: 640px)')

  const strategyLabel = computed(() => {
    if (props.isGutSession) return t.value('gut_training_active')
    if (props.fuelState === 3) return t.value('state_performance')
    if (props.fuelState === 2) return t.value('steady_fueling')
    if (props.fuelState === 1) return t.value('low_intensity')
    return null
  })

  const details = computed(() => {
    const seconds =
      props.workout.durationSec || props.workout.duration || props.workout.plannedDuration
    return [
      hasMissingPlannedWorkoutStartTime(props.workout)
        ? t.value('no_start_time')
        : props.startTime && formatDate(props.startTime, 'HH:mm'),
      seconds && formatDuration(seconds),
      // A recorded 0 that the athlete did not enter stands for a load that is not known.
      props.workout.tss != null &&
        !(props.workout.tss === 0 && props.workout.tssEdited === false) &&
        `${Math.round(props.workout.tss)} TSS`,
      props.workout.intensity && `${Math.round(props.workout.intensity * 100)}% IF`,
      getStatusLabel(props.workout)
    ]
      .filter(Boolean)
      .join(' · ')
  })

  const hasChart = computed(() =>
    isRecorded.value ? props.workout.hasStreams : !!props.workout.structuredWorkout
  )

  function getStatusLabel(workout: any) {
    if (
      workout.completed ||
      workout.status === 'completed' ||
      workout.status === 'completed_plan' ||
      workout.completionStatus === 'COMPLETED'
    )
      return t.value('status_completed')
    if (workout.status === 'skipped' || workout.completionStatus === 'SKIPPED')
      return t.value('status_skipped')
    if (workout.status === 'missed') return t.value('status_missed')
    return t.value('status_planned')
  }

  function isCompleted(workout: any) {
    return (
      workout.completed ||
      workout.status === 'completed' ||
      workout.status === 'completed_plan' ||
      workout.completionStatus === 'COMPLETED' ||
      workout.source === 'completed'
    )
  }
</script>
