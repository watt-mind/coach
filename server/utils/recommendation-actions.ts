import type { PlannedWorkout } from '@prisma/client'
import { prisma } from './db'
import { getDefaultWorkoutStartTime, resolveNewWorkoutStartTime } from './default-start-time'
import {
  syncPlannedWorkoutToIntervals,
  autoUploadPlannedWorkoutToIntervalsIfEnabled
} from './intervals-sync'
import { isIntervalsEventId } from './intervals'
import {
  buildStructureClearFields,
  buildStructurePublishFields
} from './planned-workout-structure-sync'
import { supersedeActiveStructureGenerationRuns } from './structure-generation-run'
import {
  OPEN_PLANNED_WORKOUT_WHERE,
  TARGET_WORKOUT_CHANGED_MESSAGE,
  validateRecommendationAcceptanceTarget
} from './recommendation-guardrails'
import { enqueuePlannedWorkoutStructureGeneration } from './planned-workout-structure-trigger'
import { recommendationRepository } from './repositories/recommendationRepository'
import { activityRecommendationRepository } from './repositories/activityRecommendationRepository'
import { athleteMetricsService, ThresholdConflictError } from './athleteMetricsService'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'

class WorkoutChangedError extends Error {}
class RecommendationChangedError extends Error {}

/** Saves how publishing an accepted workout went, unless the workout was edited meanwhile. */
async function savePublication(
  workout: PlannedWorkout,
  result: { synced: boolean; error?: string }
) {
  if (!result.synced && !result.error) return
  await prisma.plannedWorkout.updateMany({
    where: {
      id: workout.id,
      userId: workout.userId,
      structureRevision: workout.structureRevision,
      // Edits of these fields do not raise the revision. `updatedAt` also changes when the
      // publication itself saves a new event id.
      date: workout.date,
      startTime: workout.startTime,
      title: workout.title,
      description: workout.description,
      type: workout.type,
      durationSec: workout.durationSec,
      tss: workout.tss
    },
    data: result.synced
      ? {
          ...buildStructurePublishFields(workout.structuredWorkout),
          syncStatus: 'SYNCED',
          lastSyncedAt: new Date(),
          syncError: null
        }
      : { syncError: result.error }
  })
}

