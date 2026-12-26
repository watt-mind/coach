import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import { polarService } from '../server/utils/services/polarService'
import { buildAuthFailureResult } from '../server/utils/ingestion-failure'
import { withFuelingRefresh } from '../server/utils/nutrition/refresh-stored-fueling'
import type { IngestionResult } from './types'

type Payload = {
  userId: string
  startDate?: string
  endDate?: string
}

export const ingestPolarTask = task({
  id: 'ingest-polar',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: withFuelingRefresh('IngestPolar', async (payload: Payload): Promise<IngestionResult> => {
    const { userId } = payload
    logger.log('[Polar Ingest] Starting ingestion', { userId })

    try {
      const results = await polarService.syncUser(userId)
      logger.log('[Polar Ingest] Ingestion complete', { results })

      return {
        success: true,
        counts: {
          workouts: results.exercises,
          sleep: results.sleeps,
          wellness: results.recharges
        },
        userId
      }
    } catch (error) {
      const { startDate, endDate } = payload
      const authFailure = buildAuthFailureResult(error, { userId, startDate, endDate })
      if (authFailure) {
        // syncUser has already recorded the failure.
        logger.warn('[Polar Ingest] Authorization refused', { message: authFailure.message })
        return authFailure
      }

      logger.error('[Polar Ingest] Failed', { error })
      throw error
    }
  })
})
