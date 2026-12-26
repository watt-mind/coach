import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { COACHING_ACCESS_REVOKED_EVENT, sendToUser } from '../../../utils/ws-state'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching'],
    summary: 'Remove coach',
    description: 'Removes a coaching relationship, disconnecting from the specified coach.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'The ID of the coach to remove'
      },
      {
        name: 'leaveTeams',
        in: 'query',
        schema: { type: 'boolean' },
        description: 'Also leave the teams in which this coach is staff'
      }
    ],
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
      404: { description: 'Coach not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['coaching:write'])
  rejectWhileActingAsAthlete(event.context.session)
  const coachId = getRouterParam(event, 'id')

  if (!coachId) {
    throw createError({ statusCode: 400, message: 'Coach ID is required' })
  }

  const result = await coachingRepository.removeRelationship(coachId, user.id, {
    leaveTeams: getQuery(event).leaveTeams === 'true'
  })
  if (result.count === 0) {
    throw createError({ statusCode: 404, message: 'Coaching relationship not found' })
  }

  await sendToUser(user.id, { type: COACHING_ACCESS_REVOKED_EVENT, actorId: coachId }).catch(
    () => undefined
  )

  return { success: true }
})
