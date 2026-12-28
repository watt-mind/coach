/** Older activities come from a first sync or a backfill, which must not send messages. */
export const WORKOUT_NOTICE_LOOKBACK_MS = 24 * 60 * 60 * 1000

/**
 * Whether an activity is recent enough for a notification about it. One that began before the account
 * was created counts as well: an athlete who signs up after a ride waits for its analysis.
 */
export function isRecentForNotices(
  workout: { date: Date; durationSec?: number | null; elapsedTimeSec?: number | null },
  now = new Date()
): boolean {
  // From its end, because an ultra can take longer than the lookback
  const seconds = workout.elapsedTimeSec || workout.durationSec || 0
  return now.getTime() - workout.date.getTime() - seconds * 1000 <= WORKOUT_NOTICE_LOOKBACK_MS
}
