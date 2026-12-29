import { getRouterParam } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { skipPlannedWorkoutForUser } from '../../../utils/planned-workout-service'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Skip planned workout',
    description:
      'Marks a planned workout as skipped (`completionStatus: SKIPPED`). Bearer `workout:write`.',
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
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                plannedWorkout: { type: 'object' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' },
      409: { description: 'A recorded activity is linked to the planned workout' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])
  const plannedWorkoutId = getRouterParam(event, 'id')

  if (!plannedWorkoutId) {
    throw createError({
      statusCode: 400,
      message: 'Planned workout ID is required'
    })
  }

  try {
    return {
      success: true,
      plannedWorkout: await skipPlannedWorkoutForUser(user.id, plannedWorkoutId)
    }
  } catch (error: any) {
    if (error.statusCode) {
      throw error
    }
    console.error('Error skipping planned workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to skip planned workout'
    })
  }
})
