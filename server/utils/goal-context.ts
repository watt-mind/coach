import { eventLastDay, type EventDates } from '../../shared/event-dates'
import { formatStoredDay } from './date'

type GoalDateFields = {
  type?: string | null
  eventDate?: Date | null
  targetDate?: Date | null
  events?: EventDates[]
}

/**
 * The day of a race that the athlete typed. An event goal without a linked race keeps it in one of
 * its two dates: the API stores the deadline of an event goal only as `targetDate`.
 */
export function goalRaceDate(goal: GoalDateFields): Date | null {
  if (goal.eventDate) return goal.eventDate
  return (goal.type === 'EVENT' && !goal.events?.length && goal.targetDate) || null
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
    // An event goal without a date of its own is over when its races are.
    if (!relevantDate && !(goal.type === 'EVENT' && goal.events?.length)) return true
    // The mobile app stores the first day of a race, which can take several days, or the day of one
    // of several races.
    if (goal.events?.some((event) => eventLastDay(event) >= localToday)) return true
    if (!relevantDate) return false
    return formatStoredDay(new Date(relevantDate), timezone) >= localToday
  })
}
