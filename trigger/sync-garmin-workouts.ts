import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { syncSentGarminWorkouts } from '../server/utils/garmin-training-publish'

// A plain `task()`: cw:worker schedules it from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const syncGarminWorkoutsCron = task({
  id: 'sync-garmin-workouts-cron',
  maxDuration: 600,
  run: async () => {
    const result = await syncSentGarminWorkouts()
    logger.log('Updated the workouts sent to Garmin', result)
    return { success: true, ...result }
  }
})
