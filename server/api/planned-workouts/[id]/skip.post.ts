import { getRouterParam } from 'h3'

import { requireAuth } from '../../../utils/auth-guard'
import { refreshStoredFuelingPlans } from '../../../utils/nutrition/refresh-stored-fueling'
import { assertSessionAction } from '../../../utils/planned-session-action'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'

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
    requestBody: {
      content: {
        'application/json': {
          schema: { type: 'object', properties: { sourceDate: { type: 'string', format: 'date' } } }
        }
      }
    },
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
      409: { description: 'The session changed, is a note or has a linked activity' }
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
    const plannedWorkout = await plannedWorkoutRepository.getById(plannedWorkoutId, user.id)

    if (!plannedWorkout) {
      throw createError({
        statusCode: 404,
        message: 'Planned workout not found'
      })
    }

    const sourceDate = (await readBody(event))?.sourceDate
    assertSessionAction(plannedWorkout, sourceDate, true)
    const updatedPlannedWorkout = await plannedWorkoutRepository.update(
      plannedWorkoutId,
      user.id,
      { completed: false, completedManually: null, completionStatus: 'SKIPPED' },
      async (current, tx) => {
        assertSessionAction(current, sourceDate, true)
        const recorded = await tx.workout.count({ where: { plannedWorkoutId, isDuplicate: false } })
        if (recorded === 0) return
        throw createError({
          statusCode: 409,
          message: 'A planned workout with a linked activity cannot be skipped. Unlink it first.'
        })
      }
    )

    await refreshStoredFuelingPlans(user.id, [plannedWorkout.date], 'PlannedWorkoutSkip')

    return {
      success: true,
      plannedWorkout: updatedPlannedWorkout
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
