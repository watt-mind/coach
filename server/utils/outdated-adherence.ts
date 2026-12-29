import type { PlannedWorkout, Prisma, Workout } from '@prisma/client'
import { prisma } from './db'
import { computeStructuredWorkoutHash } from './planned-workout-structure-sync'
import { getStressScore, WORKOUT_LOAD_SELECT, type WorkoutLoad } from '../../shared/training-load'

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
  normalizedPower: true,
  ...WORKOUT_LOAD_SELECT
} as const satisfies Record<(typeof MEASURED_FIELDS)[number], true>

export type MeasuredWorkout = Partial<Pick<Workout, (typeof MEASURED_FIELDS)[number]>> & WorkoutLoad

/** The summary and the file of one activity differ a little, and each sync can write both. */
export const SOURCE_TOLERANCE = 0.03

/** Loads are rounded, which is more than the tolerance for a small one. */
const LOAD_TOLERANCE = 1

/**
 * Whether the provider corrected the load. An import without one empties it until it is worked out
 * again, so that is no correction. Neither are its heart rate load and TRIMP, which only count
 * without a TSS.
 */
function isLoadDifferent(before: WorkoutLoad, after: WorkoutLoad) {
  const load = after.tss ?? after.trainingLoad
  if (!load || before.tss === undefined) return false
  return Math.abs(load - getStressScore(before)) > Math.max(LOAD_TOLERANCE, load * SOURCE_TOLERANCE)
}

export function isMeasuredDifferently(before: MeasuredWorkout, after: MeasuredWorkout) {
  if (isLoadDifferent(before, after)) return true
  return MEASURED_FIELDS.some((field) => {
    const value = after[field]
    // Many summaries have no power: an emptied value is no correction.
    if (!value || before[field] === undefined) return false
    return Math.abs(value - (before[field] || 0)) > value * SOURCE_TOLERANCE
  })
}

type RatedWorkout = Partial<Pick<Workout, 'rpe' | 'feel' | 'sessionRpe'>>

/**
 * Whether the athlete replaced a rating. An emptied one is no correction, as many summaries have
 * none, and neither is a first one: athletes often rate after the automatic analysis, which does
 * not claim anything about it.
 */
export function isRatedDifferently(before: RatedWorkout, after: RatedWorkout) {
  const isNewRating = (['rpe', 'feel'] as const).some(
    (field) => after[field] != null && before[field] != null && after[field] !== before[field]
  )
  if (isNewRating) return true
  if (!after.sessionRpe || !before.sessionRpe) return false
  const tolerance = Math.max(LOAD_TOLERANCE, after.sessionRpe * SOURCE_TOLERANCE)
  return Math.abs(after.sessionRpe - before.sessionRpe) > tolerance
}

/** To read what `isAnalyzedDifferently` compares. */
export const ANALYZED_SELECT = {
  ...MEASURED_SELECT,
  type: true,
  averageHr: true,
  rpe: true,
  feel: true,
  sessionRpe: true
} as const

type AnalyzedWorkout = MeasuredWorkout & RatedWorkout & Partial<Pick<Workout, 'type' | 'averageHr'>>

const isOtherSport = (
  before: Partial<Pick<Workout, 'type'>>,
  after: Partial<Pick<Workout, 'type'>>
) => Boolean(before.type && after.type && before.type !== after.type)

/** Whether an import changed what the analysis describes: the sport, measurements or ratings. */
export function isAnalyzedDifferently(before: AnalyzedWorkout, after: AnalyzedWorkout) {
  if (isOtherSport(before, after)) return true
  if (isMeasuredDifferently(before, after) || isRatedDifferently(before, after)) return true
  const { averageHr } = after
  if (!averageHr || before.averageHr === undefined) return false
  return Math.abs(averageHr - (before.averageHr || 0)) > averageHr * SOURCE_TOLERANCE
}

/**
 * The comparison with the plan no longer fits the activity. An analysis that is still running cannot
 * save its result without the record. Call it after the activity is saved, or with the transaction
 * that saves it, so that a failure between the two cannot leave the comparison.
 */
