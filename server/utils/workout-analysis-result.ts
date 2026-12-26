import type { Prisma, Workout } from '@prisma/client'
import { ANALYSIS_RESULT_STATUSES } from './analysis-run'
import { workoutRepository } from './repositories/workoutRepository'
import { WITHOUT_ANALYSIS_SCORES } from '../../shared/analysis-status'

/**
 * Marks the analyses of activities that got another plan or lost theirs. Call it after the
 * transaction that changed the link. The link is saved by then, so a failure is only logged.
 */
export async function markAnalysesOutdatedByPlan(workoutIds: string[]) {
  for (const id of workoutIds) {
    try {
      await workoutRepository.markAnalysisOutdated(id)
    } catch (error) {
      console.error('[WorkoutAnalysis] Failed to mark the analysis outdated:', id, error)
    }
  }
}

/**
 * Saves the answer of the model for a workout as the run read it. If the workout got another plan,
 * a note the model saw or a basic value changed since, the answer is kept as OUTDATED: the athlete
 * can read it and decides on a new analysis. Returns null when a newer run owns the workout.
 */
export async function saveWorkoutAnalysis(
  workout: Pick<Workout, 'id' | 'plannedWorkoutId' | 'notes' | 'type' | 'date' | 'durationSec'>,
  readAt: Date,
  analysis: Prisma.WorkoutUpdateManyMutationInput,
  where?: Prisma.WorkoutWhereInput
): Promise<'COMPLETED' | 'OUTDATED' | null> {
  const { id, plannedWorkoutId, type, date, durationSec, notes } = workout
  const unchanged = {
    ...where,
    plannedWorkoutId,
    type,
    date,
    durationSec,
    // A note that is written while the model works was no part of its input
    ...(notes?.trim() ? { notes } : {})
  }
  const completed = { ...analysis, aiAnalysisStatus: 'COMPLETED', aiAnalyzedAt: new Date() }

  if (
    (await workoutRepository.updateAnalysis(id, ANALYSIS_RESULT_STATUSES, completed, unchanged)) ||
    // An older run that ended during this one marked its own answer as OUTDATED
    (await workoutRepository.updateAnalysis(id, ['OUTDATED'], completed, {
      ...unchanged,
      aiAnalyzedAt: { gt: readAt }
    }))
  ) {
    return 'COMPLETED'
  }

  const isKept = await workoutRepository.updateAnalysis(
    id,
    [...ANALYSIS_RESULT_STATUSES, 'OUTDATED'],
    { ...completed, aiAnalysisStatus: 'OUTDATED', ...WITHOUT_ANALYSIS_SCORES },
    where
  )
  return isKept ? 'OUTDATED' : null
}
