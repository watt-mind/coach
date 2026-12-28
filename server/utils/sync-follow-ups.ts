import { withFuelingRefresh } from './nutrition/refresh-stored-fueling'
import { withWorkoutDeduplication } from './trigger-workout-deduplication'

/** What follows the sync of a provider that brings workouts, for the run function of its task. */
export function withSyncFollowUps<
  P extends { userId: string; partOfSyncAll?: boolean },
  R extends { counts?: { workouts?: number } }
>(action: string, runSync: (payload: P) => Promise<R>) {
  return withFuelingRefresh(action, withWorkoutDeduplication(runSync))
}
