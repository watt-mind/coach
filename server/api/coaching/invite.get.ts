import { requireAuth } from '../../utils/auth-guard'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching'],
    summary: 'Get active invite',
    description: 'Returns the currently active coaching invite code for the authenticated athlete.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                id: { type: 'string', nullable: true },
                code: { type: 'string', nullable: true },
                expiresAt: { type: 'string', format: 'date-time', nullable: true },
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
  const user = await requireAuth(event, ['coaching:read'])
  if (event.context.session?.user?.isCoaching) {
    throw createError({
      statusCode: 403,
      message: 'Invite codes are not available while acting as an athlete'
    })
  }
  const invite = await coachingRepository.getActiveInvite(user.id)

  return invite || { status: 'NONE' }
})
