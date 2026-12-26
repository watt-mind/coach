import { getUserTimezone } from './date'
import { isFutureWorkoutDay } from './workout-values'

/** Symptoms and notes are about what happened, so their day has begun for the athlete. */
export async function assertNotFutureRecoveryEvent(userId: string, timestamp: Date) {
  if (isFutureWorkoutDay(timestamp, await getUserTimezone(userId))) {
    throw createError({
      statusCode: 400,
      message: 'A recovery event cannot be logged for a future day.'
    })
  }
}
