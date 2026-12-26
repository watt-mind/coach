import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { recalculateStressAfterRecentChanges } from '../server/utils/calculate-workout-stress'

/** Runs once after an import or sync, see calculateWorkoutStress. */
export const recalculateTrainingLoadTask = task({
  id: 'recalculate-training-load',
  maxDuration: 300,
  // The usual cause is a busy database, which a retry within seconds meets again.
  retry: {
    maxAttempts: 4,
    factor: 5,
    minTimeoutInMs: 60_000,
    maxTimeoutInMs: 1_800_000,
    randomize: true
  },
  run: async ({ userId, from }: { userId: string; from?: string }) => {
    const workoutCount = await recalculateStressAfterRecentChanges(
      userId,
      from ? new Date(from) : undefined
    )
    logger.log('Recalculated training load', { userId, workoutCount })
    return { success: true, workoutCount }
  }
})
