import type { Prisma } from '@prisma/client'
import { isPlannedNote } from '../../../shared/planned-note'
import { formatDateUTC } from '../date'
import { loadEventDays } from '../event-schedule'
import { isAthleteRace } from '../planned-sessions'
import { availabilityRepository } from '../repositories/availabilityRepository'
import { isMarkedUnavailable } from '../start-time-slots'
import { isIllOrInjured, loadInterruptions, namesDay } from './interruptions'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * For the sessions that a move would put on a day without training, by id: the nearest free day of
 * their week, or null when it has none.
 */
export async function findOtherDays(
  tx: Prisma.TransactionClient,
  workouts: Array<{
    id: string
    userId: string
    date: Date
    type: string | null
    category: string | null
    trainingWeekId: string | null
  }>,
  daysDelta: number,
  today: Date
): Promise<Map<string, Date | null>> {
  const { userId } = workouts[0]!
  const newDate = (workout: { date: Date }) => new Date(workout.date.getTime() + daysDelta * DAY_MS)
  // A rest day or a note can stand on any day.
  const sessions = workouts.filter((w) => w.type !== 'Rest' && !isPlannedNote(w))
  if (sessions.length === 0) return new Map()

  // A week around the sessions covers the days of their weeks.
  const times = sessions.map((w) => newDate(w).getTime())
  const from = new Date(Math.min(...times) - 6 * DAY_MS)
  const to = new Date(Math.max(...times) + 6 * DAY_MS)
  const weeks = await tx.trainingWeek.findMany({
    where: { id: { in: [...new Set(sessions.map((w) => w.trainingWeekId!))] } },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      block: { select: { trainingPlanId: true, plan: { select: { customInstructions: true } } } }
    }
  })
  const plan = weeks[0]?.block
  const onCalendar = await tx.plannedWorkout.findMany({
    where: { userId, date: { gte: from, lte: to }, id: { notIn: workouts.map((w) => w.id) } },
    select: {
      date: true,
      type: true,
      category: true,
      externalId: true,
      managedBy: true,
      completed: true,
      completionStatus: true,
      completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 },
      trainingWeek: { select: { block: { select: { trainingPlanId: true } } } }
    }
  })
  const races = onCalendar.filter((w) => isAthleteRace(w, new Set()))
  const raceDays = new Set([
    ...(await loadEventDays(tx, userId, from, to)),
    ...races.map((w) => formatDateUTC(w.date))
  ])
  const interruptions = await loadInterruptions(tx, userId, from, to)
  const availability = await availabilityRepository.getFullSchedule(userId, tx)
  const closedWeekdays = new Set(
    availability.filter((day) => isMarkedUnavailable(day as any)).map((day) => day.dayOfWeek)
  )
  const isBlocked = (day: Date) => {
    const date = formatDateUTC(day)
    return (
      raceDays.has(date) ||
      isIllOrInjured(date, interruptions) ||
      (closedWeekdays.has(day.getUTCDay()) && !namesDay(plan?.plan?.customInstructions, date))
    )
  }
  const blocked = sessions.filter((w) => isBlocked(newDate(w)))

  const taken = new Set([
    ...onCalendar
      .filter(
        (w) =>
          !isPlannedNote(w) &&
          // Other open sessions of the plan stand in weeks of their own, and can be about to move.
          (w.trainingWeek?.block.trainingPlanId !== plan?.trainingPlanId ||
            w.completed ||
            w.completionStatus === 'COMPLETED' ||
            w.completedWorkouts.length > 0)
      )
      .map((w) => formatDateUTC(w.date)),
    ...workouts
      .filter((w) => !blocked.includes(w) && !isPlannedNote(w))
      .map((w) => formatDateUTC(newDate(w)))
  ])

  const found = new Map<string, Date | null>()
  for (const workout of blocked.sort((a, b) => a.date.getTime() - b.date.getTime())) {
    const target = newDate(workout)
    const week = weeks.find(({ id }) => id === workout.trainingWeekId)
    const [nearest] = [-1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6]
      .map((offset) => new Date(target.getTime() + offset * DAY_MS))
      .filter((day) => {
        const date = formatDateUTC(day)
        return (
          week &&
          date >= formatDateUTC(week.startDate) &&
          date <= formatDateUTC(week.endDate) &&
          day >= today &&
          !taken.has(date) &&
          !isBlocked(day)
        )
      })
    if (nearest) taken.add(formatDateUTC(nearest))
    found.set(workout.id, nearest ?? null)
  }
  return found
}
