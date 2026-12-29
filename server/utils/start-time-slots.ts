import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { isPlannedNote } from '../../shared/planned-note'
import { namedWorkoutSport } from '../../shared/workout-support-matrix'
import { formatUserDate, getUserTimezone } from './date'
import { resolveNewWorkoutStartTime } from './default-start-time'
import { availabilityRepository } from './repositories/availabilityRepository'

interface Interval {
  start: number
  end: number
}

interface Slot extends Interval {
  /** The sports the athlete chose for the slot; none means any. */
  types: string[]
}

const DAY_MINUTES = 24 * 60
const DAY_MS = DAY_MINUTES * 60 * 1000
const ROUND_MINUTES = 5

/** When a session of that time of day can start, and when it does without a slot in between. */
const TIMES_OF_DAY: Record<string, Interval & { usual: number }> = {
  morning: { start: 0, usual: 7 * 60, end: 12 * 60 },
  afternoon: { start: 12 * 60, usual: 14 * 60, end: 17 * 60 },
  evening: { start: 17 * 60, usual: 18 * 60, end: DAY_MINUTES }
}

export interface DayAvailability {
  /** 0 = Sunday */
  dayOfWeek: number
  slots?: unknown
}

export interface BookedWorkout {
  date: Date
  startTime?: string | null
  durationSec?: number | null
  type?: string | null
  category?: string | null
  completionStatus?: string | null
}

export const BOOKED_WORKOUT_FIELDS = {
  date: true,
  startTime: true,
  durationSec: true,
  type: true,
  category: true,
  completionStatus: true
} satisfies Prisma.PlannedWorkoutSelect

