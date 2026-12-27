import { planSportOf } from '../../../shared/plan-sports'

/** The intensity factor that each level of a generated session is saved with. */
export const INTENSITY_SCORES: Record<string, number> = {
  recovery: 0.5,
  easy: 0.6,
  moderate: 0.75,
  hard: 0.9,
  very_hard: 1
}

/** For prompts: the model tends to give the last session whatever is left of the week's target. */
export const SESSION_LOAD_RULE = `The TSS of an endurance session follows from its duration and intensity: about ${Object.entries(
  INTENSITY_SCORES
)
  .map(([level, score]) => `${Math.round(score * score * 100)} per hour for ${level}`)
  .join(
    ', '
  )}. When little of the weekly target is left, make the session shorter or easier, never state a TSS that does not fit it.`

/** Their load follows other rules than the intensity factor. */
const OTHER_LOAD_SPORTS = ['Gym', 'Yoga', 'Pilates', 'Walk', 'Hike']
/**
 * The level names the hardest part of a session, so its average can be well below it, and an easy
 * session can have a hard part. Further away than this, load and level contradict each other.
 */
const MAX_LOAD_RATIO = 2
/** Per hour. A long ride or a test with one hard part brings no more than an easy one. */
const EASY_TSS = INTENSITY_SCORES.easy! ** 2 * 100

/** The stated load of a generated session, or the one of its duration and level if it can't be true. */
export function agreeingTss<T extends number | undefined>(session: {
  type?: string | null
  durationMinutes?: number
  intensity?: string
  tss: T
}): T | number {
  const { type, durationMinutes, intensity, tss } = session
  const score = INTENSITY_SCORES[intensity ?? '']
  const sport = planSportOf(type)
  if (typeof tss !== 'number' || !score || !durationMinutes) return tss
  if (!sport || OTHER_LOAD_SPORTS.includes(sport)) return tss
  const expected = (durationMinutes / 60) * score * score * 100
  const lowest = Math.min(expected / MAX_LOAD_RATIO, (durationMinutes / 60) * EASY_TSS)
  const isPlausible = tss >= lowest && tss <= expected * MAX_LOAD_RATIO
  return isPlausible ? tss : Math.round(expected)
}
