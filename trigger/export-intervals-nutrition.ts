import { task, logger } from '@trigger.dev/sdk/v3'
import { exportNutritionToIntervals } from '../server/utils/services/intervalsNutritionExport'

// A plain `task()`: cw:worker schedules it from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const exportIntervalsNutritionCron = task({
  id: 'export-intervals-nutrition-cron',
  run: async () => {
    const result = await exportNutritionToIntervals()
    logger.log('Sent logged nutrition to Intervals.icu', result)
    return { success: true, ...result }
  }
})
