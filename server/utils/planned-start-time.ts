import { parseEventStartTime } from './event-schedule'

/** A start time as it is stored: HH:MM, so that text sorts like time. Unreadable text stays. */
export function normalizeStartTime(value: string): string {
  return parseEventStartTime(value) || value
}

/**
 * For sessions in the order of the database, which puts a stored "7:30" after "18:00". Sessions
 * without a start time come last on their day, and those at the same time keep their order.
 */
export function sortByStartTime<T extends { date?: Date; startTime?: string | null }>(
  sessions: T[]
): T[] {
  const minuteOf = ({ startTime }: T) => (startTime ? normalizeStartTime(startTime) : '~')
  return [...sessions].sort((a, b) => {
    const days = (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0)
    if (days !== 0) return days
    const [first, second] = [minuteOf(a), minuteOf(b)]
    return first < second ? -1 : first > second ? 1 : 0
  })
}
