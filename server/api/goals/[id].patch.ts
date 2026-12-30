import { getRouterParam } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { goalPatchSchema, requireOwnGoal, updateGoalForUser } from '../../utils/goal-service'

defineRouteMeta({
  openAPI: {
    tags: ['Goals'],
    summary: 'Update goal',
    description: 'Updates a specific goal by ID.',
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
              title: { type: 'string' },
              description: { type: 'string' },
              metric: { type: 'string' },
              startValue: {
                type: 'number',
                description:
                  'Without it and currentValue, a goal that gets another metric starts from the value of the profile, or from none.'
              },
              currentValue: { type: 'number' },
              status: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'ARCHIVED'] },
              targetDate: { type: 'string', format: 'date-time' },
              targetValue: { type: 'number' },
              aiContext: { type: 'string' },
              distance: { type: 'number' },
              elevation: { type: 'number' },
              duration: { type: 'number' },
              terrain: { type: 'string' },
              phase: { type: 'string' },
              eventType: { type: 'string' },
              raceTypeChosen: { type: 'boolean' },
              raceTypeEventId: {
                type: 'string',
                description:
                  'The race that eventType was picked for. The update is refused with 409 when the goal is not linked to it any more.'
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
                goal: { type: 'object' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Goal not found' },
      409: { description: 'The goal has other races than the client knows' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])
  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Goal ID is required'
    })
  }

  const rawBody = await readBody(event)
  const parsed = goalPatchSchema.safeParse(rawBody)
  if (!parsed.success) {
    // A goal that is gone or not theirs is refused as such, whatever was sent.
    await requireOwnGoal(user.id, id)
    throw createError({
      statusCode: 400,
      message: 'Invalid goal update payload'
    })
  }

  return updateGoalForUser(user.id, id, parsed.data)
})
