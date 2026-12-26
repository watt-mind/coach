import { assertQuotaAllowed } from '../../utils/quotas/http'
import { AI_FEATURE_QUOTA_MESSAGE } from '../../utils/quotas/messages'
import { getServerSession } from '../../utils/session'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { dispatchTask } from '../../utils/task-dispatcher'

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Generate score explanations',
    description: 'Triggers a background job to generate explanations for all score trends.',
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

  await assertQuotaAllowed(user.id, 'score_explanations', AI_FEATURE_QUOTA_MESSAGE, event)

  try {
    // Trigger the batch explanation generation job with per-user concurrency
    const handle = await dispatchTask(
      'generate-score-explanations',
      { userId: user.id, force: true, requestedAt: new Date().toISOString() },
      {
        concurrencyKey: user.id,
        tags: [`user:${user.id}`]
      }
    )

    await publishTaskRunStartedEvent(user.id, 'generate-score-explanations', handle)

    return {
      success: true,
      message: 'Score explanation generation started',
      jobId: handle.id
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Error triggering score explanations:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to trigger score explanation generation'
    })
  }
})
