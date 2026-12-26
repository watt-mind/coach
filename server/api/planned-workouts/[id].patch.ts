import { getRouterParam } from 'h3'
import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import {
  assertPlannedChange,
  updatePlannedWorkoutForUser
} from '../../utils/planned-workout-service'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Update planned workout',
    description: 'Updates a specific planned workout and syncs changes to Intervals.icu.',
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
          schema: {
            type: 'object',
            properties: {
              date: { type: 'string', format: 'date-time' },
              startTime: { type: 'string', nullable: true },
              sourceDate: {
                type: 'string',
                description: 'The day the workout is expected to be on. If it is not, answers 409.'
              },
              sourceStartTime: {
                type: 'string',
                nullable: true,
                description: 'The start time the workout is expected to have. Else answers 409.'
              },
              title: { type: 'string' },
              description: { type: 'string' },
              type: { type: 'string' },
              durationSec: { type: 'integer', minimum: 0, maximum: 86400 },
              tss: { type: 'number' },
              fuelingStrategy: { type: 'string', enum: ['STANDARD', 'TRAIN_LOW', 'HIGH_CARB'] }
            }
          }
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
                workout: { type: 'object' },
                syncStatus: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' },
      409: { description: 'The workout was rescheduled in the meantime' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['workout:write'])

  const userId = authUser.id
  const workoutId = getRouterParam(event, 'id')
  const body = await readBody(event)

  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  try {
    await assertPlannedChange(userId, workoutId, body)
    return await updatePlannedWorkoutForUser(userId, workoutId, body)
  } catch (error: any) {
    if (error.statusCode) {
      throw error
    }
    console.error('Error updating planned workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to update planned workout'
    })
  }
})
