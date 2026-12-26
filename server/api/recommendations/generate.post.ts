import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { assertQuotaAllowed } from '../../utils/quotas/http'
import { dispatchTask } from '../../utils/task-dispatcher'

defineRouteMeta({
  openAPI: {
    tags: ['Recommendations'],
    summary: 'Generate recommendations',
    description:
      'Triggers a background job to generate recommendations based on existing score trends.',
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

  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const user = await prisma.user.findUnique({
    where: { email: session.user.email }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  await assertQuotaAllowed(
    user.id,
    'generate_recommendations',
    'Recommendation update quota exceeded. Please wait or upgrade your plan.',
    event
  )

  try {
    // Trigger the recommendation generation job
    const handle = await dispatchTask(
      'generate-recommendations',
      { userId: user.id, requestedAt: new Date().toISOString() },
      {
        concurrencyKey: user.id,
        tags: [`user:${user.id}`]
      }
    )

    await publishTaskRunStartedEvent(user.id, 'generate-recommendations', handle)

    return {
      success: true,
      message: 'Recommendation generation started',
      jobId: handle.id
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Error triggering recommendations:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to trigger recommendation generation'
    })
  }
})
