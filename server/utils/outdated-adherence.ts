import type { PlannedWorkout, Prisma, Workout } from '@prisma/client'
import { prisma } from './db'
import { computeStructuredWorkoutHash } from './planned-workout-structure-sync'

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
export const SOURCE_TOLERANCE = 0.03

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

const PLANNED_FIELDS = [
  'type',
  'durationSec',
  'distanceMeters',
  'tss',
  'workIntensity'
] as const satisfies Array<keyof PlannedWorkout>

type PlannedSession = Partial<
  Pick<PlannedWorkout, 'structuredWorkout' | (typeof PLANNED_FIELDS)[number]>
>

/** The steps and exercises only: messages of the coach change nothing about the session. */
export function plannedStepsHash(structure: any) {
  const { steps = null, exercises = null, blocks = null } = structure || {}
  return computeStructuredWorkoutHash({ steps, exercises, blocks })
}

/** Whether the written fields change what was planned. */
export function isReplanned(before: PlannedSession, written: Record<string, any>) {
  return (
    PLANNED_FIELDS.some(
      (field) => written[field] !== undefined && written[field] !== (before[field] ?? null)
    ) ||
    (written.structuredWorkout !== undefined &&
      plannedStepsHash(written.structuredWorkout) !== plannedStepsHash(before.structuredWorkout))
  )
}

/**
 * Discards comparisons together with the update of their planned workouts, so that an interrupted
 * request leaves none behind. Call it last in the transaction. It skips a comparison that another
 * transaction holds, as waiting for it could end in a deadlock: call `discardAdherenceIfReplanned`
 * after the commit as well.
 */
export async function discardReplannedAdherence(
  tx: Prisma.TransactionClient,
  plannedWorkoutIds: string[]
) {
  if (plannedWorkoutIds.length === 0) return
  await tx.$queryRaw`
    DELETE FROM "PlanAdherence" WHERE "id" IN (
      SELECT "id" FROM "PlanAdherence" WHERE "plannedWorkoutId" = ANY(${plannedWorkoutIds})
      FOR UPDATE SKIP LOCKED
    ) RETURNING "id"`
}

/**
 * Discards the comparisons with a planned workout when an update changed what was planned. Like
 * for an activity, an analysis that is still running cannot save its result. Call it after the
 * update is saved, with the fields that were written.
 */
export async function discardAdherenceIfReplanned(
  before: PlannedSession | null | undefined,
  plannedWorkoutId: string,
  written: Record<string, any>
) {
  if (!before || !isReplanned(before, written)) return
  try {
    await prisma.planAdherence.deleteMany({ where: { plannedWorkoutId } })
  } catch (error) {
    console.error('[PlanAdherence] Failed to discard outdated comparisons', {
      plannedWorkoutId,
      error
    })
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
