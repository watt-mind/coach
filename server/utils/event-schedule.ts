import { createError } from 'h3'
import { eventDayCount, eventLastDay, type EventDates } from '../../shared/event-dates'

const MAX_EVENT_DAYS = 366

/** The last day to store. Null for an event on one day, undefined when none was sent. */
export function parseEventEndDate(
  date: Date,
  endDate: string | null | undefined
): Date | null | undefined {
  if (endDate === undefined) return undefined
  if (!endDate) return null

  const end = new Date(endDate)
  const lastDay = Number.isNaN(end.getTime()) ? '' : end.toISOString().slice(0, 10)
  const firstDay = date.toISOString().slice(0, 10)
  if (lastDay < firstDay) {
    throw createError({ statusCode: 400, message: 'The event cannot end before it starts' })
  }
  const stored = new Date(`${lastDay}T00:00:00Z`)
  if (eventDayCount({ date, endDate: stored }) > MAX_EVENT_DAYS) {
    throw createError({
      statusCode: 400,
      message: `An event can take at most ${MAX_EVENT_DAYS} days`
    })
  }
  return lastDay === firstDay ? null : stored
}

/** Events that have not ended before `today`, including those under way. */
export function notEndedEventWhere(today: Date) {
  return { OR: [{ date: { gte: today } }, { endDate: { gte: today } }] }
}

/** Event days are kept in UTC, so an event counts until the end of its last UTC day. */
export function startOfUtcToday(): Date {
  return new Date(new Date().setUTCHours(0, 0, 0, 0))
}

/** For AI prompts, e.g. "2026-05-01 to 2026-05-03 (3 days in a row)". */
export function describeEventDates(event: EventDates): string {
  const firstDay = new Date(event.date).toISOString().slice(0, 10)
  const days = eventDayCount(event)
  return days > 1 ? `${firstDay} to ${eventLastDay(event)} (${days} days in a row)` : firstDay
}

/** Prompt advice for events over several days; empty when there are none. */
export function multiDayEventGuidance(events: EventDates[] | null | undefined): string {
  if (!events?.some((event) => eventDayCount(event) > 1)) return ''
  return 'Events over several days: prepare for them with long sessions on back-to-back days and fueling practice in the build-up. Plan no other training on any day of the event, taper before its first day, and count the recovery from its last day.'
}

/** Prisma arguments for a goal's `events` relation: only those over several days. */
export function multiDayGoalEvents(userId: string) {
  return {
    where: { userId, endDate: { not: null } },
    select: { title: true, date: true, endDate: true }
  }
}

/** For the goal lists in AI prompts; each event adds `separator` and its days. */
export function describeMultiDayGoalEvents(
  goal: { events?: Array<EventDates & { title: string }> },
  separator: string
): string {
  return (goal.events ?? [])
    .map((e) => `${separator}Event over several days: ${e.title}, ${describeEventDates(e)}`)
    .join('')
}
