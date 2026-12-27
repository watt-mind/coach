import { fromZonedTime, toZonedTime } from 'date-fns-tz'
import { fromDate, parseDateTime, toCalendarDateTime } from '@internationalized/date'

/** Format time-only patterns on a fixed day so a gap in the host's clock cannot move the hour. */
export function dateForFormat(date: Date, timezone: string, pattern: string) {
  if (!/^[Hhmsa: ]+$/.test(pattern)) return toZonedTime(date, timezone)
  const { hour, minute, second, millisecond } = fromDate(date, timezone)
  return new Date(2000, 0, 1, hour, minute, second, millisecond)
}

export function isKnownClockZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone })
    return true
  } catch {
    return false
  }
}

/** Round-trip local input to reject skipped hours while allowing repeated ones. */
export function parseLocalClockTime(value: string, timezone: string): Date {
  try {
    const local = parseDateTime(value)
    const instant = fromZonedTime(value, timezone)
    const actual = toCalendarDateTime(fromDate(instant, timezone))
    return actual.compare(local) === 0 ? instant : new Date(NaN)
  } catch {
    return new Date(NaN)
  }
}
