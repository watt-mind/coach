import {
  applyRunTargetPolicyToStep,
  applyTargetFormatPolicyToStep,
  applyStepIntentGuard
} from '../../trigger/utils/workout-targeting'
import { sportFamily } from '../../shared/sport-family'
import { isStrengthRoutine, strengthSessionTss } from '../../shared/strength-load'
import {
  listRepeatedLeafSteps,
  plannedStepDurationSeconds,
  plannedStepReps
} from '../../shared/planned-step-traversal'
import { inRampDirection, isRampRange, readPlannedSteps } from '../../shared/planned-step-reading'
import { expandWallRests } from '../../shared/planned-wall-rests'
import {
  RIDE_SPEED_MPS,
  cssPaceTarget,
  estimateDistanceStepSeconds,
  getTargetMidpoint,
  hasPaceValue,
  hasSwimSplit,
  inferStepSpeedMps,
  isIntervalsImport,
  markImportedLengths,
  matchesSplit,
  prescribedStepLength,
  splitPaceTarget,
  swimTargetSpeedMps,
  targetDistanceStepSeconds
} from '../../shared/planned-step-distance'
import {
  isAbsolutePaceUnit,
  isLegacyPaceSpeed,
  isRelativePaceUnit,
  paceToMps
} from '../../shared/pace-units'
import { normalizeWorkoutSport } from '../../shared/workout-support-matrix'
import { powerZoneTargetWatts, zoneTargetBounds } from '../../shared/step-zone-targets'
import { estimateStrengthExerciseDurationSec, toPositiveInt } from '../../shared/strength-duration'
import { heartRateShareOfThreshold, isMaxHeartRateUnit } from '../../shared/heart-rate-units'
import { WALKING_INTENSITY } from './planned-tss'
import type { TargetPolicy } from './workout-target-policy'
import type { TargetFormatPolicy } from './workout-target-format-policy'

export { hasKnownStepDurations } from '../../shared/planned-step-scaling'

type StepMetric = 'power' | 'heartRate' | 'pace' | 'rpe'
const TARGET_METRICS: StepMetric[] = ['power', 'heartRate', 'pace', 'rpe']

type MetricRefs = {
  ftp: number
  lthr: number
  maxHr: number
  thresholdPace: number
  hrZones: any[]
  powerZones: any[]
  paceZones: any[]
}

type NormalizeContext = {
  refs: MetricRefs
  targetPolicy: TargetPolicy
  targetFormatPolicy: TargetFormatPolicy
  workoutType?: string | null
  /** A save by hand: the structure it replaces, to tell which metric the athlete switched to. */
  manualEdit?: { previous: unknown }
  /** Steps given by name, as in the chat: the target each of them names is kept as it is. */
  keepNamedTargets?: boolean
  /** The formats asked for together with those steps. They do apply to the named targets. */
  requestedFormats?: { [K in keyof TargetFormatPolicy]?: { mode?: string } } | null
}

export { estimateStrengthExerciseDurationSec, toPositiveInt }

export function normalizeStructuredWorkoutRepetition(structuredWorkout: any) {
  const normalized = JSON.parse(JSON.stringify(structuredWorkout || {}))

  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((entry) => visit(entry))
      return
    }

    const reps =
      toPositiveInt(node.reps) ?? toPositiveInt(node.repeat) ?? toPositiveInt(node.intervals)
    if (reps !== undefined) {
      node.reps = reps
    }

    if ('repeat' in node) delete node.repeat
    if ('intervals' in node && reps !== undefined) delete node.intervals

    Object.values(node).forEach((value) => visit(value))
  }

  visit(normalized)
  return normalized
}

function hasMetricTarget(step: any, metric: StepMetric) {
  if (metric === 'rpe') return typeof step?.rpe === 'number'
  const target = step?.[metric]
  return Boolean(target && (typeof target.value === 'number' || target.range))
}

function normalizePrimaryTarget(step: any, fallbackOrder: StepMetric[]) {
  const current = String(step?.primaryTarget || '')
  if ((['power', 'heartRate', 'pace', 'rpe'] as string[]).includes(current)) {
    return current as StepMetric
  }
  for (const metric of fallbackOrder) {
    if (hasMetricTarget(step, metric)) return metric
  }
  return undefined
}

/** The zones that a target spans, as shares of the threshold. */
function getZoneBoundsFromRefs(
  kind: 'heartRate' | 'power' | 'pace',
  target: any,
  refs: {
    ftp: number
    lthr: number
    maxHr: number
    thresholdPace: number
    hrZones?: any[]
    powerZones?: any[]
    paceZones?: any[]
  }
): { start: number; end: number } | null {
  const bounds =
    kind === 'power'
      ? powerZoneTargetWatts(target, refs.powerZones)
      : zoneTargetBounds(target, kind === 'pace' ? refs.paceZones : refs.hrZones)
  const reference = {
    power: refs.ftp,
    heartRate: refs.lthr > 0 ? refs.lthr : refs.maxHr,
    pace: refs.thresholdPace
  }[kind]
  if (!bounds || !(reference > 0)) return null
  return { start: bounds.low / reference, end: bounds.high / reference }
}

