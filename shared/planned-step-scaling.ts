import { prescribedStepLength, targetDistanceStepSeconds } from './planned-step-distance'
import {
  listRepeatedLeafSteps,
  plannedStepDurationSeconds,
  plannedStepReps
} from './planned-step-traversal'
import { readPlannedSteps } from './planned-step-reading'
import { expandWallRests } from './planned-wall-rests'
import { normalizeWorkoutSport } from './workout-support-matrix'

/**
 * Older steps and the chat spell a length in other ways. `durationSec` goes first, as readers take
 * it first. The given structure stays as it is.
 */
export function withOneSpelling<T>(structure: T): T {
  const rename = (step: any): any => {
    if (!step || typeof step !== 'object') return step
    const next = { ...step }
    if (Number(next.durationSec) > 0) {
      next.durationSeconds = Number(next.durationSec)
      if (next.duration !== undefined) next.duration = next.durationSeconds
    }
    delete next.durationSec
    const older = Number(next.duration_s || next.elapsed_time)
    if (older > 0 && !(Number(next.durationSeconds) > 0 || Number(next.duration) > 0)) {
      next.durationSeconds = older
    }
    delete next.duration_s
    delete next.elapsed_time
    if (Number(next.distanceMeters) > 0 && !(Number(next.distance) > 0)) {
      next.distance = Number(next.distanceMeters)
    }
    delete next.distanceMeters
    if (Array.isArray(next.steps)) next.steps = next.steps.map(rename)
    return next
  }
  const steps = (structure as any)?.steps
  return Array.isArray(steps) ? { ...structure, steps: steps.map(rename) } : structure
}

/** Seconds that the steps take, with the rests that a step carries (`restSeconds`) unless left out. */
export function getStructuredWorkoutStepDurationSec(
  structuredWorkout: unknown,
  { wallRests = true } = {}
): number | null {
  if (!structuredWorkout || typeof structuredWorkout !== 'object') return null

  const readPositiveInt = (value: unknown): number => {
    const numeric = Number(value)
    return Number.isFinite(numeric) && numeric > 0 ? Math.trunc(numeric) : 0
  }

  const walk = (steps: unknown): number => {
    if (!Array.isArray(steps)) return 0

    return steps.reduce((total, step) => {
      if (!step || typeof step !== 'object') return total
      const value = step as Record<string, unknown>
      const reps = plannedStepReps(value)
      const nestedDuration = walk(value.steps)
      const ownDuration = nestedDuration || readPositiveInt(plannedStepDurationSeconds(value))

      return total + ownDuration * reps
    }, 0)
  }

  const { steps } = structuredWorkout as Record<string, unknown>
  const duration = walk(wallRests ? expandWallRests(steps) : steps)
  return duration > 0 ? duration : null
}

/** Whether the duration of a workout follows from its steps, without assumed values. */
export function hasKnownStepDurations(
  structuredWorkout: { steps?: any[]; exercises?: any[]; blocks?: any[] },
  context: Parameters<typeof targetDistanceStepSeconds>[1]
): boolean {
  if (structuredWorkout.exercises?.length || structuredWorkout.blocks?.length) return false
  const isKnown = (step: any): boolean => {
    if (step?.steps?.length) return step.steps.every(isKnown)
    if (step && plannedStepDurationSeconds(step) > 0) return true
    return Boolean(targetDistanceStepSeconds(step, context))
  }
  const steps = expandWallRests(readPlannedSteps(structuredWorkout.steps), {
    thresholdPace: context.refs.thresholdPace
  })
  return steps.length > 0 && steps.every(isKnown)
}

const STEP_LENGTHS = [
  'durationSeconds',
  'duration',
  'distance',
  'restSeconds',
  'sendoffSeconds'
] as const

/**
 * Moves the seconds that rounding each step added or lost, so that the steps add up to the session
 * again. A repeated step counts once for each repetition; a rest smaller than the least repeated
 * step stays.
 */
function settleRounding(steps: any[], durationSec: number) {
  const leaves: { step: any; times: number }[] = []
  const collect = (list: any[], times: number) => {
    for (const step of list) {
      const count = times * plannedStepReps(step)
      if (step.steps?.length) collect(step.steps, count)
      else leaves.push({ step, times: count })
    }
  }
  collect(steps, 1)

  let missing = durationSec - (getStructuredWorkoutStepDurationSec({ steps }) || 0)
  const lengthOf = (step: any) => Number(step.durationSeconds || step.duration)
  const lengthen = ({ step, times }: (typeof leaves)[number], limit: number) => {
    const wanted = Math.trunc(missing / times)
    const seconds = Math.max(1 - lengthOf(step), -limit, Math.min(limit, wanted))
    if (!seconds) return
    for (const key of ['durationSeconds', 'duration']) {
      if (Number(step[key]) > 0) step[key] += seconds
    }
    missing -= seconds * times
  }
  leaves.sort((a, b) => b.times - a.times || lengthOf(b.step) - lengthOf(a.step))
  leaves.forEach((leaf) => lengthen(leaf, 1))
  leaves.reverse().forEach((leaf) => lengthen(leaf, Infinity))
}

