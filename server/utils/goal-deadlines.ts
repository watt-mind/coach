import type { Prisma } from '@prisma/client'
import { eventLastDay, type EventDates } from '../../shared/event-dates'
import { prisma } from './db'
import { formatStoredDay, getUserTimezone } from './date'

function latestEventDay(events: EventDates[]) {
  return events.map(eventLastDay).sort().at(-1)!
}

const GOAL_SELECT = {
  id: true,
  type: true,
  targetDate: true,
  eventDate: true,
  events: { select: { id: true, date: true, endDate: true } }
} satisfies Prisma.GoalSelect

/**
 * Runs a change that can move, delete, link or unlink an event, and moves the goal deadlines that
 * were derived from the goal's events along with it. A deadline the athlete set to another day
 * stays, and so does the deadline of a goal left without events, until an event goal gets its next
 * event. A plan that ends on the old deadline or on the day of a moved event follows too, unless it
 * has ended. `where` finds the changed event, if it exists already, and `linkedGoalIds` names the
 * goals the change links it to.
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
    if (!events?.length) continue
    // An event goal is never created without events, so it has lost them and kept their last day.
    const keptDate = goal.type === 'EVENT' ? (goal.eventDate ?? goal.targetDate) : null
    const oldDay = goal.events.length
      ? latestEventDay(goal.events)
      : keptDate && formatStoredDay(keptDate, timezone)
    if (!oldDay) continue
    const newDay = latestEventDay(events)

    const data: Prisma.GoalUpdateInput = {}
    for (const field of ['targetDate', 'eventDate'] as const) {
      const stored = goal[field]
      if (oldDay !== newDay && stored && formatStoredDay(stored, timezone) === oldDay) {
        data[field] = new Date(newDay)
      }
    }
    if (Object.keys(data).length) await tx.goal.update({ where: { id: goal.id }, data })

    // A plan can also end on an earlier race of the goal.
    const daysWithEvents = new Set(events.map(eventLastDay))
    const movedDays = new Map<string, string>()
    for (const event of goal.events) {
      const day = eventLastDay(event)
      const moved = events.find(({ id }) => id === event.id)
      if (moved && !daysWithEvents.has(day)) movedDays.set(day, eventLastDay(moved))
    }
    if (oldDay !== newDay) movedDays.set(oldDay, newDay)
    if (movedDays.size === 0) continue

    const plans = await tx.trainingPlan.findMany({
      where: { userId, goalId: goal.id, status: { in: ['ACTIVE', 'DRAFT'] }, isTemplate: false },
      select: { id: true, targetDate: true }
    })
    for (const plan of plans) {
      const day = plan.targetDate && movedDays.get(formatStoredDay(plan.targetDate, timezone))
      if (!day) continue
      await tx.trainingPlan.update({
        where: { id: plan.id },
        data: { targetDate: new Date(day) }
      })
    }
  }

  return result
}
