import type { Prisma, Workout } from '@prisma/client'
import { prisma } from './db'
import { ANALYSIS_RESULT_STATUSES } from './analysis-run'
import { workoutRepository } from './repositories/workoutRepository'
import {
  ANALYZED_SELECT,
  discardPlanAdherence,
  isAnalyzedDifferently,
  type MeasuredWorkout,
  SOURCE_TOLERANCE
} from './outdated-adherence'
import { noteText, WITHOUT_ANALYSIS_SCORES } from '../../shared/analysis-status'
import { getStressScore } from '../../shared/training-load'
import { isEstimatedTSS } from './workout-edits'

/**
 * Marks the analyses of activities that got another plan or lost theirs. A run that is still working
 * compares the plan by itself when it saves. Call it after the
 * transaction that changed the link. The link is saved by then, so a failure is only logged.
 */
export async function markAnalysesOutdatedByPlan(workoutIds: string[]) {
  for (const id of workoutIds) {
    try {
      await workoutRepository.markAnalysisOutdated(id, ['COMPLETED'])
    } catch (error) {
      console.error('[WorkoutAnalysis] Failed to mark the analysis outdated:', id, error)
    }
  }
}

/**
 * After a workout took over the corrected load of a merged copy: its analysis and its comparison
 * with the plan describe the old one. For the transaction of the merge, as a repeated one would not
 * see the change. Returns whether an analysis was marked.
 */
export async function discardResultsOfOldLoad(
  before: Parameters<typeof getStressScore>[0] & { id: string },
  correctedLoad: Parameters<typeof getStressScore>[0] | null,
  tx: Prisma.TransactionClient
): Promise<boolean> {
  if (!correctedLoad) return false
  if (getStressScore({ ...before, ...correctedLoad }) === getStressScore(before)) return false
  await discardPlanAdherence(before.id, tx)
  return workoutRepository.markAnalysisOutdated(before.id, undefined, tx)
}

/** What the analysis reads of a workout and a merge can copy from another one, without the load. */
const ANALYZED_FIELDS = [
  'averageWatts',
  'maxWatts',
  'normalizedPower',
  'weightedAvgWatts',
  'intensity',
  'averageHr',
  'maxHr',
  'averageCadence',
  'averageSpeed',
  'distanceMeters',
  'elevationGain'
] as const satisfies Array<keyof Workout>

type AnalyzedWorkout = Parameters<typeof getStressScore>[0] &
  Partial<Pick<Workout, (typeof ANALYZED_FIELDS)[number]>> & { id: string }

/**
 * After a merge filled in what a workout did not have: its analysis says that these measurements are
 * missing. `isRecorded` tells that it got a recording or exercises. For the transaction of the merge,
 * like `discardResultsOfOldLoad`.
 */
export async function discardAnalysisOfMissingData(
  before: AnalyzedWorkout,
  after: AnalyzedWorkout,
  isRecorded: boolean,
  tx: Prisma.TransactionClient
): Promise<boolean> {
  const isSame =
    getStressScore(before) === getStressScore(after) &&
    ANALYZED_FIELDS.every((field) => (before[field] || null) === (after[field] || null))
  if (isSame && !isRecorded) return false
  return workoutRepository.markAnalysisOutdated(before.id, undefined, tx)
}

/**
 * The analysis and the comparison with the plan of workouts that got their first recording or
 * exercises say that these are missing. For the transaction that moves the recording.
 */
export async function discardResultsWithoutRecording(
  tx: Prisma.TransactionClient,
  workoutIds: string[]
) {
  if (workoutIds.length === 0) return
  const id = { in: workoutIds }
  // The same as `markAnalysisOutdated`
  await tx.workout.updateMany({
    where: { id, aiAnalysisStatus: { in: ['COMPLETED', 'PROCESSING'] } },
    data: { aiAnalysisStatus: 'OUTDATED', ...WITHOUT_ANALYSIS_SCORES }
  })
  await tx.workout.updateMany({
    where: { id, aiAnalysis: { not: null }, NOT: { aiAnalysisStatus: 'COMPLETED' } },
    data: WITHOUT_ANALYSIS_SCORES
  })
  await tx.planAdherence.deleteMany({ where: { workoutId: id } })
}

