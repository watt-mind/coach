import { listExecutablePlannedSteps, plannedStepDurationSeconds } from './planned-step-traversal'
import { sportFamily, type SportFamily } from './sport-family'

export const MULTISPORT = /triathlon|duathlon|aquathlon|aquabike|swim-?run|multi-?sport|\bbrick\b/i
export const UNSPECIFIC_TYPE = /^(other|workout|activity)?$/i

const WHOLE_SESSION = /triathlon|duathlon|aquathlon|aquabike|swim-?run|multi-?sport/i

/** `Aquabike` and `Swimrun` would otherwise read as a ride and a run. */
export const isWholeSession = (type?: string | null) => WHOLE_SESSION.test(type || '')

type PlanName = { type?: string | null; title?: string | null }

/** A planned triathlon, duathlon or brick session. */
export function isMultisportPlan({ type, title }: PlanName) {
  return (
    MULTISPORT.test(type || '') ||
    (UNSPECIFIC_TYPE.test(type || '') && MULTISPORT.test(title || ''))
  )
}

/** The sport of an activity that can be a leg of a multisport session. Lifting weights is none. */
export function legSport(type?: string | null): SportFamily | null {
  if (isWholeSession(type)) return null
  const family = sportFamily(type)
  return family === 'Strength' ? null : family
}

/** Whether an activity is only one leg of its plan, whose totals say nothing about it. */
export function isPlanLeg(plan: PlanName | null | undefined, workoutType?: string | null) {
  return Boolean(plan && isMultisportPlan(plan) && legSport(workoutType))
}

const LEG_NAME = /\b(?:(swim)|(bik|rid(?:e|ing)\b|cycl)|(run))/i
const TRANSITION = /\btransitions?\b|\bT[12]\b/i

/** The steps of each leg, or none when the steps do not say which sport they are of. */
function namedLegs(steps: any[]) {
  const legs: { sport: SportFamily; steps: any[] }[] = []
  let isAfterTransition = false
  for (const step of steps) {
    const name = String(step?.name ?? '')
    if (TRANSITION.test(name)) {
      isAfterTransition = true
      continue
    }
    const match = name.match(LEG_NAME)
    const sport = match && (match[1] ? 'Swim' : match[2] ? 'Ride' : 'Run')
    if (sport && (isAfterTransition || sport !== legs.at(-1)?.sport)) {
      legs.push({ sport, steps: [] })
      isAfterTransition = false
    }
    if (isAfterTransition || legs.length === 0) return []
    legs.at(-1)!.steps.push(step)
  }
  return legs
}

/** Null when one of the steps has no planned time. */
function plannedSeconds(steps: any[]): number | null {
  const times = listExecutablePlannedSteps(steps).map(({ step }) =>
    plannedStepDurationSeconds(step)
  )
  return times.every((time) => time > 0) ? times.reduce((sum, time) => sum + time, 0) : null
}

/**
 * The plan as one leg of it can be compared with: the part that the plan names for the leg, or,
 * where it names none, without any target. `recordings` are all activities of the plan.
 */
export function planOfLeg<T extends Record<string, any>>(
  plan: T,
  workout: { id: string; type?: string | null },
  recordings: { id: string; type?: string | null; date: Date }[]
): { plan: T; isComparable: boolean; note: string } {
  const sport = legSport(workout.type)
  const steps = plan.structuredWorkout?.steps
  const legs = namedLegs(Array.isArray(steps) ? steps : [])
  const parts = legs.length > 1 ? legs.filter((leg) => leg.sport === sport) : []
  // A duathlon has two runs: they are told apart by their order, once both are there.
  const own = recordings
    .filter(({ type }) => legSport(type) === sport)
    .sort((a, b) => a.date.getTime() - b.date.getTime())
  const part =
    parts.length === own.length ? parts[own.findIndex(({ id }) => id === workout.id)] : undefined

  const note = part
    ? 'The activity is one leg of this session. The targets below are those of this leg.'
    : 'The activity is one leg of this session, and the plan names no targets for it. Do not judge it against the whole session.'
  return {
    plan: {
      ...plan,
      ...(part && { type: part.sport }),
      durationSec: part ? plannedSeconds(part.steps) : null,
      distanceMeters: null,
      tss: null,
      workIntensity: null,
      structuredWorkout: part ? { ...plan.structuredWorkout, steps: part.steps } : null
    },
    isComparable: Boolean(part),
    note
  }
}
