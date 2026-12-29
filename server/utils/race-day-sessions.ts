import type { Prisma } from '@prisma/client'
import { eventDayCount, eventDays, type EventDates } from '../../shared/event-dates'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from './date'
import { isRacing, MAX_STAGE_RACE_DAYS } from './event-schedule'
import { NOT_COMPLETED } from './plan-logic'
import {
  loadRaceFilters,
  NOT_NOTE_WHERE,
  NOT_TEMPLATE_WHERE,
  RACE_CATEGORIES
} from './planned-sessions'
import { deletePlannedWorkoutsAndQueueRemovals } from './published-event-removal'
import { beingAdjustedWhere } from './structure-generation-run'

type RaceDates = EventDates & { priority?: string | null }

/** Deleted sessions don't come back, so a camp or a mistyped end must not clear whole months. */
const raceDaysOf = (event: RaceDates | null) =>
  event && isRacing(event) && eventDayCount(event) <= MAX_STAGE_RACE_DAYS ? eventDays(event) : []

/**
 * Deletes the open generated sessions on the days that became race days with a change of an event:
 * the generators plan nothing there either. What the athlete completed, skipped, added, edited or
 * is having adjusted stays, and so does everything on a day with a completed or skipped session.
 * Call it with the user locked, in the transaction of the change, and after the commit pass the
 * `dates` to `refreshStoredFuelingPlans` and `queuedRemovals` to `processQueuedRemovals`.
 */
export async function clearNewRaceDays(
  tx: Prisma.TransactionClient,
  userId: string,
  before: RaceDates | null,
  after: RaceDates
): Promise<{ dates: Date[]; queuedRemovals: number }> {
  const nothing = { dates: [], queuedRemovals: 0 }
  const earlier = new Set(raceDaysOf(before))
  const newDays = raceDaysOf(after).filter((day) => !earlier.has(day))
  if (newDays.length === 0) return nothing
  const today = formatDateUTC(getUserLocalDate(await getUserTimezone(userId)))
  const days = newDays.filter((day) => day >= today).map((day) => new Date(day))
  if (days.length === 0) return nothing

  const settled = await tx.plannedWorkout.findMany({
    where: {
      userId,
      date: { in: days },
      ...NOT_NOTE_WHERE,
      OR: [
        { completed: true },
        { completionStatus: { in: ['COMPLETED', 'SKIPPED'] } },
        { completedWorkouts: { some: { isDuplicate: false } } }
      ]
    },
    select: { date: true }
  })
  const settledDays = new Set(settled.map(({ date }) => date.getTime()))
  const { isNoRace } = await loadRaceFilters(tx, userId)
  const where = {
    userId,
    date: { in: days.filter((day) => !settledDays.has(day.getTime())) },
    managedBy: 'COACH_WATTS',
    AND: [
      NOT_COMPLETED,
      isNoRace,
      NOT_TEMPLATE_WHERE,
      NOT_NOTE_WHERE,
      // The race session of a plan template stands for a race itself.
      { OR: [{ category: null }, { category: { notIn: RACE_CATEGORIES } }] }
    ],
    NOT: beingAdjustedWhere()
  } satisfies Prisma.PlannedWorkoutWhereInput
  const sessions = await tx.plannedWorkout.findMany({ where, select: { date: true } })
  if (sessions.length === 0) return nothing
  const { queued } = await deletePlannedWorkoutsAndQueueRemovals(tx, userId, where)
  return { dates: sessions.map(({ date }) => date), queuedRemovals: queued }
}
