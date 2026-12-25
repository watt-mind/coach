import { task, logger } from '@trigger.dev/sdk/v3'
import {
  reconcileExpiredStorePlans,
  revenueCatConfigFromEnv
} from '../server/utils/expired-store-plans'

// A plain `task()`: cw:worker schedules it from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const reconcileExpiredStorePlansCron = task({
  id: 'reconcile-expired-store-plans-cron',
  run: async () => {
    const config = revenueCatConfigFromEnv()
    if (!config.revenueCatSecretApiKey) {
      logger.warn('REVENUECAT_SECRET_API_KEY is not set, so store plans are not checked')
      return { success: true, skipped: true }
    }

    const result = await reconcileExpiredStorePlans(config)
    if (result.failed > 0) logger.warn('Some store plans could not be checked', result)
    else logger.log('Checked store plans that are past their end', result)
    return { success: true, ...result }
  }
})
