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

/** Food from up to this long after midnight can belong to the evening before. */
const LATE_EVENING_MS = 4 * 60 * 60 * 1000

/** The midnight that ends a local day, when this instant is soon after it: a late dinner at 00:20. */
export function midnightBefore(at: Date, dateStr: string, timezone: string): Date | null {
  const nextDay = new Date(Date.parse(`${dateStr}T00:00:00Z`) + 24 * 60 * 60 * 1000)
  if (Number.isNaN(nextDay.getTime())) return null
  const midnight = getStartOfLocalDateUTC(timezone, nextDay.toISOString().slice(0, 10))
  const passed = at.getTime() - midnight.getTime()
  return passed >= 0 && passed < LATE_EVENING_MS ? midnight : null
}

/**
 * The time of food within the day it is stored in. Food from soon after its midnight was the end of
 * that day. Copied food, and food logged in another time zone, can hold an instant of another local
 * day: only its clock time counts then.
 */
export function anchorToLocalDay(at: Date, dateStr: string, timezone: string): Date {
  try {
    if (formatInTimeZone(at, timezone, 'yyyy-MM-dd') === dateStr) return at
    const midnight = midnightBefore(at, dateStr, timezone)
    if (midnight) return new Date(midnight.getTime() - 60_000)
    return fromZonedTime(`${dateStr}T${formatInTimeZone(at, timezone, 'HH:mm:ss')}`, timezone)
  } catch {
    return at
  }
}
