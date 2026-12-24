import { formatStoredDay } from './date'

type GoalDateFields = {
  eventDate?: Date | null
  targetDate?: Date | null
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
    return formatStoredDay(new Date(relevantDate), timezone) >= localToday
  })
}
