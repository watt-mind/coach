import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import { fetchRouvyActivities, normalizeRouvyActivity } from '../server/utils/rouvy'
import { prisma } from '../server/utils/db'
import { MEASURED_FIELDS } from '../server/utils/outdated-adherence'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { calculateWorkoutStress } from '../server/utils/calculate-workout-stress'
import { withSyncFollowUps } from '../server/utils/sync-follow-ups'
import type { IngestionResult } from './types'
import { dispatchTask } from '../server/utils/task-dispatcher'
import { shouldIngestActivities } from '../server/utils/integration-settings'
import { areConsecutiveSports } from '../server/utils/services/deduplicationService'

/**
 * Earlier FIT enrichment replaced the externalId with `fit_<time>_rouvy_<id>_fit`.
 * Give such a row its provider identity back so the upsert matches it.
 */
async function restoreRouvyIdentity(userId: string, activityId: string, externalId: string) {
  const identity = { userId, source: 'rouvy' }
  const current = await prisma.workout.findFirst({
    where: { ...identity, externalId },
    select: { id: true }
  })
  if (current) return

  const overwritten = await prisma.workout.findFirst({
    where: {
      ...identity,
      externalId: {
        startsWith: 'fit_',
        endsWith: `_${`rouvy_${activityId}.fit`.replace(/\W/g, '_')}`
      }
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true }
  })
  if (overwritten) {
    await prisma.workout.update({ where: { id: overwritten.id }, data: { externalId } })
  }
}

// The largest page the ROUVY API returns.
const ROUVY_PAGE_SIZE = 100

type RouvyActivity = Awaited<ReturnType<typeof fetchRouvyActivities>>[number]

/** Fetches every page of the date range. An activity can move to the next page meanwhile. */
export async function fetchAllRouvyActivities(
  integration: Parameters<typeof fetchRouvyActivities>[0],
  startDate: string,
  endDate: string
): Promise<RouvyActivity[]> {
  const activities = new Map<string, RouvyActivity>()
  let offset = 0

  while (true) {
    const page = await fetchRouvyActivities(
      integration,
      startDate,
      endDate,
      ROUVY_PAGE_SIZE,
      offset
    )
    const known = activities.size
    for (const activity of page) activities.set(activity.activityId, activity)
    offset += page.length

    if (page.length < ROUVY_PAGE_SIZE) break
    if (activities.size === known) {
      logger.warn('ROUVY returned the same page again; stopping', { offset })
      break
    }
  }

  return [...activities.values()]
}

type Payload = {
  userId: string
  startDate: string
  endDate: string
}

export const ingestRouvyTask = task({
  id: 'ingest-rouvy',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: withSyncFollowUps('IngestRouvy', async (payload: Payload): Promise<IngestionResult> => {
    const { userId, startDate, endDate } = payload

    logger.log('Starting ROUVY ingestion', { userId, startDate, endDate })

    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'rouvy'
        }
      }
    })

    if (!integration) {
      logger.log('ROUVY integration not found for user; skipping ingestion', { userId })
      return integrationDisconnectedResult('ROUVY', { userId, startDate, endDate })
    }

    const settings = integration.settings as Record<string, any> | null
    if (!shouldIngestActivities('rouvy', integration.ingestWorkouts, settings)) {
      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })
      return { success: true, counts: { workouts: 0 }, userId, startDate, endDate }
    }

    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
      return integrationDisconnectedResult('ROUVY', { userId, startDate, endDate })
    }

    try {
      logger.log('Fetching activities from ROUVY...')
      const activities = await fetchAllRouvyActivities(integration, startDate, endDate)
      logger.log(`Fetched ${activities.length} activity summaries from ROUVY`)

      let workoutsUpserted = 0
      let workoutsSkipped = 0

      for (const activity of activities) {
        // Check if this activity already exists from other high-priority sources (e.g. FIT file upload)
        const activityDate = new Date(activity.startDateUTC)
        const fiveMinutesBefore = new Date(activityDate.getTime() - 5 * 60 * 1000)
        const fiveMinutesAfter = new Date(activityDate.getTime() + 5 * 60 * 1000)

        const similarHighPriority = await prisma.workout.findMany({
          where: {
            userId,
            source: { in: ['fit_file', 'intervals'] },
            date: {
              gte: fiveMinutesBefore,
              lte: fiveMinutesAfter
            },
            durationSec: {
              gte: activity.movingTimeSeconds - 60,
              lte: activity.movingTimeSeconds + 60
            }
          }
        })
        const existingHighPriority = similarHighPriority.find(
          (existing) =>
            !areConsecutiveSports(existing, {
              date: activityDate,
              durationSec: activity.movingTimeSeconds,
              distanceMeters: activity.distanceMeters,
              type: 'VirtualRide'
            })
        )

        if (existingHighPriority) {
          logger.log(
            `Skipping ROUVY activity ${activity.activityId} - already exists from high priority source (${existingHighPriority.source}: ${existingHighPriority.id})`
          )
          workoutsSkipped++
          continue
        }

        const workout = normalizeRouvyActivity(activity, userId)

        await restoreRouvyIdentity(userId, activity.activityId, workout.externalId)

        // The file replaced these values of the summary. Writing them back on every sync would look
        // like a correction, although the same file follows.
        const storedFile = await prisma.fitFile.findFirst({
          where: { workout: { userId, source: 'rouvy', externalId: workout.externalId } },
          select: { id: true }
        })
        const update: Partial<typeof workout> = { ...workout }
        if (storedFile) {
          MEASURED_FIELDS.forEach((field) => Reflect.deleteProperty(update, field))
          if ((workout.trainingLoad ?? 0) <= 0) {
            delete update.tss
            delete update.trainingLoad
          }
        }

        const { isNew, record: upsertedWorkout } = await workoutRepository.upsert(
          userId,
          'rouvy',
          workout.externalId,
          workout as any,
          update as any
        )

        if (isNew) {
          workoutsUpserted++
        }

        // Calculate CTL/ATL for the workout
        try {
          await calculateWorkoutStress(upsertedWorkout.id, userId)
        } catch (error) {
          logger.error(`Failed to calculate workout stress for ${upsertedWorkout.id}:`, { error })
        }

        // Trigger FIT file ingestion for ROUVY activities to get high-res data
        logger.log(`Triggering FIT file ingestion for ROUVY activity: ${activity.activityId}`)
        await dispatchTask(
          'ingest-rouvy-fit',
          {
            userId,
            workoutId: upsertedWorkout.id,
            activityId: activity.activityId
          },
          {
            concurrencyKey: userId,
            tags: [`user:${userId}`]
          }
        )
      }

      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })

      return {
        success: true,
        counts: {
          workouts: workoutsUpserted
        },
        skipped: workoutsSkipped,
        userId,
        startDate,
        endDate
      }
    } catch (error) {
      logger.error('Error ingesting ROUVY data', { error })

      const recorded = await writeSyncStatus(
        integration.id,
        {
          syncStatus: 'FAILED',
          errorMessage: error instanceof Error ? error.message : 'Unknown error'
        },
        { ingestionFailed: true }
      )
      // Disconnected during the run: whatever failed, there is nothing left to retry.
      if (!recorded) {
        return integrationDisconnectedResult('ROUVY', { userId, startDate, endDate })
      }

      throw error
    }
  })
})