function defaultRunSpeedFromIntent(
  intent: string | undefined,
  thresholdPace: number
): number | null {
  if (!(thresholdPace > 0)) return null
  const normalized = String(intent || '').toLowerCase()
  const factor =
    normalized === 'warmup'
      ? 0.72
      : normalized === 'recovery'
        ? 0.7
        : normalized === 'easy'
          ? 0.78
          : normalized === 'endurance'
            ? 0.85
            : normalized === 'tempo'
              ? 0.94
              : normalized === 'threshold'
                ? 1.0
                : normalized === 'vo2'
                  ? 1.06
                  : normalized === 'anaerobic'
                    ? 1.12
                    : normalized === 'sprint'
                      ? 1.2
                      : normalized === 'cooldown'
                        ? 0.68
                        : normalized === 'strides'
                          ? 1.1
                          : 0.82
  return thresholdPace * factor
}

export function toIntensityFactorFromTarget(
  target: any,
  kind: 'heartRate' | 'power' | 'pace',
  refs: {
    ftp: number
    lthr: number
    maxHr: number
    thresholdPace: number
    hrZones?: any[]
    powerZones?: any[]
    paceZones?: any[]
  }
): number | null {
  const valueRaw = getTargetMidpoint(target)
  if (valueRaw === null || !Number.isFinite(valueRaw)) return null
  const units = String(target?.units || '')
    .trim()
    .toLowerCase()

  const isRelative = units.includes('%') || units === 'relative' || units.includes('pct')
  const value = kind === 'pace' && isRelative && valueRaw > 2 ? valueRaw / 100 : valueRaw

  const clamp = (n: number) => Math.max(0.3, Math.min(1.8, n))
  const paceValueToMps = (paceValue: number) => {
    if (!Number.isFinite(paceValue) || paceValue <= 0) return null
    if (isAbsolutePaceUnit(units)) return paceToMps(paceValue, units)
    if (paceValue > 1.5 && paceValue < 8) return paceValue
    if (refs.thresholdPace > 0) {
      if (paceValue > 3) return paceValue / refs.thresholdPace
      return paceValue * refs.thresholdPace
    }
    return null
  }

  if (kind === 'heartRate') {
    if (units === 'bpm') {
      if (refs.lthr > 0) return clamp(value / refs.lthr)
      if (refs.maxHr > 0) return clamp(value / refs.maxHr)
      // If no reference, and it looks like BPM, we can't reliably return an IF.
      // Returning null allows classification logic to fall back to type/labels.
      return value > 30 ? null : clamp(value)
    }
    if (units.includes('zone')) {
      const bounds = getZoneBoundsFromRefs('heartRate', target, refs)
      if (bounds) return clamp((bounds.start + bounds.end) / 2)
      return clamp(0.45 + Math.max(1, Math.min(7, value)) * 0.1)
    }
    const isShare = isRelative || units === 'lthr' || isMaxHeartRateUnit(units)
    if (!isShare && value > 2) return null
    return clamp(heartRateShareOfThreshold(value > 3 ? value / 100 : value, units, refs))
  }

  if (kind === 'power') {
    if (units === 'w' || units === 'watts' || (!units && value > 3)) {
      if (refs.ftp > 0) return clamp(value / refs.ftp)
      // No FTP reference: an absolute wattage cannot be converted to an intensity
      // factor. Never invent an FTP — a plausible-but-fabricated IF is worse than
      // `null`, because callers cannot tell it was made up. This mirrors the bpm
      // branch above and lets callers fall back to type/labels instead.
      return value > 3 ? null : clamp(value)
    }
    if (units === 'power_zone' || units.includes('zone') || units.startsWith('z')) {
      const bounds = getZoneBoundsFromRefs('power', target, refs)
      if (bounds) return clamp((bounds.start + bounds.end) / 2)
      return clamp(0.45 + Math.max(1, Math.min(7, value)) * 0.1)
    }
    return clamp(value > 3 ? value / 100 : value)
  }

  if (units.includes('zone')) {
    const bounds = getZoneBoundsFromRefs('pace', target, refs)
    if (bounds) return clamp((bounds.start + bounds.end) / 2)
    return clamp(0.45 + Math.max(1, Math.min(7, value)) * 0.1)
  }
  if (isLegacyPaceSpeed(valueRaw, units))
    return refs.thresholdPace > 0 ? clamp(valueRaw / refs.thresholdPace) : null
  if (isRelativePaceUnit(units)) return clamp(valueRaw > 3 ? valueRaw / 100 : valueRaw)
  const metersPerSecond = paceValueToMps(value)
  if (metersPerSecond !== null && refs.thresholdPace > 0)
    return clamp(metersPerSecond / refs.thresholdPace)
  // A speed or a time per distance says nothing about the effort without a threshold.
  if (isAbsolutePaceUnit(units)) return null
  return isRelative || value <= 2 ? clamp(value) : null
}

export function selectStepIntensity(
  step: any,
  refs: {
    ftp: number
    lthr: number
    maxHr: number
    thresholdPace: number
    hrZones?: any[]
    powerZones?: any[]
    paceZones?: any[]
  },
  fallbackOrder: StepMetric[],
  workoutType?: string | null
) {
  const orderedMetrics: StepMetric[] = []
  const primaryTarget = normalizePrimaryTarget(step, fallbackOrder)
  if (primaryTarget) orderedMetrics.push(primaryTarget)
  for (const metric of fallbackOrder) {
    if (!orderedMetrics.includes(metric)) orderedMetrics.push(metric)
  }

  for (const metric of orderedMetrics) {
    if (metric === 'rpe') {
      if (typeof step?.rpe === 'number') return Math.max(0.3, Math.min(1.3, step.rpe / 10))
      continue
    }
    const intensity = toIntensityFactorFromTarget(step?.[metric], metric, refs)
    if (intensity !== null) return intensity
  }

  const family = sportFamily(workoutType)
  if (family === 'Walk' || family === 'Hike') return WALKING_INTENSITY
  if (step?.type === 'Rest' || step?.type === 'Cooldown') return 0.4
  if (step?.type === 'Warmup') return 0.5
  return 0.75
}

