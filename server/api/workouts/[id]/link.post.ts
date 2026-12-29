import { getServerSession } from '../../../utils/session'
import { linkWorkoutForUser } from '../../../utils/services/workoutLinkService'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Link workout to planned workout',
    description:
      'Links an existing completed workout to a planned workout, marking the planned workout as completed.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['plannedWorkoutId'],
            properties: {
              plannedWorkoutId: { type: 'string' },
              expectUnlinked: {
                type: 'boolean',
                description: 'Refuse to replace a link to another planned workout.'
              },
              expectedPlannedWorkoutId: {
                type: 'string',
                description:
                  'The planned workout the client saw as linked. Refuse if the link has changed since.'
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
                success: { type: 'boolean' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout or planned workout not found' },
      409: { description: 'Workout is linked to another planned workout' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const userId = (session.user as any).id
  const workoutId = getRouterParam(event, 'id')
  if (!workoutId) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const body = (await readBody(event)) ?? {}
  const { plannedWorkoutId, expectUnlinked, expectedPlannedWorkoutId } = body

  if (!plannedWorkoutId) {
    throw createError({
      statusCode: 400,
      message: 'Planned workout ID is required'
    })
  }

  return linkWorkoutForUser(userId, workoutId, plannedWorkoutId, {
    expectUnlinked,
    expectedPlannedWorkoutId
  })
})
