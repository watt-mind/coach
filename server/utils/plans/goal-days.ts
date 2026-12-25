import { eventLastDay } from '../../../shared/event-dates'
import { parsePlanStartDate } from './start-date'

export interface GoalDates {
  targetDate: Date | null
  eventDate: Date | null
  events: Array<{ date: Date; endDate?: Date | null }>
}

/** Whether a plan ending on `date` ends on the goal's own day, not after a number of weeks. */
export function isGoalDay(date: Date, goal: GoalDates, timezone: string): boolean {
  const calendarDay = (value: Date) => parsePlanStartDate(value.toISOString(), timezone)!.getTime()
  return [
    ...[goal.targetDate, goal.eventDate].flatMap((day) => (day ? [calendarDay(day)] : [])),
    ...goal.events.map((event) => new Date(eventLastDay(event)).getTime())
  ].includes(calendarDay(date))
}
