import type { PlannedWorkout } from '@prisma/client'

import { refuseWrite } from './ai-tools/write-refusal'
import { athleteMetricsService, ThresholdConflictError } from './athleteMetricsService'
import { getUserLocalDate } from './date'
import { prisma } from './db'
import { getDefaultWorkoutStartTime } from './default-start-time'
import { disprovesThreshold, THRESHOLD_METRICS } from './detected-thresholds'
import { scheduleFirstPowerLoads } from './first-power-loads'
import { isIntervalsEventId } from './intervals'
import {
  autoUploadPlannedWorkoutToIntervalsIfEnabled,
  syncPlannedWorkoutToIntervals
} from './intervals-sync'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'
import {
  buildStructureClearFields,
  buildStructurePublishFields,
  publishedVersionWhere
} from './planned-workout-structure-sync'
import { enqueuePlannedWorkoutStructureGeneration } from './planned-workout-structure-trigger'
import {
  buildAcceptedWorkoutFields,
  changesSession,
  hasSuggestedChanges,
  OPEN_PLANNED_WORKOUT_WHERE,
  TARGET_WORKOUT_CHANGED_MESSAGE,
  validateAdviceSchedule
} from './recommendation-guardrails'
import {
  isTodaysAdviceObsolete,
  plannedSession,
  type RecommendationAcceptance
} from './recommendation-inputs'
import { activityRecommendationRepository } from './repositories/activityRecommendationRepository'
import { recommendationRepository } from './repositories/recommendationRepository'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { pickStartTimeForDay } from './start-time-slots'
import { supersedeActiveStructureGenerationRuns } from './structure-generation-run'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'

function refuseRecommendation(result: { error: string; code?: 'not_found' | 'conflict' }) {
  return refuseWrite(result)
}

export const RECOMMENDATION_UPDATED_MESSAGE =
  'This recommendation was updated after you opened it. Check the new version first.'

const ADVICE_OUTDATED_MESSAGE =
  'This advice is out of date. Review the latest recommendation before changing your plan.'
const DAY_CHANGED_MESSAGE =
  'Something important changed since this advice was made, such as a finished activity, an illness or a race. Nothing was changed. Get new advice for today first.'
const DISMISS_ACCEPTED_MESSAGE =
  'You already accepted this advice and your plan was changed, so it can no longer be dismissed. Change the workout in your plan instead.'
const NOTHING_TO_DISMISS_MESSAGE =
  'This advice is not finished, so there is nothing to dismiss. Get new advice for today if you need it.'

class WorkoutChangedError extends Error {}
class RecommendationChangedError extends Error {}

/** Saves how publishing an accepted workout went, unless the workout was edited meanwhile. */
async function savePublication(
  workout: PlannedWorkout,
  result: { synced: boolean; error?: string; publishedAt?: Date }
) {
  if (!result.synced && !result.error) return
  await prisma.plannedWorkout.updateMany({
    where: publishedVersionWhere(workout),
    data: result.synced
      ? {
          ...buildStructurePublishFields(workout.structuredWorkout, result.publishedAt),
          syncStatus: 'SYNCED',
          lastSyncedAt: result.publishedAt ?? new Date(),
          syncError: null
        }
      : { syncError: result.error }
  })
}

