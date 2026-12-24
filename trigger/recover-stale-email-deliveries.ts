import { task, logger } from '@trigger.dev/sdk/v3'
import { EmailDeliveryService } from '../server/utils/services/emailDeliveryService'

// A plain `task()`: cw:worker schedules it from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const recoverStaleEmailDeliveriesCron = task({
  id: 'recover-stale-email-deliveries-cron',
  run: async () => {
    if (process.env.DISABLE_EMAILS === 'true') {
      return { success: true, skipped: true }
    }

    const result = await EmailDeliveryService.recoverStaleDeliveries()
    logger.log('Recovered interrupted email deliveries', result)
    return { success: true, ...result }
  }
})
