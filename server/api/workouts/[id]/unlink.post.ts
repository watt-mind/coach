import { getServerSession } from '../../../utils/session'
import { unlinkWorkoutForUser } from '../../../utils/services/workoutLinkService'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Unlink workout from planned workout',
    description:
      'Removes the link between a completed workout and a planned workout, marking the planned workout as pending.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              plannedWorkoutId: {
                type: 'string',
                description:
                  'The planned workout to unlink from. Refused with 409 when the workout is linked to another one by now.'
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
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' },
      409: { description: 'The workout is linked to another planned workout by now' }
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

  const expectedPlanId = (await readBody(event))?.plannedWorkoutId

  return unlinkWorkoutForUser(userId, workoutId, expectedPlanId)
})
