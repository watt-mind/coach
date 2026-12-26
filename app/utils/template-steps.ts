import { isMaxHeartRateUnit } from '#shared/heart-rate-units'
import { estimateDistanceStepSeconds } from '#shared/planned-step-distance'
import {
  destinationAllowsExport,
  getSupportLevel,
  normalizeWorkoutSport
} from '#shared/workout-support-matrix'
import {
  getStepMetric,
  getTargetForMetric,
  isWidenedValue,
  type StepMetric
} from '~/utils/step-target-units'

/**
 * Steps of a workout template as the editor shows them: minutes or meters, and whole percents of a
 * threshold. Stored are seconds (`durationSeconds`) and a share of the threshold (`power.value`).
 */

const OLD_TYPES: Record<string, string> = {
  WORK: 'Active',
  REST: 'Rest',
  WARMUP: 'Warmup',
  COOLDOWN: 'Cooldown'
}

const MAX_PERCENT = 300
const DEFAULT_PERCENT = 80

const TARGET_FIELDS = { power: 'power', hr: 'heartRate', pace: 'pace' } as const
const PERCENT_UNITS = { power: '%', hr: 'LTHR', pace: 'Pace' } as const

type Thresholds = { ftp?: number | null; lthr?: number | null; thresholdPace?: number | null }

/** The sport of a template by its type, as the library names it. */
export function sportOfType(type?: string | null): string {
  const sports: Record<string, string> = {
    ride: 'Cycling',
    run: 'Running',
    swim: 'Swimming',
    strength: 'Strength'
  }
  return sports[normalizeWorkoutSport(type)] ?? 'Other'
}

/** The kinds of target that a session of this type can be planned and published with. */
export function templateMetrics(type?: string | null): StepMetric[] {
  const sport = normalizeWorkoutSport(type)
  const order: StepMetric[] = sport === 'ride' ? ['power', 'hr', 'pace'] : ['pace', 'hr', 'power']
  return order.filter((metric) =>
    destinationAllowsExport(getSupportLevel(sport, TARGET_FIELDS[metric], 'intervals'))
  )
}

/** The target of a new step: a pace for a run or a swim, unless there is no threshold for it. */
export function defaultMetric(
  type: string | null | undefined,
  thresholds?: Thresholds | null
): StepMetric | null {
  const [first] = templateMetrics(type)
  if (first !== 'pace' || Number(thresholds?.thresholdPace) > 0) return first ?? null
  return Number(thresholds?.lthr) > 0 ? 'hr' : null
}

/** Whether a step can be planned by its distance. */
export const plansByDistance = (type?: string | null) =>
  ['run', 'swim'].includes(normalizeWorkoutSport(type))

/** A step that is added to a template of this type. */
export function newTemplateStep(name: string, type: string, thresholds?: Thresholds | null) {
  const step: any = { name, type: 'Active' }
  if (normalizeWorkoutSport(type) === 'swim') setStepDistance(step, 400)
  else step.durationSeconds = 600
  setStepMetric(step, defaultMetric(type, thresholds))
  return step
}

/** Fits the steps to another sport: they keep their effort, but not a target it does not have. */
export function convertStepsToType(
  steps: any[] | null | undefined,
  from: string,
  to: string,
  thresholds?: Thresholds | null
) {
  if (normalizeWorkoutSport(from) === normalizeWorkoutSport(to)) return
  for (const step of steps ?? []) {
    if (step.steps?.length) {
      convertStepsToType(step.steps, from, to, thresholds)
      continue
    }
    if (stepMetric(step)) setStepMetric(step, defaultMetric(to, thresholds))
    if (step.distance && !plansByDistance(to)) {
      const refs = { thresholdPace: 0 }
      step.durationSeconds ||= estimateDistanceStepSeconds(step, { refs, workoutType: from })
      delete step.distance
      delete step.prescribedBy
    }
  }
}

/** Earlier versions of the editor saved `duration` in minutes, `intensity` in percent and capitals. */
export function convertOldTemplateSteps(steps: any[] | null | undefined) {
  for (const step of steps ?? []) {
    const type = OLD_TYPES[step.type]
    if (!type) continue
    if (step.durationSeconds == null && step.intensity != null && step.duration != null) {
      setStepMinutes(step, step.duration)
    }
    step.type = type
    if (!step.power && step.intensity != null) step.power = { value: step.intensity / 100 }
  }
}

export function stepMinutes(step: any): number {
  const seconds = step.durationSeconds ?? step.duration ?? 0
  return Math.round((seconds / 60) * 100) / 100
}

export function setStepMinutes(step: any, minutes: number) {
  const seconds = Math.round(Math.max(0, minutes || 0) * 60)
  // A typed time replaces the distance, which would otherwise still set the length.
  if (seconds > 0 && seconds !== step.durationSeconds) {
    delete step.distance
    delete step.prescribedBy
  }
  step.durationSeconds = seconds
  if (step.duration != null) step.duration = step.durationSeconds
}

