import { z } from 'zod'
import { prisma } from '../../utils/db'
import { requireAuth } from '../../utils/auth-guard'
import { plannedWorkoutRepository } from '../../utils/repositories/plannedWorkoutRepository'
import { checkQuota } from '../../utils/quotas/engine'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { dispatchTask } from '../../utils/task-dispatcher'
import { isPreviewOnlyPlan } from '../../utils/plans/draft-preview'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:write'])
  const userId = user.id
  const requestedAt = new Date().toISOString()

  const { blockId, weekId, instructions, anchorWorkoutIds, preview } = await readBody(event)

  if (!blockId || !weekId) {
    throw createError({ statusCode: 400, message: 'Block ID and Week ID are required' })
  }

  await plannedWorkoutRepository.assertOwned(userId, anchorWorkoutIds)

  // Verify ownership
  const block = await prisma.trainingBlock.findFirst({
    where: {
      id: blockId,
      plan: { userId }
    },
    include: { plan: { select: { id: true, status: true, isTemplate: true } } }
  })

  if (!block) {
    throw createError({ statusCode: 404, message: 'Block not found' })
  }

  // Verify week belongs to block
  const week = await prisma.trainingWeek.findFirst({
    where: {
      id: weekId,
      blockId: blockId
    }
  })

  if (!week) {
    throw createError({ statusCode: 404, message: 'Week not found' })
  }

  const isPreview = isPreviewOnlyPlan(block.plan)
  if (preview === true && !isPreview) {
    throw createError({ statusCode: 409, message: 'This plan is no longer a draft.' })
  }

  // Check Quota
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

  // Without a choice of the athlete, generated sessions that belong to no plan stay as well.
  const keptWorkoutIds: string[] =
    anchorWorkoutIds ??
    (
      await prisma.plannedWorkout.findMany({
        where: {
          userId,
          trainingWeekId: null,
          managedBy: { not: 'USER' },
          date: { gte: week.startDate, lte: week.endDate }
        },
        select: { id: true }
      })
    ).map((workout) => workout.id)

  const handle = await dispatchTask(
    'generate-weekly-plan',
    {
      userId,
      startDate: week.startDate,
      daysToPlan: 7, // Always plan the full week
      userInstructions: instructions, // Pass the new instructions
      trainingWeekId: week.id, // Pass the specific training week ID to link to
      planId: block.plan.id,
      preview: isPreview,
      anchorWorkoutIds: keptWorkoutIds,
      requestedAt
    },
    {
      tags: [`user:${userId}`]
    }
  )

  await publishTaskRunStartedEvent(userId, 'generate-weekly-plan', handle)

  return {
    success: true,
    jobId: handle.id
  }
})
