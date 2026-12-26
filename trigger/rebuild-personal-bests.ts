import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { pbDetectionService } from '../server/utils/services/pbDetectionService'
import { userPersonalBestsQueue } from './queues'

export interface RebuildPersonalBestsPayload {
  userId: string
  mode: 'backfill' | 'rebuild' | 'reconcile'
  types?: string[]
  reconcileWorkoutId?: string
  detectWorkoutId?: string
}

export const rebuildPersonalBestsTask = task({
  id: 'rebuild-personal-bests',
  queue: userPersonalBestsQueue,
  maxDuration: 300,
  run: async (payload: RebuildPersonalBestsPayload) => {
    if (payload.mode === 'backfill') {
      const processed = await pbDetectionService.backfillUserPBs(payload.userId)
      logger.log('Backfilled personal bests', { userId: payload.userId, processed })
      return { success: true, mode: 'backfill', processed }
    }

    if (payload.mode === 'reconcile') {
      if (payload.reconcileWorkoutId) {
        await pbDetectionService.reconcileWorkout(payload.userId, payload.reconcileWorkoutId)
      }
      if (payload.detectWorkoutId) {
        await pbDetectionService.detectPBs(payload.detectWorkoutId)
      }
      logger.log('Reconciled personal bests', {
        userId: payload.userId,
        reconcileWorkoutId: payload.reconcileWorkoutId,
        detectWorkoutId: payload.detectWorkoutId
      })
      return { success: true, mode: 'reconcile' }
    }

    const rebuilt = await pbDetectionService.rebuildPBs(payload.userId, payload.types || [])
    if (payload.detectWorkoutId) await pbDetectionService.detectPBs(payload.detectWorkoutId)
    logger.log('Rebuilt personal bests', {
      userId: payload.userId,
      types: payload.types?.length || 0,
      rebuilt
    })
    return { success: rebuilt, mode: 'rebuild' }
  }
})
