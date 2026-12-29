import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { plannedWorkoutRepository } from '../../utils/repositories/plannedWorkoutRepository'
import { trainingBlockRepository } from '../../utils/repositories/trainingBlockRepository'
import {
  blockJobOptions,
  findActiveBlockJob,
  getBlockAllowance
} from '../../utils/plans/activation-allowance'
import { isPreviewOnlyPlan } from '../../utils/plans/draft-preview'
import { hasPlanEnded } from '../../utils/plans/ended-plan'
import { findFirstOpenBlockIndex } from '../../utils/plans/open-block'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { checkQuota } from '../../utils/quotas/engine'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { dispatchTask } from '../../utils/task-dispatcher'

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['plan:write'])

  const { blockId, anchorWorkoutIds, leftOutWorkoutIds } = (await readBody(event)) ?? {}
  const userId = authUser.id

  if (!blockId) {
    throw createError({ statusCode: 400, message: 'Block ID is required' })
  }

  // Verify ownership
  const block = await trainingBlockRepository.getById(blockId, {
    include: {
      plan: {
        select: {
          userId: true,
          status: true,
          isTemplate: true,
          blocks: {
            orderBy: { order: 'asc' },
            select: { id: true, startDate: true, durationWeeks: true }
          }
        }
      },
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

  // Every workout of a block counts as live on the calendar. The activation generates the blocks.
  if (isPreviewOnlyPlan(block.plan as any)) {
    throw createError({
      statusCode: 409,
      message: 'Activate this plan before you generate its workouts.'
    })
  }

  await plannedWorkoutRepository.assertOwned(userId, anchorWorkoutIds)
  await plannedWorkoutRepository.assertOwned(userId, leftOutWorkoutIds)

  const activeJob = await findActiveBlockJob(userId, blockId)
  if (activeJob) return { success: true, jobId: activeJob.id }

  const allowance = await getBlockAllowance(block as any, userId)
  // The activation generates detailed intervals for the first week, so its retry does it too.
  const isActivationStart =
    (block.plan as any).status === 'ACTIVE' &&
    (block.plan as any).blocks[
      findFirstOpenBlockIndex(
        (block.plan as any).blocks,
        getUserLocalDate(await getUserTimezone(userId))
      )
    ]?.id === blockId &&
    !block.weeks.some((week) => week.explanation)

  // Check Quota
  try {
    if (allowance !== 'covered') await checkQuota(userId, 'weekly_plan_generation')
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
    'generate-training-block',
    {
      userId,
      blockId: blockId,
      ...(anchorWorkoutIds?.length ? { anchorWorkoutIds } : {}),
      ...(leftOutWorkoutIds?.length ? { leftOutWorkoutIds } : {}),
      ...(allowance === 'covered' ? { countsTowardQuota: false } : {}),
      ...(allowance === 'shared' ? { sharesUnitSince: block.createdAt.toISOString() } : {}),
      ...(isActivationStart ? { triggerStructureForWeekNumber: 1 } : {}),
      requestedAt: new Date().toISOString()
    },
    {
      ...blockJobOptions(userId, blockId),
      // Two requests at once don't see each other's job yet.
      idempotencyKey: `generate-block:${blockId}`,
      idempotencyKeyTTL: '10s'
    }
  )

  await publishTaskRunStartedEvent(userId, 'generate-training-block', handle)

  return {
    success: true,
    jobId: handle.id
  }
})
