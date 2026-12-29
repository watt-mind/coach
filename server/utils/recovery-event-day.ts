import { createError } from 'h3'
import { getUserTimezone } from './date'
import { isFutureWorkoutDay } from './workout-values'

export const FUTURE_RECOVERY_EVENT_ERROR = 'A recovery event cannot be logged for a future day.'

const minuteOf = (date: Date) => Math.floor(date.getTime() / 60_000)

/**
 * Whether an event would be on a day that has not begun for the athlete: symptoms and notes are
 * about what happened. An event `stored` on a wrong day can still be corrected in its other fields;
 * forms send its time back without the seconds.
 */
export function isFutureRecoveryEvent(timestamp: Date, timezone: string, stored?: Date) {
  if (stored && minuteOf(stored) === minuteOf(timestamp)) return false
  return isFutureWorkoutDay(timestamp, timezone)
}

export async function assertNotFutureRecoveryEvent(userId: string, timestamp: Date, stored?: Date) {
  if (isFutureRecoveryEvent(timestamp, await getUserTimezone(userId), stored)) {
    throw createError({ statusCode: 400, message: FUTURE_RECOVERY_EVENT_ERROR })
  }
}
