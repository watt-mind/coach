import { prisma } from './db'
import { getDefaultWorkoutStartTime, resolveNewWorkoutStartTime } from './default-start-time'
import {
  syncPlannedWorkoutToIntervals,
  autoUploadPlannedWorkoutToIntervalsIfEnabled
} from './intervals-sync'
import { isIntervalsEventId } from './intervals'
import { buildStructureClearFields } from './planned-workout-structure-sync'
import { supersedeActiveStructureGenerationRuns } from './structure-generation-run'
import {
  OPEN_PLANNED_WORKOUT_WHERE,
  buildAcceptedWorkoutFields,
  validateRecommendationAcceptanceTarget
} from './recommendation-guardrails'
import { enqueuePlannedWorkoutStructureGeneration } from './planned-workout-structure-trigger'
import { recommendationRepository } from './repositories/recommendationRepository'
import { activityRecommendationRepository } from './repositories/activityRecommendationRepository'
import { athleteMetricsService } from './athleteMetricsService'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'

export async function acceptActivityRecommendation(userId: string, recommendationId: string) {
  const recommendation = await prisma.activityRecommendation.findUnique({
    where: { id: recommendationId },
    include: {
      plannedWorkout: { include: { completedWorkouts: { where: { isDuplicate: false } } } }
    }
  })

  if (!recommendation || recommendation.userId !== userId) {
    return { error: 'Recommendation not found' }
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

  const workoutFields = buildAcceptedWorkoutFields(analysis, targetWorkout)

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

  let targetPlannedWorkoutId = targetWorkout?.id || recommendation.plannedWorkoutId
  const nextSyncStatus = (syncStatus: string | null | undefined) =>
    syncStatus === 'LOCAL_ONLY' ? 'LOCAL_ONLY' : 'PENDING'

  let updatedWorkout

  if (targetPlannedWorkoutId) {
    await supersedeActiveStructureGenerationRuns(targetPlannedWorkoutId)
    updatedWorkout = await prisma.plannedWorkout.update({
      where: { id: targetPlannedWorkoutId },
      data: {
        ...workoutFields,
        modifiedLocally: true,
        syncStatus: nextSyncStatus(targetWorkout?.syncStatus),
        syncError: null,
        // The old steps belong to the old session, also when no new ones can be generated.
        ...buildStructureClearFields()
      }
    })
  } else {
    updatedWorkout = await prisma.plannedWorkout.create({
      data: {
        userId,
        externalId: `recommendation-${recommendationId}`,
        date: recommendation.date,
        startTime: resolveNewWorkoutStartTime(
          null,
          workoutFields.type,
          await getDefaultWorkoutStartTime(userId)
        ),
        ...workoutFields,
        completed: false,
        modifiedLocally: true,
        syncStatus: 'LOCAL_ONLY',
        syncError: null,
        rawJson: {},
        managedBy: 'COACH_WATTS'
      }
    })
    targetPlannedWorkoutId = updatedWorkout.id
  }

  const requiresStructure = updatedWorkout.type !== 'Rest'
  const isLocal =
    updatedWorkout.syncStatus === 'LOCAL_ONLY' || !isIntervalsEventId(updatedWorkout.externalId)

  if (requiresStructure && isLocal) {
    await autoUploadPlannedWorkoutToIntervalsIfEnabled({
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

  let structureGenerationRunId: string | undefined

  if (requiresStructure) {
    const queued = await enqueuePlannedWorkoutStructureGeneration({
      userId,
      plannedWorkoutId: targetPlannedWorkoutId!,
      source: 'recommendation'
    })
    if (queued.status !== 'queued') {
      console.error(
        'Failed to trigger structure generation after recommendation accept:',
        queued.error
      )
    } else if (queued.status === 'queued') {
      structureGenerationRunId = queued.generationRunId
    }
  }
  if (!structureGenerationRunId && !isLocal) {
    // Without pending steps nothing else would bring the change to Intervals.
    await syncPlannedWorkoutToIntervals(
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

  await prisma.activityRecommendation.update({
    where: { id: recommendationId },
    data: {
      userAccepted: true,
      plannedWorkoutId: targetPlannedWorkoutId,
      status: 'COMPLETED'
    }
  })

  await refreshStoredFuelingPlans(
    userId,
    [recommendation.date, updatedWorkout.date],
    'RecommendationAccept'
  )

  return {
    success: true,
    message: 'Recommendation accepted and workout updated',
    source: 'activity_recommendation' as const,
    planned_workout_id: targetPlannedWorkoutId,
    generation_run_id: structureGenerationRunId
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

export async function completeProfileRecommendation(userId: string, recommendationId: string) {
  const rec = await recommendationRepository.findById(recommendationId, userId)
  if (!rec) return { error: 'Recommendation not found' }

  await athleteMetricsService.applyThresholdRecommendation(rec)
  await recommendationRepository.update(recommendationId, userId, {
    status: 'COMPLETED',
    completedAt: new Date()
  })

  return {
    success: true,
    message: 'Recommendation completed',
    source: 'profile_recommendation' as const
  }
}