export { RIDE_SPEED_MPS }

export function estimateStepDurationSeconds(
  step: any,
  context: {
    refs: { ftp: number; lthr: number; maxHr: number; thresholdPace: number }
    fallbackOrder: StepMetric[]
    workoutType?: string | null
  }
): number {
  // The duration of a step planned by distance is an estimate, made for an earlier target perhaps.
  const isByDistance = prescribedStepLength(step, context.workoutType).type === 'distance'
  const fromTarget = isByDistance ? targetDistanceStepSeconds(step, context) : null
  if (fromTarget) return fromTarget

  const explicitDuration = plannedStepDurationSeconds(step ?? {})
  if (explicitDuration > 0) return explicitDuration

  const fromDistance = estimateDistanceStepSeconds(step, context)
  if (fromDistance > 0) return fromDistance

  if (step?.type !== 'Rest') return 60
  return 0
}

/**
 * The unrounded seconds of a short swim, so that the rounding of one repeat is not multiplied.
 * A pace written per 100 m is exact to half a second: a smaller difference stays with the rounded
 * step, so that a workout keeps its length when its exported text is read again.
 */
function exactSwimSeconds(
  step: any,
  rounded: number,
  context: Parameters<typeof estimateStepDurationSeconds>[1]
) {
  if (normalizeWorkoutSport(context.workoutType) !== 'swim') return rounded
  if (prescribedStepLength(step, context.workoutType).type !== 'distance') return rounded
  const distance = Number(step?.distance)
  const thousandfold = targetDistanceStepSeconds({ ...step, distance: distance * 1000 }, context)
  const exact = (thousandfold || 0) / 1000
  return exact && Math.abs(exact - rounded) > distance / 200 ? exact : rounded
}

/** Marks the steps of a send-off, whose rest is what their rounded time leaves of it. */
function markSendoffs(steps: any, inSendoff = false): any {
  if (!Array.isArray(steps)) return steps
  return steps.map((step) => {
    const isTimedBySendoff = inSendoff || Number(step?.sendoffSeconds) > 0
    return step && typeof step === 'object'
      ? {
          ...step,
          ...(isTimedBySendoff && { isTimedBySendoff }),
          ...(step.steps && { steps: markSendoffs(step.steps, isTimedBySendoff) })
        }
      : step
  })
}

/**
 * Notes which length of a step was planned, so that the other one stays an estimate, and brings
 * that estimate up to date with the target.
 */
export function settleStepLength(
  step: any,
  context: Parameters<typeof estimateStepDurationSeconds>[1]
) {
  if (step.steps?.length || !(Number(step.distance) > 0)) {
    delete step.prescribedBy
    return
  }
  step.prescribedBy = prescribedStepLength(step, context.workoutType).type
  if (step.prescribedBy === 'distance') {
    const seconds = targetDistanceStepSeconds(step, context)
    for (const key of ['durationSeconds', 'duration', 'durationSec']) {
      if (seconds && Number(step[key]) > 0) step[key] = seconds
    }
  } else {
    step.distance = estimateStepDistanceMeters(step, context)
  }
}

/** A run, without the walks and hikes that share its pace targets. */
const isRunType = (workoutType?: string | null) =>
  String(workoutType || '')
    .toLowerCase()
    .includes('run')

/** Speed of a run step without a pace, from its effort as a share of the threshold pace. */
function assumedRunSpeedMps(
  step: any,
  refs: { ftp: number; lthr: number; maxHr: number; thresholdPace: number }
): number | null {
  if (!(refs.thresholdPace > 0)) return null
  const share =
    toIntensityFactorFromTarget(step?.heartRate, 'heartRate', refs) ??
    toIntensityFactorFromTarget(step?.power, 'power', refs)
  if (share !== null) return Math.max(0.5, Math.min(1.3, share)) * refs.thresholdPace
  return step?.type === 'Rest' ? null : defaultRunSpeedFromIntent(step?.intent, refs.thresholdPace)
}

export function estimateStepDistanceMeters(
  step: any,
  context: {
    refs: { ftp: number; lthr: number; maxHr: number; thresholdPace: number }
    fallbackOrder: StepMetric[]
    workoutType?: string | null
    assumeSpeed?: boolean
  }
): number {
  const explicitDistance = Number(step?.distance || 0)
  const isEstimate = prescribedStepLength(step, context.workoutType).type === 'time'
  if (explicitDistance > 0 && !isEstimate) return explicitDistance

  const durationSec = plannedStepDurationSeconds(step ?? {})
  if (durationSec <= 0) return explicitDistance

  const sport = normalizeWorkoutSport(context.workoutType)
  if (sport === 'swim') {
    const speed = swimTargetSpeedMps(step, context.refs, context.fallbackOrder)
    return speed ? durationSec * speed : explicitDistance
  }
  if (sport !== 'run' && sportFamily(context.workoutType) !== 'Rowing') return explicitDistance

  const speedMps =
    inferStepSpeedMps(step, context.refs, context.fallbackOrder) ||
    (context.assumeSpeed && !explicitDistance && isRunType(context.workoutType)
      ? assumedRunSpeedMps(step, context.refs)
      : null)
  if (!(speedMps && speedMps > 0)) return explicitDistance
  return Math.round(durationSec * speedMps)
}

