import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { backfillPersonalBestsForUser } from '../server/utils/services/personalBestBackfill'

/** One-time background backfill of personal bests from historical workout streams. */
export const backfillPersonalBestsTask = task({
  id: 'backfill-personal-bests',
  maxDuration: 300,
  run: async ({ userId }: { userId: string }) => {
    const result = await backfillPersonalBestsForUser(userId)
    logger.log('Personal bests backfill finished', { userId, ...result })
    return { success: true, ...result }
  }
})
