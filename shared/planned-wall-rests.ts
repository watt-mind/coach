/**
 * A step can carry the rest taken after it (`restSeconds`, or the swim `sendoffSeconds`). No reader
 * or export format knows these fields, so they get the rest as a step of its own.
 * The stored structure is left as it is.
 */
import { estimateDistanceStepSeconds } from './planned-step-distance'
import { plannedStepDurationSeconds, plannedStepReps } from './planned-step-traversal'

type WallRestOptions = { thresholdPace?: number | null }

const hasSteps = (step: any) => Array.isArray(step?.steps) && step.steps.length > 0
const isRestStep = (step: any) =>
  !hasSteps(step) && String(step?.type || '').toLowerCase() === 'rest'

function restAfter(step: any, options: WallRestOptions): number {
  const rest = Math.round(Number(step.restSeconds))
  if (rest > 0) return rest
  const sendoff = Math.round(Number(step.sendoffSeconds))
  if (!(sendoff > 0)) return 0
  const swim =
    plannedStepDurationSeconds(step) ||
    estimateDistanceStepSeconds(step, {
      refs: { thresholdPace: Number(options.thresholdPace) || 0 },
      workoutType: 'swim'
    })
  return swim > 0 ? Math.max(0, sendoff - swim) : 0
}

function withoutRestFields(step: any) {
  const { restSeconds: _rest, sendoffSeconds: _sendoff, ...work } = step
  return work
}

const restStep = (durationSeconds: number) => ({
  type: 'Rest',
  intent: 'recovery',
  durationSeconds
})

/**
 * The steps with every inline rest written out. As with the Rest step of a repeat, the rest is
 * taken after each repetition, the last one too. Running it twice adds nothing.
 */
export function expandWallRests(steps: unknown, options: WallRestOptions = {}): any[] {
  if (!Array.isArray(steps)) return []
  return steps.flatMap((step: any, index: number) => {
    if (!step || typeof step !== 'object') return [step]

    if (hasSteps(step)) {
      const [only, ...others] = step.steps
      // The send-off of a set with a single swim is the one of that swim.
      const isSwimSet =
        Number(step.sendoffSeconds) > 0 &&
        !(Number(step.restSeconds) > 0) &&
        !others.length &&
        !hasSteps(only) &&
        plannedStepReps(only) === 1
      const own = isSwimSet ? [{ sendoffSeconds: step.sendoffSeconds, ...only }] : step.steps
      const children = expandWallRests(own, options)
      const rest = Math.round(Number(step.restSeconds))
      if (rest > 0 && !isRestStep(children[children.length - 1])) children.push(restStep(rest))
      return [{ ...withoutRestFields(step), steps: children }]
    }

    if (isRestStep(step)) {
      const rest = Math.round(Number(step.restSeconds))
      const needsLength = rest > 0 && !plannedStepDurationSeconds(step) && !step.distance
      return [needsLength ? { ...withoutRestFields(step), durationSeconds: rest } : step]
    }

    const rest = restAfter(step, options)
    if (!rest) return [step]

    const work = withoutRestFields(step)
    const reps = plannedStepReps(step)
    if (reps > 1) {
      const { reps: _reps, repeat: _repeat, intervals: _intervals, ...once } = work
      return [{ type: step.type, name: step.name, reps, steps: [once, restStep(rest)] }]
    }
    return isRestStep(steps[index + 1]) ? [work] : [work, restStep(rest)]
  })
}
