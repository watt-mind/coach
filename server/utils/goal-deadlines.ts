import type { Prisma } from '@prisma/client'
import { eventDays, eventLastDay, type EventDates } from '../../shared/event-dates'
import { formatStoredDay, getUserTimezone } from './date'
import { addUtcDays } from './plans/insert-weeks'
import { lockUser } from './user-lock'

const eventFirstDay = (event: EventDates) => eventDays(event)[0]!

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

/** Tells whether a stored deadline is on the first or last day of one of these events. */
export function eventDeadlineTest(events: EventDates[], timezone: string) {
  const days = new Set(events.flatMap((event) => [eventFirstDay(event), eventLastDay(event)]))
  return (date: Date | null) => date !== null && days.has(formatStoredDay(date, timezone))
}

/** An event with the deadlines of its goals and their plans that a move of it can move along. */
export async function loadEventWithDeadlines(
  db: Pick<Prisma.TransactionClient, 'event'>,
  userId: string,
  id: string
) {
  const stored = await db.event.findFirst({
    where: { id, userId },
    include: {
      goals: {
        where: { userId },
        select: {
          ...GOAL_SELECT,
          trainingPlans: {
            where: { userId, status: { in: ['ACTIVE', 'DRAFT'] }, isTemplate: false },
            select: { id: true, targetDate: true }
          }
        }
      }
    }
  })
  if (!stored) return null
  const { goals = [], ...event } = stored
  if (goals.length === 0) return { ...event, deadlines: [] }

  const timezone = await getUserTimezone(userId)
  const deadlines = goals.flatMap((goal) => {
    const isMovable = eventDeadlineTest(goal.events, timezone)
    return [
      { id: goal.id, date: goal.targetDate },
      { id: goal.id, date: goal.eventDate },
      ...goal.trainingPlans.map((plan) => ({ id: plan.id, date: plan.targetDate }))
    ]
      .filter(({ date }) => isMovable(date))
      .map(({ id, date }) => `${id} ${formatStoredDay(date!, timezone)}`)
  })
  return { ...event, deadlines: [...new Set(deadlines)].sort() }
}

/**
 * Takes the days of its deleted races from an event goal and from its plans, which would still
 * prepare for them: without a linked race, the dates of such a goal count as a race that the athlete
 * typed. A date on another day is the athlete's own and stays.
 */
async function forgetRaceDays(
  tx: Prisma.TransactionClient,
  userId: string,
  goal: Prisma.GoalGetPayload<{ select: typeof GOAL_SELECT }>,
  timezone: string
) {
  const raceDays = new Set(goal.events.flatMap(eventDays))
  const isRaceDay = (date: Date | null) =>
    date !== null && raceDays.has(formatStoredDay(date, timezone))

  const data = {
    ...(isRaceDay(goal.targetDate) && { targetDate: null }),
    ...(isRaceDay(goal.eventDate) && { eventDate: null })
  }
  if (Object.keys(data).length) await tx.goal.update({ where: { id: goal.id }, data })

  const plans = await tx.trainingPlan.findMany({
    where: { userId, goalId: goal.id, status: { in: ['ACTIVE', 'DRAFT'] }, isTemplate: false },
    select: {
      id: true,
      startDate: true,
      targetDate: true,
      blocks: { select: { durationWeeks: true } }
    }
  })
  for (const plan of plans) {
    if (!isRaceDay(plan.targetDate)) continue
    const weeks = plan.blocks.reduce((sum, block) => sum + block.durationWeeks, 0)
    // The end of a plan made by its length, which is the date of no goal
    const targetDate = plan.startDate && addUtcDays(plan.startDate, weeks * 7)
    await tx.trainingPlan.update({ where: { id: plan.id }, data: { targetDate } })
  }
}

/**
 * Runs a change that can move, delete, link or unlink an event, and moves the goal deadlines that
 * were derived from the first or last day of the goal's events along with it. A deadline the athlete set to another day
 * stays. An event goal left without events loses their days, see `forgetRaceDays`; other goals keep
 * their deadline. A plan that ends on the old deadline or on the day of a moved event follows too,
 * unless it has ended. `where` finds the changed event, if it exists already, and `linkedGoalIds`
 * names the goals the change links it to.
 */
export async function keepGoalDeadlines<T>(
  userId: string,
  where: Prisma.EventWhereInput | null,
  change: () => Promise<T>,
  tx: Prisma.TransactionClient,
  linkedGoalIds: string[] = []
): Promise<T> {
  // Two races of one goal that change at once must each see the day of the other.
  await lockUser(tx, userId)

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
    const current = after.find(({ id }) => id === goal.id)
    const events = current?.events
    if (!events?.length) {
      if (current?.type === 'EVENT' && goal.events.length > 0) {
        await forgetRaceDays(tx, userId, goal, timezone)
      }
      continue
    }
    // Without events, only the event date tells their last day. A deadline alone can be one that the
    // athlete entered, so it stays.
    const keptDate = goal.type === 'EVENT' ? goal.eventDate : null
    // It lost its date with its earlier race.
    if (goal.type === 'EVENT' && !goal.events.length && !goal.targetDate && !goal.eventDate) {
      const targetDate = new Date(latestEventDay(events))
      await tx.goal.update({ where: { id: goal.id }, data: { targetDate } })
      continue
    }
    const oldDay = goal.events.length
      ? latestEventDay(goal.events)
      : keptDate && formatStoredDay(keptDate, timezone)
    if (!oldDay) continue
    const newDay = latestEventDay(events)

    // A date can also be on an earlier race of the goal. The mobile app stores the first day of a race.
    const movedDays = new Map<string, string>()
    for (const dayOf of [eventFirstDay, eventLastDay]) {
      for (const event of goal.events) {
        const day = dayOf(event)
        const moved = events.find(({ id }) => id === event.id)
        // Its own other end can come to lie on this day; another race there keeps the date.
        const hasOtherEvent = events.some(
          (other) =>
            other.id !== event.id && [eventFirstDay, eventLastDay].some((d) => d(other) === day)
        )
        // The days of a removed race give way to the deadline that the other races leave.
        if (!hasOtherEvent) movedDays.set(day, moved ? dayOf(moved) : newDay)
      }
    }
    if (oldDay !== newDay) movedDays.set(oldDay, newDay)
    for (const [from, to] of movedDays) if (from === to) movedDays.delete(from)

    const data: Prisma.GoalUpdateInput = {}
    for (const field of ['targetDate', 'eventDate'] as const) {
      const stored = goal[field]
      const day = stored && movedDays.get(formatStoredDay(stored, timezone))
      if (day) data[field] = new Date(day)
    }
    if (Object.keys(data).length) await tx.goal.update({ where: { id: goal.id }, data })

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
