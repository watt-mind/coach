import { eventLastDay, type EventDates } from '../../shared/event-dates'
import { formatStoredDay } from './date'

type GoalDateFields = {
  eventDate?: Date | null
  targetDate?: Date | null
  events?: EventDates[]
}

export function filterGoalsForContext<T extends GoalDateFields>(
  goals: T[] | null | undefined,
  timezone: string = 'UTC',
  referenceDate: Date = new Date()
): T[] {
  if (!goals?.length) return []

  // Callers pass either the current moment or the user's day as UTC midnight.
  const localToday = formatStoredDay(referenceDate, timezone)

  return goals.filter((goal) => {
    const relevantDate = goal.eventDate || goal.targetDate
    if (!relevantDate) return true
    // The mobile app stores the first day of a race, which can take several days, or the day of one
    // of several races.
    if (goal.events?.some((event) => eventLastDay(event) >= localToday)) return true
    return formatStoredDay(new Date(relevantDate), timezone) >= localToday
  })
}