export async function discardPlanAdherence(workoutId: string, tx?: Prisma.TransactionClient) {
  // In a transaction a failure has to abort it
  if (tx) {
    await tx.planAdherence.deleteMany({ where: { workoutId } })
    return
  }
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
 * transaction holds, as waiting for it could end in a deadlock: pass the returned ids to
 * `discardAdherenceRecords` after the commit.
 */
export async function discardReplannedAdherence(
  tx: Prisma.TransactionClient,
  plannedWorkoutIds: string[]
): Promise<string[]> {
  if (plannedWorkoutIds.length === 0) return []
  await tx.$queryRaw`
    DELETE FROM "PlanAdherence" WHERE "id" IN (
      SELECT "id" FROM "PlanAdherence" WHERE "plannedWorkoutId" = ANY(${plannedWorkoutIds})
      FOR UPDATE SKIP LOCKED
    ) RETURNING "id"`
  const skipped = await tx.planAdherence.findMany({
    where: { plannedWorkoutId: { in: plannedWorkoutIds } },
    select: { id: true }
  })
  return skipped.map(({ id }) => id)
}

/** By their ids, as comparisons with the new version of the plan can have started since. */
export async function discardAdherenceRecords(ids: string[]) {
  if (ids.length === 0) return
  try {
    await prisma.planAdherence.deleteMany({ where: { id: { in: ids } } })
  } catch (error) {
    console.error('[PlanAdherence] Failed to discard outdated comparisons', { ids, error })
  }
}

/**
 * Marks the analyses of the activities linked to planned workouts whose session was changed. Call
 * it after the update is saved: a run that is still working compares the plan when it saves.
 */
export async function markAnalysesOfReplanned(plannedWorkoutIds: string[]) {
  if (plannedWorkoutIds.length === 0) return
  try {
    const linked = await prisma.workout.findMany({
      where: { plannedWorkoutId: { in: plannedWorkoutIds }, aiAnalysis: { not: null } },
      select: { id: true }
    })
    if (linked.length === 0) return
    const { markAnalysesOutdatedByPlan } = await import('./workout-analysis-result')
    await markAnalysesOutdatedByPlan(linked.map(({ id }) => id))
  } catch (error) {
    console.error('[WorkoutAnalysis] Failed to mark analyses of a changed plan outdated', {
      plannedWorkoutIds,
      error
    })
  }
}

/**
 * Discards the comparisons with a planned workout when an update changed what was planned, and
 * marks the analyses of its activities. Like for an activity, a comparison that is still running
 * cannot save its result. Call it after the update is saved, with the fields that were written.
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
  await markAnalysesOfReplanned([plannedWorkoutId])
}

/** The recorded exercises and sets in their order, to see whether an import changed them. */
export async function readRecordedSets(workoutId: string, tx?: Prisma.TransactionClient) {
  const exercises = await (tx ?? prisma).workoutExercise.findMany({
    where: { workoutId },
    orderBy: { order: 'asc' },
    select: {
      exerciseId: true,
      supersetId: true,
      sets: {
        orderBy: { order: 'asc' },
        select: {
          type: true,
          reps: true,
          weight: true,
          weightUnit: true,
          distanceMeters: true,
          durationSec: true,
          rpe: true
        }
      }
    }
  })
  return exercises.map(({ exerciseId, supersetId, sets }) => ({
    exerciseId,
    supersetId,
    // Earlier imports stored a weight of 0 as no weight
    sets: sets.map((set) => ({
      ...set,
      weight: set.weight || null,
      weightUnit: set.weight ? set.weightUnit : null
    }))
  }))
}

export function hasSetAnalysis(
  workout: Partial<Pick<Workout, 'aiAnalysisStatus' | 'aiAnalyzedAt'>>
) {
  return Boolean(
    workout.aiAnalyzedAt ||
    workout.aiAnalysisStatus === 'COMPLETED' ||
    workout.aiAnalysisStatus === 'PROCESSING'
  )
}

/**
 * Like `discardAdherenceIfRemeasured`, for the exercises and sets that `readRecordedSets` read.
 * Both the analysis and the comparison with the plan use them. Returns whether they changed.
 */
export async function discardAdherenceIfSetsChanged(
  before: Awaited<ReturnType<typeof readRecordedSets>> | null,
  workout: Pick<Workout, 'id' | 'plannedWorkoutId'> &
    Partial<Pick<Workout, 'aiAnalysisStatus' | 'aiAnalyzedAt'>>,
  tx?: Prisma.TransactionClient
): Promise<boolean> {
  if (!before) return false
  if (JSON.stringify(before) === JSON.stringify(await readRecordedSets(workout.id, tx)))
    return false
  if (workout.plannedWorkoutId) await discardPlanAdherence(workout.id, tx)
  if (hasSetAnalysis(workout)) {
    const { workoutRepository } = await import('./repositories/workoutRepository')
    await workoutRepository.markAnalysisOutdated(workout.id, undefined, tx)
  }
  return true
}

/**
 * Discards the comparison with the plan when a provider changed what it is based on. Fields that
 * `before` does not have are not compared.
 */
export async function discardAdherenceIfRemeasured(
  before: (MeasuredWorkout & Partial<Pick<Workout, 'type'>>) | null | undefined,
  after: MeasuredWorkout &
    Pick<Workout, 'id' | 'plannedWorkoutId'> &
    Partial<Pick<Workout, 'type'>>,
  tx?: Prisma.TransactionClient
) {
  if (!before || !after.plannedWorkoutId) return
  if (!isOtherSport(before, after) && !isMeasuredDifferently(before, after)) return
  await discardPlanAdherence(after.id, tx)
}
