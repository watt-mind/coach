import { DEFAULT_TIMEZONE, getUserLocalDate } from '../date'
import { startOfLoadDay } from '../training-stress'

const DAY_MS = 24 * 60 * 60 * 1000

/** A chosen calendar range arrives as UTC midnight to the last millisecond of a UTC day. */
export function isCalendarRange(startDate: Date, endDate: Date) {
  return startDate.getTime() % DAY_MS === 0 && (endDate.getTime() + 1) % DAY_MS === 0
}

export function usableTimezone(timezone: string | null | undefined) {
  if (!timezone) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return timezone
  } catch {
    return DEFAULT_TIMEZONE
  }
}

/** The timestamps that bound a range for records stored as instants, such as workouts. */
export function timestampRange(startDate: Date, endDate: Date, timezone: string) {
  if (!isCalendarRange(startDate, endDate)) return { gte: startDate, lte: endDate }
  // Up to the last millisecond before the next day, as a clock change can skip midnight.
  const dayAfter = new Date(endDate.getTime() + 1)
  return {
    gte: startOfLoadDay(startDate, timezone),
    lte: new Date(startOfLoadDay(dayAfter, timezone).getTime() - 1)
  }
}

/** The first and last calendar day of a range, each as its UTC midnight. */
export function rangeDays(startDate: Date, endDate: Date, timezone: string) {
  const zone = isCalendarRange(startDate, endDate) ? DEFAULT_TIMEZONE : timezone
  return { first: getUserLocalDate(zone, startDate), last: getUserLocalDate(zone, endDate) }
}
