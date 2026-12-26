import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import {
  fetchWhoopRecovery,
  fetchWhoopSleep,
  fetchWhoopWorkouts,
  normalizeWhoopRecovery,
  resolveWhoopRecoveryDay,
  normalizeWhoopWorkout,
  extractWhoopHrZones
} from '../server/utils/whoop'
import { prisma } from '../server/utils/db'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestActivities, shouldIngestWellness } from '../server/utils/integration-settings'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../server/utils/repositories/workoutStreamRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { getUserTimezone } from '../server/utils/date'
import { normalizeTSS } from '../server/utils/normalize-tss'
import { calculateWorkoutStress } from '../server/utils/calculate-workout-stress'
import { buildAuthFailureResult } from '../server/utils/ingestion-failure'
import { IntegrationAuthError } from '../server/utils/integration-errors'
import { withFuelingRefresh } from '../server/utils/nutrition/refresh-stored-fueling'
import type { IngestionResult } from './types'
import { registerTaskHandler } from '../server/utils/task-registry'

type IngestWhoopPayload = {
  userId: string
  startDate: string
  endDate: string
}

export async function runIngestWhoop(payload: IngestWhoopPayload): Promise<IngestionResult> {
  const { userId, startDate, endDate } = payload

  logger.log('[Whoop Ingest] Starting ingestion', {
    userId,
    startDate,
    endDate,
    daysToSync: Math.ceil(
      (new Date(endDate).getTime() - new Date(startDate).getTime()) / (24 * 60 * 60 * 1000)
    )
  })

  // Fetch integration
  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'whoop'
      }
    }
  })

  if (!integration) {
    logger.log('Whoop integration not found for user; skipping ingestion', { userId })
    return integrationDisconnectedResult('Whoop', { userId, startDate, endDate })
  }

  // Update sync status
  if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
    return integrationDisconnectedResult('Whoop', { userId, startDate, endDate })
  }

  try {
    const settings = (integration.settings as Record<string, any> | null) || {}
    const wellnessEnabled = shouldIngestWellness(settings)

    // Fetch recovery data
    // 1. Fetch Recovery Data (Wellness)
    const recoveryData = wellnessEnabled
      ? await fetchWhoopRecovery(integration, new Date(startDate), new Date(endDate))
      : []

    if (wellnessEnabled) {
      logger.log(`[Whoop Ingest] Fetched ${recoveryData.length} recovery records`)
    } else {
      logger.log('[Whoop Ingest] Wellness Disabled - Skipping')
    }

    // Re-fetch integration to get any updated tokens from the recovery fetch
    // We need to use the LATEST token for subsequent requests
    let updatedIntegration = await prisma.integration.findUnique({
      where: { id: integration.id }
    })

    if (!updatedIntegration) {
      throw new Error('Integration not found after recovery fetch')
    }

    // Upsert wellness data
    let upsertedCount = 0
    let skippedCount = 0

    if (wellnessEnabled) {
      const timezone = await getUserTimezone(userId)
      for (const recovery of recoveryData) {
        let sleepData = null
        if (recovery.sleep_id) {
          sleepData = await fetchWhoopSleep(updatedIntegration, recovery.sleep_id)
        }

        const wellness = normalizeWhoopRecovery(recovery, userId, sleepData, timezone)

        if (!wellness) {
          skippedCount++
          continue
        }

        wellness.date = await resolveWhoopRecoveryDay(userId, recovery, wellness.date)

        await wellnessRepository.upsert(
          userId,
          wellness.date,
          wellness as any,
          wellness as any,
          'whoop'
        )
        upsertedCount++
      }
    }

    logger.log(
      `[Whoop Ingest] Wellness Complete - Saved: ${upsertedCount}, Skipped: ${skippedCount}`
    )

    // 2. Fetch Workout Data
    // Workout ingestion from Whoop can be toggled via settings
    const WHOOP_WORKOUTS_ENABLED = shouldIngestActivities(
      'whoop',
      updatedIntegration.ingestWorkouts,
      settings
    )

    let workoutUpsertCount = 0

    if (WHOOP_WORKOUTS_ENABLED) {
      // Refresh integration again just in case (though unlikely to expire in seconds)
      updatedIntegration = await prisma.integration.findUnique({ where: { id: integration.id } })
      if (!updatedIntegration) throw new Error('Integration lost')

      const { workouts, denied, error } = await fetchWhoopWorkouts(
        updatedIntegration,
        new Date(startDate),
        new Date(endDate)
      )

      // Without wellness this was the only request, so nothing at all can be imported.
      if (denied && !wellnessEnabled) {
        throw new IntegrationAuthError({
          provider: 'whoop',
          integrationId: integration.id,
          message: 'Whoop does not allow access to workouts. Please reconnect Whoop.'
        })
      }

      logger.log(`[Whoop Ingest] Fetched ${workouts.length} workout records`)

      for (const whoopWorkout of workouts) {
        const normalizedWorkout = normalizeWhoopWorkout(whoopWorkout, userId)

        if (!normalizedWorkout) {
          continue // Skip unscored workouts
        }

        // Check if a Strava workout exists around the same time (duplicates)
        // Similar to Strava logic: Match by date (5 min buffer) and type?
        // Actually, for now, we just want to ingest them. The deduplication logic
        // usually runs separately or we can rely on manual merging later.
        // But to avoid obvious clutter, let's check for exact duplicates from Whoop source.

        const upsertedWorkout = await workoutRepository.upsert(
          userId,
          'whoop',
          normalizedWorkout.externalId,
          normalizedWorkout as any,
          normalizedWorkout as any
        )
        workoutUpsertCount++

        // Capture HR Zones if available
        const hrZoneTimes = extractWhoopHrZones(whoopWorkout)
        if (hrZoneTimes) {
          await workoutStreamRepository.upsert(upsertedWorkout.record.id, {
            hrZoneTimes
          })
          logger.log('[Whoop Ingest] Captured HR zones', {
            workoutId: upsertedWorkout.record.id,
            zoneCount: hrZoneTimes?.length
          })
        }

        // Normalize TSS for the workout
        try {
          const tssResult = await normalizeTSS(upsertedWorkout.record.id, userId)
          logger.log('[Whoop Ingest] TSS normalization complete', {
            workoutId: upsertedWorkout.record.id,
            tss: tssResult.tss,
            source: tssResult.source
          })

          // Update CTL/ATL if TSS was set
          if (tssResult.tss !== null) {
            await calculateWorkoutStress(upsertedWorkout.record.id, userId)
          }
        } catch (error) {
          logger.error('[Whoop Ingest] Failed to normalize TSS', {
            workoutId: upsertedWorkout.record.id,
            error
          })
          // Don't fail ingestion if TSS normalization fails
        }
      }

      logger.log(`[Whoop Ingest] Workouts Complete - Upserted: ${workoutUpsertCount}`)

      // What arrived is saved; the rest needs another attempt.
      if (error) throw error
    } else {
      logger.log(`[Whoop Ingest] Workouts Disabled - Skipping workout ingestion`)
    }

    // Update sync status
    await writeSyncStatus(integration.id, {
      syncStatus: 'SUCCESS',
      lastSyncAt: new Date(),
      errorMessage: null
    })

    return {
      success: true,
      counts: {
        wellness: upsertedCount,
        workouts: workoutUpsertCount
      },
      skipped: skippedCount,
      userId,
      startDate,
      endDate
    }
  } catch (error) {
    const authFailure = buildAuthFailureResult(error, { userId, startDate, endDate })
    if (authFailure) {
      logger.warn('[Whoop Ingest] Authorization expired or revoked', {
        integrationId: integration.id,
        message: authFailure.message
      })
      // The error can come from a data request, which writes no status itself.
      await writeSyncStatus(
        integration.id,
        { syncStatus: 'FAILED', errorMessage: authFailure.message },
        { ingestionFailed: true }
      )
      return authFailure
    }

    logger.error('[Whoop Ingest] Error ingesting data', { error })

    // Update error status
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
      return integrationDisconnectedResult('Whoop', { userId, startDate, endDate })
    }

    throw error
  }
}

const runAndRefreshFueling = withFuelingRefresh('IngestWhoop', runIngestWhoop)

registerTaskHandler('ingest-whoop', runAndRefreshFueling)

export const ingestWhoopTask = task({
  id: 'ingest-whoop',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: runAndRefreshFueling
})