/** The primary target a step names or, as typed text names none, the only one it has. */
function handChosenTarget(step: any): StepMetric | undefined {
  if (step.primaryTarget) return step.primaryTarget as StepMetric
  const present = (['power', 'heartRate', 'pace'] as StepMetric[]).filter((metric) =>
    hasMetricTarget(step, metric)
  )
  return present.length === 1 ? present[0] : undefined
}

/** A pace given as a speed or as a time per distance, not relative to the threshold or a zone. */
function isAbsolutePace(pace: any) {
  if (pace?.kind) return pace.kind === 'absolute'
  return isAbsolutePaceUnit(pace?.units)
}

/** The metric of a step that was given by name. A primary target that lost its value names none. */
function namedTarget(step: any, targetPolicy: TargetPolicy, isRun: boolean) {
  const primary = step.primaryTarget as StepMetric | undefined
  // A pace can be written as a split or a share of the CSS only.
  const hasTarget = (metric: StepMetric) =>
    Boolean(step[metric]) || (metric === 'pace' && Boolean(step.targetSplit || step.cssPercent))
  const present = (['power', 'heartRate', 'pace'] as StepMetric[]).filter(hasTarget)
  if (primary && hasTarget(primary)) return primary
  if (present.length === 0) return typeof step.rpe === 'number' ? 'rpe' : primary
  // Runs can keep only one of them, so it has to be one that has a value.
  if (present.length === 1 || primary || isRun) {
    const order = [targetPolicy.primaryMetric, ...targetPolicy.fallbackOrder] as StepMetric[]
    return order.find((metric) => present.includes(metric)) ?? present[0]
  }
  return undefined
}

/** The format that leaves the targets of a step in the units they were given in. */
function ownTargetFormat(
  step: any,
  policy: TargetFormatPolicy,
  requested: NormalizeContext['requestedFormats']
): TargetFormatPolicy {
  // Null for a zone, which every format reads, and for a format that was asked for.
  const ownUnits = (metric: 'heartRate' | 'power' | 'pace') => {
    const units = String(step[metric]?.units || '')
      .trim()
      .toLowerCase()
    return !step[metric] || requested?.[metric]?.mode || units.includes('zone') ? null : units
  }
  const format = { ...policy }
  const heartRate = ownUnits('heartRate')
  if (heartRate !== null) {
    const mode =
      heartRate === 'bpm' ? 'bpm' : isMaxHeartRateUnit(heartRate) ? 'percentMaxHr' : 'percentLthr'
    format.heartRate = { ...policy.heartRate, mode }
  }
  const power = ownUnits('power')
  if (power !== null) {
    const mode = power === 'w' || power === 'watts' ? 'watts' : 'percentFtp'
    format.power = { ...policy.power, mode }
  }
  if (ownUnits('pace') !== null) format.pace = { ...policy.pace, mode: 'percentPace' }
  return format
}

function collectPrimaryTargets(
  steps: any[] | undefined,
  fallbackOrder: StepMetric[],
  found = new Set<StepMetric>()
) {
  for (const step of steps || []) {
    const primary = normalizePrimaryTarget(step, fallbackOrder)
    if (primary) found.add(primary)
    collectPrimaryTargets(step?.steps, fallbackOrder, found)
  }
  return found
}

/**
 * Finds how long a distance took in the structure before an edit. Text holds only the distance, so
 * the total of an unchanged set, such as one with a send-off, would change. Asked for each step in
 * order, as several swims of 100 m can each have a time of their own.
 */
function previousDistanceSeconds(previous: unknown, context: NormalizeContext) {
  const known: { distance: number; name: string; seconds: number; isUsed: boolean }[] = []
  const nameOf = (step: any) =>
    String(step.name || '')
      .trim()
      .toLowerCase()
  const collect = (steps: any[]) => {
    for (const step of steps) {
      if (step?.steps?.length) collect(step.steps)
      else if (prescribedStepLength(step, context.workoutType).type === 'distance') {
        known.push({
          distance: Math.round(Number(step.distance)),
          name: nameOf(step),
          seconds: Number(step.durationSeconds || step.duration) || 0,
          isUsed: false
        })
      }
    }
  }
  collect(
    expandWallRests(markImportedLengths(previous as any)?.steps, {
      thresholdPace: context.refs.thresholdPace
    })
  )

  return (step: any): number => {
    const same = known.filter(({ distance }) => distance === Math.round(Number(step.distance)))
    const named = same.filter(({ name }) => name === nameOf(step))
    const match =
      named.find(({ isUsed }) => !isUsed) || named[0] || same.find(({ isUsed }) => !isUsed)
    if (match) match.isUsed = true
    return (match || same[0])?.seconds || 0
  }
}

/** The written splits or CSS percentages before an edit, each with the pace that its step had. */
function collectWrittenPaces(
  steps: any[] | undefined,
  field: 'targetSplit' | 'cssPercent',
  found = new Map<unknown, Set<string>>()
) {
  for (const step of steps || []) {
    if (step?.[field] && hasPaceValue(step.pace)) {
      const paces = found.get(step[field]) || new Set<string>()
      found.set(step[field], paces.add(paceKey(step.pace)))
    }
    collectWrittenPaces(step?.steps, field, found)
  }
  return found
}

