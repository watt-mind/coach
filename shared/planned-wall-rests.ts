/**
 * A step can carry the rest taken after it (`restSeconds`, or the swim `sendoffSeconds`). No reader
 * or export format knows these fields, so they get the rest as a step of its own.
 * The stored structure is left as it is.
 */
import { estimateDistanceStepSeconds, targetDistanceStepSeconds } from './planned-step-distance'
import { plannedStepDurationSeconds, plannedStepReps } from './planned-step-traversal'

type WallRestOptions = {
  thresholdPace?: number | null
  /** The swims whose send-off stays as it is, for a reader that knows the field. */
  keepsSendoff?: (step: any) => boolean
}

const hasSteps = (step: any) => Array.isArray(step?.steps) && step.steps.length > 0
const isRestStep = (step: any) =>
  !hasSteps(step) && String(step?.type || '').toLowerCase() === 'rest'
/** A rest with a distance is an easy swim where send-offs count. */
const isPause = (step: any) => isRestStep(step) && !(Number(step.distance) > 0)

const isSendoffOnly = (step: any) =>
  Number(step.sendoffSeconds) > 0 && !(Number(step.restSeconds) > 0) && !isRestStep(step)

/** Share of the send-off taken as swimming when the time assumed for it would be longer. */
const LONGEST_ASSUMED_SHARE = 0.85

/** The rest a step carries, and the time of its swim where the send-off corrects that. */
function restAfter(step: any, options: WallRestOptions): { rest: number; swimSeconds?: number } {
  const rest = Math.round(Number(step.restSeconds))
  if (rest > 0) return { rest }
  const sendoff = Math.round(Number(step.sendoffSeconds))
  if (!(sendoff > 0)) return { rest: 0 }

  const context = {
    refs: { thresholdPace: Number(options.thresholdPace) || 0 },
    workoutType: 'swim'
  }
  const planned = targetDistanceStepSeconds(step, context)
  const known = planned || plannedStepDurationSeconds(step)
  if (known && (planned || !(Number(step.distance) > 0) || known < sendoff)) {
    return { rest: Math.max(0, sendoff - known) }
  }
  // Without a pace the time is an assumption, and the send-off says that the swim is shorter.
  const swimSeconds = Math.min(
    known || estimateDistanceStepSeconds(step, context),
    Math.round(sendoff * LONGEST_ASSUMED_SHARE)
  )
  return swimSeconds > 0 ? { rest: sendoff - swimSeconds, swimSeconds } : { rest: 0 }
}

/**
 * The steps of one repetition, with what is left of its send-off as a rest. Swims of an assumed time
 * are shortened when they would leave none.
 */
function fillSendoff(children: any[], sendoff: number, options: WallRestOptions): any[] {
  const context = {
    refs: { thresholdPace: Number(options.thresholdPace) || 0 },
    workoutType: 'swim'
  }
  const isAssumed = (step: any) =>
    !hasSteps(step) &&
    Number(step.distance) > 0 &&
    plannedStepReps(step) === 1 &&
    !targetDistanceStepSeconds(step, context)
  const secondsOf = (step: any): number => {
    const once = hasSteps(step)
      ? total(step.steps)
      : targetDistanceStepSeconds(step, context) ||
        plannedStepDurationSeconds(step) ||
        estimateDistanceStepSeconds(step, context)
    return once * plannedStepReps(step)
  }
  const total = (steps: any[]): number => steps.reduce((sum, step) => sum + secondsOf(step), 0)

  let steps = children
  if (total(steps) >= sendoff) {
    const assumed = total(steps.filter(isAssumed))
    const available =
      Math.round(sendoff * LONGEST_ASSUMED_SHARE) - total(steps.filter((step) => !isAssumed(step)))
    if (!assumed || available < steps.filter(isAssumed).length) return children
    steps = steps.map((step) => {
      if (!isAssumed(step)) return step
      const seconds = Math.max(1, Math.floor((secondsOf(step) * available) / assumed))
      return {
        ...step,
        durationSeconds: seconds,
        ...(step.durationSec === undefined ? {} : { durationSec: seconds }),
        ...(step.duration === undefined ? {} : { duration: seconds })
      }
    })
  }
  const rest = sendoff - total(steps)
  // A step without any length has a time that is not known, so neither is the rest.
  const isKnown = steps.every((step) => secondsOf(step) > 0)
  return isKnown && rest > 0 ? [...steps, restStep(rest)] : children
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
      const rest = Math.round(Number(step.restSeconds))
      const sendoff = Math.round(Number(step.sendoffSeconds))
      // What a set of several swims leaves of its send-off depends on the rests inside it.
      const children = expandWallRests(
        own,
        others.length && sendoff > 0 ? { ...options, keepsSendoff: undefined } : options
      )
      const last = children[children.length - 1]
      const endsInRest = sendoff > 0 ? isPause(last) : isRestStep(last)
      if (rest > 0 && !endsInRest) children.push(restStep(rest))
      const isFilled = others.length > 0 && sendoff > 0 && !(rest > 0) && !endsInRest
      return [
        {
          ...withoutRestFields(step),
          steps: isFilled ? fillSendoff(children, sendoff, options) : children
        }
      ]
    }

    const isSendoffSwim = Number(step.sendoffSeconds) > 0 && Number(step.distance) > 0
    if (isRestStep(step) && !isSendoffSwim) {
      const rest = Math.round(Number(step.restSeconds))
      const needsLength = rest > 0 && !plannedStepDurationSeconds(step) && !step.distance
      return [needsLength ? { ...withoutRestFields(step), durationSeconds: rest } : step]
    }

    if (isSendoffOnly(step) && options.keepsSendoff?.(step)) return [step]
    const { rest, swimSeconds } = restAfter(step, options)
    if (!rest) return [step]

    const work = withoutRestFields(step)
    if (swimSeconds) {
      work.durationSeconds = swimSeconds
      if (work.durationSec !== undefined) work.durationSec = swimSeconds
      if (work.duration !== undefined) work.duration = swimSeconds
    }
    const reps = plannedStepReps(step)
    if (reps > 1) {
      const { reps: _reps, repeat: _repeat, intervals: _intervals, ...once } = work
      return [{ type: step.type, name: step.name, reps, steps: [once, restStep(rest)] }]
    }
    const next = steps[index + 1]
    const restFollows = isSendoffSwim ? isPause(next) : isRestStep(next)
    return restFollows ? [work] : [work, restStep(rest)]
  })
}
