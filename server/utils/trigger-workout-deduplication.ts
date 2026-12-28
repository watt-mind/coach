import { dispatchTask } from './task-dispatcher'
import { isAutomaticWorkoutAnalysisEnabled } from './workout-analysis-enqueue'
import { shouldAutoDeduplicateWorkoutsAfterIngestion } from './ingestion-settings'

/**
 * Returns whether a deduplication was started. The automatic analysis is part of that job, so for
 * an athlete who switched deduplication off, the job runs with only that part.
 */
export async function triggerWorkoutDeduplicationIfEnabled(userId: string): Promise<boolean> {
  const isEnabled = await shouldAutoDeduplicateWorkoutsAfterIngestion(userId)
  if (!isEnabled && !(await isAutomaticWorkoutAnalysisEnabled(userId))) return false

  // A run that is already going may have read the workouts before the newest arrived, so another
  // one always follows. Imports in quick succession share it.
  await dispatchTask(
    'deduplicate-workouts',
    { userId, dryRun: false, automatic: true, ...(!isEnabled && { analysisOnly: true }) },
    {
      concurrencyKey: userId,
      tags: [`user:${userId}`],
      debounce: { key: userId, delaySec: 30 }
    }
  )

  return isEnabled
}

/** Starts a deduplication after a sync of one provider that brought workouts. Never fails the sync. */
export async function deduplicateAfterSync(userId: string): Promise<void> {
  try {
    await triggerWorkoutDeduplicationIfEnabled(userId)
  } catch (error) {
    console.error('Failed to start the workout deduplication:', error)
  }
}

/**
 * `deduplicateAfterSync` for the run function of a sync task. A sync of all providers starts one
 * itself when it is done.
 */
export function withWorkoutDeduplication<
  P extends { userId: string; partOfSyncAll?: boolean },
  R extends { counts?: { workouts?: number } }
>(runSync: (payload: P) => Promise<R>) {
  return async (payload: P): Promise<R> => {
    const result = await runSync(payload)
    if (!payload.partOfSyncAll && (result.counts?.workouts ?? 0) > 0) {
      await deduplicateAfterSync(payload.userId)
    }
    return result
  }
}
