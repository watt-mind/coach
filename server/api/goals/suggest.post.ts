import { getServerSession } from '../../utils/session'
import { dispatchTask } from '../../utils/task-dispatcher'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { checkQuota } from '../../utils/quotas/engine'

defineRouteMeta({
  openAPI: {
    tags: ['Goals'],
    summary: 'Suggest goals',
    description: 'Triggers AI generation of personalized goal suggestions.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                jobId: { type: 'string' },
                message: { type: 'string' }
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

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const userId = (session.user as any).id

  try {
    await checkQuota(userId, 'goal_suggestions')
  } catch (error: any) {
    if (error.statusCode === 429) {
      throw createError({
        statusCode: 429,
        message: error.message || 'Quota exceeded for goal suggestions.',
        data: error.data
      })
    }
    throw error
  }

  try {
    // Trigger the goal suggestions background job with per-user concurrency
    const handle = await dispatchTask(
      'suggest-goals',
      {
        userId
      },
      {
        concurrencyKey: userId,
        tags: [`user:${userId}`]
      }
    )

    await publishTaskRunStartedEvent(userId, 'suggest-goals', handle)

    return {
      success: true,
      jobId: handle.id,
      message: 'Generating goal suggestions based on your athlete profile'
    }
  } catch (error) {
    throw createError({
      statusCode: (error as any)?.statusCode || 500,
      message: `Failed to start goal suggestion generation: ${error instanceof Error ? error.message : 'Unknown error'}`
    })
  }
})
