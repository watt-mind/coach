import { calendarDaysBetween } from '#shared/event-dates'

/** Days from today in `timeZone` to a stored calendar day (UTC midnight). */
export function daysUntilDay(day: string | Date, timeZone: string | null | undefined): number {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: timeZone || undefined })
  return calendarDaysBetween(today, day)
}
