import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { recalculateStressAfterRecentChanges } from '../server/utils/calculate-workout-stress'

/** Runs once after an import or sync, see calculateWorkoutStress. */
export const recalculateTrainingLoadTask = task({
  id: 'recalculate-training-load',
  maxDuration: 300,
  run: async ({ userId }: { userId: string }) => {
    const workoutCount = await recalculateStressAfterRecentChanges(userId)
    logger.log('Recalculated training load', { userId, workoutCount })
    return { success: true, workoutCount }
  }
})
