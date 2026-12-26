import {
  applyRunTargetPolicyToStep,
  applyTargetFormatPolicyToStep,
  applyStepIntentGuard
} from '../../trigger/utils/workout-targeting'
import { strengthSessionTss } from '../../shared/strength-load'
import { plannedStepReps } from '../../shared/planned-step-traversal'
import { expandWallRests } from '../../shared/planned-wall-rests'
import {
  RIDE_SPEED_MPS,
  estimateDistanceStepSeconds,
  getTargetMidpoint,
  hasPaceValue,
  inferStepSpeedMps,
  markImportedLengths,
  matchesSplit,
  prescribedStepLength,
  splitPaceTarget,
  targetDistanceStepSeconds
} from '../../shared/planned-step-distance'
import { paceToMps } from '../../shared/pace-units'
import { normalizeWorkoutSport } from '../../shared/workout-support-matrix'
import { heartRateShareOfThreshold, isMaxHeartRateUnit } from '../../shared/heart-rate-units'
import type { TargetPolicy } from './workout-target-policy'
import type { TargetFormatPolicy } from './workout-target-format-policy'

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
}

export const toPositiveInt = (value: unknown): number | undefined => {
  if (value === null || value === undefined) return undefined
  const raw =
    typeof value === 'string'
      ? value.trim().length > 0
        ? Number(value.trim())
        : NaN
      : Number(value)
  if (!Number.isFinite(raw)) return undefined
  const int = Math.trunc(raw)
  return int > 0 ? int : undefined
}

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

function getZoneBoundsFromRefs(
  kind: 'heartRate' | 'power' | 'pace',
  zoneValue: number,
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
  const zoneIndex = Math.max(1, Math.round(zoneValue)) - 1
  if (kind === 'power') {
    const zone = refs.powerZones?.[zoneIndex]
    const min = Number(zone?.min)
    const max = Number(zone?.max)
    if (Number.isFinite(min) && Number.isFinite(max) && refs.ftp > 0) {
      return { start: min / refs.ftp, end: max / refs.ftp }
    }
    return null
  }
  if (kind === 'heartRate') {
    const zone = refs.hrZones?.[zoneIndex]
    const min = Number(zone?.min)
    const max = Number(zone?.max)
    if (Number.isFinite(min) && Number.isFinite(max)) {
      const denom = refs.lthr > 0 ? refs.lthr : refs.maxHr
      if (denom > 0) return { start: min / denom, end: max / denom }
    }
    return null
  }

  const zone = refs.paceZones?.[zoneIndex]
  const min = Number(zone?.min)
  const max = Number(zone?.max)
  if (Number.isFinite(min) && Number.isFinite(max) && refs.thresholdPace > 0) {
    return { start: min / refs.thresholdPace, end: max / refs.thresholdPace }
  }
  return null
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
  const value = isRelative && valueRaw > 2 ? valueRaw / 100 : valueRaw

  const clamp = (n: number) => Math.max(0.3, Math.min(1.8, n))
  const paceValueToMps = (paceValue: number) => {
    if (!Number.isFinite(paceValue) || paceValue <= 0) return null
    if (units.includes('/')) return paceToMps(paceValue, units)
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
      const bounds = getZoneBoundsFromRefs('heartRate', value, refs)
      if (bounds) return clamp((bounds.start + bounds.end) / 2)
      return clamp(0.45 + Math.max(1, Math.min(7, value)) * 0.1)
    }
    const isShare = isRelative || units === 'lthr' || isMaxHeartRateUnit(units)
    if (!isShare && value > 2) return null
    return clamp(heartRateShareOfThreshold(value > 3 ? value / 100 : value, units, refs))
  }

  if (kind === 'power') {
    if (units === 'w' || units === 'watts') {
      if (refs.ftp > 0) return clamp(value / refs.ftp)
      // No FTP reference: an absolute wattage cannot be converted to an intensity
      // factor. Never invent an FTP — a plausible-but-fabricated IF is worse than
      // `null`, because callers cannot tell it was made up. This mirrors the bpm
      // branch above and lets callers fall back to type/labels instead.
      return value > 3 ? null : clamp(value)
    }
    if (units === 'power_zone' || units.includes('zone') || units.startsWith('z')) {
      const bounds = getZoneBoundsFromRefs('power', value, refs)
      if (bounds) return clamp((bounds.start + bounds.end) / 2)
      return clamp(0.45 + Math.max(1, Math.min(7, value)) * 0.1)
    }
    return clamp(value > 3 ? value / 100 : value)
  }

  if (units.includes('zone')) {
    const bounds = getZoneBoundsFromRefs('pace', value, refs)
    if (bounds) return clamp((bounds.start + bounds.end) / 2)
    return clamp(0.45 + Math.max(1, Math.min(7, value)) * 0.1)
  }
  const metersPerSecond = paceValueToMps(value)
  if (metersPerSecond !== null && refs.thresholdPace > 0)
    return clamp(metersPerSecond / refs.thresholdPace)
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
  fallbackOrder: StepMetric[]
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

  const explicitDuration = Number(step?.durationSeconds || step?.duration || 0)
  if (explicitDuration > 0) return explicitDuration

  const fromDistance = estimateDistanceStepSeconds(step, context)
  if (fromDistance > 0) return fromDistance

  if (step?.type !== 'Rest') return 60
  return 0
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

