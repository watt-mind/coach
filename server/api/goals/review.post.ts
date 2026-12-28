import { getServerSession } from '../../utils/session'
import { dispatchTask } from '../../utils/task-dispatcher'
import { prisma } from '../../utils/db'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { checkQuota } from '../../utils/quotas/engine'
import { filterGoalsForContext } from '../../utils/goal-context'
import { getEndOfDayUTC, getUserTimezone } from '../../utils/date'

defineRouteMeta({
  openAPI: {
    tags: ['Goals'],
    summary: 'Review goals',
    description: 'Triggers an AI review of all active goals.',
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
      400: { description: 'No current goals to review' },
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
    await checkQuota(userId, 'goal_review')
  } catch (error: any) {
    if (error.statusCode === 429) {
      throw createError({
        statusCode: 429,
        message: error.message || 'Quota exceeded for goal review.',
        data: error.data
      })
    }
    throw error
  }

  // Check if user has active goals
  const activeGoals = await prisma.goal.findMany({
    where: {
      userId,
      status: 'ACTIVE'
    },
    select: {
      type: true,
      eventDate: true,
      targetDate: true,
      events: { where: { userId }, select: { date: true, endDate: true } }
    }
  })

  if (activeGoals.length === 0) {
    throw createError({
      statusCode: 400,
      message: 'No active goals to review. Create some goals first.'
    })
  }

  // Same rule as the review task, which skips goals whose date has passed
  const timezone = await getUserTimezone(userId)
  const activeGoalsCount = filterGoalsForContext(
    activeGoals,
    timezone,
    getEndOfDayUTC(timezone, new Date())
  ).length

  if (activeGoalsCount === 0) {
    throw createError({
      statusCode: 400,
      message: 'No current goal to review. Give your past-dated goals a new date first.'
    })
  }

  try {
    // Trigger the goal review background job with per-user concurrency
    const handle = await dispatchTask(
      'review-goals',
      {
        userId
      },
      {
        concurrencyKey: userId,
        tags: [`user:${userId}`]
      }
    )

    await publishTaskRunStartedEvent(userId, 'review-goals', handle)

    return {
      success: true,
      jobId: handle.id,
      message: `Reviewing your ${activeGoalsCount} active goal${activeGoalsCount > 1 ? 's' : ''}`
    }
  } catch (error) {
    throw createError({
      statusCode: (error as any)?.statusCode || 500,
      message: `Failed to start goal review: ${error instanceof Error ? error.message : 'Unknown error'}`
    })
  }
})
