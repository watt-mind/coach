import type { Prisma } from '@prisma/client'
import { getStartOfLocalDateUTC } from '../../shared/local-day'
import { dateForFormat } from '../../shared/clock-time'
import { toZonedTime, fromZonedTime, format, formatInTimeZone } from 'date-fns-tz'
import { prisma } from './db'
import { startOfWeekUtc } from '../../shared/calendar-week'
import { calendarDaysBetween } from '../../shared/event-dates'
import { ageOn } from '../../shared/age'

export const DEFAULT_TIMEZONE = 'UTC'
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6
}

/**
 * The athlete's age today, in their timezone
 */
export function calculateAge(
  dob: Date | string | null | undefined,
  timezone?: string | null
): number | null {
  return ageOn(dob, getUserLocalDate(timezone || DEFAULT_TIMEZONE))
}

/**
 * Fetch a user's timezone, defaulting to UTC
 */
export async function getUserTimezone(
  userId: string,
  client: Pick<Prisma.TransactionClient, 'user'> = prisma
): Promise<string> {
  if (!userId) return DEFAULT_TIMEZONE

  const user = await client.user.findUnique({
    where: { id: userId },
    select: { timezone: true }
  })
  return user?.timezone || DEFAULT_TIMEZONE
}

/**
 * Get the start of the day in UTC for a specific timezone.
 * Useful for DB queries: "Give me all records that happened 'today' in Tokyo"
 *
 * Example:
 * If it's 10:00 AM UTC (19:00 Tokyo), getting start of day for Tokyo
 * will return 15:00 UTC previous day (00:00 Tokyo).
 */
export function getStartOfDayUTC(timezone: string, date: Date = new Date()): Date {
  return getStartOfLocalDateUTC(timezone, formatUserDate(date, timezone))
}

/**
 * Get the end of the day in UTC for a specific timezone.
 */
export function getEndOfDayUTC(timezone: string, date: Date = new Date()): Date {
  return getEndOfLocalDateUTC(timezone, formatUserDate(date, timezone))
}

/**
 * Get the start of the day N days ago in UTC for a specific timezone.
 */
export function getStartOfDaysAgoUTC(
  timezone: string,
  days: number,
  date: Date = new Date()
): Date {
  const day = shiftUtcCalendarDate(getUserLocalDate(timezone, date), -days)
  return getStartOfLocalDateUTC(timezone, formatDateUTC(day))
}

/**
 * Get the start of the current year in UTC for a specific timezone.
 */
export function getStartOfYearUTC(timezone: string, date: Date = new Date()): Date {
  const year = getUserLocalDate(timezone, date).getUTCFullYear()
  return getStartOfLocalDateUTC(timezone, `${year}-01-01`)
}

/**
 * Format a date in the user's timezone
 */
export function formatUserTime(date: Date, timezone: string, formatStr: string = 'HH:mm'): string {
  try {
    return format(dateForFormat(date, timezone, formatStr), formatStr)
  } catch (e) {
    return format(date, formatStr)
  }
}

const NAIVE_LOCAL_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/
const TIME_ONLY_RE = /^\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/

/**
 * Parse a datetime value that may be:
 * - an absolute ISO timestamp
 * - a naive local datetime string (e.g. "2026-03-24 12:15:56")
 * - a local HH:mm string anchored to a UTC-midnight calendar date
 */
export function parseDateTimeInTimezone(
  value: string | Date | null | undefined,
  timezone: string,
  fallbackDate?: Date
): Date | null {
  if (!value) return null

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }

  const trimmed = value.trim()
  if (!trimmed) return null

  if (TIME_ONLY_RE.test(trimmed) && fallbackDate) {
    const anchored = buildZonedDateTimeFromUtcDate(fallbackDate, trimmed.padStart(5, '0'), timezone)
    return Number.isNaN(anchored.getTime()) ? null : anchored
  }

  if (NAIVE_LOCAL_DATETIME_RE.test(trimmed) && !/[zZ]|[+-]\d{2}:\d{2}$/.test(trimmed)) {
    try {
      const zoned = fromZonedTime(trimmed.replace(' ', 'T'), timezone)
      return Number.isNaN(zoned.getTime()) ? null : zoned
    } catch (e) {
      return null
    }
  }

  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/**
 * Format a full date in the user's timezone
 */
