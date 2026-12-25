import type { Workout } from '@prisma/client'
import { prisma } from './db'

export const MEASURED_FIELDS = [
  'durationSec',
  'distanceMeters',
  'averageWatts',
  'normalizedPower'
] as const satisfies Array<keyof Workout>

/** To read the values before an update. */
export const MEASURED_SELECT = {
  durationSec: true,
  distanceMeters: true,
  averageWatts: true,
  normalizedPower: true
} as const satisfies Record<(typeof MEASURED_FIELDS)[number], true>

type MeasuredWorkout = Partial<Pick<Workout, (typeof MEASURED_FIELDS)[number]>>

/** The summary and the file of one activity differ a little, and each sync can write both. */
const SOURCE_TOLERANCE = 0.03

function isMeasuredDifferently(before: MeasuredWorkout, after: MeasuredWorkout) {
  return MEASURED_FIELDS.some((field) => {
    const value = after[field]
    // Many summaries have no power: an emptied value is no correction.
    if (!value || before[field] === undefined) return false
    return Math.abs(value - (before[field] || 0)) > value * SOURCE_TOLERANCE
  })
}

/**
 * The comparison with the plan no longer fits the activity. An analysis that is still running cannot
 * save its result without the record. Call it after the activity is saved.
 */
export async function discardPlanAdherence(workoutId: string) {
  try {
    await prisma.planAdherence.deleteMany({ where: { workoutId } })
  } catch (error) {
    console.error('[PlanAdherence] Failed to discard an outdated comparison', { workoutId, error })
  }
}

/**
 * Discards the comparison with the plan when a provider changed what it is based on. Fields that
 * `before` does not have are not compared.
 */
export async function discardAdherenceIfRemeasured(
  before: MeasuredWorkout | null | undefined,
  after: MeasuredWorkout & Pick<Workout, 'id' | 'plannedWorkoutId'>
) {
  if (!before || !after.plannedWorkoutId || !isMeasuredDifferently(before, after)) return
  await discardPlanAdherence(after.id)
}
