import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { getActingCoachId } from '../../../utils/library-access'
import { teamRepository } from '../../../utils/repositories/teamRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching', 'Teams'],
    summary: 'List teams',
    description: 'Returns the list of teams the authenticated user is a member of.',
    parameters: [
      {
        name: 'planId',
        in: 'query',
        required: false,
        schema: { type: 'string' },
        description:
          'While a coach acts as an athlete: for a plan of the coach, return the teams of the coach'
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  role: { type: 'string' },
                  status: { type: 'string' },
                  team: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      name: { type: 'string' },
                      slug: { type: 'string' },
                      description: { type: 'string' }
                    }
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
  const user = await requireAuth(event, ['coaching:read'])
  // A plan is shared with the teams of its owner, which can be the coach who acts as the athlete.
  const { planId } = getQuery(event)
  const coachId = typeof planId === 'string' ? getActingCoachId(event.context?.session?.user) : null
  const coachPlan = coachId
    ? await prisma.trainingPlan.findFirst({
        where: { id: planId as string, userId: coachId },
        select: { id: true }
      })
    : null
  return await teamRepository.getTeamsForUser(coachPlan ? coachId! : user.id)
})
