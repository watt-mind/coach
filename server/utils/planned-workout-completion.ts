import { createError } from 'h3'
import { getUserLocalDate } from './date'

/**
 * The last day that can be today for the athlete. UTC is also what athletes without a time zone get,
 * such as those who only use the mobile app. Their today can already be the next day.
 */
export function getLastBegunDay(timezone: string): Date {
  return getUserLocalDate(timezone === 'UTC' ? 'Pacific/Kiritimati' : timezone)
}

/** Throws when the day of the planned workout has not begun yet. */
export function assertNotOnFutureDay(plannedWorkout: { date: Date }, timezone: string) {
  if (plannedWorkout.date > getLastBegunDay(timezone)) {
    throw createError({
      statusCode: 400,
      message: 'A workout on a future day cannot be marked as done.'
    })
  }
}
