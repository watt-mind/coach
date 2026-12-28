import {
  pbDetectionService,
  type ClearedBackfillMarker,
  type RecordRebuild
} from './services/pbDetectionService'
import { dispatchTask } from './task-dispatcher'

/**
 * Has records worked out again outside the request. The transaction that changed them cleared the
 * backfill marker, so without this job the next visit of the records rebuilds them all.
 */
export async function queueRecordRebuild(userId: string, rebuild: RecordRebuild) {
  await dispatchTask(
    'rebuild-personal-bests',
    { userId, mode: 'rebuild', ...rebuild },
    { concurrencyKey: userId, tags: [`user:${userId}`] }
  ).catch((error) => {
    console.error('[RecordRebuild] Failed to enqueue personal best rebuild:', error)
  })
}

/**
 * Has the records that the visible workout cannot show worked out again. `clearedMarker` is from the
 * transaction that moved the records to it.
 */
export async function queueUnsupportedRecords(
  userId: string,
  primaryId: string,
  clearedMarker?: ClearedBackfillMarker
) {
  const rebuild = await pbDetectionService.removeUnsupported(userId, primaryId, clearedMarker)
  if (rebuild.types.length > 0) await queueRecordRebuild(userId, rebuild)
}
