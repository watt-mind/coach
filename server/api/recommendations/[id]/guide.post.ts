import { assertQuotaAllowed } from '../../../utils/quotas/http'
import { AI_FEATURE_QUOTA_MESSAGE } from '../../../utils/quotas/messages'
import { recommendationRepository } from '../../../utils/repositories/recommendationRepository'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { publishTaskRunStartedEvent } from '../../../utils/task-run-events'

defineRouteMeta({
  openAPI: {
    tags: ['Recommendations'],
    summary: 'Generate implementation guide',
    description:
      'Triggers AI generation of a structured implementation guide for a recommendation.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                jobId: { type: 'string' }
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
  const session = await getServerSession(event)
  const id = getRouterParam(event, 'id')

  if (!session?.user?.email) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const user = await prisma.user.findUnique({
    where: { email: session.user.email },
    select: { id: true }
  })

  if (!user) throw createError({ statusCode: 404, message: 'User not found' })

  if (!id || !(await recommendationRepository.findById(id, user.id))) {
    throw createError({ statusCode: 404, message: 'Recommendation not found' })
  }

  await assertQuotaAllowed(
    user.id,
    'generate_implementation_guide',
    AI_FEATURE_QUOTA_MESSAGE,
    event
  )

  // Trigger the generation task
  const handle = await dispatchTask(
    'generate-implementation-guide',
    {
      userId: user.id,
      recommendationId: id,
      requestedAt: new Date().toISOString()
    },
    {
      concurrencyKey: user.id,
      tags: [`user:${user.id}`]
    }
  )

  await publishTaskRunStartedEvent(user.id, 'generate-implementation-guide', handle)

  return {
    success: true,
    jobId: handle.id
  }
})
