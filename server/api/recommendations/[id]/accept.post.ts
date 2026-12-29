import { requireAuth } from '../../../utils/auth-guard'
import { acceptActivityRecommendation } from '../../../utils/recommendation-actions'

defineRouteMeta({
  openAPI: {
    tags: ['Recommendations'],
    summary: 'Accept recommendation',
    description: 'Accepts the suggested modifications and updates the planned workout.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                message: { type: 'string' },
                plannedWorkoutId: {
                  type: 'string',
                  description: 'The planned workout that was changed or created.'
                },
                structureGeneration: {
                  type: 'string',
                  enum: ['queued', 'failed'],
                  description: 'Whether new steps are being generated. Not set for a rest day.'
                },
                structureJobId: {
                  type: 'string',
                  description:
                    'The job that generates the new steps, when it is queued. /api/plans/status tells how it ends.'
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Recommendation not found' },
      400: { description: 'Invalid recommendation state' },
      409: { description: 'The workout changed since the recommendation' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['recommendation:read', 'workout:write'])
  const userId = user.id
  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing recommendation ID' })
  }

  const result = await acceptActivityRecommendation(userId, id)
  if ('error' in result) {
    const statusCode = result.code === 'not_found' ? 404 : result.code === 'conflict' ? 409 : 400
    throw createError({ statusCode, message: result.error })
  }

  return {
    success: true,
    message: 'Workout updated successfully',
    plannedWorkoutId: result.planned_workout_id,
    ...(result.structureGeneration ? { structureGeneration: result.structureGeneration } : {}),
    ...(result.structureJobId ? { structureJobId: result.structureJobId } : {})
  }
})