const toMinutes = (time: unknown): number | null => {
  const match = typeof time === 'string' ? /^(\d{1,2}):(\d{2})/.exec(time) : null
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** The slots of a day. The part of one that runs past midnight belongs to no day. */
function slotIntervals(slots: unknown): Slot[] {
  if (!Array.isArray(slots)) return []
  return slots
    .flatMap((slot: any) => {
      const start = toMinutes(slot?.startTime)
      const duration = Number(slot?.duration)
      if (start === null || start >= DAY_MINUTES || !(duration > 0)) return []
      const types = Array.isArray(slot.activityTypes) ? slot.activityTypes : []
      return [{ start, end: Math.min(start + duration, DAY_MINUTES), types }]
    })
    .sort((a, b) => a.start - b.start)
}

/** The days from `first` to `last` and the ones next to them, whose sessions can run past midnight. */
export const withNeighbourDays = (first: Date, last: Date) => ({
  gte: new Date(first.getTime() - DAY_MS),
  lte: new Date(last.getTime() + DAY_MS)
})

/** Without slots and a default time, workouts get no start time. */
export function hasStartTimes(
  availability: DayAvailability[],
  defaultStartTime: string | null | undefined
): boolean {
  return (
    Boolean(defaultStartTime) || availability.some((day) => slotIntervals(day.slots).length > 0)
  )
}

/** Whether the athlete marked the day as one without training. A day without a record is not. */
export function isMarkedUnavailable(
  day: { slots?: unknown; morning?: boolean; afternoon?: boolean; evening?: boolean } | undefined
): boolean {
  if (!day) return false
  const hasSlots = Array.isArray(day.slots) && day.slots.length > 0
  return !hasSlots && !day.morning && !day.afternoon && !day.evening
}

function allowsType(slot: Slot, type: string | null | undefined): boolean {
  if (slot.types.length === 0 || !type) return true
  const sport = namedWorkoutSport(type)
  return slot.types.some(
    (allowed) => allowed === type || (sport !== null && namedWorkoutSport(allowed) === sport)
  )
}

/** The parts of the slots that no booked workout takes. */
function freeParts(slots: Interval[], booked: Interval[]): Interval[] {
  return booked.reduce(
    (parts, taken) =>
      parts.flatMap((part) =>
        [
          { start: part.start, end: Math.min(part.end, taken.start) },
          { start: Math.max(part.start, taken.end), end: part.end }
        ].filter((piece) => piece.end > piece.start)
      ),
    slots
  )
}

const overlaps = (start: number, minutes: number, booked: Interval[]) =>
  booked.some((taken) => start < taken.end && start + Math.max(1, minutes) > taken.start)

/** Outside the slots, a session starts and ends between these times where it can. */
const USUAL_DAY: Interval = { start: 6 * 60, end: 22 * 60 }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** The start closest to `wished` from which a session fits into a free part of `window`. */
function closestStartIn(
  window: Interval,
  booked: Interval[],
  minutes: number,
  wished: number
): number | null {
  const starts = freeParts([window], booked)
    .filter((part) => part.end - part.start >= Math.max(1, minutes))
    .map((part) => clamp(wished, part.start, part.end - minutes))
  // Of two that are as close, the later one: the earlier one can be before the athlete's day.
  return starts.length > 0
    ? starts.reduce((a, b) => (Math.abs(b - wished) <= Math.abs(a - wished) ? b : a))
    : null
}

/** The free start closest to `wished`, whatever the slots are, or null on a day without room. */
function closestFreeStart(booked: Interval[], minutes: number, wished: number): number | null {
  const wholeDay = { start: 0, end: DAY_MINUTES }
  const usual = {
    start: Math.min(USUAL_DAY.start, wished),
    end: Math.max(USUAL_DAY.end, Math.min(wished + minutes, DAY_MINUTES))
  }
  return (
    closestStartIn(usual, booked, minutes, wished) ??
    closestStartIn(wholeDay, booked, minutes, wished)
  )
}

/**
 * The default time when the workout fits into the free part of a slot from there on, else the start
 * of the first free time that is long enough, else of the longest one from which the workout runs
 * into no other. Slots for the workout's sport come first. Without such a time it starts outside the
 * slots, as close to them as it can, and first inside `period`, the time of day the athlete asked
 * for. Null when every start would run into another session.
 */
function pickSlotTime(
  slots: Slot[],
  booked: Interval[],
  defaultStartTime: string | null | undefined,
  minutes: number,
  type: string | null | undefined,
  period?: Interval
): string | null {
  const matching = slots.filter((slot) => allowsType(slot, type))
  const wishedSlots = matching.length > 0 ? matching : slots
  const free = freeParts(wishedSlots, booked)

  const preferred = toMinutes(defaultStartTime)
  if (
    preferred !== null &&
    free.some((part) => preferred >= part.start && preferred + Math.max(1, minutes) <= part.end)
  ) {
    return defaultStartTime!
  }

  const length = (part: Interval) => part.end - part.start
  const longestFree = (parts: Interval[]) =>
    parts.find((part) => length(part) >= minutes) ??
    parts
      .filter((part) => !overlaps(part.start, minutes, booked))
      .sort((a, b) => length(b) - length(a))[0]
  const chosen = longestFree(free) ?? longestFree(freeParts(slots, booked))
  const wished = wishedSlots[0]!.start
  if (chosen) return toTime(chosen.start)

  // A session may run past the time of day it starts in.
  const inPeriod = period && {
    start: period.start,
    end: Math.min(period.end + Math.max(1, minutes) - 1, DAY_MINUTES)
  }
  const start =
    (inPeriod && closestStartIn(inPeriod, booked, minutes, wished)) ??
    closestFreeStart(booked, minutes, wished) ??
    // With nothing booked there is nothing to overlap.
    (booked.length === 0 ? wished : null)
  return start === null ? null : toTime(start)
}

/** The parts of the slots in which the session can start at the time of day the athlete asked for. */
function slotsAtTimeOfDay(
  slots: Slot[],
  timeOfDay: (typeof TIMES_OF_DAY)[string],
  defaultStartTime: string | null | undefined,
  minutes: number
): Slot[] {
  // A session may run past the time of day it starts in.
  const lastEnd = Math.min(timeOfDay.end + Math.max(1, minutes) - 1, DAY_MINUTES)
  const inside = slots.flatMap((slot) => {
    const start = Math.max(slot.start, timeOfDay.start)
    const isRemainder = start > slot.start && slot.end - start < minutes
    if (start >= Math.min(slot.end, timeOfDay.end) || isRemainder) return []
    return [{ ...slot, start, end: Math.min(slot.end, lastEnd) }]
  })
  if (inside.length > 0) return inside

  // The athlete's request counts more than the slots.
  const preferred = toMinutes(defaultStartTime)
  const isPreferredInside =
    preferred !== null && preferred >= timeOfDay.start && preferred < timeOfDay.end
  const start = isPreferredInside ? preferred : timeOfDay.usual
  return [{ start, end: lastEnd, types: [] }]
}

/**
 * Start times for generated workouts, from the athlete's availability slots and default time. Each
 * call takes its time, so that another workout of the same day gets a different one. A workout for
 * today never starts in the past. It has no time when it no longer fits into the day, or when it
 * would run into another session.
 */
export function createStartTimePicker(options: {
  availability: DayAvailability[]
  defaultStartTime: string | null | undefined
  /** Workouts already on those days and the ones next to them. */
  booked?: BookedWorkout[]
  /** The athlete's timezone. */
  timezone: string
  now?: Date
}) {
  const now = options.now ?? new Date()
  const today = formatUserDate(now, options.timezone)
  const minutesNow = toMinutes(formatUserDate(now, options.timezone, 'HH:mm'))!
  const earliestToday = Math.ceil(minutesNow / ROUND_MINUTES) * ROUND_MINUTES
  // In minutes since 1970, because a session can run past midnight.
  const booked: Interval[] = []
  const dayStart = (date: Date) => Math.floor(date.getTime() / DAY_MS) * DAY_MINUTES

  const book = (workout: BookedWorkout) => {
    const { date, startTime, durationSec } = workout
    const start = toMinutes(startTime)
    // Notes and skipped sessions take no time.
    if (start === null || isPlannedNote(workout) || workout.completionStatus === 'SKIPPED') return
    const from = dayStart(date) + start
    booked.push({ start: from, end: from + Math.max(1, Math.ceil((durationSec || 0) / 60)) })
  }
  options.booked?.forEach(book)

  /** `date` is the workout's calendar day at UTC midnight. */
  return (
    date: Date,
    type: string | null | undefined,
    durationSec: number | null | undefined,
    explicit?: string | null,
    /** 'morning', 'afternoon' or 'evening', when the athlete asked for one. */
    requestedTimeOfDay?: string | null
  ): string | null => {
    let startTime = resolveNewWorkoutStartTime(explicit, type, options.defaultStartTime)
    if (!explicit && type !== 'Rest') {
      const slots = slotIntervals(
        options.availability.find((day) => day.dayOfWeek === date.getUTCDay())?.slots
      )
      const minutes = Math.max(1, Math.ceil((durationSec || 0) / 60))
      const day = date.toISOString().slice(0, 10)
      const earliest = day === today ? earliestToday : 0
      // Also what still runs from the day before, and what the session could run into on the next.
      const taken = booked
        .map(({ start, end }) => ({ start: start - dayStart(date), end: end - dayStart(date) }))
        .filter(({ start, end }) => end > 0 && start < DAY_MINUTES + minutes)
      if (earliest > 0) taken.push({ start: 0, end: earliest })
      const timeOfDay = TIMES_OF_DAY[requestedTimeOfDay ?? '']
      const candidates = timeOfDay
        ? slotsAtTimeOfDay(slots, timeOfDay, options.defaultStartTime, minutes)
        : slots
      if (candidates.length > 0) {
        startTime = pickSlotTime(
          candidates,
          taken,
          options.defaultStartTime,
          minutes,
          type,
          timeOfDay
        )
      } else {
        const preferred = toMinutes(startTime)
        if (preferred !== null && overlaps(preferred, minutes, taken)) {
          const free = closestFreeStart(taken, minutes, preferred)
          startTime = free === null ? null : toTime(free)
        }
      }
      if (earliest > 0) {
        const start = toMinutes(startTime)
        // The athlete's own default time stays, as on the other days, unless it was moved.
        const isOwnTime =
          (start !== earliest || candidates.length === 0) &&
          start === toMinutes(options.defaultStartTime)
        const isTooLate = !isOwnTime && start !== null && start + minutes > DAY_MINUTES
        if (start !== null && (start < earliest || isTooLate)) startTime = null
      }
    }
    // An explicit time is booked by the caller, which knows all of them up front.
    if (!explicit) book({ date, startTime, durationSec, type })
    return startTime
  }
}

/**
 * When a session can start on a day without other training, from `earliest` (in minutes) on: at its
 * own time where that fits, else in a slot for its sport that is long enough or at a time of day
 * the athlete is free. Null keeps a session without a time as it is, undefined means that the day
 * has no room for it.
 */
export function findStartTime(
  /** Empty when the athlete never said when they can train. */
  availability: (DayAvailability & {
    morning?: boolean
    afternoon?: boolean
    evening?: boolean
  })[],
  date: Date,
  session: { type: string | null; durationSec: number | null; startTime: string | null },
  earliest = 0
): string | null | undefined {
  const day = availability.find(({ dayOfWeek }) => dayOfWeek === date.getUTCDay())
  const minutes = Math.max(1, Math.ceil((session.durationSec ?? 0) / 60))
  const from = Math.ceil(earliest / ROUND_MINUTES) * ROUND_MINUTES
  const slots = slotIntervals(day?.slots)

  const starts = slots.length
    ? slots
        .filter((slot) => allowsType(slot, session.type))
        .map(({ start, end }) => ({ start, usual: start, last: end - minutes }))
    : (['morning', 'afternoon', 'evening'] as const)
        .filter((time) => availability.length === 0 || day?.[time])
        .map((time) => TIMES_OF_DAY[time]!)
        // A session may run past the time of day it starts in.
        .map(({ start, usual, end }) => ({
          start,
          usual,
          last: Math.min(end - 1, DAY_MINUTES - minutes)
        }))
  const possible = starts
    .map((time) => ({ ...time, start: Math.max(time.start, from) }))
    .filter(({ start, last }) => start <= last)
  if (possible.length === 0) return undefined

  const own = toMinutes(session.startTime)
  if (own === null && slots.length === 0) return null
  if (own !== null && possible.some(({ start, last }) => own >= start && own <= last)) {
    return session.startTime
  }
  const usual = possible.find(({ start, usual, last }) => usual >= start && usual <= last)?.usual
  return toTime(usual ?? possible[0]!.start)
}

/**
 * Picks start times for new workouts between `first` and `last`, around what is on the calendar and
 * `booked`. With the transaction that saves them as `client`, after `lockUser`, two requests cannot
 * pick the same time.
 */
export async function loadStartTimePicker(options: {
  userId: string
  first: Date
  last: Date
  defaultStartTime: string | null | undefined
  booked?: BookedWorkout[]
  client?: Prisma.TransactionClient
  now?: Date
}) {
  const { userId, first, last, defaultStartTime, booked = [], client = prisma, now } = options
  const timezone = await getUserTimezone(userId, client)
  const availability =
    first.getTime() === last.getTime()
      ? [await availabilityRepository.getForDay(userId, first.getUTCDay(), client)].flatMap(
          (day) => day ?? []
        )
      : await availabilityRepository.getFullSchedule(userId, client)
  const onCalendar = hasStartTimes(availability, defaultStartTime)
    ? await client.plannedWorkout.findMany({
        where: { userId, date: withNeighbourDays(first, last) },
        select: BOOKED_WORKOUT_FIELDS
      })
    : []
  return createStartTimePicker({
    availability,
    defaultStartTime,
    booked: [...onCalendar, ...booked],
    timezone,
    now
  })
}

/** The start time of a single new workout, around those already on its day. */
export async function pickStartTimeForDay(options: {
  userId: string
  date: Date
  type: string | null | undefined
  durationSec: number | null | undefined
  defaultStartTime: string | null | undefined
  client?: Prisma.TransactionClient
  now?: Date
}): Promise<string | null> {
  const { date, type, durationSec, ...rest } = options
  const pickStartTime = await loadStartTimePicker({ ...rest, first: date, last: date })
  return pickStartTime(date, type, durationSec)
}