/**
 * Saves the answer of the model for a workout as the run read it. If the workout got another plan,
 * a note the model saw, a basic value or a measurement changed since, the answer is kept as OUTDATED:
 * the athlete can read it and decides on a new analysis. A first automatic answer is dropped
 * instead, because the next sync starts a new automatic analysis only for a workout without one.
 * Returns null when a newer run owns the workout.
 */
export async function saveWorkoutAnalysis(
  workout: Pick<Workout, 'id' | 'plannedWorkoutId' | 'notes' | 'type' | 'durationSec'> &
    MeasuredWorkout &
    Partial<Pick<Workout, 'averageHr' | 'tssEstimate' | 'source' | 'rawJson'>>,
  readAt: Date,
  analysis: Prisma.WorkoutUpdateManyMutationInput,
  source: 'AUTOMATIC' | 'MANUAL' = 'MANUAL'
): Promise<'COMPLETED' | 'OUTDATED' | null> {
  const { id, plannedWorkoutId, type, durationSec } = workout
  const where = source === 'AUTOMATIC' ? { isDuplicate: false } : undefined
  const current = await prisma.workout.findUnique({
    where: { id },
    select: { notes: true, ...ANALYZED_SELECT }
  })
  // The streams can arrive during the run and replace a missing or estimated load. That is no
  // correction: dropping the answer for it would pay for a second one.
  const isLoadPreliminary =
    !current?.trainingLoad && (workout.tss == null || isEstimatedTSS(workout))
  const read = isLoadPreliminary ? { ...workout, tss: undefined } : workout
  const isRemeasured = current !== null && isAnalyzedDifferently(read, current)
  const unchanged = {
    ...where,
    type,
    // A sync can write a slightly different time of the same activity
    durationSec: {
      gte: Math.floor(durationSec * (1 - SOURCE_TOLERANCE)),
      lte: Math.ceil(durationSec * (1 + SOURCE_TOLERANCE))
    },
    // A first link or note that is saved while the model works contradicts nothing in its answer
    ...(plannedWorkoutId ? { plannedWorkoutId } : {}),
    ...(noteText(workout.notes) && {
      notes: noteText(current?.notes) === noteText(workout.notes) ? current!.notes : workout.notes
    }),
    // As compared above, so that an import cannot replace them before the answer is saved
    ...(current && {
      distanceMeters: current.distanceMeters,
      averageWatts: current.averageWatts,
      normalizedPower: current.normalizedPower,
      averageHr: current.averageHr,
      tss: current.tss,
      trainingLoad: current.trainingLoad
    })
  }
  const completed = { ...analysis, aiAnalysisStatus: 'COMPLETED', aiAnalyzedAt: new Date() }

  if (
    !isRemeasured &&
    ((await workoutRepository.updateAnalysis(id, ANALYSIS_RESULT_STATUSES, completed, unchanged)) ||
      // An older run that ended during this one marked its own answer as OUTDATED
      (await workoutRepository.updateAnalysis(id, ['OUTDATED'], completed, {
        ...unchanged,
        aiAnalyzedAt: { gt: readAt }
      })))
  ) {
    return 'COMPLETED'
  }

  const statuses = [...ANALYSIS_RESULT_STATUSES, 'OUTDATED']
  if (
    source === 'AUTOMATIC' &&
    (await workoutRepository.updateAnalysis(
      id,
      statuses,
      { aiAnalysisStatus: 'OUTDATED' },
      { ...where, aiAnalysis: null }
    ))
  ) {
    return 'OUTDATED'
  }

  const isKept = await workoutRepository.updateAnalysis(
    id,
    statuses,
    { ...completed, aiAnalysisStatus: 'OUTDATED', ...WITHOUT_ANALYSIS_SCORES },
    where
  )
  return isKept ? 'OUTDATED' : null
}
