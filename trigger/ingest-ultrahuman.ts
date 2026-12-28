import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import { fetchUltrahumanDaily, normalizeUltrahumanWellness } from '../server/utils/ultrahuman'
import { prisma } from '../server/utils/db'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestWellness } from '../server/utils/integration-settings'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { formatDateUTC, getUserTimezone, toStoredDay } from '../server/utils/date'
import { buildAuthFailureResult } from '../server/utils/ingestion-failure'
import type { IngestionResult } from './types'

export const ingestUltrahumanTask = task({
  id: 'ingest-ultrahuman',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: async (payload: {
    userId: string
    startDate: string
    endDate: string
    /** Queued by the hourly poll, not asked for by the athlete. */
    automatic?: boolean
  }): Promise<IngestionResult> => {
    const { userId, startDate, endDate } = payload

    logger.log('[Ultrahuman Ingest] Starting ingestion', {
      userId,
      startDate,
      endDate
    })

    // Fetch integration
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'ultrahuman'
        }
      }
    })

    if (!integration) {
      logger.log('Ultrahuman integration not found for user; skipping ingestion', { userId })
      return integrationDisconnectedResult('Ultrahuman', { userId, startDate, endDate })
    }

    // Turned off while the run was waiting.
    const autoSync = (integration.settings as Record<string, any> | null)?.autoSync
    if (payload.automatic && autoSync === false) {
      return { success: true, counts: {}, userId, startDate, endDate }
    }

    // Update sync status
    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
      return integrationDisconnectedResult('Ultrahuman', { userId, startDate, endDate })
    }

    try {
      const timezone = await getUserTimezone(userId)
      const start = toStoredDay(new Date(startDate), timezone)
      const end = toStoredDay(new Date(endDate), timezone)
      const settings = (integration.settings as Record<string, any> | null) || {}
      const wellnessEnabled = shouldIngestWellness(settings)

      if (!wellnessEnabled) {
        logger.log('[Ultrahuman Ingest] Wellness Disabled - Skipping')
        await writeSyncStatus(integration.id, {
          syncStatus: 'SUCCESS',
          lastSyncAt: new Date(),
          errorMessage: null
        })
        return {
          success: true,
          counts: { wellness: 0, workouts: 0 },
          skipped: 0,
          userId,
          startDate,
          endDate
        }
      }

      let wellnessUpsertCount = 0
      let wellnessSkippedCount = 0

      // Ultrahuman API works on a per-day basis
      // Iterate through the date range
      const currentDate = new Date(start)
      while (currentDate <= end) {
        const utcDate = new Date(currentDate.getTime())
        const dateStr = formatDateUTC(utcDate)

        logger.log(`[Ultrahuman Ingest] Fetching data for ${dateStr}`)

        const dailyData = await fetchUltrahumanDaily(integration, utcDate)
        logger.log(
          `[Ultrahuman Ingest] Data received for ${dateStr}: ${dailyData ? 'YES' : 'NULL'}`
        )

        const wellness = normalizeUltrahumanWellness(dailyData, userId, utcDate)

        if (!wellness) {
          logger.log(`[Ultrahuman Ingest] Normalization returned NULL for ${dateStr}`)
          wellnessSkippedCount++
        } else {
          logger.log(
            `[Ultrahuman Ingest] Normalization success for ${dateStr}. HRV: ${wellness.hrv != null}, SleepScore: ${wellness.sleepScore != null}`
          )
          await wellnessRepository.upsert(
            userId,
            wellness.date,
            wellness as any,
            wellness as any,
            'ultrahuman'
          )
          wellnessUpsertCount++
        }

        // Advance to next day
        currentDate.setUTCDate(currentDate.getUTCDate() + 1)
      }

      logger.log(
        `[Ultrahuman Ingest] Wellness Complete - Saved: ${wellnessUpsertCount}, Skipped: ${wellnessSkippedCount}`
      )

      // Update sync status
      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })

      return {
        success: true,
        counts: {
          wellness: wellnessUpsertCount,
          workouts: 0 // Ultrahuman doesn't provide discrete workouts in this API yet
        },
        skipped: wellnessSkippedCount,
        userId,
        startDate,
        endDate
      }
    } catch (error) {
      const authFailure = buildAuthFailureResult(error, { userId, startDate, endDate })
      if (authFailure) {
        logger.warn('[Ultrahuman Ingest] Authorization expired or revoked', {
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

      logger.error('[Ultrahuman Ingest] Error ingesting data', { error })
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
        return integrationDisconnectedResult('Ultrahuman', { userId, startDate, endDate })
      }
      throw error
    }
  }
})
