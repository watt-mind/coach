import { getUserLocalDate } from '../date'

/**
 * Calendar day a plan starts on, as UTC midnight, or null when the value is no date.
 *
 * Clients send YYYY-MM-DD, or a timestamp. A timestamp at UTC midnight is a calendar day as we store
 * it. Any other one is a moment, usually midnight on the athlete's device, and means their local day.
 */
export function parsePlanStartDate(value: unknown, timezone: string): Date | null {
  const match =
    typeof value === 'string'
      ? /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
          value
        )
      : null
  if (!match) return null

  const day = new Date(match[1]!)
  const moment = new Date(match[0])
  // Date rolls 2026-02-30 over into March, so the calendar day has to round-trip.
  if (
    Number.isNaN(day.getTime()) ||
    Number.isNaN(moment.getTime()) ||
    day.toISOString().slice(0, 10) !== match[1]
  ) {
    return null
  }
  const isCalendarDay = moment.getTime() % 86_400_000 === 0
  return isCalendarDay ? moment : getUserLocalDate(timezone, moment)
}