const paceKey = (pace: any) => {
  const { value, units, range, rangeMps } = pace || {}
  return JSON.stringify([
    units,
    rangeMps ? [rangeMps.min, rangeMps.max] : range ? [range.start, range.end] : value
  ])
}

export function normalizeStructuredWorkoutForPersistence(
  structuredWorkout: any,
  context: NormalizeContext
) {
  const normalized = markImportedLengths(normalizeStructuredWorkoutRepetition(structuredWorkout))
  const isRun = isRunType(context.workoutType)
  const isSwim = normalizeWorkoutSport(context.workoutType) === 'swim'
  const { manualEdit, targetPolicy } = context
  const isImport = isIntervalsImport(structuredWorkout)
  const previousPrimaryTargets = collectPrimaryTargets(
    (manualEdit?.previous as any)?.steps,
    targetPolicy.fallbackOrder as StepMetric[]
  )
  const keptSeconds = manualEdit ? previousDistanceSeconds(manualEdit.previous, context) : null
  const previousSteps = (manualEdit?.previous as any)?.steps
  const previousSplits = collectWrittenPaces(previousSteps, 'targetSplit')
  const previousCss = collectWrittenPaces(previousSteps, 'cssPercent')
  const isSingleTarget = targetPolicy.strictPrimary || !targetPolicy.allowMixedTargetsPerStep

  const previousTargets = new Set<string>()
  const unresolvedPaces = new Map<string, any>()
  // Text carries the targets but has no separate field for the primary metric or cue flag.
  const mixedSteps = new Map<string, any[]>()
  const mixedKey = (step: any) => {
    const pace = step.pace
    const share = pace?.relativeToThreshold
    const range = pace?.range
    const from = share?.min ?? pace?.zone ?? range?.start ?? pace?.value
    const to = share?.max ?? pace?.zone ?? range?.end ?? pace?.value
    const units = share ? 'Pace' : pace?.zone ? 'pace_zone' : pace?.units
    const meters = isSwim ? 100 : /row/i.test(context.workoutType || '') ? 500 : 1000
    const written = (value: number) => (units === 'm/s' ? Math.round(meters / value) : value)
    return JSON.stringify([
      step.durationSeconds,
      step.distance,
      step.name || '',
      step.rpe,
      paceKey(step.power),
      paceKey(step.heartRate),
      units,
      written(from),
      written(to)
    ])
  }
  for (const { step } of listRepeatedLeafSteps({ steps: previousSteps })) {
    for (const metric of ['power', 'heartRate'] as const) {
      if (step[metric]) previousTargets.add(metric + paceKey(step[metric]))
    }
    if (TARGET_METRICS.filter((metric) => hasMetricTarget(step, metric)).length > 1) {
      const key = mixedKey(step)
      const matches = mixedSteps.get(key) || []
      matches.push(step)
      mixedSteps.set(key, matches)
    }
    if (step.pace) previousTargets.add('pace')
    if (
      step.pace?.metric === 'pace' &&
      !step.pace.rangeMps &&
      ['relative', 'zone'].includes(step.pace.kind)
    ) {
      unresolvedPaces.set(paceKey(step.pace), step.pace)
    }
    if (step.cadence || step.cadenceRange) previousTargets.add('cadence')
  }

  const visitStep = (step: any) => {
    if (!step || typeof step !== 'object') return

    const duration = toPositiveInt(plannedStepDurationSeconds(step))
    if (duration) step.durationSeconds = duration
    delete step.durationSec
    if (step.distanceMeters !== undefined) {
      if (!(Number(step.distance) > 0)) step.distance = Number(step.distanceMeters) || undefined
      delete step.distanceMeters
    }
    // Targets that the athlete named stay; a step without any still gets the default ones.
    const isNamed =
      Boolean(context.keepNamedTargets) &&
      (TARGET_METRICS.some((metric) => hasMetricTarget(step, metric)) ||
        Boolean(step.targetSplit || step.cssPercent))
    const named = context.keepNamedTargets ? namedTarget(step, targetPolicy, isRun) : undefined
    if (named) step.primaryTarget = named

    const typedMetrics = manualEdit
      ? (targetPolicy.fallbackOrder as StepMetric[]).filter((metric) =>
          hasMetricTarget(step, metric)
        )
      : []
    const mixedTargets = !step.primaryTarget && typedMetrics.length > 1
    const previousMixed = mixedTargets ? mixedSteps.get(mixedKey(step))?.shift() : undefined
    if (previousMixed && step.rpeCue && !previousMixed.rpeCue) delete step.rpeCue
    if (previousMixed && typedMetrics.includes(previousMixed.primaryTarget))
      step.primaryTarget = previousMixed.primaryTarget
    const chosenTarget = mixedTargets
      ? (step.primaryTarget ?? typedMetrics[0])
      : manualEdit
        ? handChosenTarget(step)
        : named

    if (manualEdit && step.targetSplit) {
      // Once the athlete changed or removed the pace, the written split is out of date.
      const paces = previousSplits.get(step.targetSplit)
      const isStale = paces
        ? !paces.has(paceKey(step.pace)) && !matchesSplit(step)
        : matchesSplit(step) === false
      if (isStale) delete step.targetSplit
    }
    if (manualEdit && step.cssPercent) {
      const hasPace = hasPaceValue(step.pace)
      const paces = previousCss.get(step.cssPercent)
      if (paces ? !paces.has(paceKey(step.pace)) : hasPace) delete step.cssPercent
    }
    // A save by hand leaves an unchanged step as it is; its readers know the percentage too.
    const cssPace = isSwim && !manualEdit ? cssPaceTarget(step, context.refs.thresholdPace) : null
    const writtenPace = isSwim ? splitPaceTarget(step) || cssPace : null
    if (writtenPace) {
      step.pace = writtenPace
      if (!TARGET_METRICS.some((metric) => metric !== 'pace' && hasMetricTarget(step, metric))) {
        step.primaryTarget = 'pace'
      }
    }

    const primaryTarget = normalizePrimaryTarget(
      step,
      context.targetPolicy.fallbackOrder as StepMetric[]
    )
    if (primaryTarget) step.primaryTarget = primaryTarget

    // What the athlete entered without a target stays without one.
    const isOpen = Boolean(manualEdit) && !TARGET_METRICS.some((metric) => step[metric])
    if (isRun && !isOpen && !mixedTargets) {
      const typedEffort = (manualEdit || context.keepNamedTargets) && step.rpe
      applyRunTargetPolicyToStep(step, context.targetPolicy, {
        keepPrimaryTarget: Boolean(chosenTarget) && chosenTarget === step.primaryTarget
      })
      if (typedEffort) step.rpe = typedEffort
    } else if (
      !isRun &&
      !mixedTargets &&
      // Other sports keep the targets they have, except those left behind by a switch of metric.
      isSingleTarget &&
      chosenTarget &&
      // An effort is typed next to a pace, and does not replace it.
      chosenTarget !== 'rpe' &&
      hasMetricTarget(step, chosenTarget) &&
      !previousPrimaryTargets.has(chosenTarget)
    ) {
      if (chosenTarget !== 'power') delete step.power
      if (chosenTarget !== 'heartRate') delete step.heartRate
      if (chosenTarget !== 'pace') {
        delete step.pace
        delete step.targetSplit
        delete step.cssPercent
      }
    }

    const typedHeartRate =
      manualEdit && step.heartRate?.ramp && step.heartRate.units === 'bpm' ? step.heartRate : null
    const typedPaceRamp = manualEdit && step.pace?.ramp === true
    const keepsPaceFormat =
      manualEdit || (context.keepNamedTargets && !context.requestedFormats?.pace?.mode)
    const typedPace = keepsPaceFormat && isAbsolutePace(step.pace) ? step.pace : null
    const { cadence, cadenceRange } = step
    // Opening an existing target in its own units must not reformat it into a wider zone
    // or freeze a zone as today's watts, heart rate or speed.
    const entered = previousTargets.size && { ...step }
    applyTargetFormatPolicyToStep(
      step,
      isNamed
        ? ownTargetFormat(step, context.targetFormatPolicy, context.requestedFormats)
        : context.targetFormatPolicy,
      context.refs,
      { keepSingleValues: Boolean(manualEdit) || isNamed }
    )
    if (context.keepNamedTargets && !context.requestedFormats?.cadence?.mode) {
      if (cadence) step.cadence = cadence
      if (cadenceRange) step.cadenceRange = cadenceRange
      else delete step.cadenceRange
    }
    if (entered) {
      for (const metric of ['power', 'heartRate', 'pace'] as const) {
        const target = entered[metric]
        const key = metric === 'pace' ? metric : metric + paceKey(target)
        if (target && previousTargets.has(key)) step[metric] = target
      }
      if (previousTargets.has('cadence')) {
        step.cadence = entered.cadence
        step.cadenceRange = entered.cadenceRange
      }
    }
    const unresolved = step.pace && unresolvedPaces.get(paceKey(step.pace))
    if (unresolved) step.pace = { ...unresolved, ...step.pace }
    if (typedPace) step.pace = typedPace
    if (typedPaceRamp && step.pace?.range) step.pace.ramp = true
    if (typedHeartRate) step.heartRate = typedHeartRate
    applyStepIntentGuard(
      step,
      {
        ftp: context.refs.ftp,
        lthr: context.refs.lthr,
        maxHr: context.refs.maxHr,
        thresholdPace: context.refs.thresholdPace
      },
      { keepTarget: Boolean(chosenTarget) || isNamed }
    )

    for (const metric of ['power', 'heartRate', 'pace'] as const) {
      const target = step?.[metric]
      if (!target?.range) continue
      if (step?.type === 'Warmup' || step?.type === 'Cooldown') {
        if (metric === 'pace' && !typedPaceRamp && context.targetFormatPolicy.pace.preferRange) {
          target.ramp = false
        } else if (typeof target.ramp !== 'boolean') {
          target.ramp = isRampRange(step, target, isImport)
          if (target.ramp && !step.ramp && metric !== 'pace')
            target.range = inRampDirection(target.range, step.type)
        }
      } else if (step?.type === 'Rest' && target.ramp === undefined) {
        target.ramp = false
      }
    }

    const lengthContext = {
      refs: context.refs,
      fallbackOrder: targetPolicy.fallbackOrder as StepMetric[],
      workoutType: context.workoutType
    }
    const isDistance = !step.steps?.length && Number(step.distance) > 0
    const seconds = isDistance ? keptSeconds?.(step) : 0
    if (seconds && !step.durationSeconds && !targetDistanceStepSeconds(step, lengthContext)) {
      step.durationSeconds = seconds
    }
    settleStepLength(step, lengthContext)

    if (Array.isArray(step.steps)) {
      step.steps.forEach(visitStep)
    }
  }

  if (Array.isArray(normalized?.steps)) {
    normalized.steps.forEach(visitStep)
  }

  return normalized
}