export async function acceptActivityRecommendation(userId: string, recommendationId: string) {
  const recommendation = await prisma.activityRecommendation.findUnique({
    where: { id: recommendationId },
    include: {
      user: { select: { timezone: true } },
      plannedWorkout: { include: { completedWorkouts: { where: { isDuplicate: false } } } }
    }
  })

  if (!recommendation || recommendation.userId !== userId) {
    return refuseRecommendation({ error: 'Recommendation not found', code: 'not_found' })
  }

  if (recommendation.userAccepted) {
    return refuseRecommendation({ error: 'Recommendation already accepted' })
  }

  const analysis = recommendation.analysisJson as any
  const modifications = analysis?.suggested_modifications
  const targetSnapshot = analysis?.guardrails?.targetPlannedWorkout

  if (!modifications) {
    return refuseRecommendation({ error: 'No suggested modifications found' })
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

  const advice = { ...analysis, recommendation: recommendation.recommendation }
  if (!hasSuggestedChanges(advice, targetWorkout)) {
    return refuseRecommendation({ error: 'No suggested modifications found' })
  }
  const workoutFields = buildAcceptedWorkoutFields(advice, targetWorkout)
  // Steps that still fit stay, such as when only the title changes.
  const needsNewSteps = !targetWorkout || changesSession(workoutFields, targetWorkout)

  if (!targetWorkout && !workoutFields.type) {
    return refuseRecommendation({
      error: 'This recommendation does not name a sport, so no workout could be created.',
      code: 'conflict'
    })
  }

  const changes = {
    ...workoutFields,
    modifiedLocally: true,
    syncError: null
  }
  // Read before the locks are taken, because it takes many queries.
  const isObsolete =
    recommendation.status === 'COMPLETED' &&
    (await isTodaysAdviceObsolete(userId, recommendation.date))
  // Only the request that claims the recommendation changes the workout and starts the work after it.
  let updatedWorkout: PlannedWorkout | null
  try {
    updatedWorkout = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const day = recommendation.date.toISOString().slice(0, 10)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`accept-advice:${userId}:${day}`}))`
      const latest = await tx.activityRecommendation.findFirst({
        // A newer one that is still being made or was dismissed replaces this one too.
        where: { userId, date: recommendation.date, status: { not: 'FAILED' } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true }
      })
      if (
        (latest && latest.id !== recommendationId) ||
        (recommendation.status === 'COMPLETED' && !latest) ||
        (recommendation.status === 'COMPLETED' &&
          getUserLocalDate(recommendation.user.timezone || 'UTC').getTime() !==
            recommendation.date.getTime()) ||
        ['FAILED', 'DISMISSED', 'PROCESSING', 'EXPIRED'].includes(recommendation.status)
      ) {
        throw new RecommendationChangedError(ADVICE_OUTDATED_MESSAGE)
      }
      const activeWorkoutCountForDate = await tx.plannedWorkout.count({
        where: {
          userId,
          date: recommendation.date,
          ...OPEN_PLANNED_WORKOUT_WHERE
        }
      })

      const validation = validateAdviceSchedule({
        plannedWorkoutId: recommendation.plannedWorkoutId,
        recommendationDate: recommendation.date,
        currentWorkout: targetWorkout,
        targetSnapshot,
        activeWorkoutCountForDate,
        plannedWorkoutCandidateCount: analysis?.guardrails?.plannedWorkoutCandidateCount
      })
      if (!validation.ok) throw new RecommendationChangedError(validation.message)
      if (isObsolete) throw new RecommendationChangedError(DAY_CHANGED_MESSAGE)

      const claimed = await tx.activityRecommendation.updateMany({
        where: {
          id: recommendationId,
          userId,
          status: recommendation.status,
          OR: [{ userAccepted: null }, { userAccepted: false }]
        },
        data: { userAccepted: true, status: 'COMPLETED' }
      })
      if (claimed.count === 0) return null

      let workout: PlannedWorkout
      if (targetWorkout) {
        // Runs before the workout, the lock order of the structure generation: otherwise a deadlock.
        if (needsNewSteps) await supersedeActiveStructureGenerationRuns(targetWorkout.id, tx)
        const [updated] = await tx.plannedWorkout.updateManyAndReturn({
          where: { id: targetWorkout.id, userId, updatedAt: targetWorkout.updatedAt },
          data: {
            ...changes,
            syncStatus: targetWorkout.syncStatus === 'LOCAL_ONLY' ? 'LOCAL_ONLY' : 'PENDING',
            // The old steps belong to the old session, also when no new ones can be generated.
            ...(needsNewSteps && buildStructureClearFields())
          }
        })
        if (!updated) throw new WorkoutChangedError()
        workout = updated
      } else {
        // Under the lock, so that another new workout cannot take the same time.
        const startTime = await pickStartTimeForDay({
          userId,
          date: recommendation.date,
          type: workoutFields.type,
          durationSec: workoutFields.durationSec,
          defaultStartTime: await getDefaultWorkoutStartTime(userId, tx),
          client: tx
        })
        workout = await tx.plannedWorkout.create({
          data: {
            ...changes,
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

      const acceptance: RecommendationAcceptance = {
        plannedWorkoutId: workout.id,
        before: targetWorkout && plannedSession(targetWorkout),
        after: plannedSession(workout)
      }
      await tx.activityRecommendation.update({
        where: { id: recommendationId },
        data: { plannedWorkoutId: workout.id, analysisJson: { ...analysis, acceptance } }
      })
      return workout
    }, USER_LOCK_TRANSACTION)
  } catch (error) {
    if (error instanceof RecommendationChangedError)
      return refuseRecommendation({ error: error.message, code: 'conflict' })
    if (!(error instanceof WorkoutChangedError)) throw error
    return refuseRecommendation({ error: TARGET_WORKOUT_CHANGED_MESSAGE, code: 'conflict' })
  }
  if (!updatedWorkout) return refuseRecommendation({ error: 'Recommendation already accepted' })
  const targetPlannedWorkoutId = updatedWorkout.id
  const acceptedWorkout = updatedWorkout

  const requiresStructure = updatedWorkout.type !== 'Rest'
  const isLocal =
    updatedWorkout.syncStatus === 'LOCAL_ONLY' || !isIntervalsEventId(updatedWorkout.externalId)

  let publication: Parameters<typeof savePublication>[1] | undefined
  let syncPending = false
  if (requiresStructure && isLocal) {
    try {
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
    } catch {
      syncPending = true
    }
  }

  // The generation task is responsible for syncing the final structure to Intervals.
  let structureGenerationRunId: string | undefined
  let structureJobId: string | undefined
  let structureGeneration: 'queued' | 'failed' | undefined

  if (requiresStructure && needsNewSteps) {
    const queued = await enqueuePlannedWorkoutStructureGeneration({
      userId,
      plannedWorkoutId: targetPlannedWorkoutId,
      source: 'recommendation'
    }).catch(() => ({ status: 'failed' as const, error: 'Could not queue workout steps' }))
    structureGeneration = queued.status
    if (queued.status === 'queued') {
      structureGenerationRunId = queued.generationRunId
      structureJobId = queued.runId
    } else {
      console.error(
        'Failed to trigger structure generation after recommendation accept:',
        queued.error
      )
    }
  }
  try {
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
  } catch {
    syncPending = true
  }

  await refreshStoredFuelingPlans(
    userId,
    [recommendation.date, updatedWorkout.date],
    'RecommendationAccept'
  )

  return {
    success: true,
    message:
      (structureGeneration === 'failed'
        ? 'Workout updated, but its steps could not be created. Generate them on the workout page.'
        : 'Recommendation accepted and workout updated.') +
      (syncPending || publication?.error ? ' Intervals.icu sync is pending.' : ''),
    source: 'activity_recommendation' as const,
    planned_workout_id: targetPlannedWorkoutId,
    generation_run_id: structureGenerationRunId,
    ...(structureGeneration ? { structureGeneration } : {}),
    ...(structureJobId ? { structureJobId } : {})
  }
}

export async function dismissRecommendation(
  userId: string,
  recommendationId: string,
  source: 'activity' | 'profile' = 'profile'
) {
  if (source === 'activity') {
    const rec = await activityRecommendationRepository.findById(recommendationId, userId)
    if (!rec) return refuseRecommendation({ error: 'Recommendation not found' })

    if (
      rec.status !== 'DISMISSED' &&
      !(await activityRecommendationRepository.dismissPending(recommendationId, userId))
    ) {
      const current = await activityRecommendationRepository.findById(recommendationId, userId)
      return refuseRecommendation({
        error: current?.userAccepted ? DISMISS_ACCEPTED_MESSAGE : NOTHING_TO_DISMISS_MESSAGE,
        code: 'conflict'
      })
    }

    return {
      success: true,
      message: 'Activity recommendation dismissed',
      source: 'activity_recommendation' as const
    }
  }

  const rec = await recommendationRepository.findById(recommendationId, userId)
  if (!rec) return refuseRecommendation({ error: 'Recommendation not found' })

  await recommendationRepository.update(recommendationId, userId, {
    status: 'DISMISSED'
  })

  return {
    success: true,
    message: 'Recommendation dismissed',
    source: 'profile_recommendation' as const
  }
}

/** Whether the recording behind a waiting threshold recommendation shows a weaker value by now. */
async function isDisproved(userId: string, recommendationId: string) {
  const rec = await prisma.recommendation.findUnique({
    where: { id: recommendationId, userId },
    select: { sourceType: true, metric: true, status: true, history: true }
  })
  if (rec?.sourceType !== 'workout' || rec.status === 'COMPLETED') return false
  const metric = THRESHOLD_METRICS.find((name) => name === rec.metric)
  const { workoutId, newValue } = (rec.history ?? {}) as { workoutId?: unknown; newValue?: unknown }
  if (!metric || typeof workoutId !== 'string') return false
  const { thresholdDetectionService } = await import('./services/thresholdDetectionService')
  const read = await thresholdDetectionService.readShownThresholds(userId, workoutId)
  return Boolean(read) && disprovesThreshold(read!.shown, metric, Number(newValue))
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
  let ftpApplied = false
  let profilesBefore: any[] = []
  try {
    // Before the transaction, because recordings are large and other changes wait for its lock.
    const disproved = await isDisproved(userId, recommendationId)
    const found = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      // The locks keep a detection or a change by the athlete from coming between check and write.
      await tx.$queryRaw`SELECT "id" FROM "Recommendation" WHERE "id" = ${recommendationId} AND "userId" = ${userId} FOR UPDATE`
      const rec = await tx.recommendation.findUnique({ where: { id: recommendationId, userId } })
      if (!rec) return false
      if (
        displayedGeneratedAt !== undefined &&
        new Date(displayedGeneratedAt).getTime() !== rec.generatedAt.getTime()
      ) {
        throw new RecommendationChangedError(RECOMMENDATION_UPDATED_MESSAGE)
      }

      await tx.$queryRaw`SELECT "id" FROM "SportSettings" WHERE "userId" = ${userId} ORDER BY "id" FOR UPDATE`
      if (rec.metric === 'FTP' && rec.status !== 'COMPLETED') {
        profilesBefore = await sportSettingsRepository.getByUserId(userId, tx)
      }
      const applied = await athleteMetricsService.applyThresholdRecommendation(rec, tx)
      if (disproved && rec.status !== 'COMPLETED') {
        throw new ThresholdConflictError(
          'The recording behind this recommendation was corrected and no longer shows this value, so nothing was changed. You can dismiss this recommendation.'
        )
      }
      ftpApplied = applied && rec.metric === 'FTP' && rec.status !== 'COMPLETED'

      if (rec.status !== 'COMPLETED') {
        await tx.recommendation.update({
          where: { id: recommendationId, userId },
          data: { status: 'COMPLETED', completedAt: new Date() }
        })
      }
      return true
    }, USER_LOCK_TRANSACTION)
    if (!found)
      return refuseRecommendation({ error: 'Recommendation not found', code: 'not_found' })
  } catch (error) {
    if (
      !(error instanceof ThresholdConflictError) &&
      !(error instanceof RecommendationChangedError)
    ) {
      throw error
    }
    return refuseRecommendation({ error: error.message, code: 'conflict' })
  }

  // After the commit, because the plans are calculated from the stored FTP.
  if (ftpApplied) {
    const profiles = await sportSettingsRepository.getByUserId(userId)
    await scheduleFirstPowerLoads(userId, profilesBefore, profiles)
    await athleteMetricsService.updateFuelingPlans(userId, true)
  }

  return {
    success: true,
    message: 'Recommendation completed',
    source: 'profile_recommendation' as const
  }
}