export async function acceptActivityRecommendation(userId: string, recommendationId: string) {
  const recommendation = await prisma.activityRecommendation.findUnique({
    where: { id: recommendationId },
    include: {
      plannedWorkout: { include: { completedWorkouts: { where: { isDuplicate: false } } } }
    }
  })

  if (!recommendation || recommendation.userId !== userId) {
    return { error: 'Recommendation not found', code: 'not_found' }
  }

  if (recommendation.userAccepted) {
    return { error: 'Recommendation already accepted' }
  }

  const analysis = recommendation.analysisJson as any
  const modifications = analysis?.suggested_modifications
  const targetSnapshot = analysis?.guardrails?.targetPlannedWorkout

  if (!modifications) {
    return { error: 'No suggested modifications found' }
  }

  // Recommendations created before the planned-workout relation was persisted
  // can still carry an exact guardrail snapshot. Resolve that owned target and
  // let the existing guardrails decide whether it remains safe to change.
  const targetWorkout =
    recommendation.plannedWorkout ||
    (targetSnapshot?.id
      ? await prisma.plannedWorkout.findFirst({
          where: { id: targetSnapshot.id, userId },
          include: { completedWorkouts: { where: { isDuplicate: false } } }
        })
      : null)

  const newDescription = `${modifications.description || ''}${modifications.zone_adjustments ? `\n\nZone Adjustments: ${modifications.zone_adjustments}` : ''}`
  // Without a new sport the session keeps its own; advice to rest replaces it.
  const type: string | null =
    modifications.new_type === 'Gym'
      ? 'WeightTraining'
      : modifications.new_type ||
        (recommendation.recommendation === 'rest' ? 'Rest' : (targetWorkout?.type ?? null))
  const title =
    modifications.new_title?.trim() ||
    (type === 'Rest' ? 'Rest Day' : targetWorkout?.title || 'Updated Workout')
  // A rest day without numbers must not keep the length and load of the old session.
  const newDurationMin = modifications.new_duration_min ?? (type === 'Rest' ? 0 : undefined)
  const durationSec = newDurationMin === undefined ? undefined : Math.round(newDurationMin * 60)

  const activeWorkoutCountForDate = await prisma.plannedWorkout.count({
    where: {
      userId,
      date: recommendation.date,
      ...OPEN_PLANNED_WORKOUT_WHERE
    }
  })

  const canCreateWorkoutFromUntargetedRecommendation =
    !recommendation.plannedWorkoutId && !targetSnapshot?.id && activeWorkoutCountForDate === 0

  if (!canCreateWorkoutFromUntargetedRecommendation) {
    const validation = validateRecommendationAcceptanceTarget({
      recommendationDate: recommendation.date,
      currentWorkout: targetWorkout,
      targetSnapshot,
      activeWorkoutCountForDate,
      plannedWorkoutCandidateCount: analysis?.guardrails?.plannedWorkoutCandidateCount
    })

    if (!validation.ok) {
      return { error: validation.message, code: 'conflict' }
    }
  }

  if (!targetWorkout && !type) {
    return {
      error: 'This recommendation does not name a sport, so no workout could be created.',
      code: 'conflict'
    }
  }

  const changes = {
    title,
    durationSec,
    tss: type === 'Rest' ? (modifications.new_tss ?? 0) : modifications.new_tss,
    description: newDescription,
    modifiedLocally: true,
    syncError: null
  }
  const startTime = targetWorkout
    ? null
    : resolveNewWorkoutStartTime(null, type, await getDefaultWorkoutStartTime(userId))

  // Only the request that claims the recommendation changes the workout and starts the work after it.
  let updatedWorkout: PlannedWorkout | null
  try {
    updatedWorkout = await prisma.$transaction(async (tx) => {
      const claimed = await tx.activityRecommendation.updateMany({
        where: {
          id: recommendationId,
          userId,
          OR: [{ userAccepted: null }, { userAccepted: false }]
        },
        data: { userAccepted: true, status: 'COMPLETED' }
      })
      if (claimed.count === 0) return null

      let workout: PlannedWorkout
      if (targetWorkout) {
        // Runs before the workout, the lock order of the structure generation: otherwise a deadlock.
        await supersedeActiveStructureGenerationRuns(targetWorkout.id, tx)
        const [updated] = await tx.plannedWorkout.updateManyAndReturn({
          where: { id: targetWorkout.id, userId, updatedAt: targetWorkout.updatedAt },
          data: {
            ...changes,
            type,
            syncStatus: targetWorkout.syncStatus === 'LOCAL_ONLY' ? 'LOCAL_ONLY' : 'PENDING',
            // The old steps belong to the old session, also when no new ones can be generated.
            ...buildStructureClearFields()
          }
        })
        if (!updated) throw new WorkoutChangedError()
        workout = updated
      } else {
        workout = await tx.plannedWorkout.create({
          data: {
            ...changes,
            type,
            userId,
            externalId: `recommendation-${recommendationId}`,
            date: recommendation.date,
            startTime,
            completed: false,
            syncStatus: 'LOCAL_ONLY',
            rawJson: {},
            managedBy: 'COACH_WATTS'
          }
        })
      }

      await tx.activityRecommendation.update({
        where: { id: recommendationId },
        data: { plannedWorkoutId: workout.id }
      })
      return workout
    })
  } catch (error) {
    if (!(error instanceof WorkoutChangedError)) throw error
    return { error: TARGET_WORKOUT_CHANGED_MESSAGE, code: 'conflict' }
  }
  if (!updatedWorkout) return { error: 'Recommendation already accepted' }
  const targetPlannedWorkoutId = updatedWorkout.id
  const acceptedWorkout = updatedWorkout

  const requiresStructure = updatedWorkout.type !== 'Rest'
  const isLocal =
    updatedWorkout.syncStatus === 'LOCAL_ONLY' || !isIntervalsEventId(updatedWorkout.externalId)

  let publication: { synced: boolean; error?: string } | undefined
  if (requiresStructure && isLocal) {
    publication = await autoUploadPlannedWorkoutToIntervalsIfEnabled({
      id: updatedWorkout.id,
      userId,
      externalId: updatedWorkout.externalId,
      date: updatedWorkout.date,
      startTime: updatedWorkout.startTime,
      title: updatedWorkout.title,
      description: updatedWorkout.description,
      type: updatedWorkout.type,
      durationSec: updatedWorkout.durationSec,
      tss: updatedWorkout.tss,
      managedBy: updatedWorkout.managedBy
    })

    updatedWorkout =
      (await prisma.plannedWorkout.findUnique({
        where: { id: updatedWorkout.id }
      })) || updatedWorkout
  }

  // The generation task is responsible for syncing the final structure to Intervals.
  let structureGenerationRunId: string | undefined
  let structureGeneration: 'queued' | 'failed' | undefined

  if (requiresStructure) {
    const queued = await enqueuePlannedWorkoutStructureGeneration({
      userId,
      plannedWorkoutId: targetPlannedWorkoutId,
      source: 'recommendation'
    })
    structureGeneration = queued.status
    if (queued.status === 'queued') {
      structureGenerationRunId = queued.generationRunId
    } else {
      console.error(
        'Failed to trigger structure generation after recommendation accept:',
        queued.error
      )
    }
  }
  if (structureGeneration !== 'queued' && !isLocal) {
    // Without pending steps nothing else would bring the change to Intervals.
    publication = await syncPlannedWorkoutToIntervals(
      'UPDATE',
      {
        id: updatedWorkout.id,
        externalId: updatedWorkout.externalId,
        date: updatedWorkout.date,
        title: updatedWorkout.title,
        description: updatedWorkout.description,
        type: updatedWorkout.type,
        durationSec: updatedWorkout.durationSec,
        tss: updatedWorkout.tss,
        managedBy: updatedWorkout.managedBy
      },
      userId
    )
  }
  if (structureGeneration !== 'queued' && publication) {
    await savePublication(acceptedWorkout, publication)
  }

  await refreshStoredFuelingPlans(
    userId,
    [recommendation.date, updatedWorkout.date],
    'RecommendationAccept'
  )

  return {
    success: true,
    message:
      structureGeneration === 'failed'
        ? 'Workout updated, but its steps could not be created. Generate them on the workout page.'
        : 'Recommendation accepted and workout updated',
    source: 'activity_recommendation' as const,
    planned_workout_id: targetPlannedWorkoutId,
    generation_run_id: structureGenerationRunId,
    ...(structureGeneration ? { structureGeneration } : {})
  }
}

