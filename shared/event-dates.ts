/** Dates of racing events. Both are calendar days read in UTC; `endDate` is the last day. */
export interface EventDates {
  date: Date | string
  endDate?: Date | string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

function day(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 10)
}

/**
 * Whole days from one calendar day to another, read in UTC: the time of day does not count, so
 * tomorrow is 1 at every hour and across a clock change.
 */
export function calendarDaysBetween(from: Date | string, to: Date | string): number {
  return Math.round((Date.parse(day(to)) - Date.parse(day(from))) / DAY_MS)
}

/** The last day as YYYY-MM-DD: the first one, unless the event takes several days. */
export function eventLastDay(event: EventDates): string {
  const first = day(event.date)
  const last = event.endDate ? day(event.endDate) : first
  return last > first ? last : first
}

export function eventDayCount(event: EventDates): number {
  return calendarDaysBetween(event.date, eventLastDay(event)) + 1
}

/** Whether `today` (YYYY-MM-DD) is one of the days of an event over several days. */
export function isMultiDayEventRunning(event: EventDates, today: string): boolean {
  return eventDayCount(event) > 1 && day(event.date) <= today && today <= eventLastDay(event)
}

/** The end that keeps the event's length when only its first day moves. */
export function movedEventEnd(event: EventDates, newDate: Date): Date | null {
  const days = eventDayCount(event)
  return days > 1 ? new Date(Date.parse(day(newDate)) + (days - 1) * DAY_MS) : null
}

/** Every day of the event as YYYY-MM-DD. */
export function eventDays(event: EventDates): string[] {
  const first = Date.parse(day(event.date))
  return Array.from({ length: eventDayCount(event) }, (_, i) => day(new Date(first + i * DAY_MS)))
}
