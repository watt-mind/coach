import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import type { PlannedWorkout, PlannedWorkoutPublishTarget, Prisma } from '@prisma/client'
import { prisma } from '../server/utils/db'
import { userReportsQueue } from './queues'
import { formatDateUTC, getUserTimezone, getUserLocalDate } from '../server/utils/date'
import { dispatchTaskAndWait } from '../server/utils/task-dispatcher'

type WorkoutSnapshot = PlannedWorkout & { publishTargets: PlannedWorkoutPublishTarget[] }

/** Puts back snapshot workouts that a generation removed without saving a new schedule. */
async function restoreMissingWorkouts(snapshot: WorkoutSnapshot[]): Promise<number> {
  if (snapshot.length === 0) return 0

  const remaining = await prisma.plannedWorkout.findMany({
    where: { id: { in: snapshot.map((w) => w.id) } },
    select: { id: true }
  })
  const remainingIds = new Set(remaining.map((w) => w.id))
  const missing = snapshot.filter((w) => !remainingIds.has(w.id))
  if (missing.length === 0) return 0

  const workouts = missing.map(({ publishTargets, ...workout }) => ({
    // createMany rejects a plain null for JSON columns, so leave null columns out.
    ...Object.fromEntries(Object.entries(workout).filter(([, value]) => value !== null)),
    syncStatus: workout.syncStatus
  })) as Prisma.PlannedWorkoutCreateManyInput[]

  await prisma.$transaction([
    prisma.plannedWorkout.createMany({ data: workouts, skipDuplicates: true }),
    prisma.plannedWorkoutPublishTarget.createMany({
      data: missing.flatMap((w) => w.publishTargets),
      skipDuplicates: true
    })
  ])
  return missing.length
}

export async function runAdaptTrainingPlan(payload: {
  planId: string
  userId: string
  adaptationType: string
  context?: string
}) {
  const { planId, userId, adaptationType } = payload

  logger.log('Adapting training plan', { planId, adaptationType })

  if (adaptationType !== 'RECALCULATE_WEEK') {
    throw new Error('This plan adjustment is not available yet. Your plan was not changed.')
  }

  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  const currentWeek = await prisma.trainingWeek.findFirst({
    where: {
      block: { plan: { id: planId, userId } },
      startDate: { lte: today },
      endDate: { gte: today }
    },
    orderBy: { startDate: 'desc' }
  })
  if (!currentWeek) {
    throw new Error('No current training week found in this plan. Your plan was not changed.')
  }

  const weekStart = new Date(formatDateUTC(currentWeek.startDate))
  const weekEnd = new Date(formatDateUTC(currentWeek.endDate))
  if (weekEnd <= today) {
    throw new Error('There are no days left to recalculate this week. Your plan was not changed.')
  }

  // Same scope generate-weekly-plan cleans up: by date or by week link.
  const existing = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      OR: [{ date: { gte: weekStart, lte: weekEnd } }, { trainingWeekId: currentWeek.id }]
    },
    include: { publishTargets: true }
  })
  const isReplaceable = (w: PlannedWorkout) =>
    w.date > today && w.completed === false && w.managedBy === 'COACH_WATTS'
  const replaceable = existing.filter(isReplaceable)
  const anchorWorkoutIds = existing.filter((w) => !isReplaceable(w)).map((w) => w.id)

  const firstDay = formatDateUTC(new Date(today.getTime() + 86400000))
  const lastDay = formatDateUTC(weekEnd)

  // No user tag: the dashboard reports on this adaptation run, not on the child run.
  const run = await dispatchTaskAndWait<{ success: boolean; reason?: string }>(
    'generate-weekly-plan',
    {
      userId,
      startDate: currentWeek.startDate,
      daysToPlan: 7,
      trainingWeekId: currentWeek.id,
      anchorWorkoutIds,
      planFromDate: firstDay,
      userInstructions: `Recalculate the remainder of this week. Only schedule workouts from ${firstDay} to ${lastDay}; do not add workouts on earlier days. Take missed and completed workouts into account and choose the best load for the remaining days.`
    }
  )

  // Judge the result by what was saved, not by what the run reported.
  const workoutsCreated = await prisma.plannedWorkout.count({
    where: {
      userId,
      managedBy: 'COACH_WATTS',
      date: { gt: today, lte: weekEnd },
      id: { notIn: existing.map((w) => w.id) }
    }
  })

  if (workoutsCreated === 0) {
    const restored = await restoreMissingWorkouts(replaceable)
    logger.error('Week recalculation saved no workouts', {
      trainingWeekId: currentWeek.id,
      restored,
      result: run.ok ? run.output : String(run.error)
    })
    throw new Error(
      run.ok && run.output?.reason === 'QUOTA_EXCEEDED'
        ? 'Weekly plan generation quota exceeded. Your existing workouts were kept.'
        : 'No new workouts could be generated. Your existing workouts were kept.'
    )
  }

  if (!run.ok) {
    logger.warn('Weekly generation failed after saving workouts', { error: String(run.error) })
  }

  return { success: true, trainingWeekId: currentWeek.id, workoutsCreated }
}

export const adaptTrainingPlanTask = task({
  id: 'adapt-training-plan',
  queue: userReportsQueue,
  maxDuration: 600, // 10 minutes for plan adaptation
  run: runAdaptTrainingPlan
})