/** Plans a step by its distance. Its time follows from that and the pace. */
export function setStepDistance(step: any, meters: number) {
  if (!(meters > 0)) return
  step.distance = Math.round(meters)
  step.prescribedBy = 'distance'
  delete step.durationSeconds
  delete step.duration
}

/** The kind of target a step has: the chosen one, else the one that is there. */
export function stepMetric(step: any): StepMetric | null {
  const wanted = step.primaryTarget === 'heartRate' ? 'hr' : step.primaryTarget
  const metric = getStepMetric(step, wanted in TARGET_FIELDS ? wanted : 'power')
  return getTargetForMetric(step, metric) ? metric : null
}

/** Gives a step another kind of target at the same percent, or with null none at all. */
export function setStepMetric(step: any, metric: StepMetric | null) {
  const percent = stepPercents(step)
  for (const field of Object.values(TARGET_FIELDS)) Reflect.deleteProperty(step, field)
  delete step.primaryTarget
  if (!metric) return
  const { start, end } = percent ?? { start: DEFAULT_PERCENT, end: DEFAULT_PERCENT }
  writePercents(step, metric, start, end, PERCENT_UNITS[metric])
}

/** The share of the threshold that a target is written in, or null for watts, bpm and speeds. */
function targetShares(target: any, metric: StepMetric): { start: number; end: number } | null {
  if (!target || typeof target !== 'object' || target.unresolved) return null
  const units = String(target.units || '').toLowerCase()
  if (metric === 'pace' && target.relativeToThreshold && target.kind !== 'zone') {
    // A speed that was entered as one is no share of the threshold.
    if (target.kind === 'absolute') return null
    return { start: target.relativeToThreshold.min, end: target.relativeToThreshold.max }
  }
  const isPercent = {
    power: ['%', '%ftp'].includes(units),
    hr: ['%', 'lthr', '%lthr'].includes(units) || isMaxHeartRateUnit(units),
    pace: ['pace', '%pace', 'percentpace', 'relative'].includes(units)
  }[metric]
  const { start, end } = target.range ?? { start: target.value, end: target.value }
  if (typeof start !== 'number' || typeof end !== 'number') return null
  // Synced steps say `%ftp` but hold either 90 or 0.9, so the size decides, as in the other readers.
  if (end <= 3) return isPercent || (!units && metric !== 'pace') ? { start, end } : null
  return isPercent ? { start: start / 100, end: end / 100 } : null
}

/**
 * The target of a step in percent of the threshold, or null when it is written another way. Both
 * ends are the same for a single value, also for one that was saved as a narrow range.
 */
export function stepPercents(step: any): { start: number; end: number } | null {
  const metric = stepMetric(step)
  const target = metric && getTargetForMetric(step, metric)
  const shares = metric && targetShares(target, metric)
  if (!shares) return null
  const start = Math.round(shares.start * 100)
  const end = Math.round(shares.end * 100)
  if (!isWidenedValue(target, start, end)) return { start, end }
  const middle = Math.round((shares.start + shares.end) * 50)
  return { start: middle, end: middle }
}

/** What the percents of a step refer to. */
export function percentLabel(step: any): string {
  const metric = stepMetric(step)
  if (metric === 'hr') return isMaxHeartRateUnit(step.heartRate?.units) ? '% max HR' : '% LTHR'
  return metric === 'pace' ? '%' : '% FTP'
}

function writePercents(step: any, metric: StepMetric, start: number, end: number, units?: string) {
  const share = (percent: number) => Math.min(MAX_PERCENT, Math.max(0, percent || 0)) / 100
  const ramp = getTargetForMetric(step, metric)?.ramp
  step[TARGET_FIELDS[metric]] = {
    ...(start === end
      ? { value: share(start) }
      : { range: { start: share(start), end: share(end) }, ...(ramp && { ramp }) }),
    ...(units && { units })
  }
  step.primaryTarget = TARGET_FIELDS[metric]
}

/** Changes the percent of a step, or one end of its range. */
export function setStepPercent(
  step: any,
  percent: number,
  edge: 'both' | 'start' | 'end' = 'both'
) {
  const metric = stepMetric(step) ?? 'power'
  const current = stepPercents(step) ?? { start: percent, end: percent }
  const units = metric === 'pace' ? PERCENT_UNITS.pace : getTargetForMetric(step, metric)?.units
  writePercents(
    step,
    metric,
    edge === 'end' ? current.start : percent,
    edge === 'start' ? current.end : percent,
    units
  )
}

export function matchesTemplateDuration(seconds: number | null, range: string) {
  const minutes = (seconds || 0) / 60
  if (range === 'short') return minutes < 30
  if (range === 'medium') return minutes >= 30 && minutes < 60
  return range !== 'long' || minutes >= 60
}
