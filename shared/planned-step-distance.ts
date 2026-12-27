import { isAbsolutePaceUnit, isLegacyPaceSpeed, isRelativePaceUnit, paceToMps } from './pace-units'
import { sportFamily } from './sport-family'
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

/** Whether the steps are as Intervals.icu gave them, in the canonical form or as saved before it. */
export function isIntervalsImport(structure: any): boolean {
  if (!structure) return false
  if (structure.source) return structure.source === 'INTERVALS_IMPORT'
  return !structure.schemaVersion && ('zoneTimes' in structure || 'locales' in structure)
}

/**
 * An import saved before `prescribedBy`, with that field. Intervals.icu gives a distance only to the
 * steps planned by it, next to their estimated time. The stored structure is left as it is.
 */
export function markImportedLengths<T>(structure: T): T {
  const steps = (structure as any)?.steps
  if (!Array.isArray(steps) || !isIntervalsImport(structure)) return structure
  let isChanged = false
  const mark = (step: any): any => {
    if (!step || typeof step !== 'object') return step
    if (step.steps?.length) return { ...step, steps: step.steps.map(mark) }
    const seconds = Number(step.durationSeconds || step.duration) || 0
    if (step.prescribedBy || !(Number(step.distance) > 0) || !(seconds > 0)) return step
    isChanged = true
    return { ...step, prescribedBy: 'distance' }
  }
  const marked = steps.map(mark)
  return isChanged ? { ...structure, steps: marked } : structure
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
  if (isAbsolutePaceUnit(units)) return paceToMps(value, units)
  if (isLegacyPaceSpeed(value, units)) return value
  if ((isRelativePaceUnit(units) || target?.kind === 'relative') && refs.thresholdPace > 0)
    return (value > 3 ? value / 100 : value) * refs.thresholdPace

  return null
}

/** An amount behind a sign or a decimal point, as in "CSS +10s/100m", is no split of its own. */
const SPLIT =
  /(?<![\d.:,\-–]|\+\s*)(?:(\d{1,2}):([0-5]\d(?:[.,]\d+)?)|(\d{2,3})\s*s(?:ec)?)(?:\s*[-–]\s*(?:(\d{1,2}):([0-5]\d(?:[.,]\d+)?)|(\d{2,3})\s*s(?:ec)?))?\s*(?:min\s*)?(?:\/|\bper\b)\s*(\d{2,3})\s*(m(?!i)|y)/i

/** From 5:33 to 0:37 per 100 m. Anything else in a written split is not the pace of a swim. */
const SWIM_MPS = { min: 0.3, max: 2.7 }

/** The speeds of a written split such as "1:40/100m", "1:40-1:45/100m" or "50s/50yd". */
function splitSpeeds(targetSplit: unknown): { min: number; max: number } | null {
  const match = typeof targetSplit === 'string' ? targetSplit.match(SPLIT) : null
  if (!match) return null
  const meters = Number(match[7]) * (match[8]!.toLowerCase() === 'y' ? 0.9144 : 1)
  const speeds = [match.slice(1, 4), match.slice(4, 7)].flatMap(([minutes, rest, seconds]) => {
    const time = seconds ? Number(seconds) : Number(minutes) * 60 + Number(rest?.replace(',', '.'))
    return time > 0 ? [Number((meters / time).toFixed(4))] : []
  })
  if (speeds.some((speed) => speed < SWIM_MPS.min || speed > SWIM_MPS.max)) return null
  return speeds.length ? { min: Math.min(...speeds), max: Math.max(...speeds) } : null
}

export const hasSwimSplit = (step: any) => splitSpeeds(step?.targetSplit) !== null

export const hasPaceValue = (pace: any) =>
  Boolean(pace) &&
  !pace.unresolved &&
  (typeof pace === 'number' || typeof pace.value === 'number' || pace.range || pace.rangeMps)

/** The written split of a swim step as its pace target, or null when it has a pace already. */
export function splitPaceTarget(step: any) {
  if (step?.steps?.length || hasPaceValue(step?.pace)) return null
  const speeds = splitSpeeds(step?.targetSplit)
  if (!speeds) return null
  return {
    metric: 'pace' as const,
    kind: 'absolute' as const,
    rangeMps: speeds,
    range: { start: speeds.min, end: speeds.max },
    units: 'm/s'
  }
}

/** The CSS percentage of a swim step as its pace target, or null when it has a pace or split. */
export function cssPaceTarget(step: any, thresholdPace?: number | null) {
  if (step?.steps?.length || hasPaceValue(step?.pace) || hasSwimSplit(step)) return null
  const css = Number(step?.cssPercent)
  const threshold = Number(thresholdPace)
  if (!(css > 0 && threshold > 0)) return null
  const share = css > 3 ? css / 100 : css
  const speed = share * threshold
  return {
    metric: 'pace' as const,
    kind: 'relative' as const,
    relativeToThreshold: { min: share, max: share },
    rangeMps: { min: speed, max: speed },
    range: { start: speed, end: speed },
    units: 'm/s'
  }
}

/** Whether the pace of a step says the same as its written split; null when one of them is missing. */
export function matchesSplit(step: any): boolean | null {
  const split = splitSpeeds(step?.targetSplit)
  const pace = step?.pace?.rangeMps || (step?.pace?.units === 'm/s' ? step.pace : null)
  const speed = pace && 'min' in pace ? (pace.min + pace.max) / 2 : getTargetMidpoint(pace)
  if (!split || !speed) return null
  const own = (split.min + split.max) / 2
  return Math.abs(speed - own) <= own * 0.005
}

/**
 * Speed that the pace target, the split or the CSS percentage of a swim step says, or null when it
 * has none. A pace known in m/s goes before the split, and the split before a share of the
 * threshold pace.
 */
export function swimTargetSpeedMps(
  step: any,
  refs: SpeedRefs,
  fallbackOrder: readonly StepMetric[]
): number | null {
  const split = splitSpeeds(step?.targetSplit)
  const units = String(step?.pace?.units || '')
    .trim()
    .toLowerCase()
  const isKnownSpeed = step?.pace?.rangeMps || isAbsolutePaceUnit(units)
  if (split && !isKnownSpeed) return (split.min + split.max) / 2
  if (followsPace(step, fallbackOrder)) {
    const speed = inferStepSpeedMps(step, refs, fallbackOrder)
    if (speed && speed > 0) return speed
    const value = getTargetMidpoint(step?.pace)
    if (
      value !== null &&
      !units &&
      !step.pace.sourceUnit &&
      step.pace.kind !== 'relative' &&
      value >= 0.2 &&
      value <= 3
    )
      return value
  }
  if (split) return (split.min + split.max) / 2
  return cssPaceTarget(step, refs.thresholdPace)?.rangeMps.min ?? null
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
    sport === 'run' || sportFamily(context.workoutType) === 'Rowing'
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
