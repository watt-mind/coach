import { writeSyncStatus, integrationDisconnectedResult } from '../integration-sync-status'
import { withStravaOverlaps } from '../repositories/workoutOverlapRepository'
import { prisma } from '../db'
import { pbDetectionService, type ClearedBackfillMarker } from './pbDetectionService'
import { promoteBestDuplicate } from '../duplicate-promotion'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { shouldIngestActivities } from '../integration-settings'
import { dispatchTask } from '../task-dispatcher'
import { registerTaskHandler } from '../task-registry'
import {
  checkStravaActivity,
  checkStravaAuthorization,
  fetchStravaActivities,
  fetchStravaActivityDetails,
  normalizeStravaActivity,
  normalizeStravaSportType
} from '../strava'
import { refreshCompletedDays } from '../nutrition/refresh-stored-fueling'
import { withSyncFollowUps } from '../sync-follow-ups'
import { roundOptionalInt } from '../number'
import { areConsecutiveSports } from './deduplicationService'
import { withProviderSnapshots } from '../repositories/providerSnapshots'
import { workoutRepository } from '../repositories/workoutRepository'
import { calculateWorkoutStress, recalculateStressAfterDate } from '../calculate-workout-stress'
import { ingestStravaStreamsForWorkout } from '../../../trigger/utils/strava-stream-ingestion'
import {
  linkWorkoutToMatchingPlannedWorkout,
  resetPlanWithoutActivities
} from '../planned-workout-linking'

const STRAVA_SUMMARY_FIELDS = [
  'name',
  'sport_type',
  'type',
  'start_date',
  'moving_time',
  'elapsed_time',
  'distance',
  'total_elevation_gain',
  'commute',
  'private',
  'gear_id',
  'trainer',
  'average_watts',
  'weighted_average_watts',
  'max_watts',
  'device_watts',
  'has_heartrate',
  'average_heartrate',
  'max_heartrate'
] as const

/**
 * Compares with what Strava sent last time, not with our columns: those also hold the athlete's
 * corrections and values taken over from copies.
 */
function hasStravaSummaryChanged(existing: { rawJson?: unknown }, activity: any): boolean {
  const raw = existing.rawJson as Record<string, unknown> | null | undefined
  const snapshot = raw?.stravaListSummary as Record<string, unknown> | undefined
  const previous = snapshot ?? raw
  if (!previous || typeof previous !== 'object') return false

  const comparable = (value: unknown) => {
    if (typeof value === 'number') return Math.round(value)
    return value || null
  }
  return STRAVA_SUMMARY_FIELDS.some(
    (field) =>
      (snapshot || field in activity) &&
      (comparable(previous[field]) || null) !== (comparable(activity[field]) || null)
  )
}

function buildStravaStreamRepairTrigger(userId: string, workoutId: string, activityId: number) {
  return dispatchTask(
    'ingest-strava-streams',
    {
      userId,
      workoutId,
      activityId
    },
    {
      concurrencyKey: userId,
      tags: [`user:${userId}`]
    }
  )
}

