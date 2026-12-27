/** Older activities come from a first sync or a backfill, which must not send messages. */
export const WORKOUT_NOTICE_LOOKBACK_MS = 24 * 60 * 60 * 1000

/** Whether an activity is recent enough for a notification or an email about it. */
export function isRecentForNotices(
  workout: { date: Date; durationSec?: number | null; elapsedTimeSec?: number | null },
  accountCreatedAt?: Date | null,
  now = new Date()
): boolean {
  // What was recorded before the account existed can only come from its first import
  if (accountCreatedAt && workout.date < accountCreatedAt) return false
  // From its end, because an ultra can take longer than the lookback
  const seconds = workout.elapsedTimeSec || workout.durationSec || 0
  return now.getTime() - workout.date.getTime() - seconds * 1000 <= WORKOUT_NOTICE_LOOKBACK_MS
}