export function formatUserDate(
  date: Date,
  timezone: string,
  formatStr: string = 'yyyy-MM-dd'
): string {
  try {
    return format(dateForFormat(date, timezone, formatStr), formatStr)
  } catch (e) {
    return formatDateUTC(date, formatStr)
  }
}

/**
 * Get the local calendar day key for a timestamped record.
 * Timestamped entities like completed workouts should be grouped by the user's local day.
 */
export function getTimestampDateKey(date: Date, timezone: string): string {
  return formatUserDate(date, timezone, 'yyyy-MM-dd')
}

/**
 * Format a date in UTC.
 * Useful for displaying dates that are stored as UTC Midnight (e.g. PlannedWorkout.date)
 * without shifting them to the user's timezone.
 */
export function formatDateUTC(date: Date, formatStr: string = 'yyyy-MM-dd'): string {
  return formatInTimeZone(date, 'UTC', formatStr)
}

/**
 * Format a day kept in a plain timestamp column, such as `Goal.eventDate`.
 * Some clients store UTC midnight and others the user's local midnight or end of day.
 */
export function formatStoredDay(date: Date, timezone: string): string {
  const isUtcMidnight = date.getTime() % (24 * 60 * 60 * 1000) === 0
  return formatUserDate(date, isUtcMidnight ? 'UTC' : timezone)
}

/** The one form new writes use for such a column: UTC midnight of the chosen day. */
export function toStoredDay(date: Date, timezone: string): Date {
  if (Number.isNaN(date.getTime())) return date
  return new Date(`${formatStoredDay(date, timezone)}T00:00:00Z`)
}

/** Calendar days from the athlete's today to a stored day, matching the printed date. */
export function daysUntilStoredDay(date: Date, timezone: string, now: Date = new Date()): number {
  return calendarDaysBetween(formatUserDate(now, timezone), formatStoredDay(date, timezone))
}

