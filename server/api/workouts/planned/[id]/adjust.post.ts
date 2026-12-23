import { z } from 'zod/v3'
import { getServerSession } from '../../../../utils/session'
import { enqueuePlannedWorkoutStructureAdjustment } from '../../../../utils/planned-workout-structure-trigger'
import { prisma } from '../../../../utils/db'
import {
  checkQuota,
  isQuotaExceededError,
  resolveEffectiveTierForUser
} from '../../../../utils/quotas/engine'

const adjustSchema = z.object({
  durationMinutes: z.number().int().positive().max(1440).optional(),
  intensity: z.string().optional(),
  feedback: z.string().optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const workoutId = getRouterParam(event, 'id')
  const body = await readBody(event)
  const parsed = adjustSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Invalid workout adjustment' })
  }
  const adjustments = parsed.data

  const workout = await prisma.plannedWorkout.findFirst({
    where: {
      id: workoutId,
      userId: (session.user as any).id
    },
    include: {
      user: {
        select: {
          timezone: true
        }
      }
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  const userId = (session.user as any).id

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
          'Structured workout adjustment is limited to 4 weeks in advance for free users. Please upgrade to Pro to plan further ahead.'
      })
    }
  }

  const queued = await enqueuePlannedWorkoutStructureAdjustment({
    userId,
    plannedWorkoutId: workout.id,
    adjustments,
    source: 'api',
    quotaCheckedAtEnqueue: true
  }).catch((error: any) => {
    if (!isQuotaExceededError(error)) throw error
    throw createError({ statusCode: 429, message: error.message, data: error.data })
  })
  if (queued.status !== 'queued') {
    throw createError({ statusCode: 500, message: queued.error })
  }

  return { success: true, jobId: queued.runId, generationRunId: queued.generationRunId }
})
