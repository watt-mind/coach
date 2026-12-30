import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { eventDayCount, eventDays, eventLastDay, type EventDates } from '../../shared/event-dates'
import { TAPER_DAYS } from '../../shared/race-plan'
import { NO_RACE_TYPE } from '../../shared/race-types'
import {
  getTimestampDateKey,
  getUserLocalDate,
  getUserTimezone,
  startsWithImpossibleDay
} from './date'

const MAX_EVENT_DAYS = 366

/** The longest stage races take three weeks. */
export const MAX_STAGE_RACE_DAYS = 21

type RankedEvent = EventDates & { priority?: string | null; subType?: string | null }

/**
 * Without a priority, an event of the type "Other" or a longer one is rather a holiday or a camp, and
 * training goes on. The type is read from `subType`, because an import without a sport has the
 * `type` "Other" too.
 */
export function isRacing(event: RankedEvent): boolean {
  if (event.priority) return true
  return event.subType !== NO_RACE_TYPE && eventDayCount(event) <= MAX_STAGE_RACE_DAYS
}

/** Whether a race that has not ended is close enough to `today`, a stored day, to change its training. */
export function isRaceNear(event: RankedEvent, today: Date): boolean {
  const days = event.priority === 'C' ? 1 : TAPER_DAYS
  // Some events are stored at noon of their day.
  return (
    isRacing(event) && event.date < new Date(today.getTime() + (days + 1) * 24 * 60 * 60 * 1000)
  )
}

/** A typed start time as HH:MM, from "7:30" or "7:30 PM" too. Null when it is no time of day. */
export function parseEventStartTime(value: string): string | null {
  const text = value.trim()
  if (!text) return ''

  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?(?:\s*([ap])\.?m\.?)?$/i.exec(text)
  if (!match) return null

  const [, hourText, minutes, half] = match
  let hour = Number(hourText)
  if (half) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0)
  }
  return hour > 23 ? null : `${String(hour).padStart(2, '0')}:${minutes}`
}

export function invalidStartTime() {
  return createError({
    statusCode: 400,
    message: 'Enter the start time as HH:MM, for example 07:30.'
  })
}

/**
 * The calendar day that a client sent for a race, at UTC midnight as it is stored. A date alone, a
 * time without a zone and a time with an offset name the day as written, and so do midnight, noon and
 * the last second of a day in UTC, which stand for a day in our clients and in stored events. Any
 * other moment in UTC is usually midnight on the athlete's device and means their local day.
 */
export async function readEventDay(userId: string, value: string | Date): Promise<Date> {
  const text = typeof value === 'string' ? value.trim() : value.toISOString()
  const moment = new Date(text)
  if (Number.isNaN(moment.getTime()) || startsWithImpossibleDay(text)) {
    throw createError({ statusCode: 400, message: 'Invalid date' })
  }
  const written = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(text)?.[1]
  const isUtc = /(?:Z|[+-]00:?00)$/i.test(text)
  if (written && !isUtc) return new Date(written)
  const isDayMarker =
    moment.getTime() % (12 * 60 * 60 * 1000) === 0 ||
    moment.toISOString().slice(11, 19) === '23:59:59'
  if (isDayMarker) return new Date(moment.toISOString().slice(0, 10))
  return getUserLocalDate(await getUserTimezone(userId), moment)
}

/** The last day to store. Null for an event on one day, undefined when none was sent. */
export function parseEventEndDate(
  date: Date,
  endDate: Date | '' | null | undefined
): Date | null | undefined {
  if (endDate === undefined) return undefined
  if (!endDate) return null

  const lastDay = endDate.toISOString().slice(0, 10)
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
export function multiDayEventGuidance(events: RankedEvent[] | null | undefined): string {
  if (!events?.some((event) => eventDayCount(event) > 1 && isRacing(event))) return ''
  return 'Events over several days: prepare for them with long sessions on back-to-back days and fueling practice in the build-up. Plan no other training on any day of the event, taper before its first day, and count the recovery from its last day.'
}

/** The calendar days (YYYY-MM-DD) between two days, both included, on which the athlete races. */
export async function loadEventDays(
  db: Pick<Prisma.TransactionClient, 'event'>,
  userId: string,
  from: Date,
  until: Date
): Promise<Set<string>> {
  // Some events are stored at noon of their day.
  const end = new Date(until.getTime() + 24 * 60 * 60 * 1000)
  const events = await db.event.findMany({
    where: { userId, ...notEndedEventWhere(from), date: { lt: end } },
    select: { date: true, endDate: true, priority: true, subType: true }
  })
  return new Set(events.filter(isRacing).flatMap(eventDays))
}

/** What AI prompts say about a race. */
export const RACE_SELECT = {
  title: true,
  date: true,
  endDate: true,
  priority: true,
  type: true,
  subType: true,
  distance: true,
  elevation: true,
  expectedDuration: true,
  terrain: true
} satisfies Prisma.EventSelect

export type Race = EventDates & {
  title: string
  priority?: string | null
  type?: string | null
  subType?: string | null
  distance?: number | null
  elevation?: number | null
  expectedDuration?: number | null
  terrain?: string | null
}

/** Prisma arguments for a goal's `events` relation in AI contexts. */
export function goalRaces(userId: string) {
  return { where: { userId }, orderBy: { date: 'asc' }, select: RACE_SELECT } as const
}

export function describeRacePriority(priority: string | null | undefined): string {
  return priority ? `Priority ${priority}` : 'No priority'
}

/** One line about a race for AI prompts, with only what is known about it. */
export function describeRace(race: Race): string {
  const sport = [...new Set([race.type, race.subType])].filter(Boolean).join(', ')
  return [
    `[${describeRacePriority(race.priority)}] ${race.title}: ${describeEventDates(race)}`,
    sport,
    race.distance && `${race.distance} km`,
    race.elevation && `${race.elevation} m of climbing`,
    race.expectedDuration && `expected time ${Number(race.expectedDuration.toFixed(2))} h`,
    race.terrain && `terrain: ${race.terrain}`
  ]
    .filter(Boolean)
    .join(', ')
}

/** For the goal lists in AI prompts; each race of the goal adds `separator` and its line. */
export function describeGoalRaces(
  goal: { events?: Race[] },
  separator: string,
  timezone: string
): string {
  const today = getTimestampDateKey(new Date(), timezone)
  return (goal.events ?? [])
    .map((race) => {
      const isOver = eventLastDay(race) < today
      return `${separator}Race: ${describeRace(race)}${isOver ? ' (already over)' : ''}`
    })
    .join('')
}

/**
 * The stored AI context of a goal. The goal forms used to copy the facts of a race into it, which
 * go stale when the race changes, so they are left out for a goal with races.
 */
export function goalContextText(goal: { aiContext?: string | null; events?: unknown[] }): string {
  const text = goal.aiContext ?? ''
  const copied = goal.events?.length
    ? / ?\b(?:Race Type: .*?|Distance: \S+km|Elevation: \S+m|Terrain: .*?|Expected Duration: \S+h)\.(?=\s|$)/g
    : / ?\b(?:Distance|Elevation|Terrain|Expected Duration): (?:null|undefined)(?:km|m|h)?\.(?=\s|$)/g
  return text.replace(copied, '').trim()
}

/** Prisma arguments for a goal's `events` relation: only those over several days. */
export function multiDayGoalEvents(userId: string) {
  return {
    where: { userId, endDate: { not: null } },
    select: { title: true, date: true, endDate: true }
  }
}