export async function runIngestStrava(payload: {
  userId: string
  startDate: string
  endDate: string
}) {
  const { userId, startDate, endDate } = payload

  const stravaEnabled = process.env.NUXT_PUBLIC_STRAVA_ENABLED !== 'false'
  if (!stravaEnabled) {
    return {
      success: false,
      message: 'Strava integration is temporarily disabled',
      counts: {}
    }
  }

  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'strava'
      }
    }
  })

  if (!integration) {
    return integrationDisconnectedResult('Strava', payload)
  }

  if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' })))
    return integrationDisconnectedResult('Strava', payload)

  let syncSucceeded = false

  try {
    const settings = (integration.settings as Record<string, any> | null) || {}
    if (!shouldIngestActivities('strava', integration.ingestWorkouts, settings)) {
      syncSucceeded = true
      return {
        success: true,
        counts: { workouts: 0 },
        userId,
        startDate,
        endDate
      }
    }

    const start = new Date(startDate)
    const end = new Date(endDate)

    const activities = await fetchStravaActivities(integration, start, end)

    const updatedIntegration = await prisma.integration.findUnique({
      where: { id: integration.id }
    })

    if (!updatedIntegration) {
      return integrationDisconnectedResult('Strava', payload)
    }

    let workoutsUpserted = 0
    let workoutsSkipped = 0
    let detailsFetched = 0
    const queuedRepairWorkoutIds = new Set<string>()

    async function* unmatchedActivities() {
      for await (const { item: activity, match, recheck } of withStravaOverlaps(
        userId,
        activities,
        (workout, activity) =>
          !areConsecutiveSports(workout, {
            date: activity.start_date,
            durationSec: activity.moving_time,
            distanceMeters: activity.distance,
            type: activity.sport_type || activity.type
          })
      )) {
        if (match) {
          workoutsSkipped++
          continue
        }

        yield { id: activity.id, activity, recheck }
      }
    }

    for await (const {
      item: { activity, recheck },
      existing: existingStrava
    } of withProviderSnapshots(userId, 'strava', unmatchedActivities())) {
      if (existingStrava && !hasStravaSummaryChanged(existingStrava, activity)) {
        workoutsSkipped++
        continue
      }

      const detailedActivity = await fetchStravaActivityDetails(updatedIntegration, activity.id)
      detailsFetched++
      if (detailsFetched % 5 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 500))
      }

      if (!detailedActivity || (await recheck())) {
        workoutsSkipped++
        continue
      }

      // Detail values can differ from list values even when nothing has changed.
      const workout = {
        ...normalizeStravaActivity(detailedActivity, userId),
        rawJson: {
          ...detailedActivity,
          stravaListSummary: Object.fromEntries(
            STRAVA_SUMMARY_FIELDS.map((field) => [field, activity[field] ?? null])
          )
        }
      }

      const { isNew, record: upsertedWorkout } = await workoutRepository.upsert(
        userId,
        'strava',
        workout.externalId,
        workout as any,
        workout as any
      )

      if (isNew) {
        workoutsUpserted++
      }

      try {
        await linkWorkoutToMatchingPlannedWorkout(upsertedWorkout)
      } catch {
        // ignore matching error
      }

      try {
        const streamIntegration =
          (await prisma.integration.findUnique({
            where: { id: updatedIntegration.id }
          })) || updatedIntegration

        await ingestStravaStreamsForWorkout({
          workoutType: upsertedWorkout.type,
          userId,
          workoutId: upsertedWorkout.id,
          activityId: activity.id,
          integration: streamIntegration
        })
      } catch {
        try {
          await calculateWorkoutStress(upsertedWorkout.id, userId)
        } catch {
          // ignore stress calculation error
        }

        await buildStravaStreamRepairTrigger(userId, upsertedWorkout.id, activity.id)
        queuedRepairWorkoutIds.add(upsertedWorkout.id)
      }
    }

    const workoutsMissingStreams = await prisma.workout.findMany({
      where: {
        userId,
        source: 'strava',
        streams: null,
        streamsV2: null,
        id: { notIn: Array.from(queuedRepairWorkoutIds) }
      },
      orderBy: {
        date: 'desc'
      },
      take: 5
    })

    if (workoutsMissingStreams.length > 0) {
      for (const workout of workoutsMissingStreams) {
        const activityId = parseInt(workout.externalId)
        if (isNaN(activityId)) continue
        await buildStravaStreamRepairTrigger(userId, workout.id, activityId)
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }

    syncSucceeded = true

    return {
      success: true,
      counts: { workouts: workoutsUpserted },
      skipped: workoutsSkipped,
      userId,
      startDate,
      endDate
    }
  } catch (error) {
    const recorded = await writeSyncStatus(
      integration.id,
      {
        syncStatus: 'FAILED',
        errorMessage: error instanceof Error ? error.message : 'Unknown error'
      },
      { ingestionFailed: true }
    )
    if (!recorded) return integrationDisconnectedResult('Strava', payload)
    throw error
  } finally {
    if (syncSucceeded)
      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })
  }
}

/**
 * Process a webhook event from Strava.
 */
