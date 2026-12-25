import type { Prisma } from '@prisma/client'
import { eventLastDay, type EventDates } from '../../shared/event-dates'
import { prisma } from './db'
import { formatStoredDay, getUserTimezone } from './date'

function latestEventDay(events: EventDates[]) {
  return events.map(eventLastDay).sort().at(-1)!
}

/**
 * Runs a change that can move an event, and moves the goal deadlines that were derived from the
 * old date along with it. A deadline the athlete set to another day stays.
 */
export async function keepGoalDeadlines<T>(
  userId: string,
  where: Prisma.EventWhereInput,
  change: () => Promise<T>,
  tx: Prisma.TransactionClient = prisma
): Promise<T> {
  const before = await tx.event.findFirst({
    where: { ...where, userId },
    select: {
      id: true,
      goals: {
        where: { userId },
        select: {
          id: true,
          targetDate: true,
          eventDate: true,
          events: { select: { id: true, date: true, endDate: true } }
        }
      }
    }
  })

  const result = await change()
  if (!before?.goals?.length) return result

  const moved = await tx.event.findFirst({
    where: { id: before.id, userId },
    select: { id: true, date: true, endDate: true, goals: { select: { id: true } } }
  })
  if (!moved) return result

  const timezone = await getUserTimezone(userId)
  for (const goal of before.goals) {
    // The same change can take the event away from a goal.
    if (!moved.goals.some(({ id }) => id === goal.id)) continue
    const oldDay = latestEventDay(goal.events)
    const newDay = latestEventDay(goal.events.map((e) => (e.id === moved.id ? moved : e)))
    if (oldDay === newDay) continue

    const data: Prisma.GoalUpdateInput = {}
    for (const field of ['targetDate', 'eventDate'] as const) {
      const stored = goal[field]
      if (stored && formatStoredDay(stored, timezone) === oldDay) data[field] = new Date(newDay)
    }
    if (Object.keys(data).length) await tx.goal.update({ where: { id: goal.id }, data })
  }

  return result
}
