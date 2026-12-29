import { dispatchTask } from '../../utils/task-dispatcher'
import { requireAuth } from '../../utils/auth-guard'
import { checkQuota } from '../../utils/quotas/engine'
import { trainingPlanRepository } from '../../utils/repositories/trainingPlanRepository'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['plan:write'])

  const { planId, adaptationType } = (await readBody(event)) ?? {}
  const userId = authUser.id

  if (!planId || !adaptationType) {
    throw createError({ statusCode: 400, message: 'Plan ID and Adaptation Type are required' })
  }

  if (adaptationType !== 'RECALCULATE_WEEK') {
    throw createError({
      statusCode: 400,
      message: 'This plan adjustment is not available yet. Your plan was not changed.'
    })
  }

  // Verify ownership
  const plan = await trainingPlanRepository.getById(planId, userId)

  if (!plan) {
    throw createError({ statusCode: 404, message: 'Plan not found' })
  }

  // Recalculating generates a week, so it uses the same quota as generate-ai-week.
  try {
    await checkQuota(userId, 'weekly_plan_generation')
  } catch (error: any) {
    if (error.statusCode === 429) {
      throw createError({
        statusCode: 429,
        message: error.message || 'Quota exceeded for weekly plan generation.',
        data: error.data
      })
    }
    throw error
  }

  const handle = await dispatchTask(
    'adapt-training-plan',
    {
      userId,
      planId: planId,
      adaptationType,
      requestedAt: new Date().toISOString()
    },
    {
      tags: [`user:${userId}`],
      // The generation run it starts has its own retries.
      retry: { maxAttempts: 1 }
    }
  )

  await publishTaskRunStartedEvent(userId, 'adapt-training-plan', handle)

  return {
    success: true,
    jobId: handle.id
  }
})
