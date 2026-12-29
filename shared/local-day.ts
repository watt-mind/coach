import { parseDate } from '@internationalized/date'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'

/** First instant of a calendar day, including days when the clock skips midnight. */
export function getStartOfLocalDateUTC(timezone: string, dateStr: string): Date {
  try {
    return parseDate(dateStr).toDate(timezone)
  } catch {
    // An unknown zone falls back to UTC. An impossible date stays invalid.
    const day = new Date(`${dateStr}T00:00:00Z`)
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === dateStr
      ? day
      : new Date(Number.NaN)
  }
}

/**
 * The time of food on the day it is stored in. Copied food, and food logged in another time zone,
 * can hold an instant of another local day: only its clock time counts then.
 */
export function anchorToLocalDay(at: Date, dateStr: string, timezone: string): Date {
  try {
    if (formatInTimeZone(at, timezone, 'yyyy-MM-dd') === dateStr) return at
    return fromZonedTime(`${dateStr}T${formatInTimeZone(at, timezone, 'HH:mm:ss')}`, timezone)
  } catch {
    return at
  }
}
