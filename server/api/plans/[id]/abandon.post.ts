import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../../../utils/date'
import {
  clearFuturePlanWorkouts,
  processQueuedRemovals
} from '../../../utils/planned-workout-service'
import { clearEndedPlans } from '../../../utils/plans/replaced-plans'
import { lockUser } from '../../../utils/user-lock'
import { trainingPlanRepository } from '../../../utils/repositories/trainingPlanRepository'
import {
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
} from '../../../utils/nutrition/refresh-stored-fueling'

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

  const removedDates = await findPlannedWorkoutDates({
    userId,
    trainingWeek: { block: { trainingPlanId: planId } },
    date: { gte: today }
  })

  const result = await prisma.$transaction(
    async (tx) => {
      await lockUser(tx, userId)
      const active = await tx.trainingPlan.findFirst({
        where: { id: planId, userId, status: 'ACTIVE', isTemplate: false },
        select: { startDate: true }
      })
      // 2. Mark as ABANDONED
      const { count } = await tx.trainingPlan.updateMany({
        where: { id: planId, userId, ...(draftOnly ? { status: 'DRAFT' } : {}) },
        data: { status: 'ABANDONED' }
      })
      if (count === 0) return null

      // 3. Handle future planned workouts
      const cleared = await clearFuturePlanWorkouts(tx, userId, planId, today)
      if (!active) return cleared

      // Nor does it replace the sessions of an earlier plan any more that waited for its own.
      const start = active.startDate && new Date(formatDateUTC(active.startDate))
      const left = await clearEndedPlans(tx, userId, {
        from: start && start > today ? start : today
      })
      removedDates.push(...left.dates)
      return { ...cleared, queuedRemovals: cleared.queuedRemovals + left.queuedRemovals }
    },
    { maxWait: 10_000, timeout: 60_000 }
  )

  if (!result) {
    if (!draftOnly) throw createError({ statusCode: 404, message: 'Plan not found' })
    return { success: true, message: 'Plan is no longer a draft', deletedWorkouts: 0 }
  }

  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })
  await processQueuedRemovals(result.queuedRemovals)
  await refreshStoredFuelingPlans(userId, removedDates, 'PlanAbandon')

  return {
    success: true,
    message: 'Plan abandoned',
    deletedWorkouts: result.deletedWorkouts
  }
})
