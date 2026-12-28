import { Prisma } from '@prisma/client'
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

/** Whether the session was skipped before the athlete marked it as done without an activity. */
export const wasSkippedBeforeDone = (structure: unknown) =>
  Boolean((structure as any)?.wasSkippedBeforeDone)

/**
 * The structure with or without that mark, so that undoing the completion skips the session again.
 * A session without steps gets a structure with only the mark, until it is taken off.
 */
export function markSkippedBeforeDone(structure: unknown, wasSkipped: boolean) {
  const { wasSkippedBeforeDone: _previous, ...rest } = (structure ?? {}) as Record<string, any>
  if (wasSkipped) return { ...rest, wasSkippedBeforeDone: true }
  return Object.keys(rest).length > 0 ? rest : Prisma.DbNull
}
