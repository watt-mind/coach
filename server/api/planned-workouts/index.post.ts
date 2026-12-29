import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { countScheduledLibrarySession } from '../../utils/library-usage'
import {
  assertPlannedDuration,
  createPlannedWorkoutForUser
} from '../../utils/planned-workout-service'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Create planned workout',
    description: 'Creates a new planned workout and syncs it to Intervals.icu.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['date', 'title'],
            properties: {
              date: { type: 'string', format: 'date-time' },
              title: { type: 'string' },
              description: { type: 'string' },
              type: { type: 'string', default: 'Ride' },
              category: { type: 'string' },
              durationSec: { type: 'integer', minimum: 0, maximum: 86400 },
              tss: { type: 'number' },
              workIntensity: { type: 'number' },
              structuredWorkout: { type: 'object' },
              fuelingStrategy: { type: 'string', enum: ['STANDARD', 'TRAIN_LOW', 'HIGH_CARB'] },
              creationId: {
                type: 'string',
                format: 'uuid',
                description:
                  'Becomes the ID of the workout. Repeating a request with the same ID returns the saved workout instead of adding another.'
              },
              libraryTemplateId: {
                type: 'string',
                description: 'The library session this workout was made from, to count its use'
              }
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
                workout: { type: 'object' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  // Match PATCH: planned workout writes use workout:write (not plan:write).
  const authUser = await requireAuth(event, ['workout:write'])
  const userId = authUser.id
  const body = (await readBody(event)) ?? {}
  assertPlannedDuration(body)

  try {
    const result = await createPlannedWorkoutForUser(userId, body)
    if (!result.repeated) {
      await countScheduledLibrarySession(event, authUser, body.libraryTemplateId)
    }
    return result
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error creating planned workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to create planned workout'
    })
  }
})