/**
 * The load of a strength session. With a `sessionDurationSec`, that length is rated rather than the
 * estimated time of the sets, which leaves out setting up and anything else around them. A routine
 * without exercises has only that length, and the load that the editor shows for it.
 */
export function computeStrengthExerciseMetrics(
  exercises: any[] | undefined | null,
  sessionDurationSec?: number | null
) {
  let durationSec = 0

  for (const exercise of exercises || []) {
    durationSec += estimateStrengthExerciseDurationSec(exercise)
  }
  if (sessionDurationSec) durationSec = sessionDurationSec

  const tss = strengthSessionTss(durationSec)
  const workIntensity =
    durationSec > 0 && tss > 0 ? Number(Math.sqrt((36 * tss) / durationSec).toFixed(2)) : null

  return { durationSec, tss, workIntensity }
}

export { isStrengthRoutine }

/** Blocks hold every set; the flat exercises next to them only have a summary. */
export function collectStrengthExercises(structuredWorkout: any) {
  if (Array.isArray(structuredWorkout?.blocks) && structuredWorkout.blocks.length > 0) {
    return structuredWorkout.blocks.flatMap((block: any) => {
      const steps: any[] = block?.steps || []
      // What a block states beyond the time of its sets counts like a timed exercise.
      const setsSec = steps.reduce(
        (sum, step) => sum + estimateStrengthExerciseDurationSec(step),
        0
      )
      const extraSec = (toPositiveInt(block?.durationSec) || 0) - setsSec
      return extraSec > 0 ? [...steps, { duration: extraSec }] : steps
    })
  }

  return structuredWorkout?.exercises || []
}

