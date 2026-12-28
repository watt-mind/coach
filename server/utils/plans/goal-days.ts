import type { Prisma } from '@prisma/client'
import { eventLastDay } from '../../../shared/event-dates'
import { addUtcDays } from './insert-weeks'
import { parsePlanStartDate } from './start-date'

export interface GoalDates {
  targetDate: Date | null
  eventDate: Date | null
  events: Array<{ date: Date; endDate?: Date | null }>
}

const calendarDay = (value: Date, timezone: string) =>
  parsePlanStartDate(value.toISOString(), timezone)!

/** The last day of the races of a goal, or its target date without any; null when it has none. */
export function findLastGoalDay(goal: GoalDates, timezone: string): Date | null {
  const raceDays = [
    ...(goal.eventDate ? [calendarDay(goal.eventDate, timezone)] : []),
    ...goal.events.map((event) => new Date(eventLastDay(event)))
  ]
  if (raceDays.length === 0) return goal.targetDate && calendarDay(goal.targetDate, timezone)
  return new Date(Math.max(...raceDays.map((day) => day.getTime())))
}

/** Whether a plan ending on `date` ends on the goal's own day, not after a number of weeks. */
export function isGoalDay(date: Date, goal: GoalDates, timezone: string): boolean {
  const dayTime = (value: Date) => calendarDay(value, timezone).getTime()
  return [
    ...[goal.targetDate, goal.eventDate].flatMap((day) => (day ? [dayTime(day)] : [])),
    ...goal.events.map((event) => new Date(eventLastDay(event)).getTime())
  ].includes(dayTime(date))
}

/** Sets the end of a plan after a change of its length. One that ends on a day of its goal keeps it. */
export async function updatePlanEnd(
  tx: Prisma.TransactionClient,
  userId: string,
  planId: string,
  timezone: string
) {
  const plan = await tx.trainingPlan.findFirst({
    where: { id: planId, userId },
    select: {
      startDate: true,
      targetDate: true,
      isTemplate: true,
      blocks: { select: { durationWeeks: true } },
      goal: {
        select: {
          targetDate: true,
          eventDate: true,
          events: { where: { userId }, select: { date: true, endDate: true } }
        }
      }
    }
  })
  if (!plan?.startDate || plan.isTemplate) return
  if (plan.targetDate && plan.goal && isGoalDay(plan.targetDate, plan.goal, timezone)) return
  const weeks = plan.blocks.reduce((sum, block) => sum + block.durationWeeks, 0)
  await tx.trainingPlan.update({
    where: { id: planId },
    data: { targetDate: addUtcDays(plan.startDate, weeks * 7) }
  })
}
