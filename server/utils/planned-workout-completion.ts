import { createError } from 'h3'
import { getUserLocalDate } from './date'

/** Throws when the day of the planned workout has not begun yet. */
export function assertNotOnFutureDay(plannedWorkout: { date: Date }, timezone: string) {
  // UTC is also what athletes without a time zone get, such as those who only use the mobile app.
  // Their today can already be the next day, so only a day that has begun nowhere is refused.
  const today = getUserLocalDate(timezone === 'UTC' ? 'Pacific/Kiritimati' : timezone)
  if (plannedWorkout.date > today) {
    throw createError({
      statusCode: 400,
      message: 'A workout on a future day cannot be marked as done.'
    })
  }
}
