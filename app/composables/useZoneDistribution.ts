import { sportFamily } from '#shared/sport-family'
import { chartColors } from '~/utils/chart-colors'
import { ZONE_COLORS } from '~/utils/zone-colors'
import { estimateDistanceStepSeconds, isIntervalsImport } from '#shared/planned-step-distance'
import { readPlannedSteps } from '#shared/planned-step-reading'
import { expandWallRests } from '#shared/planned-wall-rests'
import { withIndoorFtp } from '#shared/indoor-ftp'
import { getSportSettingsForActivity } from '~/utils/sportSettings'
import { findZoneIndex, getStepZones } from '~/utils/step-zones'
import { flattenWorkoutSteps, getStepDuration } from '~/utils/workout-analytics'
import { zoneTargetBounds } from '#shared/step-zone-targets'
import {
  isZoneTarget,
  targetMidpoint,
  toThresholdShare,
  type TargetMetric
} from '~/utils/workout-target-share'
import {
  chartUserFtp,
  getStructuredWorkoutPayload,
  resolveWorkoutChartSportSettings
} from '~/utils/workoutChartContext'

export interface Zone {
  name: string
  min: number
  max: number
  duration: number
  color: string
}

interface StepTarget {
  value?: number
  range?: { start: number; end: number }
  units?: string
}

export interface ZoneDistributionWorkout {
  type?: string | null
  durationSec?: number | null
  structuredWorkout?: {
    steps?: Array<{
      power?: number | StepTarget
      heartRate?: number | StepTarget
      pace?: StepTarget
      steps?: unknown[]
      reps?: number
      type?: string
      durationSeconds?: number
      duration?: number
    }>
    exercises?: Array<{
      sets?: Array<{
        durationSec?: number
        reps?: number
      }>
    }>
    duration?: number
  } | null
}

const METRICS = [
  { key: 'power', metric: 'power', zones: 'powerZones' },
  { key: 'heartRate', metric: 'hr', zones: 'hrZones' },
  { key: 'pace', metric: 'pace', zones: 'paceZones' }
] as const satisfies { key: TargetMetric; metric: string; zones: string }[]

/**
 * Index of the zone a step is planned in. A step without a target counts as easy, but in the rows of
 * one metric only a step with a target of that metric counts.
 */
function getStepZoneIndex(
  step: any,
  settings: any,
  metric?: TargetMetric,
  heartRateRows?: { max: number }[]
): number | null {
  const hasTarget = (target: any) =>
    typeof target === 'number' || typeof target?.value === 'number' || Boolean(target?.range)
  const targeted = METRICS.filter(({ key }) => hasTarget(step[key]))
  const chosen = metric
    ? targeted.find(({ key }) => key === metric)
    : (targeted.find(({ key }) => key === step.primaryTarget) ?? targeted[0])
  if (!chosen) return metric ? null : 0

  const target = step[chosen.key]
  const own = settings[chosen.zones]
  const share = toThresholdShare(
    typeof target === 'number' ? { value: target } : target,
    chosen.key,
    settings,
    own
  )
  // Without a threshold heart rate a share of the maximum still says which bpm are meant
  const maxShareBpm =
    share.originalUnits === '% max HR' && share.approximate && settings.maxHr > 0
      ? targetMidpoint(share) * settings.maxHr
      : null
  if (chosen.key === 'heartRate' && heartRateRows?.length) {
    // The target stays in the zones of its sport; only its bpm are placed in the rows
    const band = isZoneTarget(target) ? zoneTargetBounds(target, own) : null
    const bpm = band
      ? (band.low + band.high) / 2
      : share.absolute
        ? targetMidpoint(share)
        : maxShareBpm !== null
          ? maxShareBpm
          : settings.lthr > 0 && share.zone === undefined
            ? targetMidpoint(share) * settings.lthr
            : null
    if (bpm !== null) return findZoneIndex(bpm, heartRateRows)
  }
  if (maxShareBpm !== null && own?.length) return findZoneIndex(maxShareBpm, own)
  if (typeof share.zone === 'number') return share.zone - 1
  if (share.absolute) {
    // Watts, bpm or m/s of an athlete without a threshold: their zones are in the same unit.
    // Without zones either, nothing tells how hard the step is, and it counts as endurance.
    return own?.length ? findZoneIndex(targetMidpoint(share), own) : 1
  }
  return findZoneIndex(targetMidpoint(share), getStepZones(chosen.metric, settings))
}

/** The athlete's present sport profiles and general FTP, as the workout detail takes them. */
export interface ZoneDistributionAthlete {
  sportSettings?: any[] | null
  userFtp?: number | null
}

