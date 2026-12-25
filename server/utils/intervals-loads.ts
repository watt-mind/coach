import { isImplausibleLoad } from './power-metrics'

/**
 * Intervals.icu passes on what devices and athletes gave it, such as a load of -2,147,483,648 or a
 * recording of 28 days. One such value spoils its fitness and fatigue for months. So these count as
 * missing, and our own calculation takes their place.
 */

/**
 * Far above what anyone reaches: a real value never comes near it, so that the fitness chart can't
 * jump between their values and ours.
 */
export const MAX_FITNESS = 1000

/** Fitness (CTL) or fatigue (ATL). Null when it is missing or can't be real. */
export function readIntervalsFitness(value: unknown): number | null {
  return typeof value === 'number' && value >= 0 && value <= MAX_FITNESS ? value : null
}

type LoadField = 'tss' | 'icu_training_load' | 'icu_hrss' | 'trimp'

/** One of an activity's loads. Null when it is missing or nobody can reach it in that time. */
export function readIntervalsLoad(
  activity: Record<string, unknown>,
  field: LoadField
): number | null {
  const load = activity[field]
  if (typeof load !== 'number' || !(load >= 0)) return null

  // The longest one: the moving time misses the pauses of a gym session, and can be wrong indoors.
  const durations = [activity.moving_time, activity.elapsed_time, activity.duration]
  const seconds = Math.max(...durations.map((value) => Number(value) || 0))
  return isImplausibleLoad(load, seconds) ? null : load
}

/** Whether an activity came with a load that is not taken over, so that a stored one goes. */
export function hasRefusedLoad(activity: Record<string, unknown>): boolean {
  return (['tss', 'icu_training_load'] as const).some(
    (field) => typeof activity[field] === 'number' && readIntervalsLoad(activity, field) === null
  )
}
