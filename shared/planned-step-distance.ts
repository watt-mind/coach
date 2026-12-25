import { normalizeWorkoutSport } from './workout-support-matrix'

type SpeedRefs = { thresholdPace: number }
type StepMetric = 'power' | 'heartRate' | 'pace' | 'rpe'

/** Speed assumed for ride steps that are planned by distance, in the app and in downloads. */
export const RIDE_SPEED_MPS = 30 / 3.6

/** Duration of a step planned by distance, estimated the same way when saving and drawing. */
export function secondsFromDistance(distanceMeters: number, speedMps?: number | null): number {
  if (!(distanceMeters > 0)) return 0
  return Math.round(speedMps && speedMps > 0 ? distanceMeters / speedMps : distanceMeters * 0.36)
}

/**
 * How long a step lasts on a device. A distance wins over a duration, which on such a step is the
 * estimate made from it: no field says that the time is what was prescribed.
 */
export function prescribedStepLength(step: any): {
  type: 'distance' | 'time' | 'open'
  value: number
} {
  const distance = Number(step?.distance) || 0
  if (distance > 0) return { type: 'distance', value: distance }
  const seconds = Number(step?.durationSec || step?.durationSeconds || step?.duration) || 0
  return { type: seconds > 0 ? 'time' : 'open', value: Math.max(0, seconds) }
}

export function getTargetMidpoint(target: any): number | null {
  if (!target || typeof target !== 'object') return null
  if (
    target.rangeMps &&
    typeof target.rangeMps.min === 'number' &&
    typeof target.rangeMps.max === 'number'
  ) {
    return (target.rangeMps.min + target.rangeMps.max) / 2
  }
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

/** Whether a pace target of the step says how fast it goes. */
function followsPace(step: any, fallbackOrder: readonly StepMetric[]) {
  return step?.primaryTarget === 'pace' || fallbackOrder.includes('pace')
}

export function inferStepSpeedMps(
  step: any,
  refs: SpeedRefs,
  fallbackOrder: readonly StepMetric[]
): number | null {
  if (!followsPace(step, fallbackOrder)) return null
  const target = step?.pace
  if (target?.unresolved || target?.kind === 'freeform') return null
  if (target?.rangeMps) {
    const min = Number(target.rangeMps.min)
    const max = Number(target.rangeMps.max)
    if (Number.isFinite(min) && Number.isFinite(max)) return (min + max) / 2
  }
  const value = getTargetMidpoint(target)
  if (value === null || !Number.isFinite(value)) return null
  const units = String(target?.units || target?.sourceUnit || '')
    .trim()
    .toLowerCase()
  if (units === 'm/s') return value
  if (units.includes('/')) {
    const secondsPerKm = value * 60
    if (secondsPerKm > 0) return 1000 / secondsPerKm
  }
  if ((units === 'pace' || units === 'relative') && refs.thresholdPace > 0)
    return value * refs.thresholdPace
  if ((units === '%pace' || units === 'percentpace') && refs.thresholdPace > 0)
    return (value / 100) * refs.thresholdPace

  return null
}

function parseSwimTargetSplitMps(targetSplit: unknown): number | null {
  if (typeof targetSplit !== 'string') return null
  const text = targetSplit.trim()
  if (!text) return null

  const candidate = text.includes('-') ? text.split('-')[0]! : text
  const match = candidate.match(/(\d+):(\d+)\s*\/\s*(25|50|100)m/i)
  if (!match) return null

  const minutes = Number(match[1])
  const seconds = Number(match[2])
  const meters = Number(match[3])
  if (
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds) ||
    !Number.isFinite(meters) ||
    meters <= 0
  ) {
    return null
  }

  const totalSeconds = minutes * 60 + seconds
  if (totalSeconds <= 0) return null
  return meters / totalSeconds
}

function inferSwimSpeedMps(
  step: any,
  refs: SpeedRefs,
  fallbackOrder: readonly StepMetric[]
): number {
  const splitSpeed = parseSwimTargetSplitMps(step?.targetSplit)
  if (splitSpeed && splitSpeed > 0) return splitSpeed

  if (followsPace(step, fallbackOrder)) {
    const target = step?.pace
    const value = getTargetMidpoint(target)
    if (value !== null && Number.isFinite(value) && value > 0) {
      const units = String(target?.units || '')
        .trim()
        .toLowerCase()

      if (units === 'm/s') return value
      if (units.includes('/')) {
        const splitText =
          units === '/km'
            ? `${value}:00/1000m`
            : units === '/100m' || units === '/50m' || units === '/25m'
              ? `${value}`
              : ''
        const parsed = parseSwimTargetSplitMps(splitText)
        if (parsed && parsed > 0) return parsed
      }
      if (units === 'pace' || units === '') {
        if (value >= 0.2 && value <= 3) return value
        if (refs.thresholdPace > 0 && value > 0 && value <= 1.5) {
          return value * refs.thresholdPace
        }
      }
    }
  }

  if (refs.thresholdPace > 0) return refs.thresholdPace * 0.75
  return 0.65
}

/** Seconds a step planned by distance takes, or 0 without a distance. */
export function estimateDistanceStepSeconds(
  step: any,
  context: {
    refs: SpeedRefs
    fallbackOrder?: readonly StepMetric[]
    workoutType?: string | null
  }
): number {
  const distance = Number(step?.distance || 0)
  if (!(distance > 0)) return 0
  const { refs, fallbackOrder = ['pace'] } = context
  const workoutType = String(context.workoutType || '').toLowerCase()

  if (workoutType.includes('run')) {
    const speed = inferStepSpeedMps(step, refs, fallbackOrder)
    if (speed) return secondsFromDistance(distance, speed)
  }
  if (workoutType.includes('swim')) {
    return secondsFromDistance(distance, inferSwimSpeedMps(step, refs, fallbackOrder))
  }
  return secondsFromDistance(
    distance,
    normalizeWorkoutSport(workoutType) === 'ride' ? RIDE_SPEED_MPS : null
  )
}