export function parseCalendarDate(dateStr: string): Date | null {
  if (!ISO_DATE_RE.test(dateStr)) return null

  const parsed = new Date(`${dateStr}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return null

  return formatDateUTC(parsed, 'yyyy-MM-dd') === dateStr ? parsed : null
}

const ISO_TIMESTAMP_RE =
  /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/i

/**
 * Parse `YYYY-MM-DD` or an ISO 8601 timestamp. Unlike `new Date`, an impossible calendar day or
 * trailing text gives null instead of rolling over or being ignored.
 */
export function parseIsoDateOrTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string') return null

  const day = ISO_TIMESTAMP_RE.exec(value)?.[1]
  if (!day || !parseCalendarDate(day)) return null

  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/** Whether a value starts with a day that does not exist, which `new Date` can roll over. */
export function startsWithImpossibleDay(value: string): boolean {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0]
  return day !== undefined && !parseCalendarDate(day)
}

/** Phones set to the Thai calendar send its year, 543 ahead: 2569 for 2026. */
function fromBuddhistYear(value: string): string {
  const year = /^(2[45]\d{2})-/.exec(value)?.[1]
  return year ? `${Number(year) - 543}${value.slice(4)}` : value
}

/**
 * The stored day of a wellness entry dated `value`. The read API serializes a calendar day as
 * midnight UTC, and an offset-free input is a wall time, so both name their day as written. Any
 * other moment counts for the athlete's local day.
 */
export function parseWellnessDay(input: string, timezone: string): Date | null {
  const value = fromBuddhistYear(input)
  const parsed = parseIsoDateOrTimestamp(value)
  if (!parsed) return null

  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
  const utcMidnight = /[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)$/i.test(value)
  return !hasOffset || utcMidnight
    ? new Date(value.slice(0, 10))
    : getUserLocalDate(timezone, parsed)
}

export function isValidCalendarDate(dateStr: string): boolean {
  return parseCalendarDate(dateStr) !== null
}

export function buildInvalidCalendarDateResult(
  field: string,
  value: string,
  attemptedInput?: Record<string, unknown>
) {
  return {
    success: false,
    error_code: 'INVALID_CALENDAR_DATE',
    error: `Invalid calendar date for ${field}: ${value}. Expected YYYY-MM-DD and a real calendar day.`,
    invalid_payload: attemptedInput || { [field]: value }
  }
}

const shiftUtcCalendarDate = (date: Date, days: number) => {
  const next = new Date(date)
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

const resolveWeekdayReference = (
  baseDate: Date,
  weekday: string,
  qualifier: 'this' | 'next' | 'last'
) => {
  const targetDay = WEEKDAY_INDEX[weekday.toLowerCase()]
  if (targetDay === undefined) return null

  const currentDay = baseDate.getUTCDay()
  let delta = targetDay - currentDay

  if (qualifier === 'next') {
    if (delta <= 0) delta += 7
  } else if (qualifier === 'last') {
    if (delta >= 0) delta -= 7
  } else {
    // "This Sunday" is the end of the current week, which starts on Monday.
    delta = ((targetDay + 6) % 7) - ((currentDay + 6) % 7)
  }

  return shiftUtcCalendarDate(baseDate, delta)
}

const resolveBareWeekdayReference = (baseDate: Date, weekday: string) => {
  const targetDay = WEEKDAY_INDEX[weekday.toLowerCase()]
  if (targetDay === undefined) return null

  const currentDay = baseDate.getUTCDay()
  let delta = targetDay - currentDay

  // Bare weekday names are interpreted as the next upcoming occurrence,
  // including today when it already matches.
  if (delta < 0) delta += 7

  return shiftUtcCalendarDate(baseDate, delta)
}

export function resolveRelativeDateReference(
  reference: string,
  timezone: string,
  baseDateInput?: string
) {
  const baseDate =
    typeof baseDateInput === 'string' && baseDateInput.trim()
      ? parseCalendarDate(baseDateInput)
      : getUserLocalDate(timezone)

  if (!baseDate) {
    return {
      success: false as const,
      error_code: 'INVALID_BASE_DATE',
      error: `Invalid base_date: ${baseDateInput}. Expected YYYY-MM-DD and a real calendar day.`
    }
  }

  const normalized = reference.trim().toLowerCase().replace(/\s+/g, ' ')
  let resolvedDate: Date | null = null
  let assumedTimeOfDay: string | undefined

  if (normalized === 'today') resolvedDate = baseDate
  else if (normalized === 'tomorrow') resolvedDate = shiftUtcCalendarDate(baseDate, 1)
  else if (normalized === 'yesterday' || normalized === 'last night') {
    resolvedDate = shiftUtcCalendarDate(baseDate, -1)
    if (normalized === 'last night') assumedTimeOfDay = 'evening'
  } else if (/^(the )?day before yesterday$/.test(normalized)) {
    resolvedDate = shiftUtcCalendarDate(baseDate, -2)
  } else if (/^(the )?day after tomorrow$/.test(normalized)) {
    resolvedDate = shiftUtcCalendarDate(baseDate, 2)
  } else if (normalized === 'tonight') {
    resolvedDate = baseDate
    assumedTimeOfDay = 'evening'
  } else if (normalized === 'this morning') {
    resolvedDate = baseDate
    assumedTimeOfDay = 'morning'
  } else if (normalized === 'this afternoon') {
    resolvedDate = baseDate
    assumedTimeOfDay = 'afternoon'
  } else if (normalized === 'this evening') {
    resolvedDate = baseDate
    assumedTimeOfDay = 'evening'
  } else {
    const weekdayMatch = normalized.match(
      /^(this|next|last) (monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/
    )
    if (weekdayMatch) {
      resolvedDate = resolveWeekdayReference(
        baseDate,
        weekdayMatch[2]!,
        weekdayMatch[1]! as 'this' | 'next' | 'last'
      )
    } else if (WEEKDAY_INDEX[normalized] !== undefined) {
      resolvedDate = resolveBareWeekdayReference(baseDate, normalized)
    }
  }

  if (!resolvedDate) {
    return {
      success: false as const,
      error_code: 'UNSUPPORTED_TEMPORAL_REFERENCE',
      error: `Unsupported temporal reference: "${reference}".`
    }
  }

  return {
    success: true as const,
    resolvedDate,
    resolvedDateString: formatDateUTC(resolvedDate, 'yyyy-MM-dd'),
    baseDate,
    baseDateString: formatDateUTC(baseDate, 'yyyy-MM-dd'),
    assumedTimeOfDay
  }
}

export function adjustCalendarDate(baseDateInput: string, amount: number) {
  const baseDate = parseCalendarDate(baseDateInput)
  if (!baseDate) {
    return {
      success: false as const,
      error_code: 'INVALID_BASE_DATE',
      error: `Invalid base_date: ${baseDateInput}. Expected YYYY-MM-DD and a real calendar day.`
    }
  }

  const resolvedDate = shiftUtcCalendarDate(baseDate, amount)
  return {
    success: true as const,
    resolvedDate,
    resolvedDateString: formatDateUTC(resolvedDate, 'yyyy-MM-dd'),
    baseDate,
    baseDateString: formatDateUTC(baseDate, 'yyyy-MM-dd')
  }
}

/**
 * Build a UTC Date from a stored UTC-midnight date and a local HH:mm time.
 * This preserves the user's intended local clock time across timezones.
 */
export function buildZonedDateTimeFromUtcDate(
  date: Date,
  time: string | null | undefined,
  timezone: string,
  fallbackHour: number = 10,
  fallbackMinute: number = 0
): Date {
  let hour = fallbackHour
  let minute = fallbackMinute

  if (time && time.includes(':')) {
    const [h, m] = time.split(':').map(Number)
    if (typeof h === 'number' && Number.isFinite(h)) hour = h
    if (typeof m === 'number' && Number.isFinite(m)) minute = m
  }

  if (hour >= 24) {
    if (hour !== 24 || minute !== 0) return new Date(NaN)
    return getStartOfLocalDateUTC(timezone, formatDateUTC(shiftUtcCalendarDate(date, 1)))
  }

  const dateStr = formatDateUTC(date, 'yyyy-MM-dd')
  const hh = String(hour).padStart(2, '0')
  const mm = String(minute).padStart(2, '0')
  const localDate = `${dateStr}T${hh}:${mm}:00`

  try {
    return fromZonedTime(localDate, timezone)
  } catch (e) {
    return new Date(localDate)
  }
}

/**
 * Get the user's current local date as a Date object set to UTC midnight.
 * This is useful for querying Prisma @db.Date columns.
 */
export function getUserLocalDate(timezone: string = 'UTC', date: Date = new Date()): Date {
  try {
    const dateStr = format(toZonedTime(date, timezone), 'yyyy-MM-dd')
    return new Date(`${dateStr}T00:00:00Z`)
  } catch (e) {
    // Fallback using provided date or now
    const d = date || new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  }
}

/**
 * Parse the date of a completed workout, which is stored as an instant. A calendar date
 * (YYYY-MM-DD) has no time, so it becomes noon of that day in the user's timezone. A time
 * without an offset is the user's clock time; with one it stays as it is. A day that does not exist
 * gives an invalid date.
 */
export function parseWorkoutInstant(value: string, timezone: string): Date {
  if (startsWithImpossibleDay(value)) return new Date(Number.NaN)
  if (ISO_DATE_RE.test(value)) return fromZonedTime(`${value}T12:00:00`, timezone)
  return NAIVE_LOCAL_DATETIME_RE.test(value)
    ? (parseDateTimeInTimezone(value, timezone) ?? new Date(Number.NaN))
    : new Date(value)
}

export { getStartOfLocalDateUTC }

/**
 * Convert a calendar date string (YYYY-MM-DD) to a UTC timestamp
 * representing the end of that day in the user's timezone.
 */
export function getEndOfLocalDateUTC(timezone: string, dateStr: string): Date {
  const day = parseCalendarDate(dateStr)
  if (!day) return new Date(Number.NaN)
  const tomorrow = formatDateUTC(shiftUtcCalendarDate(day, 1))
  return new Date(getStartOfLocalDateUTC(timezone, tomorrow).getTime() - 1)
}

/** When something entered now for a calendar day (UTC midnight) happened: this time on that day. */
export function getEntryTimeOnDay(day: Date, timezone: string, now: Date = new Date()): Date {
  if (getTimestampDateKey(now, timezone) === formatDateUTC(day)) return now
  return buildZonedDateTimeFromUtcDate(day, formatUserTime(now, timezone), timezone)
}

export function adminWeekStarts(today: Date) {
  const thisWeekStart = startOfWeekUtc(today)
  const lastWeekStart = getStartOfDaysAgoUTC('UTC', 7, thisWeekStart)
  return { thisWeekStart, lastWeekStart }
}
