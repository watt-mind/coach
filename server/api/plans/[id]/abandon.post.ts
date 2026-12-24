import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { NOT_COMPLETED } from '../../../utils/plan-logic'
import {
  processQueuedRemovals,
  removeGeneratedPlannedWorkouts
} from '../../../utils/planned-workout-service'
import { trainingPlanRepository } from '../../../utils/repositories/trainingPlanRepository'

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['plan:write'])

  const userId = authUser.id
  const planId = getRouterParam(event, 'id')

  if (!planId) {
    throw createError({ statusCode: 400, message: 'Plan ID required' })
  }

  // The plan wizard discards its draft with `draftOnly`, which leaves an activated plan alone.
  const body = await readBody(event).catch(() => null)
  const draftOnly = body?.draftOnly === true

  // 1. Verify ownership
  const plan = await trainingPlanRepository.getById(planId, userId)

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Plan not found' })
  }

  // Future workouts are those from today on, in the athlete's local calendar
  const today = getUserLocalDate(await getUserTimezone(userId))

  const result = await prisma.$transaction(
    async (tx) => {
      // 2. Mark as ABANDONED
      const { count } = await tx.trainingPlan.updateMany({
        where: { id: planId, userId, ...(draftOnly ? { status: 'DRAFT' } : {}) },
        data: { status: 'ABANDONED' }
      })
      if (count === 0) return null

      // 3. Handle future planned workouts
      const weeks = await tx.trainingWeek.findMany({
        where: { block: { trainingPlanId: planId } },
        select: { id: true }
      })
      const weekIds = weeks.map((week) => week.id)

      // The athlete's own workouts stay on the calendar, without the plan
      await tx.plannedWorkout.updateMany({
        where: {
          userId,
          trainingWeekId: { in: weekIds },
          date: { gte: today },
          completed: false,
          managedBy: 'USER'
        },
        data: { trainingWeekId: null }
      })

      const deletedWorkouts = await tx.plannedWorkout.count({
        where: {
          userId,
          trainingWeekId: { in: weekIds },
          date: { gte: today },
          managedBy: { not: 'USER' },
          ...NOT_COMPLETED
        }
      })
      const queuedRemovals = await removeGeneratedPlannedWorkouts(tx, userId, weekIds, today)
      return { deletedWorkouts, queuedRemovals }
    },
    { maxWait: 10_000, timeout: 60_000 }
  )

  if (!result) {
    if (!draftOnly) throw createError({ statusCode: 404, message: 'Plan not found' })
    return { success: true, message: 'Plan is no longer a draft', deletedWorkouts: 0 }
  }

  await processQueuedRemovals(result.queuedRemovals)

  return {
    success: true,
    message: 'Plan abandoned',
    deletedWorkouts: result.deletedWorkouts
  }
})
