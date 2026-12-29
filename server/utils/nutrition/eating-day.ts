import { anchorToLocalDay } from '../../../shared/local-day'
import { getTimestampDateKey, parseDateTimeInTimezone } from '../date'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * When a logged item was eaten, on the day it is stored in (UTC midnight). Yazio stores local times
 * without an offset.
 */
export function loggedAtOnDay(
  item: { logged_at?: any; date?: any } | null | undefined,
  timezone: string,
  day: Date
): Date | null {
  const at = parseDateTimeInTimezone(item?.logged_at || item?.date, timezone, day)
  return at && anchorToLocalDay(at, day.toISOString().slice(0, 10), timezone)
}

/**
 * The athlete's local day on which a window or a saved meal is eaten. It is planned with the day of
 * its workout (`planDateKey`), but the meal before a ride at 00:30 is eaten the evening before.
 */
export function eatingDateKey(
  windowType: string,
  startsAt: Date | string | null | undefined,
  planDateKey: string,
  timezone: string,
  /** The sessions it is planned around. Whatever names them has the time of its window. */
  sessionIds: string[] = []
) {
  if (String(windowType).startsWith('DAILY_BASE') || !startsAt) return planDateKey
  const start = new Date(startsAt)
  const planDay = Date.parse(`${planDateKey}T00:00:00Z`)
  if (Number.isNaN(start.getTime())) return planDateKey
  // UTC midnight of the day stands for "time unknown" in a meal that was saved without its window.
  if (start.getTime() === planDay && sessionIds.length === 0) return planDateKey

  const localDay = getTimestampDateKey(start, timezone)
  return Math.abs(Date.parse(localDay) - planDay) === DAY_MS ? localDay : planDateKey
}
