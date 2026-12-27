import { toZonedTime } from 'date-fns-tz'
import { fromDate } from '@internationalized/date'

/** Format time-only patterns on a fixed day so a gap in the host's clock cannot move the hour. */
export function dateForFormat(date: Date, timezone: string, pattern: string) {
  if (!/^[Hhmsa: ]+$/.test(pattern)) return toZonedTime(date, timezone)
  const { hour, minute, second, millisecond } = fromDate(date, timezone)
  return new Date(2000, 0, 1, hour, minute, second, millisecond)
}
