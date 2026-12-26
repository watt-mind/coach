import { requireAuth } from '../../utils/auth-guard'
import { getUserTimezone } from '../../utils/date'
import { getCurrentPlanProposal } from '../../utils/plan-proposals'

defineRouteMeta({
  openAPI: {
    tags: ['Plans'],
    summary: 'Get the current plan suggestion',
    description:
      'The change of the plan that is offered to the athlete, or the accepted one while it can be undone. Bearer `workout:read`.',
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                proposal: {
                  type: 'object',
                  nullable: true,
                  properties: {
                    id: { type: 'string' },
                    kind: { type: 'string', enum: ['MISSED', 'UNWELL', 'LOW_WEEK'] },
                    status: { type: 'string', enum: ['OPEN', 'ACCEPTED'] },
                    changes: { type: 'array', items: { type: 'object' } }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event, ['workout:read'])
  return { proposal: await getCurrentPlanProposal(userId, await getUserTimezone(userId)) }
})
