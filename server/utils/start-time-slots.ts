import { prisma } from './db'
import { namedWorkoutSport } from '../../shared/workout-support-matrix'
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
}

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

export function hasTimeSlots(availability: DayAvailability[]): boolean {
  return availability.some((day) => slotIntervals(day.slots).length > 0)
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

/**
 * The default time when the workout fits into the free part of a slot from there on, else the start
 * of the first free time that is long enough, else of the longest one. Slots for the workout's sport
 * come first. A full day is treated like an empty one.
 */
function pickSlotTime(
  slots: Slot[],
  booked: Interval[],
  defaultStartTime: string | null | undefined,
  minutes: number,
  type: string | null | undefined
): string {
  const matching = slots.filter((slot) => allowsType(slot, type))
  let free = freeParts(matching, booked)
  if (free.length === 0) free = freeParts(slots, booked)
  if (free.length === 0) free = matching.length > 0 ? matching : slots

  const preferred = toMinutes(defaultStartTime)
  if (
    preferred !== null &&
    free.some((part) => preferred >= part.start && preferred + Math.max(1, minutes) <= part.end)
  ) {
    return defaultStartTime!
  }

  const length = (part: Interval) => part.end - part.start
  const chosen =
    free.find((part) => length(part) >= minutes) ??
    free.reduce((longest, part) => (length(part) > length(longest) ? part : longest))
  return toTime(chosen.start)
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
 * call takes its time, so that another workout of the same day gets a different one.
 */
export function createStartTimePicker(options: {
  availability: DayAvailability[]
  defaultStartTime: string | null | undefined
  /** Workouts already on those days. */
  booked?: BookedWorkout[]
}) {
  const booked = new Map<string, Interval[]>()

  const book = ({ date, startTime, durationSec }: BookedWorkout) => {
    const start = toMinutes(startTime)
    if (start === null) return
    const day = date.toISOString().slice(0, 10)
    const end = start + Math.max(1, Math.round((durationSec || 0) / 60))
    booked.set(day, [...(booked.get(day) ?? []), { start, end }])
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
      const minutes = Math.round((durationSec || 0) / 60)
      const timeOfDay = TIMES_OF_DAY[requestedTimeOfDay ?? '']
      const candidates = timeOfDay
        ? slotsAtTimeOfDay(slots, timeOfDay, options.defaultStartTime, minutes)
        : slots
      if (candidates.length > 0) {
        startTime = pickSlotTime(
          candidates,
          booked.get(date.toISOString().slice(0, 10)) ?? [],
          options.defaultStartTime,
          minutes,
          type
        )
      }
    }
    // An explicit time is booked by the caller, which knows all of them up front.
    if (!explicit) book({ date, startTime, durationSec })
    return startTime
  }
}

/** The start time of a single new workout, around those already on its day. */
export async function pickStartTimeForDay(options: {
  userId: string
  date: Date
  type: string | null | undefined
  durationSec: number | null | undefined
  defaultStartTime: string | null | undefined
}): Promise<string | null> {
  const { userId, date, type, durationSec, defaultStartTime } = options
  const day = await availabilityRepository.getForDay(userId, date.getUTCDay())
  const availability = day ? [day] : []
  const booked = hasTimeSlots(availability)
    ? await prisma.plannedWorkout.findMany({
        where: { userId, date },
        select: { date: true, startTime: true, durationSec: true }
      })
    : []
  return createStartTimePicker({ availability, defaultStartTime, booked })(date, type, durationSec)
}
