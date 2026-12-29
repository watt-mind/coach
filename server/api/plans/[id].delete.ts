import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { publishActivityEvent } from '../../utils/activity-realtime'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'
import { getActingCoachId } from '../../utils/library-access'
import { trainingPlanRepository } from '../../utils/repositories/trainingPlanRepository'
import {
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
} from '../../utils/nutrition/refresh-stored-fueling'
import {
  processQueuedRemovals,
  removeGeneratedPlannedWorkouts
} from '../../utils/planned-workout-service'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  let userId = session.user.id

  if (!id) throw createError({ statusCode: 400, message: 'Plan ID required' })

  let plan = await trainingPlanRepository.getById(id, userId)
  if (!plan) {
    const coachId = getActingCoachId(session.user)
    const coachPlan = coachId ? await trainingPlanRepository.getById(id, coachId) : null
    if (coachId && coachPlan?.isTemplate) {
      plan = coachPlan
      userId = coachId
    }
  }

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Plan not found' })
  }

  // Allow deleting DRAFT plans and Templates
  const notDeletable = {
    statusCode: 400,
    message:
      'Only drafts or templates can be permanently deleted. Active plans should be abandoned or archived.'
  }
  if (plan.status !== 'DRAFT' && !plan.isTemplate) throw createError(notDeletable)

  // Manual cleanup of AI-managed workouts (Cascade setNull leaves them as orphans)
  const where = {
    userId,
    trainingWeek: {
      block: {
        trainingPlanId: id
      }
    },
    managedBy: { not: 'USER' }
  }
  const removedDates = await findPlannedWorkoutDates(where)

  const queuedRemovals = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    // A draft that is being activated right now is no longer one once its row is free.
    const [deletable] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "TrainingPlan"
      WHERE "id" = ${id} AND "userId" = ${userId} AND ("status" = 'DRAFT' OR "isTemplate")
      FOR UPDATE`
    if (!deletable) throw createError(notDeletable)
    const weeks = await tx.trainingWeek.findMany({
      where: { block: { trainingPlanId: id } },
      select: { id: true }
    })
    const queued = await removeGeneratedPlannedWorkouts(
      tx,
      userId,
      weeks.map((week) => week.id)
    )
    await tx.trainingPlan.delete({ where: { id, userId } })
    return queued
  }, USER_LOCK_TRANSACTION)
  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })
  await processQueuedRemovals(queuedRemovals)

  await refreshStoredFuelingPlans(userId, removedDates, 'PlanDelete', { includePast: true })

  return { success: true }
})