export async function dismissRecommendation(
  userId: string,
  recommendationId: string,
  source: 'activity' | 'profile' = 'profile'
) {
  if (source === 'activity') {
    const rec = await activityRecommendationRepository.findById(recommendationId, userId)
    if (!rec) return { error: 'Recommendation not found' }

    await activityRecommendationRepository.update(recommendationId, userId, {
      status: 'DISMISSED',
      userAccepted: false
    })

    return {
      success: true,
      message: 'Activity recommendation dismissed',
      source: 'activity_recommendation' as const
    }
  }

  const rec = await recommendationRepository.findById(recommendationId, userId)
  if (!rec) return { error: 'Recommendation not found' }

  await recommendationRepository.update(recommendationId, userId, {
    status: 'DISMISSED'
  })

  return {
    success: true,
    message: 'Recommendation dismissed',
    source: 'profile_recommendation' as const
  }
}

/**
 * Marks a recommendation as done and applies its detected threshold, both or neither.
 * `displayedGeneratedAt` is the `generatedAt` of the version the athlete saw: every rewrite of a
 * recommendation renews it. Clients that do not send it complete the current version.
 */
export async function completeProfileRecommendation(
  userId: string,
  recommendationId: string,
  displayedGeneratedAt?: string
) {
  try {
    const found = await prisma.$transaction(async (tx) => {
      // The locks keep a detection or a change by the athlete from coming between check and write.
      await tx.$queryRaw`SELECT "id" FROM "Recommendation" WHERE "id" = ${recommendationId} AND "userId" = ${userId} FOR UPDATE`
      const rec = await tx.recommendation.findUnique({ where: { id: recommendationId, userId } })
      if (!rec) return false
      if (
        displayedGeneratedAt !== undefined &&
        new Date(displayedGeneratedAt).getTime() !== rec.generatedAt.getTime()
      ) {
        throw new RecommendationChangedError(
          'This recommendation was updated after you opened it. Check the new version before you complete it.'
        )
      }

      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
      await tx.$queryRaw`SELECT "id" FROM "SportSettings" WHERE "userId" = ${userId} ORDER BY "id" FOR UPDATE`
      await athleteMetricsService.applyThresholdRecommendation(rec, tx)

      if (rec.status !== 'COMPLETED') {
        await tx.recommendation.update({
          where: { id: recommendationId, userId },
          data: { status: 'COMPLETED', completedAt: new Date() }
        })
      }
      return true
    })
    if (!found) return { error: 'Recommendation not found', code: 'not_found' }
  } catch (error) {
    if (
      !(error instanceof ThresholdConflictError) &&
      !(error instanceof RecommendationChangedError)
    ) {
      throw error
    }
    return { error: error.message, code: 'conflict' }
  }

  return {
    success: true,
    message: 'Recommendation completed',
    source: 'profile_recommendation' as const
  }
}
