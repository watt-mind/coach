import { z } from 'zod'
import { requireAuth } from '../../../../utils/auth-guard'
import { COACHING_ACCESS_REVOKED_EVENT, sendToUser } from '../../../../utils/ws-state'

const statusSchema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) })

defineRouteMeta({
  openAPI: {
    tags: ['Coaching'],
    summary: 'Suspend or reactivate athlete',
    description:
      'Pauses the coaching relationship with the specified athlete, or takes back your own suspension. The returned status stays SUSPENDED while the athlete also suspends it.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'The ID of the athlete'
      }
    ],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['status'],
            properties: { status: { type: 'string', enum: ['ACTIVE', 'SUSPENDED'] } }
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
              properties: { status: { type: 'string', enum: ['ACTIVE', 'SUSPENDED'] } }
            }
          }
        }
      },
      400: { description: 'Invalid status' },
      401: { description: 'Unauthorized' },
      403: { description: 'Suspended by the athlete' },
      404: { description: 'Athlete not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Coaching access cannot be changed while acting as an athlete'
    })
  }
  const athleteId = getRouterParam(event, 'id')

  if (!athleteId) {
    throw createError({ statusCode: 400, message: 'Athlete ID is required' })
  }

  const body = statusSchema.safeParse(await readBody(event))
  if (!body.success) {
    throw createError({ statusCode: 400, message: 'Status must be ACTIVE or SUSPENDED' })
  }

  const result = await coachingRepository.setRelationshipStatus(
    user.id,
    athleteId,
    'coach',
    body.data.status
  )
  if (!result) {
    throw createError({ statusCode: 404, message: 'Coaching relationship not found' })
  }
  if (!result.allowed) {
    throw createError({
      statusCode: 403,
      message: 'Only the person who suspended this coaching relationship can reactivate it'
    })
  }

  if (result.status === 'SUSPENDED') {
    await sendToUser(athleteId, { type: COACHING_ACCESS_REVOKED_EVENT, actorId: user.id }).catch(
      () => undefined
    )
  }

  return { status: result.status }
})
