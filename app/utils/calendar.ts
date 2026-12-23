import { getISOWeek, isSameISOWeek } from 'date-fns'
import { format, toZonedTime } from 'date-fns-tz'
import type { CalendarActivity } from '~/types/calendar'

export interface CalendarResponse {
  activities?: CalendarActivity[]
  nutritionByDate?: Record<string, unknown>
  wellnessByDate?: Record<string, unknown>
}

function formatUtcDateKey(date: string | Date): string {
  return format(toZonedTime(new Date(date), 'UTC'), 'yyyy-MM-dd', { timeZone: 'UTC' })
}

function formatLocalDateKey(date: string | Date, timezone: string): string {
  return format(toZonedTime(new Date(date), timezone), 'yyyy-MM-dd')
}

export function getCalendarActivityDateKey(
  activity: Pick<CalendarActivity, 'source' | 'date'>,
  timezone: string
): string {
  if (activity.source === 'completed') {
    return formatLocalDateKey(activity.date, timezone)
  }

  return formatUtcDateKey(activity.date)
}

export function getCalendarActivities(
  response: CalendarActivity[] | CalendarResponse | null | undefined
): CalendarActivity[] {
  if (Array.isArray(response)) {
    return response
  }

  if (Array.isArray(response?.activities)) {
    return response.activities
  }

  return []
}

/** Move a calendar day (UTC midnight) by whole months, keeping it inside the target month. */
export function shiftCalendarMonth(date: Date, months: number): Date {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1))
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate()
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay))
  return target
}

/** The same calendar day in the runtime's own zone, which is what date-fns reads. */
function toRuntimeDay(date: Date): Date {
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/** ISO week number of a calendar day stored as UTC midnight. */
export function getCalendarWeekNumber(date: Date): number {
  return getISOWeek(toRuntimeDay(date))
}

export function isSameCalendarWeek(left: Date, right: Date): boolean {
  return isSameISOWeek(toRuntimeDay(left), toRuntimeDay(right))
}

export function isSameCalendarMonth(left: Date, right: Date): boolean {
  return (
    left.getUTCFullYear() === right.getUTCFullYear() && left.getUTCMonth() === right.getUTCMonth()
  )
}