type Thresholds = Pick<MetricRefs, 'ftp' | 'lthr' | 'maxHr' | 'thresholdPace'>

type RatingContext = {
  refs: Thresholds
  fallbackOrder: StepMetric[]
  workoutType?: string | null
}

/** A swim step with the pace that its split or CSS percentage says. */
function withSwimPace(step: any, context: RatingContext) {
  if (normalizeWorkoutSport(context.workoutType) !== 'swim') return step
  const speed = hasSwimSplit(step)
    ? swimTargetSpeedMps(step, context.refs, context.fallbackOrder)
    : null
  const pace = speed
    ? { value: speed, units: 'm/s' }
    : cssPaceTarget(step, context.refs.thresholdPace)
  return pace ? { ...step, pace } : step
}

/**
 * Whether a step has targets, but none that these thresholds can rate. A distance at a share of an
 * unknown threshold pace has an intensity, but no time to rate it by.
 */
function isUnratedStep(step: any, context: RatingContext) {
  const metrics = (['power', 'heartRate', 'pace'] as const).filter((metric) => step?.[metric])
  if (!metrics.length) return false
  if (
    metrics.every(
      (metric) => toIntensityFactorFromTarget(step[metric], metric, context.refs) === null
    )
  ) {
    return true
  }
  return (
    Boolean(step.pace) &&
    prescribedStepLength(step, context.workoutType).type === 'distance' &&
    !plannedStepDurationSeconds(step) &&
    targetDistanceStepSeconds(step, context) === null
  )
}

/** Whether a workout has steps whose targets the thresholds can't rate, so its load is a guess. */
export function hasUnratedSteps(structure: any, context: RatingContext) {
  if (!Array.isArray(structure?.steps)) return false
  const steps = readPlannedSteps(structure.steps, { isImport: isIntervalsImport(structure) })
  return listRepeatedLeafSteps({ steps }).some(({ step }) =>
    isUnratedStep(withSwimPace(step, context), context)
  )
}

