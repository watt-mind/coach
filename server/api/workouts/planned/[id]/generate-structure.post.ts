import { isPlannedNote } from '../../../../../shared/planned-note'
import { requireAuth } from '../../../../utils/auth-guard'
import { prisma } from '../../../../utils/db'
import {
  checkQuota,
  isQuotaExceededError,
  resolveEffectiveTierForUser
} from '../../../../utils/quotas/engine'
import { enqueuePlannedWorkoutStructureGeneration } from '../../../../utils/planned-workout-structure-trigger'

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['workout:write'])
  const userId = authUser.id

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  // Verify ownership and load necessary fields
  const workout = await prisma.plannedWorkout.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      title: true,
      date: true,
      type: true,
      category: true,
      user: {
        select: {
          isAdmin: true,
          timezone: true
        }
      }
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  // Verify ownership
  if (workout.userId !== userId) {
    throw createError({ statusCode: 403, message: 'Access denied' })
  }

  if (isPlannedNote(workout))
    throw createError({ statusCode: 400, message: 'A note has no workout steps to generate' })
  if (workout.type === 'Rest') {
    throw createError({ statusCode: 400, message: 'A rest day has no workout steps to generate' })
  }

  // 0. Quota Check
  try {
    await checkQuota(userId, 'generate_structured_workout')
  } catch (error: any) {
    if (error.statusCode === 429) {
      throw createError({
        statusCode: 429,
        message: error.message || 'Quota exceeded for structured workout generation.',
        data: error.data
      })
    }
    throw error
  }

  // Subscription Limit Check
  if ((await resolveEffectiveTierForUser(workout.userId)) === 'FREE') {
    const { getUserLocalDate } = await import('../../../../utils/date')
    const timezone = workout.user.timezone || 'UTC'
    const today = getUserLocalDate(timezone)
    const fourWeeksFromNow = new Date(today)
    fourWeeksFromNow.setUTCDate(today.getUTCDate() + 28)

    if (workout.date > fourWeeksFromNow) {
      throw createError({
        statusCode: 403,
        message:
          'Structured workout generation is limited to 4 weeks in advance for free users. Please upgrade to Pro to plan further ahead.'
      })
    }
  }

  // Trigger the generation task
  try {
    const queued = await enqueuePlannedWorkoutStructureGeneration({
      userId,
      plannedWorkoutId: id,
      source: 'api',
      quotaCheckedAtEnqueue: true
    })
    if (queued.status !== 'queued') throw new Error(queued.error)

    return {
      success: true,
      taskId: queued.runId,
      message: 'Workout structure generation started'
    }
  } catch (error: any) {
    if (isQuotaExceededError(error)) {
      throw createError({ statusCode: 429, message: error.message, data: error.data })
    }
    console.error('Failed to trigger workout generation:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to start workout generation'
    })
  }
})
