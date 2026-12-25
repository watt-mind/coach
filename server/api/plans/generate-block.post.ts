import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { trainingBlockRepository } from '../../utils/repositories/trainingBlockRepository'
import { isCoveredByActivation } from '../../utils/plans/activation-allowance'
import { hasPlanEnded } from '../../utils/plans/ended-plan'
import { checkQuota } from '../../utils/quotas/engine'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { dispatchTask } from '../../utils/task-dispatcher'

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['plan:write'])

  const { blockId } = await readBody(event)
  const userId = authUser.id

  if (!blockId) {
    throw createError({ statusCode: 400, message: 'Block ID is required' })
  }

  // Verify ownership
  const block = await trainingBlockRepository.getById(blockId, {
    include: {
      plan: { select: { userId: true, status: true } },
      weeks: { select: { explanation: true } }
    }
  })

  if (!block || (block.plan as any).userId !== userId) {
    throw createError({ statusCode: 404, message: 'Block not found' })
  }
  if (hasPlanEnded((block.plan as any).status)) {
    throw createError({
      statusCode: 409,
      message: 'This plan has ended, so no workouts can be generated for it.'
    })
  }

  const isPrepaid =
    (block.plan as any).status === 'ACTIVE' && (await isCoveredByActivation(block, userId))

  // Check Quota
  try {
    if (!isPrepaid) await checkQuota(userId, 'weekly_plan_generation')
  } catch (error: any) {
    if (error.statusCode === 429) {
      throw createError({
        statusCode: 429,
        message: error.message || 'Quota exceeded for weekly plan generation.'
      })
    }
    throw error
  }

  const handle = await dispatchTask(
    'generate-training-block',
    {
      userId,
      blockId: blockId,
      ...(isPrepaid ? { countsTowardQuota: false } : {}),
      requestedAt: new Date().toISOString()
    },
    {
      tags: [`user:${userId}`]
    }
  )

  await publishTaskRunStartedEvent(userId, 'generate-training-block', handle)

  return {
    success: true,
    jobId: handle.id
  }
})