/** The thresholds and zones that the targets of this workout are prescribed in. */
export function zoneWorkoutSettings(
  workout: ZoneDistributionWorkout,
  athlete: ZoneDistributionAthlete
) {
  const userFtp = athlete.userFtp ?? undefined
  const live = withIndoorFtp(
    getSportSettingsForActivity(athlete.sportSettings ?? [], workout.type || ''),
    workout.type,
    userFtp
  )
  const settings = resolveWorkoutChartSportSettings(workout, live ?? undefined)
  return { ...settings, ftp: settings.ftp || Number(chartUserFtp(workout, userFtp) || 0) }
}

export function useZoneDistribution(
  workouts: ZoneDistributionWorkout[] | undefined | null,
  athlete: ZoneDistributionAthlete = {},
  // For rows of one kind of zone: only steps with a target of this kind count, each by it
  metric?: TargetMetric,
  // Rows in bpm that are not the zones of the sports of these workouts
  heartRateRows?: { max: number }[]
) {
  const distribution: Zone[] = [
    { name: 'Strength', min: -1, max: -1, duration: 0, color: chartColors.gray },
    { name: 'Z1', min: 0, max: 0.55, duration: 0, color: ZONE_COLORS[0] },
    { name: 'Z2', min: 0.55, max: 0.75, duration: 0, color: ZONE_COLORS[1] },
    { name: 'Z3', min: 0.75, max: 0.9, duration: 0, color: ZONE_COLORS[2] },
    { name: 'Z4', min: 0.9, max: 1.05, duration: 0, color: ZONE_COLORS[3] },
    { name: 'Z5', min: 1.05, max: 1.2, duration: 0, color: ZONE_COLORS[4] },
    { name: 'Z6', min: 1.2, max: 9.99, duration: 0, color: ZONE_COLORS[5] }
  ]

  if (!workouts) return distribution

  // Only shown to athletes who have time in it.
  const seventh: Zone = { name: 'Z7', min: 1.5, max: 9.99, duration: 0, color: ZONE_COLORS[6] }

  workouts.forEach((w) => {
    // Strength Logic
    if (sportFamily(w.type) === 'Strength') {
      let duration = w.durationSec || 0

      if (duration === 0 && w.structuredWorkout) {
        if (typeof w.structuredWorkout.duration === 'number' && w.structuredWorkout.duration > 0) {
          duration = w.structuredWorkout.duration
        } else if (Array.isArray(w.structuredWorkout.exercises)) {
          // Calculate from exercises
          // sets * reps * time per rep + rest
          // Let's assume some defaults if not explicit
          const REP_DURATION = 5 // seconds
          const REST_BETWEEN_SETS = 60 // seconds - simplified assumption if not in data

          let calculatedDuration = 0
          w.structuredWorkout.exercises.forEach((ex: any) => {
            if (Array.isArray(ex.sets)) {
              ex.sets.forEach((set: any) => {
                const setDuration = set.durationSec || (set.reps ? set.reps * REP_DURATION : 0)
                calculatedDuration += setDuration + REST_BETWEEN_SETS
              })
            }
          })
          if (calculatedDuration > 0) {
            duration = calculatedDuration
          }
        }
      }

      if (duration > 0) {
        const zone = distribution.find((z) => z.name === 'Strength')
        if (zone) {
          zone.duration += duration
        }
      }

      // If we counted it as strength, we stop here
      return
    }

    // Existing Cardio Logic
    if (w.structuredWorkout?.steps && Array.isArray(w.structuredWorkout.steps)) {
      const settings = zoneWorkoutSettings(w, athlete)
      const intensityZones = [...distribution.filter((z) => z.name !== 'Strength'), seventh]
      const steps = readPlannedSteps(
        expandWallRests(w.structuredWorkout.steps, { thresholdPace: settings.thresholdPace }),
        { isImport: isIntervalsImport(getStructuredWorkoutPayload(w)) }
      )

      flattenWorkoutSteps(steps).forEach((step: any) => {
        const duration =
          getStepDuration(step) ||
          estimateDistanceStepSeconds(step, {
            refs: { thresholdPace: settings.thresholdPace },
            workoutType: w.type
          })
        const index = getStepZoneIndex(step, settings, metric, heartRateRows)
        if (index === null) return
        const zone = intensityZones[Math.min(index, intensityZones.length - 1)]
        if (zone) zone.duration += duration
      })
    }
  })

  return seventh.duration > 0 ? [...distribution, seventh] : distribution
}
