<template>
  <div
    :class="[
      'p-4 sm:p-5 transition-colors',
      isBlueprint
        ? 'bg-default border border-default rounded-xl shadow-sm'
        : 'bg-default rounded-xl shadow-sm border border-default'
    ]"
  >
    <div class="flex justify-between items-center mb-4">
      <h2 class="text-base font-semibold text-highlighted">{{ t('view_run_details') }}</h2>
      <WorkoutStructureActions
        :editing="activeTab === 'edit'"
        :can-edit="allowEdit"
        :generating="generating"
        @view="$emit('view')"
        @adjust="$emit('adjust')"
        @edit="activeTab = activeTab === 'edit' ? 'view' : 'edit'"
        @regenerate="$emit('regenerate')"
      />
    </div>

    <!-- Summary Stats -->
    <dl v-if="hasStructure" class="mb-5 flex flex-wrap gap-x-8 gap-y-2">
      <div>
        <dt class="text-sm text-muted">{{ t('view_total_distance') }}</dt>
        <dd class="text-lg font-semibold tabular-nums text-highlighted">
          {{ totalDistance > 0 ? distanceText(totalDistance) : '-' }}
        </dd>
      </div>
      <div>
        <dt class="text-sm text-muted">{{ t('view_avg_intensity') }}</dt>
        <dd class="text-lg font-semibold tabular-nums text-highlighted">
          {{ Math.round(avgIntensity * 100) }}%
        </dd>
      </div>
    </dl>

    <!-- Structure Chart & Editor -->
    <div v-if="hasStructure">
      <WorkoutRunChart
        v-model:steps-tab="activeTab"
        :workout="workout"
        :user-ftp="userFtp"
        :sport-settings="sportSettings"
        :preference="chartPreference"
        :allow-edit="allowEdit"
        :saving="saving"
        @save="$emit('save', $event)"
      />
    </div>

    <div
      v-else-if="structureDescription"
      class="rounded-xl border border-default bg-muted p-4 text-sm text-muted"
    >
      <div class="font-semibold text-highlighted">{{ t('view_guidance') }}</div>
      <p class="mt-2 leading-relaxed">{{ structureDescription }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import WorkoutStructureActions from '~/components/workouts/planned/StructureActions.vue'

  import WorkoutRunChart from '~/components/workouts/WorkoutRunChart.vue'
  import {
    getWorkoutChartPreference,
    resolveWorkoutChartSportSettings
  } from '~/utils/workoutChartContext'
  import { flattenWorkoutSteps } from '~/utils/workout-analytics'
  import { secondsFromDistance } from '#shared/planned-step-distance'
  import { plannedStepReps } from '#shared/planned-step-traversal'
  import { targetMidpoint, toThresholdShare } from '~/utils/workout-target-share'
  import { paceToMps } from '#shared/structured-workout-contract'

  const { t } = useTranslate('planned-workout')

  const { distanceText } = useDistanceUnits()

  const props = defineProps<{
    workout: any
    userFtp?: number
    sportSettings?: any
    generating?: boolean
    saving?: boolean
    allowEdit?: boolean
    stepsTab?: 'view' | 'edit'
    isBlueprint?: boolean
  }>()

  const emit = defineEmits(['view', 'adjust', 'regenerate', 'save', 'update:stepsTab'])

  const activeTab = computed({
    get: () => props.stepsTab || 'view',
    set: (val) => emit('update:stepsTab', val)
  })

  const hasStructure = computed(() => !!props.workout.structuredWorkout?.steps?.length)
  const structureDescription = computed(() =>
    String(props.workout?.structuredWorkout?.description || props.workout?.description || '').trim()
  )

  function hasValue(obj: any) {
    if (!obj) return false
    if (typeof obj.value === 'number') return true
    if (obj.range && typeof obj.range.start === 'number' && typeof obj.range.end === 'number')
      return true
    return false
  }

  function collectMetricAvailability(steps: any[]): {
    hasHr: boolean
    hasPower: boolean
    hasPace: boolean
  } {
    let hasHr = false
    let hasPower = false
    let hasPace = false

    const visit = (nodes: any[]) => {
      nodes.forEach((step: any) => {
        if (hasValue(step?.heartRate)) hasHr = true
        if (hasValue(step?.power)) hasPower = true
        if (hasValue(step?.pace)) hasPace = true

        if (Array.isArray(step?.steps) && step.steps.length > 0) {
          visit(step.steps)
        }
      })
    }

    visit(Array.isArray(steps) ? steps : [])
    return { hasHr, hasPower, hasPace }
  }

  const chartPreference = computed<'hr' | 'power' | 'pace'>(() => {
    const steps = props.workout.structuredWorkout?.steps || []
    const availability = collectMetricAvailability(steps)
    return getWorkoutChartPreference(props.workout, props.sportSettings, availability)
  })

  const effectiveSportSettings = computed(() =>
    resolveWorkoutChartSportSettings(props.workout, props.sportSettings)
  )

  function getTargetMidpoint(target: any): number | null {
    if (!target) return null
    if (typeof target.value === 'number') return target.value
    if (
      target.range &&
      typeof target.range.start === 'number' &&
      typeof target.range.end === 'number'
    ) {
      return (target.range.start + target.range.end) / 2
    }
    return null
  }

  function parsePaceToMps(value: number, units?: string): number | null {
    if (!Number.isFinite(value) || value <= 0) return null
    const normalizedUnits = String(units || '')
      .trim()
      .toLowerCase()

    const absolute = paceToMps(value, normalizedUnits)
    if (absolute !== null) return absolute

    return null
  }

  function getPaceZoneBoundsByIndex(indexRaw: number): { start: number; end: number } | null {
    const index = Math.max(1, Math.round(indexRaw))
    const zones = Array.isArray(effectiveSportSettings.value?.paceZones)
      ? effectiveSportSettings.value.paceZones
      : []
    const zone = zones[index - 1]
    if (zone && Number.isFinite(Number(zone.min)) && Number.isFinite(Number(zone.max))) {
      return { start: Number(zone.min), end: Number(zone.max) }
    }
    return null
  }

  function normalizePaceTarget(target: any): any {
    if (!target) return null
    const units = String(target?.units || '')
      .trim()
      .toLowerCase()

    if (units === '%pace' || units === 'percentpace') {
      if (target.range) {
        return {
          range: {
            start: Number(target.range.start || 0) / 100,
            end: Number(target.range.end || 0) / 100
          },
          units: 'pace'
        }
      }
      if (typeof target.value === 'number') {
        return {
          value: target.value / 100,
          units: 'pace'
        }
      }
    }

    if (units !== 'zone' && units !== 'pace_zone') return target

    if (target.range) {
      const startZone = getPaceZoneBoundsByIndex(target.range.start)
      const endZone = getPaceZoneBoundsByIndex(target.range.end)
      if (startZone && endZone) {
        return {
          range: {
            start: startZone.start,
            end: endZone.end
          },
          units: 'm/s'
        }
      }
    }

    if (typeof target.value === 'number') {
      const zoneBounds = getPaceZoneBoundsByIndex(target.value)
      if (zoneBounds) {
        return {
          range: {
            start: zoneBounds.start,
            end: zoneBounds.end
          },
          units: 'm/s'
        }
      }
    }

    return target
  }

  function paceValueToMps(value: number, units?: string): number | null {
    if (!Number.isFinite(value) || value <= 0) return null
    const normalizedUnits = String(units || '')
      .trim()
      .toLowerCase()
    const thresholdPace = Number(effectiveSportSettings.value?.thresholdPace || 0)

    if (normalizedUnits.includes('/km')) {
      const secondsPerKm = value * 60
      return secondsPerKm > 0 ? 1000 / secondsPerKm : null
    }

    if (normalizedUnits === 'm/s') return value

    // `pace_zone` values are zone indexes, not speeds. They must be resolved
    // before reaching this function; never let a zone number become m/s.
    if (normalizedUnits === 'pace_zone' || normalizedUnits === 'zone') return null

    if ((normalizedUnits === 'pace' || normalizedUnits === 'relative') && thresholdPace > 0)
      return value * thresholdPace
    if ((normalizedUnits === '%pace' || normalizedUnits === 'percentpace') && thresholdPace > 0)
      return (value / 100) * thresholdPace

    return null
  }

  function getPaceSpeedMps(pace: any): number | null {
    const target = normalizePaceTarget(pace)
    const value = getTargetMidpoint(target)
    return value === null ? null : paceValueToMps(value, target?.units)
  }

  function clamp(n: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, n))
  }

  function estimateStepSpeedMps(step: any): number {
    const thresholdPace = Number(effectiveSportSettings.value?.thresholdPace || 0)
    const ftp = Number(effectiveSportSettings.value?.ftp || 0)

    const explicitMps = getPaceSpeedMps(step.pace)
    if (explicitMps) return explicitMps

    const hrShare = toShare(step.heartRate, 'heartRate')
    if (hrShare !== null && thresholdPace > 0) {
      return clamp(hrShare, 0.5, 1.3) * thresholdPace
    }

    const powerMid = getTargetMidpoint(step.power)
    if (powerMid !== null && thresholdPace > 0) {
      const units = String(step.power?.units || '')
        .trim()
        .toLowerCase()
      let factor = powerMid
      if ((units === 'w' || units === 'watts') && ftp > 0) factor = powerMid / ftp
      else if (powerMid > 3) factor = powerMid / 100
      return clamp(factor, 0.5, 1.4) * thresholdPace
    }

    // Unknown pace must not be converted from its numeric magnitude. Retain a
    // neutral display baseline until a canonical target is supplied.
    return 0
  }

  /** Watts and bpm say nothing about intensity without a threshold to compare them with. */
  function toShare(target: any, metric: 'power' | 'heartRate'): number | null {
    if (getTargetMidpoint(target) === null) return null
    const settings = effectiveSportSettings.value
    const references = {
      ftp: Number(settings?.ftp || props.userFtp || 0),
      lthr: Number(settings?.lthr || 0),
      maxHr: Number(settings?.maxHr || 0),
      thresholdPace: Number(settings?.thresholdPace || 0)
    }
    const zones = metric === 'power' ? settings?.powerZones : settings?.hrZones
    const share = toThresholdShare(target, metric, references, zones)
    return share.absolute ? null : targetMidpoint(share)
  }

  const totalDistance = computed(() => {
    if (!props.workout.structuredWorkout?.steps) return 0

    let hasUnknownPace = false
    const calculateRecursiveDistance = (steps: any[]): number => {
      return steps.reduce((sum: number, step: any) => {
        const reps = plannedStepReps(step)
        let stepDist = 0

        if (step.steps && Array.isArray(step.steps) && step.steps.length > 0) {
          stepDist = calculateRecursiveDistance(step.steps)
        } else {
          const explicitDistance = Number(step.distance) || 0
          if (explicitDistance > 0) {
            stepDist = explicitDistance
          } else {
            const durationSec = Number(step.durationSeconds || step.duration || 0)
            if (durationSec > 0) {
              const speedMps = estimateStepSpeedMps(step)
              if (!speedMps && step.type !== 'Rest') hasUnknownPace = true
              stepDist = Math.max(0, Math.round(durationSec * speedMps))
            } else {
              stepDist = 0
            }
          }
        }

        return sum + stepDist * reps
      }, 0)
    }

    const total = calculateRecursiveDistance(props.workout.structuredWorkout.steps)
    // A partial sum would read as the whole.
    return hasUnknownPace ? Number(props.workout.distanceMeters) || 0 : total
  })

  const avgIntensity = computed(() => {
    const steps = flattenWorkoutSteps(props.workout.structuredWorkout?.steps)
    if (!steps.length) return 0

    let totalWeighted = 0
    let totalDuration = 0

    steps.forEach((step: any) => {
      const duration =
        step.durationSeconds ||
        step.duration ||
        secondsFromDistance(Number(step.distance), getPaceSpeedMps(step.pace)) ||
        60
      const intensity =
        toShare(step.heartRate, 'heartRate') ||
        toShare(step.power, 'power') ||
        (() => {
          const paceMps = getPaceSpeedMps(step.pace)
          if (paceMps !== null && Number(effectiveSportSettings.value?.thresholdPace || 0) > 0) {
            return clamp(
              paceMps / Number(effectiveSportSettings.value?.thresholdPace || 0),
              0.3,
              1.8
            )
          }
          return null
        })() ||
        (step.type === 'Rest' ? 0.5 : 0.75)
      totalWeighted += intensity * duration
      totalDuration += duration
    })

    return totalDuration > 0 ? totalWeighted / totalDuration : 0
  })
</script>
