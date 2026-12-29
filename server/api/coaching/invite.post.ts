import { requireAuth } from '../../utils/auth-guard'
import { rejectCredentialsForOthers } from '../../utils/acting-as-athlete'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching'],
    summary: 'Create invite',
    description: 'Generates a new coaching invite code for the authenticated athlete.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                code: { type: 'string' },
                expiresAt: { type: 'string', format: 'date-time' },
                status: { type: 'string' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Not available while acting as an athlete' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Invite codes cannot be created while acting as an athlete'
    })
  }
  rejectCredentialsForOthers(event.context.session)
  return await coachingRepository.createInvite(user.id)
})
