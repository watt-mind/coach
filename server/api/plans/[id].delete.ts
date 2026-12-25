import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { trainingPlanRepository } from '../../utils/repositories/trainingPlanRepository'
import {
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
} from '../../utils/nutrition/refresh-stored-fueling'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  const userId = (session.user as any).id

  if (!id) throw createError({ statusCode: 400, message: 'Plan ID required' })

  const plan = await trainingPlanRepository.getById(id, userId)

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Plan not found' })
  }

  // Allow deleting DRAFT plans and Templates
  if (plan.status !== 'DRAFT' && !plan.isTemplate) {
    throw createError({
      statusCode: 400,
      message:
        'Only drafts or templates can be permanently deleted. Active plans should be abandoned or archived.'
    })
  }

  // Manual cleanup of AI-managed workouts (Cascade setNull leaves them as orphans)
  const where = {
    userId,
    trainingWeek: {
      block: {
        trainingPlanId: id
      }
    },
    managedBy: 'COACH_WATTS'
  }
  const removedDates = await findPlannedWorkoutDates(where)
  await prisma.plannedWorkout.deleteMany({ where })

  await trainingPlanRepository.delete(id, userId)

  await refreshStoredFuelingPlans(userId, removedDates, 'PlanDelete')

  return { success: true }
})
