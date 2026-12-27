import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import {
  pbDetectionService,
  type ClearedBackfillMarker
} from '../server/utils/services/pbDetectionService'
import { userPersonalBestsQueue } from './queues'

export interface RebuildPersonalBestsPayload {
  userId: string
  mode: 'backfill' | 'rebuild' | 'reconcile'
  types?: string[]
  reconcileWorkoutId?: string
  detectWorkoutId?: string
  /** From the transaction that removed the records: put back once they are worked out again. */
  clearedMarker?: ClearedBackfillMarker
}

export const rebuildPersonalBestsTask = task({
  id: 'rebuild-personal-bests',
  queue: userPersonalBestsQueue,
  maxDuration: 300,
  run: async (payload: RebuildPersonalBestsPayload) => {
    if (payload.mode === 'backfill') {
      // A profile read during the rebuild after a deletion queues one that is no longer due.
      const user = await prisma.user.findUnique({
        where: { id: payload.userId },
        select: { personalBestsBackfilledAt: true, runningRecordsV1At: true }
      })
      // A worker of an older version advances only the shared marker; its run times are outdated.
      if (
        user?.personalBestsBackfilledAt &&
        user.personalBestsBackfilledAt.getTime() === user.runningRecordsV1At?.getTime()
      ) {
        return { success: true, mode: 'backfill', processed: 0 }
      }
      const processed = await pbDetectionService.backfillUserPBs(payload.userId)
      logger.log('Backfilled personal bests', { userId: payload.userId, processed })
      return { success: true, mode: 'backfill', processed }
    }

    if (payload.mode === 'reconcile') {
      const { isRebuilt, clearedMarker } = payload.reconcileWorkoutId
        ? await pbDetectionService.reconcileWorkout(
            payload.userId,
            payload.reconcileWorkoutId,
            payload.clearedMarker
          )
        : { isRebuilt: true, clearedMarker: payload.clearedMarker }
      if (payload.detectWorkoutId) {
        await pbDetectionService.detectPBs(payload.detectWorkoutId)
      }
      if (isRebuilt && clearedMarker) {
        await pbDetectionService.restoreBackfillMarker(payload.userId, clearedMarker)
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
    if (rebuilt && payload.clearedMarker) {
      await pbDetectionService.restoreBackfillMarker(payload.userId, payload.clearedMarker)
    }
    logger.log('Rebuilt personal bests', {
      userId: payload.userId,
      types: payload.types?.length || 0,
      rebuilt
    })
    return { success: rebuilt, mode: 'rebuild' }
  }
})
