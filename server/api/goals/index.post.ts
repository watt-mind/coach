import { requireAuth } from '../../utils/auth-guard'
import { createGoalForUser, goalSchema } from '../../utils/goal-service'

defineRouteMeta({
  // ... (omitting openAPI for brevity)
  openAPI: {
    tags: ['Goals'],
    summary: 'Create goal',
    description: 'Creates a new goal for the authenticated user.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['type', 'title'],
            properties: {
              id: {
                type: 'string',
                format: 'uuid',
                description:
                  'Optional id chosen by the client. Sending the same one again does not create another goal. It updates the goal only if nothing has changed it since it was created.'
              },
              type: {
                type: 'string',
                enum: ['BODY_COMPOSITION', 'EVENT', 'PERFORMANCE', 'CONSISTENCY']
              },
              title: { type: 'string' },
              description: { type: 'string' },
              targetDate: { type: 'string', format: 'date-time' },
              eventDate: { type: 'string', format: 'date-time' },
              eventType: { type: 'string' },
              raceTypeChosen: {
                type: 'boolean',
                description:
                  'The athlete picked eventType. Without it, the linked event keeps its sport.'
              },
              metric: { type: 'string' },
              targetValue: { type: 'number' },
              startValue: { type: 'number' },
              currentValue: { type: 'number' },
              priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'MEDIUM' },
              aiContext: { type: 'string' },
              distance: { type: 'number' },
              elevation: { type: 'number' },
              duration: { type: 'number' },
              terrain: { type: 'string' },
              phase: { type: 'string' }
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
                goal: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    title: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      403: { description: 'The id belongs to a goal of another athlete' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const body = await readBody(event)
  const result = goalSchema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid input',
      data: result.error.issues
    })
  }

  return createGoalForUser(user.id, result.data)
})
