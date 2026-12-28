import { parseDate } from '@internationalized/date'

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
