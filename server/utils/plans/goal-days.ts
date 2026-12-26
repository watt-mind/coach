import { eventLastDay } from '../../../shared/event-dates'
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
