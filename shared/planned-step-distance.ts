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

const QUARTER_MILE_METERS = 402.336

/** Whether someone would plan this distance: a multiple of 50 m or of a quarter mile. */
function isPlannedDistance(meters: number): boolean {
  const quarterMiles = Math.round(meters / QUARTER_MILE_METERS)
  return (
    meters % 50 === 0 ||
    (quarterMiles > 0 && Math.abs(meters - quarterMiles * QUARTER_MILE_METERS) <= 2)
  )
}

const METERS_PER_UNIT = { k: 1000, mi: 1609.344, y: 0.9144, m: 1 }
const SECONDS_PER_UNIT = { h: 3600, m: 60, s: 1 }

function amountsIn(name: string, pattern: RegExp, sizes: Record<string, number>) {
  return [...name.matchAll(pattern)].map(([, amount, unit]) => {
    const key = unit!.toLowerCase()
    return Number(amount!.replace(',', '.')) * (sizes[key.slice(0, 2)] ?? sizes[key[0]!]!)
  })
}

/** Which of the two lengths of a step its name repeats: "400m", "1 mile", "10 min easy". */
function lengthInName(step: any, distance: number, seconds: number) {
  const name = String(step?.name || '')
  const distances = amountsIn(
    name,
    /(?<![\d.,:])(\d+(?:[.,]\d+)?)[\s-]*(km?|mi(?:les?)?|m(?:trs?|et(?:er|re)s?)?|y(?:r?ds?|ards?))\b(?!\s*pace)/gi,
    METERS_PER_UNIT
  )
  if (distances.some((meters) => Math.abs(meters - distance) <= distance * 0.02)) return 'distance'

  const times = amountsIn(
    name,
    /(?<![\d.,:])(\d+(?:[.,]\d+)?)[\s-]*(h(?:(?:ou)?rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)(?![a-z])/gi,
    SECONDS_PER_UNIT
  )
  const total = times.reduce((sum, time) => sum + time, 0)
  if ([...times, total].some((time) => Math.abs(time - seconds) < 1)) return 'time'
  return null
}

/** Whether the distance of a step that also has a duration is only an estimate. */
function isTimedStep(step: any, distance: number, seconds: number): boolean {
  if (step?.prescribedBy === 'time' || step?.prescribedBy === 'distance') {
    return step.prescribedBy === 'time'
  }
  const named = lengthInName(step, distance, seconds)
  if (named) return named === 'time'
  if (['Warmup', 'Cooldown', 'Rest'].includes(step?.type)) return true
  if (seconds >= 300 && seconds % 60 === 0) return true
  return seconds % 30 === 0 && !isPlannedDistance(distance)
}

/**
 * How long a step lasts, in the app and on a device. Steps saved before `prescribedBy` can have both
 * a time and a distance without saying which one is an estimate: runs were generated with a
 * distance on their timed steps too, such as 1873 m for 10 minutes. In a pool a distance always wins.
 */
export function prescribedStepLength(
  step: any,
  workoutType?: string | null
): {
  type: 'distance' | 'time' | 'open'
  value: number
} {
  const distance = Number(step?.distance) || 0
  const seconds = Number(step?.durationSec || step?.durationSeconds || step?.duration) || 0
  const isEstimate =
    seconds > 0 &&
    normalizeWorkoutSport(workoutType) !== 'swim' &&
    isTimedStep(step, distance, seconds)
  if (distance > 0 && !isEstimate) return { type: 'distance', value: distance }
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
    return (value > 3 ? value / 100 : value) * refs.thresholdPace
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

/** Speed that the split or the pace target of a swim step says, or null when it has neither. */
function swimTargetSpeedMps(
  step: any,
  refs: SpeedRefs,
  fallbackOrder: readonly StepMetric[]
): number | null {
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
      if (units === 'pace' && refs.thresholdPace > 0 && value <= 1.5) {
        return value * refs.thresholdPace
      }
      if (units === 'pace' || units === '') {
        if (value >= 0.2 && value <= 3) return value
        if (refs.thresholdPace > 0 && value > 0 && value <= 1.5) {
          return value * refs.thresholdPace
        }
      }
    }
  }

  return null
}

type EstimateContext = {
  refs: SpeedRefs
  fallbackOrder?: readonly StepMetric[]
  workoutType?: string | null
}

/** Seconds that a step planned by distance takes at its own target, or null when none says it. */
export function targetDistanceStepSeconds(step: any, context: EstimateContext): number | null {
  const distance = Number(step?.distance || 0)
  if (!(distance > 0)) return null
  const { refs, fallbackOrder = ['pace'] } = context
  const sport = normalizeWorkoutSport(context.workoutType)
  const speed =
    sport === 'run'
      ? inferStepSpeedMps(step, refs, fallbackOrder)
      : sport === 'swim'
        ? swimTargetSpeedMps(step, refs, fallbackOrder)
        : null
  return speed && speed > 0 ? secondsFromDistance(distance, speed) : null
}

/** Seconds a step planned by distance takes, or 0 without a distance. */
export function estimateDistanceStepSeconds(step: any, context: EstimateContext): number {
  const distance = Number(step?.distance || 0)
  if (!(distance > 0)) return 0
  const seconds = targetDistanceStepSeconds(step, context)
  if (seconds) return seconds

  const sport = normalizeWorkoutSport(context.workoutType)
  if (sport === 'swim') {
    const { thresholdPace } = context.refs
    return secondsFromDistance(distance, thresholdPace > 0 ? thresholdPace * 0.75 : 0.65)
  }
  return secondsFromDistance(distance, sport === 'ride' ? RIDE_SPEED_MPS : null)
}
