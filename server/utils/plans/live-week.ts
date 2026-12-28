import { isPlannedNote } from '../../../shared/planned-note'
import { formatDateUTC } from '../date'
import { prisma } from '../db'
import { COMPLETION_FIELDS, isCompletedPlannedWorkout } from '../published-event-removal'
import { trainingPlanRepository } from '../repositories/trainingPlanRepository'
import { findWeeklyPlan } from './current-weekly-plan'

/** Names a skipped or completed workout, which would otherwise read as one still to come. */
export function sessionStatus(row: {
  completed?: boolean | null
  completionStatus?: string | null
  completedWorkouts?: unknown[]
}) {
  return isCompletedPlannedWorkout({
    completed: row.completed ?? null,
    completionStatus: row.completionStatus ?? null,
    completedWorkouts: row.completedWorkouts ?? []
  })
    ? 'COMPLETED'
    : row.completionStatus
}

export function completionField(row: Parameters<typeof sessionStatus>[0]) {
  const status = sessionStatus(row)
  return status && status !== 'PENDING' ? { completion_status: status } : {}
}

/**
 * The explanation of each session. A generated session is found by the day it was generated for,
 * so that it keeps its own after a move; anything else by its title.
 */
function readReasons(
  sessions: Array<{ id: string; date: Date; title: string }>,
  planJson: unknown
) {
  const { days, generatedWorkouts } = (planJson ?? {}) as {
    days?: any[]
    generatedWorkouts?: Record<string, string>
  }
  const planDays: any[] = [...(days || [])]
  const reasons = new Map<string, string>()
  const placed = new Set<string>()
  const take = (id: string, index: number) => {
    const [day] = planDays.splice(index, 1)
    placed.add(id)
    if (day.reasoningText) reasons.set(id, day.reasoningText)
  }
  const isOn = (day: any, date: string) => String(day.date).startsWith(date)

  for (const session of sessions) {
    const generatedFor = generatedWorkouts?.[session.id]
    if (!generatedFor) continue
    const sameDay = planDays.filter((day) => isOn(day, generatedFor))
    const match =
      sameDay.find((day) => day.title === session.title) ??
      (sameDay.length === 1 ? sameDay[0] : undefined)
    if (match) take(session.id, planDays.indexOf(match))
  }
  // The same day first, so that a repeated title does not take the reason of a moved session.
  for (const sameDay of [true, false]) {
    for (const session of sessions) {
      if (placed.has(session.id)) continue
      const index = planDays.findIndex(
        (day) => day.title === session.title && (!sameDay || isOn(day, formatDateUTC(session.date)))
      )
      if (index !== -1) take(session.id, index)
    }
  }
  return reasons
}

/**
 * The sessions of a week as the calendar has them now, and the load they add up to. A plan record
 * keeps the week as it was generated; only its explanation of a session comes from there.
 */
export async function readLiveWeek(
  userId: string,
  range: { weekStartDate: Date; weekEndDate: Date; planJson?: unknown }
) {
  const rows = await prisma.plannedWorkout.findMany({
    where: { userId, date: { gte: range.weekStartDate, lte: range.weekEndDate } },
    orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    select: {
      id: true,
      date: true,
      startTime: true,
      title: true,
      type: true,
      category: true,
      durationSec: true,
      tss: true,
      description: true,
      ...COMPLETION_FIELDS
    }
  })
  const sessions = rows.filter((row) => !isPlannedNote(row))
  const reasons = readReasons(sessions, range.planJson)

  // A skipped session stays in the list, but is no training load any more.
  const live = sessions.filter((session) => sessionStatus(session) !== 'SKIPPED')

  return {
    totalTss: Math.round(live.reduce((sum, session) => sum + (session.tss || 0), 0)),
    totalMinutes: Math.round(
      live.reduce((sum, session) => sum + (session.durationSec || 0), 0) / 60
    ),
    workoutCount: live.filter((session) => session.type !== 'Rest').length,
    days: sessions.map((session) => ({
      workout_id: session.id,
      date: formatDateUTC(session.date),
      dayOfWeek: session.date.getUTCDay(),
      startTime: session.startTime,
      workoutType: session.type,
      title: session.title,
      description: session.description,
      durationMinutes: Math.round((session.durationSec || 0) / 60),
      targetTSS: session.tss,
      reasoningText: reasons.get(session.id),
      ...completionField(session)
    }))
  }
}

/**
 * What the athlete trains by on the day `today`: the active multi-week plan, the weekly plan, and
 * the live week of the two. A week of the active plan sets the dates and the targets; without one
 * the weekly plan that covers today does, and its targets are those it was generated with.
 */
export async function readCurrentPlan(userId: string, today: Date) {
  // The weeks of some plans start at the time of day the plan was made at
  const endOfToday = new Date(today)
  endOfToday.setUTCHours(23, 59, 59, 999)
  const [{ plan: weeklyPlan, isCurrent }, trainingPlan] = await Promise.all([
    findWeeklyPlan(userId, today),
    trainingPlanRepository.getActive(userId, {
      include: {
        blocks: {
          orderBy: { order: 'asc' },
          include: { weeks: { where: { startDate: { lte: endOfToday }, endDate: { gte: today } } } }
        }
      }
    })
  ])

  const trainingBlock = trainingPlan?.blocks.find((block) => block.weeks?.length) ?? null
  const trainingWeek = trainingBlock?.weeks[0] ?? null
  const currentWeeklyPlan = isCurrent ? weeklyPlan : null

  const dates = trainingWeek
    ? {
        weekStartDate: new Date(formatDateUTC(trainingWeek.startDate)),
        weekEndDate: new Date(formatDateUTC(trainingWeek.endDate))
      }
    : currentWeeklyPlan && {
        weekStartDate: currentWeeklyPlan.weekStartDate,
        weekEndDate: currentWeeklyPlan.weekEndDate
      }

  return {
    weeklyPlan: currentWeeklyPlan,
    endedWeeklyPlan: isCurrent ? null : weeklyPlan,
    trainingPlan: trainingPlan ?? null,
    trainingBlock,
    trainingWeek,
    week: dates
      ? {
          ...dates,
          targetTss: trainingWeek ? trainingWeek.tssTarget : (currentWeeklyPlan?.totalTSS ?? null),
          targetMinutes: trainingWeek
            ? trainingWeek.volumeTargetMinutes
            : currentWeeklyPlan?.totalDuration
              ? Math.round(currentWeeklyPlan.totalDuration / 60)
              : null,
          ...(await readLiveWeek(userId, { ...dates, planJson: currentWeeklyPlan?.planJson }))
        }
      : null
  }
}