/** Whether the duration of a workout follows from its steps, without assumed values. */
export function hasKnownStepDurations(
  structuredWorkout: { steps?: any[]; exercises?: any[]; blocks?: any[] },
  context: Parameters<typeof estimateStepDurationSeconds>[1]
): boolean {
  if (structuredWorkout.exercises?.length || structuredWorkout.blocks?.length) return false
  const isKnown = (step: any): boolean => {
    if (step?.steps?.length) return step.steps.every(isKnown)
    if (Number(step?.durationSeconds || step?.duration) > 0) return true
    return Boolean(targetDistanceStepSeconds(step, context))
  }
  const steps = expandWallRests(structuredWorkout.steps, {
    thresholdPace: context.refs.thresholdPace
  })
  return steps.length > 0 && steps.every(isKnown)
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

  if (normalizeWorkoutSport(context.workoutType) !== 'run') return explicitDistance

  const durationSec = Number(step?.durationSeconds || step?.duration || 0)
  if (durationSec <= 0) return explicitDistance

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
  return /^m\/s$|\//i.test(String(pace?.units || '').trim())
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

/** The written splits before an edit, each with the pace that its step had. */
function collectSplits(steps: any[] | undefined, found = new Map<string, Set<string>>()) {
  for (const step of steps || []) {
    if (step?.targetSplit && hasPaceValue(step.pace)) {
      const paces = found.get(step.targetSplit) || new Set<string>()
      found.set(step.targetSplit, paces.add(paceKey(step.pace)))
    }
    collectSplits(step?.steps, found)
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
  const previousPrimaryTargets = collectPrimaryTargets(
    (manualEdit?.previous as any)?.steps,
    targetPolicy.fallbackOrder as StepMetric[]
  )
  const keptSeconds = manualEdit ? previousDistanceSeconds(manualEdit.previous, context) : null
  const previousSplits = collectSplits((manualEdit?.previous as any)?.steps)
  const isSingleTarget = targetPolicy.strictPrimary || !targetPolicy.allowMixedTargetsPerStep

  const visitStep = (step: any) => {
    if (!step || typeof step !== 'object') return

    if (step.durationSeconds === undefined && step.duration !== undefined) {
      const duration = toPositiveInt(step.duration)
      if (duration) step.durationSeconds = duration
    }

    const chosenTarget = manualEdit ? handChosenTarget(step) : undefined

    if (manualEdit && step.targetSplit) {
      // Once the athlete changed or removed the pace, the written split is out of date.
      const paces = previousSplits.get(step.targetSplit)
      const isStale = paces
        ? !paces.has(paceKey(step.pace)) && !matchesSplit(step)
        : matchesSplit(step) === false
      if (isStale) delete step.targetSplit
    }
    const splitPace = isSwim ? splitPaceTarget(step) : null
    if (splitPace) {
      step.pace = splitPace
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
    if (isRun && !isOpen) {
      applyRunTargetPolicyToStep(step, context.targetPolicy, {
        keepPrimaryTarget: Boolean(chosenTarget) && chosenTarget === step.primaryTarget
      })
    } else if (
      !isRun &&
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
      }
    }

    const typedPace = manualEdit && isAbsolutePace(step.pace) ? step.pace : null
    applyTargetFormatPolicyToStep(step, context.targetFormatPolicy, context.refs, {
      keepSingleValues: Boolean(manualEdit)
    })
    if (typedPace) step.pace = typedPace
    applyStepIntentGuard(
      step,
      {
        ftp: context.refs.ftp,
        lthr: context.refs.lthr,
        maxHr: context.refs.maxHr,
        thresholdPace: context.refs.thresholdPace
      },
      { keepTarget: Boolean(chosenTarget) }
    )

    for (const metric of ['power', 'heartRate', 'pace'] as const) {
      const target = step?.[metric]
      if (!target?.range) continue
      if (step?.type === 'Warmup' || step?.type === 'Cooldown') {
        if (metric === 'pace' && context.targetFormatPolicy.pace.preferRange) {
          target.ramp = false
        } else {
          target.ramp = true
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
      step.steps.forEach((child: any) => visitStep(child))
    }
  }

  if (Array.isArray(normalized?.steps)) {
    normalized.steps.forEach((step: any) => visitStep(step))
  }

  return normalized
}

export function estimateStrengthExerciseDurationSec(exercise: any) {
  const parseMmSsToSeconds = (text: string): number | null => {
    const parts = text
      .trim()
      .split(':')
      .map((p) => p.trim())
      .filter(Boolean)
    if (parts.length < 2 || parts.length > 3) return null
    const nums = parts.map((p) => Number(p))
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null
    if (parts.length === 2) {
      const mm = nums[0] ?? 0
      const ss = nums[1] ?? 0
      return Math.round(mm * 60 + ss)
    }
    const hh = nums[0] ?? 0
    const mm = nums[1] ?? 0
    const ss = nums[2] ?? 0
    return Math.round(hh * 3600 + mm * 60 + ss)
  }

  const parseRestSeconds = (raw: any, fallbackSeconds: number) => {
    const restText = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(',', '.')
    if (!restText) return fallbackSeconds
    const mmss = parseMmSsToSeconds(restText)
    if (mmss !== null) return mmss
    if (restText.includes('m') && !restText.includes('ms')) {
      return (parseFloat(restText) || 0) * 60
    }
    return parseFloat(restText) || fallbackSeconds
  }

  const distanceToMeters = (value: any, prescriptionMode: any): number | null => {
    const text = typeof value === 'string' ? value : String(value || '')
    const match = text.match(/(\d+(\.\d+)?)/)
    const n = match ? Number(match[1]) : NaN
    if (!Number.isFinite(n) || n <= 0) return null
    const mode = String(prescriptionMode || '').trim()
    if (mode === 'distance_meters') return n
    if (mode === 'distance_km') return n * 1000
    if (mode === 'distance_ft') return n * 0.3048
    if (mode === 'distance_yd') return n * 0.9144
    if (mode === 'distance_miles') return n * 1609.34
    return null
  }

  if (Array.isArray(exercise?.setRows) && exercise.setRows.length > 0) {
    let total = 0
    const prescriptionMode = String(exercise?.prescriptionMode || '').trim()
    const isDurationMode = prescriptionMode === 'duration'
    const isDistanceMode = prescriptionMode.startsWith('distance_')

    // Conservative default: a loaded carry / sled / farmer walk tends to be slow.
    // This is only used to avoid treating distance as "reps" (which explodes duration).
    const ASSUMED_DISTANCE_SPEED_MPS = 1.5
    for (const row of exercise.setRows) {
      if (isDurationMode) {
        const duration = toPositiveInt(row?.value)
        if (duration) {
          total += duration
        }
      } else if (isDistanceMode) {
        const meters = distanceToMeters(row?.value, prescriptionMode)
        if (meters) {
          total += meters / ASSUMED_DISTANCE_SPEED_MPS
        }
      } else {
        let reps = 10
        const value = typeof row?.value === 'string' ? row.value : String(row?.value || '')
        const match = value.match(/\d+/)
        if (match) reps = Number(match[0])
        if (
          prescriptionMode === 'reps_per_side' ||
          value.toLowerCase().includes('/side') ||
          value.toLowerCase().includes('per side')
        ) {
          reps *= 2
        }

        const repDurationSec = 5
        total += reps * repDurationSec
      }

      const restDurationSec = parseRestSeconds(
        row?.restOverride || exercise?.defaultRest || '',
        isDurationMode ? 0 : 90
      )
      total += restDurationSec
    }

    return Math.round(total)
  }

  if (
    String(exercise?.prescriptionType || exercise?.prescriptionMode || '').trim() === 'duration'
  ) {
    const sets = toPositiveInt(exercise?.sets) || 1
    const duration = toPositiveInt(exercise?.value) || toPositiveInt(exercise?.duration) || 0
    if (duration > 0) return duration * sets
  }

  const explicitDuration = toPositiveInt(exercise?.duration)
  if (explicitDuration) return explicitDuration

  const sets = toPositiveInt(exercise?.sets) || 1
  let reps = 10
  if (
    typeof exercise?.value === 'number' &&
    Number.isFinite(exercise.value) &&
    exercise.value > 0
  ) {
    reps = Number(exercise.value)
  } else if (typeof exercise?.value === 'string') {
    const match = exercise.value.match(/\d+/)
    if (match) reps = Number(match[0])
  } else if (
    typeof exercise?.reps === 'number' &&
    Number.isFinite(exercise.reps) &&
    exercise.reps > 0
  ) {
    reps = Number(exercise.reps)
  } else if (typeof exercise?.reps === 'string') {
    const match = exercise.reps.match(/\d+/)
    if (match) reps = Number(match[0])
  }

  const perSide =
    (exercise?.prescriptionType || exercise?.prescriptionMode) === 'reps_per_side' ||
    /\/side|per side/i.test(`${exercise?.value ?? ''} ${exercise?.reps ?? ''}`)

  const repDurationSec = 5
  const workDurationSec = sets * reps * (perSide ? 2 : 1) * repDurationSec

  let restDurationSec = 90
  if (typeof exercise?.rest === 'string' && exercise.rest.trim()) {
    restDurationSec = parseRestSeconds(exercise.rest, 90)
  }

  return Math.round(workDurationSec + sets * restDurationSec)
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

/** Whether a structure is one of the strength editor, also when it has no exercises yet. */
export function isStrengthRoutine(structuredWorkout: any): boolean {
  if (structuredWorkout?.steps?.length) return false
  return Array.isArray(structuredWorkout?.exercises) || Array.isArray(structuredWorkout?.blocks)
}

function collectStrengthExercises(structuredWorkout: any) {
  if (Array.isArray(structuredWorkout?.blocks) && structuredWorkout.blocks.length > 0) {
    return structuredWorkout.blocks.flatMap((block: any) => block?.steps || [])
  }

  return structuredWorkout?.exercises || []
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
  }
) {
  const structuredWorkout = markImportedLengths(storedWorkout)
  const walk = (
    steps: any[]
  ): { duration: number; tss: number; distance: number; distanceKnown: boolean } => {
    let duration = 0
    let tss = 0
    let distance = 0
    let distanceKnown = true

    for (const step of steps || []) {
      const reps = plannedStepReps(step || {})
      let stepDuration: number
      let stepTss: number
      let stepDistance: number

      if (Array.isArray(step?.steps) && step.steps.length > 0) {
        const nested = walk(step.steps)
        stepDuration = nested.duration
        stepTss = nested.tss
        stepDistance = nested.distance
        distanceKnown &&= nested.distanceKnown
      } else {
        stepDuration = estimateStepDurationSeconds(step, context)
        stepDistance = estimateStepDistanceMeters(step, context)
        // A rest without a pace is taken as standing still.
        if (stepDuration > 0 && !stepDistance && step?.type !== 'Rest') distanceKnown = false

        const intensity = selectStepIntensity(step, context.refs, context.fallbackOrder)
        stepTss = stepDuration > 0 ? ((stepDuration * intensity * intensity) / 3600) * 100 : 0
      }

      duration += stepDuration * reps
      tss += stepTss * reps
      distance += stepDistance * reps
    }

    return { duration, tss, distance, distanceKnown }
  }

  const totals = walk(
    expandWallRests(structuredWorkout?.steps, { thresholdPace: context.refs.thresholdPace })
  )
  const strengthMetrics = computeStrengthExerciseMetrics(
    collectStrengthExercises(structuredWorkout),
    isStrengthRoutine(structuredWorkout) ? context.sessionDurationSec : null
  )
  const durationSec = Math.round(totals.duration + strengthMetrics.durationSec)
  const tss = Math.round(totals.tss + strengthMetrics.tss)
  const workIntensity =
    durationSec > 0 && tss > 0 ? Number(Math.sqrt((36 * tss) / durationSec).toFixed(2)) : null
  // A run with a step of unknown pace has no known total; a partial sum would read as the whole.
  const isRun = normalizeWorkoutSport(context.workoutType) === 'run'
  const distanceMeters = isRun && !totals.distanceKnown ? 0 : Math.round(totals.distance)
  return { durationSec, distanceMeters, tss, workIntensity }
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
