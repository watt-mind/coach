import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import type { PlannedWorkout } from '@prisma/client'
import { prisma } from '../server/utils/db'
import { userReportsQueue } from './queues'
import { formatDateUTC, getUserTimezone, getUserLocalDate } from '../server/utils/date'
import { weeksOn } from '../server/utils/plans/plan-of-day'
import { dispatchTaskAndWait } from '../server/utils/task-dispatcher'
import { getRunCreatedAt, type TaskAttemptContext } from '../server/utils/task-retry'

export async function runAdaptTrainingPlan(
  payload: {
    planId: string
    userId: string
    adaptationType: string
    context?: string
    requestedAt?: string
  },
  context?: TaskAttemptContext
) {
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
      ...weeksOn(today)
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

  // Same days that generate-weekly-plan replaces. Sessions that belong to no plan stay.
  const existing = await prisma.plannedWorkout.findMany({
    where: { userId, date: { gte: weekStart, lte: weekEnd } }
  })
  const isReplaceable = (w: PlannedWorkout) =>
    w.date > today &&
    w.completed === false &&
    w.managedBy === 'COACH_WATTS' &&
    w.trainingWeekId !== null
  const anchorWorkoutIds = existing.filter((w) => !isReplaceable(w)).map((w) => w.id)

  const firstDay = formatDateUTC(new Date(today.getTime() + 86400000))
  const lastDay = formatDateUTC(weekEnd)

  // No user tag: the dashboard reports on this adaptation run, not on the child run.
  const run = await dispatchTaskAndWait<{ success: boolean; reason?: string; planId?: string }>(
    'generate-weekly-plan',
    {
      userId,
      startDate: currentWeek.startDate,
      daysToPlan: 7,
      trainingWeekId: currentWeek.id,
      preview: false,
      anchorWorkoutIds,
      planFromDate: firstDay,
      requestedAt: payload.requestedAt ?? getRunCreatedAt(context),
      userInstructions: `Recalculate the remainder of this week. Only schedule workouts from ${firstDay} to ${lastDay}; do not add workouts on earlier days. Take missed and completed workouts into account, count an open workout of today as planned, and choose the best load for the remaining days.`
    }
  )

  // A later request has planned these days, so there is nothing left to do.
  if (run.ok && run.output?.reason === 'SUPERSEDED') {
    return { success: true, trainingWeekId: currentWeek.id, workoutsCreated: 0 }
  }

  // Judge the result by what was saved, not by what the run reported. The generator
  // removes old workouts only together with saving new ones.
  const workoutsCreated = await prisma.plannedWorkout.count({
    where: {
      userId,
      managedBy: 'COACH_WATTS',
      date: { gt: today, lte: weekEnd },
      id: { notIn: existing.map((w) => w.id) }
    }
  })

  // A week set to 0 hours gets no workouts. The generator names a plan only once its changes are
  // saved, so the old workouts are gone then.
  const isSaved = run.ok && run.output?.success && Boolean(run.output.planId)
  if (workoutsCreated === 0 && !isSaved) {
    logger.error('Week recalculation saved no workouts', {
      trainingWeekId: currentWeek.id,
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
  maxDuration: 1200, // Waits for generate-weekly-plan (up to 900s)
  run: runAdaptTrainingPlan
})
