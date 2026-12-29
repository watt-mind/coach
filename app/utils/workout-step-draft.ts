import { plannedStepReps } from '#shared/planned-step-traversal'
import { prescribedStepLength, targetDistanceStepSeconds } from '#shared/planned-step-distance'
import { poolLength, wholeLengths, withSumOfLengths } from '#shared/planned-step-scaling'
import type { StepMetric } from '~/utils/step-target-units'

type Step = Record<string, any>

/** The same amounts as the server scales, see STEP_LENGTHS. */
const SCALED_FIELDS = [
  'durationSeconds',
  'duration',
  'distance',
  'restSeconds',
  'sendoffSeconds'
] as const

/** Minutes shown in the duration input; fractions keep short intervals visible. */
export function toDurationMin(seconds: number) {
  return Math.round((seconds / 60) * 100) / 100
}

function scaleField(
  field: (typeof SCALED_FIELDS)[number],
  value: number,
  factor: number,
  pool: number | null
) {
  if (field === 'distance' && factor === 1) return value
  if (field === 'distance' && pool && value > 0) return wholeLengths(value * factor, pool)
  const scaled = Math.round(value * factor)
  return value > 0 ? Math.max(1, scaled) : scaled
}

/**
 * Moves a draft from one duration scale to another. `_base` keeps the unscaled amounts, so that
 * rounding does not add up; an amount edited since the last call replaces its base.
 */
export function rescaleSteps(
  steps: Step[],
  from: number,
  to: number,
  workoutType?: string | null
): Step[] {
  const unscaled = (step: Step): Step => ({
    ...step,
    distance: step._base?.distance ?? step.distance,
    ...(step.steps && { steps: step.steps.map(unscaled) })
  })
  return rescaleInPool(steps, from, to, poolLength(steps.map(unscaled), workoutType))
}

function rescaleInPool(steps: Step[], from: number, to: number, pool: number | null): Step[] {
  return steps.map((step) => {
    const next: Step = { ...step }
    const base: Record<string, number> = {}
    for (const field of SCALED_FIELDS) {
      const value = Number(step[field]) || 0
      const known = step._base?.[field]
      if (known === undefined && value <= 0) continue
      base[field] =
        known !== undefined && scaleField(field, known, from, pool) === value
          ? known
          : field === 'distance' && pool
            ? wholeLengths(value / from, pool)
            : value / from
      next[field] = scaleField(field, base[field]!, to, pool)
    }
    next._base = base
    next._durationMin = toDurationMin(next.durationSeconds || next.duration || 0)
    if (Array.isArray(step.steps)) next.steps = rescaleInPool(step.steps, from, to, pool)
    return pool && to !== 1 ? withSumOfLengths(next) : next
  })
}

/**
 * Brings the time of steps planned by distance up to date with their target, as saving them does.
 * A step without a time, such as one whose input was just emptied, stays without.
 */
export function settleDraftLengths(
  steps: Step[],
  context: { thresholdPace?: number | null; workoutType?: string | null }
): Step[] {
  const refs = { thresholdPace: Number(context.thresholdPace || 0) }
  return steps.map((step) => {
    if (step.steps?.length) return { ...step, steps: settleDraftLengths(step.steps, context) }
    const seconds = Number(step.durationSeconds || step.duration) || 0
    if (!seconds || prescribedStepLength(step, context.workoutType).type !== 'distance') return step
    const settled = targetDistanceStepSeconds(step, { refs, workoutType: context.workoutType })
    if (!settled || settled === seconds) return step
    return {
      ...step,
      durationSeconds: settled,
      ...(step.duration === undefined ? {} : { duration: settled }),
      _durationMin: toDurationMin(settled)
    }
  })
}

/** Gives the stored steps an id, so that a copy drawn in a chart leads back to its step. */
export function ensureStepUids(steps: Step[] | null | undefined) {
  if (!Array.isArray(steps)) return
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue
    step.uid ||= `step-${Math.random().toString(36).substring(7)}`
    ensureStepUids(step.steps)
  }
}