export function computeStructuredWorkoutMetrics(
  storedWorkout: any,
  context: {
    refs: { ftp: number; lthr: number; maxHr: number; thresholdPace: number }
    fallbackOrder: StepMetric[]
    workoutType?: string | null
    /** The length of the whole session, which the load of one with only exercises is rated by. */
    sessionDurationSec?: number | null
    /** Gives run steps without a pace a distance estimated from their effort. */
    assumeSpeed?: boolean
    /**
     * As stored by earlier releases: without the targets that steps take from their set, and with
     * an intensity from the rounded load.
     */
    asBefore?: boolean
    sourceRating?: {
      tss: number
      workIntensity: number | null
      refs: Thresholds
    }
  }
) {
  const { sourceRating } = context
  const structuredWorkout = markImportedLengths(storedWorkout)
  const isSwim = normalizeWorkoutSport(context.workoutType) === 'swim'
  let hasEstimatedDistance = false
  // Distance steps without a time or a pace share what the other steps leave of the session.
  let guessedSec = 0
  let guessedTss = 0
  const walk = (
    steps: any[],
    times = 1
  ): {
    duration: number
    unrated: number
    tss: number
    distance: number
    distanceKnown: boolean
  } => {
    let duration = 0
    let unrated = 0
    let tss = 0
    let distance = 0
    let distanceKnown = true

    for (const step of steps || []) {
      const reps = plannedStepReps(step || {})
      let stepDuration: number
      let stepTss: number
      let stepDistance: number

      if (Array.isArray(step?.steps) && step.steps.length > 0) {
        const nested = walk(step.steps, times * reps)
        unrated += nested.unrated * reps
        stepDuration = nested.duration
        stepTss = nested.tss
        stepDistance = nested.distance
        distanceKnown &&= nested.distanceKnown
      } else {
        stepDuration = estimateStepDurationSeconds(step, context)
        stepDistance = estimateStepDistanceMeters(step, context)
        if (stepDistance > 0 && !Number(step?.distance)) hasEstimatedDistance = true
        // A rest without a pace is taken as standing still.
        if (stepDuration > 0 && !stepDistance && step?.type !== 'Rest') distanceKnown = false

        const ratedStep = withSwimPace(step, context)
        let refs = context.refs
        if (sourceRating && isUnratedStep(ratedStep, context)) {
          refs = sourceRating.refs
          stepDuration = estimateStepDurationSeconds(step, { ...context, refs })
          unrated += stepDuration * reps
        }
        if (!step?.isTimedBySendoff) {
          stepDuration = exactSwimSeconds(step, stepDuration, { ...context, refs })
        }
        const intensity = selectStepIntensity(
          ratedStep,
          refs,
          context.fallbackOrder,
          context.workoutType
        )
        stepTss = stepDuration > 0 ? ((stepDuration * intensity * intensity) / 3600) * 100 : 0
        if (
          !isSwim &&
          Number(step?.distance) > 0 &&
          !plannedStepDurationSeconds(step) &&
          targetDistanceStepSeconds(step, context) === null
        ) {
          guessedSec += stepDuration * times * reps
          guessedTss += stepTss * times * reps
        }
      }

      duration += stepDuration * reps
      tss += stepTss * reps
      distance += stepDistance * reps
    }

    return { duration, unrated, tss, distance, distanceKnown }
  }

  const steps = context.asBefore
    ? structuredWorkout?.steps
    : readPlannedSteps(structuredWorkout?.steps, { isImport: isIntervalsImport(structuredWorkout) })
  const totals = walk(
    expandWallRests(markSendoffs(steps), {
      thresholdPace: context.refs.thresholdPace
    })
  )
  const strengthMetrics = computeStrengthExerciseMetrics(
    collectStrengthExercises(structuredWorkout),
    isStrengthRoutine(structuredWorkout) ? context.sessionDurationSec : null
  )
  const durationSec = Math.round(totals.duration + strengthMetrics.durationSec)
  const keep = totals.unrated > durationSec / 2 ? sourceRating : undefined
  const leftSec = (context.sessionDurationSec || 0) - (durationSec - guessedSec)
  const share = guessedSec > 0 && leftSec > 0 ? leftSec / guessedSec : 1
  const stepsTss = totals.tss + guessedTss * (share - 1)
  const exactTss = keep?.tss ?? stepsTss + strengthMetrics.tss
  const tss = keep?.tss ?? Math.round(exactTss)
  // The load of a short session rounds to nothing, or by a tenth and more.
  const ratedTss = context.asBefore ? tss : exactTss
  const seconds = ((keep || share !== 1) && context.sessionDurationSec) || durationSec
  const workIntensity =
    keep?.workIntensity ??
    (seconds > 0 && ratedTss > 0 ? Number(Math.sqrt((36 * ratedTss) / seconds).toFixed(2)) : null)
  // A partial estimate must not replace the session distance supplied by the athlete or provider.
  const isRun = normalizeWorkoutSport(context.workoutType) === 'run'
  const distanceMeters =
    !totals.distanceKnown && (isRun || hasEstimatedDistance) ? 0 : Math.round(totals.distance)
  const partialDistance =
    !totals.distanceKnown && (isSwim || sportFamily(context.workoutType) === 'Rowing')
  return {
    durationSec,
    distanceMeters,
    tss,
    workIntensity,
    ...(partialDistance ? { partialDistance: true } : {})
  }
}

export function computeStructuredWorkoutDurationSec(
  structuredWorkout: any,
  workoutType?: string | null
) {
  return computeStructuredWorkoutMetrics(structuredWorkout, {
    refs: {
      ftp: 0,
      lthr: 0,
      maxHr: 0,
      // Swim steps without a target are timed by the threshold captured with the structure.
      thresholdPace: Number(structuredWorkout?.zoneProfileSnapshot?.pace?.thresholdMps || 0)
    },
    fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
    workoutType
  }).durationSec
}

export function getPendingSyncStatus(syncStatus: string | null | undefined) {
  return syncStatus === 'LOCAL_ONLY' ? 'LOCAL_ONLY' : 'PENDING'
}

export function hasRenderableStructure(structuredWorkout: unknown): boolean {
  if (!structuredWorkout || typeof structuredWorkout !== 'object') return false

  const structure = structuredWorkout as Record<string, unknown>
  if (Array.isArray(structure.steps) && structure.steps.length > 0) return true
  if (Array.isArray(structure.exercises) && structure.exercises.length > 0) return true

  if (Array.isArray(structure.blocks) && structure.blocks.length > 0) {
    return structure.blocks.some((block) => {
      if (!block || typeof block !== 'object') return false
      const steps = (block as Record<string, unknown>).steps
      return Array.isArray(steps) && steps.length > 0
    })
  }

  return false
}