export async function processStravaWebhookEvent(userId: string, type: string, payload: any) {
  const { object_type, object_id, aspect_type, updates } = payload

  if (object_type === 'activity') {
    if (aspect_type === 'create' || aspect_type === 'update') {
      const integration = await prisma.integration.findFirst({
        where: {
          userId,
          provider: 'strava'
        },
        select: {
          ingestWorkouts: true,
          settings: true
        }
      })

      if (
        !shouldIngestActivities(
          'strava',
          integration?.ingestWorkouts,
          (integration?.settings as Record<string, any> | null) || {}
        )
      ) {
        return { handled: true, message: 'Strava activity ingestion disabled' }
      }

      await dispatchTask(
        'ingest-strava-activity',
        {
          userId,
          activityId: object_id,
          isUpdate: aspect_type === 'update'
        },
        {
          concurrencyKey: userId,
          tags: [`user:${userId}`],
          debounce: {
            key: `strava-activity:${userId}:${object_id}`,
            delaySec: 15
          }
        }
      )
      return { handled: true, message: `Triggered ingestion for activity ${object_id}` }
    } else if (aspect_type === 'delete') {
      const known = await prisma.workout.findUnique({
        where: {
          userId_source_externalId: {
            userId,
            source: 'strava',
            externalId: object_id.toString()
          }
        },
        select: { id: true }
      })
      if (!known) {
        return { handled: true, message: `Workout ${object_id} not found in DB` }
      }

      const integration = await prisma.integration.findFirst({
        where: { userId, provider: 'strava' }
      })
      if (!integration) {
        return { handled: false, message: 'Strava integration not found' }
      }

      // Delete only what Strava no longer returns. Without authorization we cannot check,
      // and Strava requires the deletion.
      if ((await checkStravaActivity(integration, object_id)) === 'found') {
        return {
          handled: true,
          message: `Ignored delete: Strava still has activity ${object_id}`
        }
      }

      let recalculateFrom: Date | null = null
      let pbTypes: string[] = []
      let promotedId: string | undefined
      let clearedMarker: ClearedBackfillMarker | undefined
      let changedDays: Date[] = []
      const result = await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        const workout = await tx.workout.findUnique({
          where: {
            userId_source_externalId: {
              userId,
              source: 'strava',
              externalId: object_id.toString()
            }
          }
        })

        if (!workout) {
          return { handled: true, message: `Workout ${object_id} not found in DB` }
        }

        changedDays = [workout.date]
        recalculateFrom = await promoteBestDuplicate(tx, workout, (promoted, shownOn) => {
          promotedId = promoted
          if (shownOn) changedDays.push(shownOn)
        })
        pbTypes = await pbDetectionService.removeForWorkout(userId, workout.id, tx)
        const { plannedWorkoutId } = await tx.workout.delete({
          where: { id: workout.id, userId }
        })
        await resetPlanWithoutActivities(tx, plannedWorkoutId)
        if (pbTypes.length > 0 || promotedId) {
          clearedMarker = await pbDetectionService.clearBackfillMarker(userId, tx)
        }
        return { handled: true, message: `Deleted workout ${workout.id}` }
      }, USER_LOCK_TRANSACTION)

      await pbDetectionService.rebuildAfterDeletion(userId, pbTypes, promotedId, clearedMarker)

      if (recalculateFrom) {
        try {
          await recalculateStressAfterDate(userId, recalculateFrom)
        } catch (error) {
          console.error('[StravaService] Failed to recalculate training load after delete:', error)
        }
      }
      if (changedDays.length) await refreshCompletedDays(userId, changedDays, 'StravaWebhook')
      return result
    }
  } else if (object_type === 'athlete') {
    if (updates && updates.authorized === 'false') {
      const integration = await prisma.integration.findFirst({
        where: {
          userId,
          provider: 'strava'
        }
      })

      if (integration) {
        const state = await checkStravaAuthorization(integration)
        if (state === 'found') {
          return {
            handled: true,
            message: 'Ignored deauthorization: Strava still accepts the authorization'
          }
        }
        if (state === 'missing') {
          throw new Error('Strava could not confirm the deauthorization')
        }

        await prisma.integration.update({
          where: { id: integration.id },
          data: {
            syncStatus: 'FAILED',
            errorMessage: 'User revoked authorization on Strava'
          }
        })
        return { handled: true, message: `Marked integration for user ${userId} as revoked` }
      }
    }
  }

  return { handled: false, message: `Unhandled event type: ${object_type}:${aspect_type}` }
}

// Register task handler for Redis worker execution
registerTaskHandler('ingest-strava', withSyncFollowUps('IngestStrava', runIngestStrava))