/** The steps as they are saved, without the values only the editor uses. */
export function cleanDraftSteps(steps: Step[]): Step[] {
  return steps.map((step) => {
    const { _base, _durationMin, _intensityStartPct, _intensityEndPct, _isRamp, ...rest } = step
    if (rest.steps) rest.steps = cleanDraftSteps(rest.steps)
    return rest
  })
}

/** What gives a step a length or a target of its own. */
const EFFORT_FIELDS = [
  'durationSeconds',
  'duration',
  'distance',
  'power',
  'heartRate',
  'pace',
  'rpe'
] as const

/**
 * Adds a step inside another. A single step becomes a set of its own effort and the new step, done
 * once unless it already had repeats. The set keeps no length or target.
 */
export function nestDraftStep(parent: Step, child: Step, uid: string): Step {
  if (parent.steps?.length) return { ...parent, steps: [...parent.steps, child] }

  const { reps: _reps, repeat: _repeat, intervals: _intervals, steps: _steps, ...effort } = parent
  const hasEffort = EFFORT_FIELDS.some((field) => effort[field])
  return {
    uid: parent.uid,
    type: parent.type,
    name: parent.name,
    reps: plannedStepReps(parent),
    _durationMin: 0,
    steps: hasEffort ? [{ ...effort, uid }, child] : [child]
  }
}

/**
 * A new step with one flat target, given as a share of the athlete's threshold. Without a threshold
 * pace it has no target yet: an unknown pace could not be exported.
 */
export function createDraftStep(options: {
  uid: string
  name: string
  metric: StepMetric
  durationSeconds: number
  share: number
  thresholdPace?: number | null
}): Step {
  const { uid, name, metric, durationSeconds, share } = options
  const step = {
    uid,
    type: 'Active',
    name,
    durationSeconds,
    duration: durationSeconds,
    _durationMin: toDurationMin(durationSeconds),
    _intensityStartPct: Math.round(share * 100),
    _intensityEndPct: Math.round(share * 100),
    _isRamp: false
  }
  if (metric === 'power') {
    return { ...step, power: { value: share, units: '%' }, primaryTarget: 'power' }
  }
  if (metric === 'hr') {
    return { ...step, heartRate: { value: share, units: 'LTHR' }, primaryTarget: 'heartRate' }
  }
  const thresholdPace = Number(options.thresholdPace || 0)
  if (!(thresholdPace > 0)) return { ...step, _intensityStartPct: 0, _intensityEndPct: 0 }
  const speed = share * thresholdPace
  return {
    ...step,
    pace: {
      metric: 'pace',
      kind: 'relative',
      relativeToThreshold: { min: share, max: share },
      rangeMps: { min: speed, max: speed },
      range: { start: speed, end: speed },
      units: 'm/s'
    },
    primaryTarget: 'pace'
  }
}

/** The upper end of a target, in the unit it is written in. */
export function targetTop(target: any): number {
  const range = target?.range || (target?.end !== undefined ? target : null)
  return Number(range ? range.end : target?.value) || 0
}

/** Moves the upper end of a target in place. A range keeps its width. */
export function moveTargetTop(target: any, top: number) {
  const range = target.range || (target.end !== undefined ? target : null)
  if (!range) {
    target.value = top
    return
  }
  const start = Number(range.start) + top - (Number(range.end) || 0)
  range.start = Math.max(0, Math.round(start * 1e4) / 1e4)
  range.end = top

  // A saved pace carries its speed three times, and the server reads `rangeMps`.
  if (!target.rangeMps) return
  const perSpeed = Number(target.relativeToThreshold?.max) / Number(target.rangeMps.max)
  target.rangeMps = { min: range.start, max: range.end }
  if (perSpeed > 0) {
    target.relativeToThreshold = { min: range.start * perSpeed, max: range.end * perSpeed }
  }
  if (target.kind === 'zone') {
    target.kind = 'absolute'
    delete target.zone
  }
}