/** Whether a session has steps, as opposed to exercises, so that its length is that of the steps. */
export function hasOnlySteps(structuredWorkout: unknown) {
  const structure = structuredWorkout as Record<string, any> | null | undefined
  return Boolean(
    structure?.steps?.length && !structure.exercises?.length && !structure.blocks?.length
  )
}

const YARD = 0.9144

/**
 * The length of the pool that the distances of a swim fit in, in metres; null when they fit none.
 * Where every distance fits in 50 m, so do the new ones, as the pool can be that long.
 */
export function poolLength(steps: any[], workoutType?: string | null): number | null {
  if (normalizeWorkoutSport(workoutType) !== 'swim') return null
  const distances = listRepeatedLeafSteps({ steps })
    .map(({ step }) => Number(step?.distance))
    .filter((distance) => distance > 0)
  const fits = (length: number) =>
    distances.every((meters) => {
      const lengths = Math.round(meters / length)
      return lengths > 0 && Math.abs(meters - lengths * length) < 0.01
    })
  return (distances.length && [50, 25, 25 * YARD].find(fits)) || null
}

/** A distance in whole lengths of the pool, at least one; without a pool in whole metres. */
export const wholeLengths = (meters: number, pool: number | null) =>
  Math.round(Math.max(1, Math.round(meters / (pool || 1))) * (pool || 1) * 100) / 100

/** The distance noted on a set is that of its swims, which were each brought to whole lengths. */
export function withSumOfLengths<T extends Record<string, any>>(step: T): T {
  if (!step.steps?.length || !(Number(step.distance) > 0)) return step
  const sum = listRepeatedLeafSteps(step).reduce(
    (total, { step: swim, reps }) => total + (Number(swim?.distance) || 0) * reps,
    0
  )
  return sum > 0 ? { ...step, distance: Math.round(sum * 100) / 100 } : step
}

/**
 * The steps of a session whose planned duration changed, stretched in proportion as the step editor
 * does it. Null when they stay as they are: they add up to the new duration already, or their
 * duration does not tell the one of the session (exercises, or no duration to compare with).
 */
export function scaleStructureToDuration(
  structuredWorkout: unknown,
  currentDurationSec: number | null | undefined,
  durationSec: number,
  workoutType?: string | null
): Record<string, any> | null {
  if (!hasOnlySteps(structuredWorkout)) return null
  const structure = withOneSpelling(structuredWorkout as Record<string, any>)

  // A distance without a time is missing in the sum, also when its pace tells how long it takes.
  const stepsTotal = listStepSeconds(structure)
    ? getStructuredWorkoutStepDurationSec(structure)
    : null
  if (stepsTotal === durationSec) return null
  const from = stepsTotal || currentDurationSec
  if (!from) return null

  const factor = durationSec / from
  const pool = poolLength(structure.steps, workoutType)
  const scale = (step: any): any => {
    const scaled = { ...step }
    for (const key of STEP_LENGTHS) {
      const value = Number(step[key])
      if (!(value > 0)) continue
      scaled[key] =
        key === 'distance'
          ? wholeLengths(value * factor, pool)
          : Math.max(1, Math.round(value * factor))
    }
    if (Array.isArray(step.steps)) scaled.steps = step.steps.map(scale)
    return pool ? withSumOfLengths(scaled) : scaled
  }
  const steps = structure.steps.map(scale)
  if (stepsTotal) settleRounding(steps, durationSec)
  // An import saves the length of the session next to its steps.
  return moveMessagesWithSteps(structure, {
    ...structure,
    ...(Number(structure.duration) > 0 && { duration: durationSec }),
    steps
  })
}

const EASY_INTENTS = ['easy', 'endurance', 'recovery']

/** The longest easy step between two efforts that is their recovery, not a part of its own. */
const MAX_RECOVERY_SEC = 600

const MINUTES = /(?<![\d.,:–-])(\d+)([\s-]*)(min[a-z]*|perc|мин[а-я]*|分)(?![a-zа-я])/gi

/** The text of a step with its new length, where the text names the old one: "20 min easy". */
function renameLength(text: unknown, from: number, to: number) {
  if (typeof text !== 'string') return text
  return text.replace(MINUTES, (written, minutes, space, unit) =>
    Number(minutes) * 60 === from ? `${Math.round(to / 60)}${space}${unit}` : written
  )
}

