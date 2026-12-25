import { dispatchTask } from './task-dispatcher'
import { shouldAutoDeduplicateWorkoutsAfterIngestion } from './ingestion-settings'

export async function triggerWorkoutDeduplicationIfEnabled(userId: string): Promise<boolean> {
  if (!(await shouldAutoDeduplicateWorkoutsAfterIngestion(userId))) {
    return false
  }

  // A run that is already going may have read the workouts before the newest arrived, so another
  // one always follows. Imports in quick succession share it.
  await dispatchTask(
    'deduplicate-workouts',
    { userId, dryRun: false },
    {
      concurrencyKey: userId,
      tags: [`user:${userId}`],
      debounce: { key: userId, delaySec: 30 }
    }
  )

  return true
}
