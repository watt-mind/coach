import type { Prisma } from '@prisma/client'
import { eventLastDay, type EventDates } from '../../shared/event-dates'
import { prisma } from './db'
import { formatStoredDay, getUserTimezone } from './date'

function latestEventDay(events: EventDates[]) {
  return events.map(eventLastDay).sort().at(-1)!
}

const GOAL_SELECT = {
  id: true,
  targetDate: true,
  eventDate: true,
  events: { select: { id: true, date: true, endDate: true } }
} satisfies Prisma.GoalSelect

/**
 * Runs a change that can move, delete, link or unlink an event, and moves the goal deadlines that
 * were derived from the goal's events along with it. A deadline the athlete set to another day
 * stays, and so does the deadline of a goal left without events. `where` finds the changed event,
 * if it exists already, and `linkedGoalIds` names the goals the change links it to.
 */
export async function keepGoalDeadlines<T>(
  userId: string,
  where: Prisma.EventWhereInput | null,
  change: () => Promise<T>,
  tx: Prisma.TransactionClient = prisma,
  linkedGoalIds: string[] = []
): Promise<T> {
  const affected: Prisma.GoalWhereInput[] = []
  if (where) affected.push({ events: { some: { ...where, userId } } })
  if (linkedGoalIds.length) affected.push({ id: { in: linkedGoalIds } })

  const before = affected.length
    ? await tx.goal.findMany({ where: { userId, OR: affected }, select: GOAL_SELECT })
    : []

  const result = await change()
  if (!before?.length) return result

  const after = await tx.goal.findMany({
    where: { userId, id: { in: before.map(({ id }) => id) } },
    select: GOAL_SELECT
  })

  const timezone = await getUserTimezone(userId)
  for (const goal of before) {
    const events = after.find(({ id }) => id === goal.id)?.events
    if (!goal.events.length || !events?.length) continue
    const oldDay = latestEventDay(goal.events)
    const newDay = latestEventDay(events)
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