/**
 * Generated steps only come close to the length that was asked for. This makes them add up to it
 * with the steady, timed and easy ones: the longest easy step first, then the cool-down and the
 * warm-up, which at most double or halve. Intervals with their recoveries, repeats and distances
 * stay, as do sessions whose length comes from distances. Null when the steps stay as they are.
 */
export function fitStepsToDuration<T extends object>(
  structuredWorkout: T,
  currentSec: number,
  durationSec: number,
  workoutType?: string | null
): T | null {
  const structure = structuredWorkout as Record<string, any>
  let missing = Math.round(durationSec - currentSec)
  if (!(durationSec > 0) || !missing || !hasOnlySteps(structure)) return null
  const isTimed = listRepeatedLeafSteps(structure as { steps: any[] }).every(
    ({ step }) => prescribedStepLength(step, workoutType).type === 'time'
  )
  if (!isTimed || normalizeWorkoutSport(workoutType) === 'swim') return null

  const steps: any[] = [...structure.steps]
  const lengthOf = (step: any) => Number(step.durationSeconds || step.duration)
  const single = steps
    .map((step, index) => ({ step, index }))
    .filter(({ step }) => !step.steps?.length && plannedStepReps(step) === 1)
  const isRamp = (step: any) =>
    Boolean(step.ramp || step.power?.ramp || step.heartRate?.ramp || step.pace?.ramp)
  const isEasy = (step: any) => step.type === 'Active' && EASY_INTENTS.includes(step.intent)
  const isEffort = (step: any) =>
    Boolean(step) && (step.steps?.length > 0 || (step.type === 'Active' && !isEasy(step)))
  const isRecovery = (index: number) =>
    lengthOf(steps[index]) <= MAX_RECOVERY_SEC &&
    isEffort(steps[index - 1]) &&
    isEffort(steps[index + 1])
  const easy = single
    .filter(({ step, index }) => isEasy(step) && !isRamp(step) && !isRecovery(index))
    .sort((a, b) => lengthOf(b.step) - lengthOf(a.step))
  const edges = ['Cooldown', 'Warmup'].flatMap((type) =>
    single.filter(({ step }) => step.type === type)
  )

  for (const { step, index } of [...easy, ...edges]) {
    const length = lengthOf(step)
    // Whole minutes, so that no step is left with odd seconds.
    const shorter = Math.floor(length / 120) * 60
    const longer = step.type === 'Active' ? Infinity : length
    const change = Math.max(-shorter, Math.min(longer, missing))
    if (!change) continue
    const next = { ...step, durationSeconds: length + change }
    for (const key of ['name', 'description']) {
      if (step[key]) next[key] = renameLength(step[key], length, length + change)
    }
    for (const key of ['duration', 'durationSec']) {
      if (Number(step[key]) > 0) next[key] = length + change
    }
    if (Number(step.distance) > 0) {
      next.distance = Math.round((Number(step.distance) * (length + change)) / length)
    }
    steps[index] = next
    missing -= change
  }
  if (missing) return null
  return moveMessagesWithSteps(structuredWorkout, { ...structuredWorkout, steps })
}

/** Seconds of every step in the order in which they are done, or null when one is unknown. */
function listStepSeconds(structure: any): number[] | null {
  const walk = (steps: any[]): number[] =>
    steps.flatMap((step) => {
      const once = step?.steps?.length ? walk(step.steps) : [plannedStepDurationSeconds(step ?? {})]
      return Array.from({ length: plannedStepReps(step) }, () => once).flat()
    })
  const steps = expandWallRests(structure?.steps)
  const seconds = Array.isArray(steps) ? walk(steps) : []
  return seconds.length && seconds.every((value) => value > 0) ? seconds : null
}

/**
 * Keeps each timed message at the same point of its step when steps get longer or shorter. After
 * steps were added or removed it is not known which one a message belongs to, so it stays.
 */
export function moveMessagesWithSteps<T extends object>(previous: unknown, next: T): T {
  const { messages } = next as any
  if (!Array.isArray(messages) || !messages.length) return next
  const before = listStepSeconds(previous)
  const after = listStepSeconds(next)
  if (!before || !after || before.length !== after.length) return next
  if (before.every((seconds, index) => seconds === after[index])) return next

  const move = (timestamp: number) => {
    let start = 0
    let newStart = 0
    for (const [index, seconds] of before.entries()) {
      if (timestamp < start + seconds) {
        return Math.round(newStart + ((timestamp - start) * after[index]!) / seconds)
      }
      start += seconds
      newStart += after[index]!
    }
    return Math.round(newStart + timestamp - start)
  }
  return {
    ...next,
    messages: messages.map((message: any) =>
      Number.isFinite(message?.timestamp)
        ? { ...message, timestamp: move(message.timestamp) }
        : message
    )
  }
}
