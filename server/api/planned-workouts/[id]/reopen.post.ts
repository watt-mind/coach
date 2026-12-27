import { getRouterParam } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { prisma } from '../../../utils/db'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { refreshStoredFuelingPlans } from '../../../utils/nutrition/refresh-stored-fueling'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Reopen planned workout',
    description:
      'Takes back the completion of a planned workout that has no linked activity. Bearer `workout:write`.',
    security: [{ bearerAuth: [] }],
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' },
      409: { description: 'Not completed, or completed by an activity' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Planned workout ID is required' })

  const reopened = await prisma.plannedWorkout.updateMany({
    where: {
      id,
      userId: user.id,
      completed: true,
      completedWorkouts: { none: { isDuplicate: false } }
    },
    data: { completed: false, completedManually: null, completionStatus: 'PENDING' }
  })

  const plannedWorkout = await plannedWorkoutRepository.getById(id, user.id)
  if (!plannedWorkout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }
  if (reopened.count === 0) {
    throw createError({
      statusCode: 409,
      message: 'Only a workout that you marked as done without an activity can be reopened.'
    })
  }

  await publishActivityEvent(user.id, {
    scope: 'calendar',
    entityType: 'planned_workout',
    entityId: id,
    reason: 'updated'
  })
  // Marking it as done also counted it on a day that is over.
  await refreshStoredFuelingPlans(user.id, [plannedWorkout.date], 'PlannedWorkoutReopen', {
    includePast: true
  })

  return { success: true, plannedWorkout }
})
