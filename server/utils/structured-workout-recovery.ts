import {
  hasValidRepeatBlockRecovery,
  isLeafWorkStep,
  type ThresholdRefs,
  workStepSignature
} from './structured-workout-validation'
import { plannedStepReps } from '../../shared/planned-step-traversal'

/** Never shorten a warmup or cooldown below this to make room for recovery. */
const MIN_EASY_SECONDS = 180
const TARGET_FIELDS = ['power', 'heartRate', 'pace', 'rpe', 'primaryTarget'] as const

const repsOf = (step: any) => plannedStepReps(step || {})
const secondsOf = (step: any) => Number(step?.durationSeconds) || Number(step?.duration) || 0
const hasChildren = (step: any) => Array.isArray(step?.steps) && step.steps.length > 0
const typeOf = (step: any) => String(step?.type || '').toLowerCase()

/** Half the effort, between one and three minutes; as long as the effort below a minute. */
function recoverySeconds(workSeconds: number) {
  if (workSeconds <= 0) return 60
  if (workSeconds <= 60) return Math.max(15, workSeconds)
  return Math.min(180, Math.max(60, Math.round(workSeconds / 2 / 15) * 15))
}

/** The easy targets the workout already uses, taken from its cooldown or else its warmup. */
function easyTargets(steps: any[]) {
  const source =
    steps.find((step) => typeOf(step) === 'cooldown') ??
    steps.find((step) => typeOf(step) === 'warmup')
  const targets: Record<string, any> = {}
  for (const field of TARGET_FIELDS) {
    const target = source?.[field]
    if (target === undefined || target === null) continue
    // A ramp or range becomes its easiest value.
    targets[field] = target.range
      ? { value: Math.min(target.range.start, target.range.end), units: target.range.units }
      : structuredClone(target)
    if (target.range && target.units) targets[field].units = target.units
  }
  return targets
}

function recoveryStep(workSeconds: number, targets: Record<string, any>) {
  return {
    type: 'Rest',
    intent: 'recovery',
    name: 'Recovery',
    durationSeconds: recoverySeconds(workSeconds),
    ...structuredClone(targets)
  }
}

/**
 * Gives repeated efforts the recovery they are missing, in place of failing the generation.
 * Returns the number of seconds added.
 */
function addBetween(
  steps: any[],
  targets: Record<string, any>,
  isSwim: boolean,
  multiplier: number,
  refs?: ThresholdRefs
): number {
  let added = 0

  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]
    if (!step || typeof step !== 'object') continue
    const reps = repsOf(step)

    if (hasChildren(step)) {
      added += addBetween(step.steps, targets, isSwim, multiplier * reps, refs)
      // Its children are repaired by now, so what is still invalid is the block itself.
      if (reps > 1 && !hasValidRepeatBlockRecovery([step], { refs }).valid) {
        const work = step.steps.reduce((sum: number, child: any) => sum + secondsOf(child), 0)
        // Swimmers rest at the wall, not in a step of its own.
        if (isSwim) step.steps[step.steps.length - 1].restSeconds = 20
        else {
          const rest = recoveryStep(work, targets)
          step.steps.push(rest)
          added += rest.durationSeconds * multiplier * reps
        }
      }
    } else if (reps > 1 && !hasValidRepeatBlockRecovery([step], { refs }).valid) {
      if (isSwim) step.restSeconds = 20
      else {
        const { reps: _reps, repeat: _repeat, intervals: _intervals, ...work } = step
        const rest = recoveryStep(secondsOf(work), targets)
        steps[index] = { type: work.type, name: work.name, reps, steps: [work, rest] }
        added += rest.durationSeconds * multiplier * reps
      }
    }

    // The same effort written out twice in a row.
    const next = steps[index + 1]
    const current = steps[index]
    if (
      isLeafWorkStep(current) &&
      isLeafWorkStep(next) &&
      !workStepSignature(current).startsWith('0|0|') &&
      workStepSignature(current) === workStepSignature(next) &&
      !hasValidRepeatBlockRecovery([current, next], { refs }).valid
    ) {
      if (isSwim) current.restSeconds = 20
      else {
        const rest = recoveryStep(secondsOf(current), targets)
        steps.splice(index + 1, 0, rest)
        added += rest.durationSeconds * multiplier
        index++
      }
    }
  }

  return added
}

const totalSeconds = (steps: any[]): number =>
  steps.reduce(
    (sum, step) =>
      sum + (hasChildren(step) ? totalSeconds(step.steps) : secondsOf(step)) * repsOf(step),
    0
  )

/**
 * Inserts missing recovery and then shortens the cooldown and warmup by what that added beyond
 * the planned duration. Changes nothing when no recovery is missing.
 */
export function repairMissingRecovery(
  steps: unknown,
  options: { plannedDurationSec: number; workoutType?: string | null; refs?: ThresholdRefs }
) {
  if (!Array.isArray(steps)) return 0
  const isSwim = String(options.workoutType || '')
    .toLowerCase()
    .includes('swim')
  const added = addBetween(steps, easyTargets(steps), isSwim, 1, options.refs)

  let excess =
    options.plannedDurationSec > 0
      ? Math.min(added, totalSeconds(steps) - options.plannedDurationSec)
      : 0
  for (const type of ['cooldown', 'warmup']) {
    for (const step of steps) {
      if (excess <= 0 || typeOf(step) !== type || hasChildren(step) || repsOf(step) > 1) continue
      const cut = Math.min(excess, secondsOf(step) - MIN_EASY_SECONDS)
      if (cut <= 0) continue
      step.durationSeconds = secondsOf(step) - cut
      if (step.duration !== undefined) step.duration = step.durationSeconds
      excess -= cut
    }
  }

  return added
}
