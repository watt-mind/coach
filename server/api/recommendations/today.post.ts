import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { getUserTimezone, getUserLocalDate } from '../../utils/date'
import { dispatchTask } from '../../utils/task-dispatcher'
import { activityRecommendationRepository } from '../../utils/repositories/activityRecommendationRepository'
import { checkQuota } from '../../utils/quotas/engine'
import { logManualRecommendation } from '../../utils/recommendation-inputs'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { getFailFastRedis } from '../../utils/shared-lock'

/** Whether this is the first request for the key. Without Redis nobody can tell, so it counts as one. */
async function claimFollowUp(key: string) {
  try {
    const redis = await getFailFastRedis()
    return !redis || Boolean(await redis.set(key, '1', 'EX', 86_400, 'NX'))
  } catch (error) {
    console.warn('Failed to look for another follow-up recommendation:', error)
    return true
  }
}

async function releaseFollowUp(key: string) {
  try {
    await (await getFailFastRedis())?.del(key)
  } catch (error) {
    console.warn('Failed to release a follow-up recommendation:', error)
  }
}

defineRouteMeta({
  openAPI: {
    tags: ['Recommendations'],
    summary: 'Generate recommendation',
    description: 'Triggers AI generation of a daily activity recommendation.',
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
                duplicate: { type: 'boolean' },
                recommendationId: { type: 'string' },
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
  try {
    // Same scope as accept — generate is a companion write under recommendation:read.
    const user = await requireAuth(event, ['recommendation:read'])
    const userId = user.id

    const body = await readBody(event)
    const userFeedback = body?.userFeedback

    // Every open tab hears of the run that calls for new advice, and each one asks for it.
    const followUpKey =
      typeof body?.followUpOf === 'string'
        ? `recommendation-follow-up:${userId}:${body.followUpOf}`
        : null
    if (followUpKey && !(await claimFollowUp(followUpKey))) {
      return { success: true, duplicate: true }
    }

    try {
      // 0. Quota Check
      try {
        await checkQuota(userId, 'activity_recommendation')
      } catch (error: any) {
        if (error.statusCode === 429) {
          throw createError({
            statusCode: 429,
            message: error.message || 'Quota exceeded for activity recommendation.',
            data: error.data
          })
        }
        throw error
      }

      const timezone = await getUserTimezone(userId)
      const today = getUserLocalDate(timezone)

      await logManualRecommendation(userId, today)

      // Create a PENDING recommendation record immediately
      const recommendation = await activityRecommendationRepository.createProcessingPlaceholder(
        userId,
        today
      )

      // Trigger background job with the recommendation ID
      const handle = await dispatchTask(
        'recommend-today-activity',
        {
          userId,
          date: today,
          recommendationId: recommendation.id,
          userFeedback
        },
        {
          id: `recommendation:${recommendation.id}`,
          concurrencyKey: userId,
          tags: [`user:${userId}`, `recommendation:${recommendation.id}`]
        }
      ).catch(async (error) => {
        await activityRecommendationRepository.failUnfinished(recommendation.id, userId)
        throw error
      })

      await publishTaskRunStartedEvent(userId, 'recommend-today-activity', handle)

      return {
        success: true,
        jobId: handle.id,
        recommendationId: recommendation.id,
        message: "Generating today's recommendation"
      }
    } catch (error) {
      // Nothing was started, so another request may try.
      if (followUpKey) await releaseFollowUp(followUpKey)
      throw error
    }
  } catch (error: any) {
    console.error('Error in /api/recommendations/today:', error)

    if (error?.name === 'PrismaClientValidationError') {
      throw createError({
        statusCode: 500,
        message: 'Failed to create recommendation record. Please try again.'
      })
    }

    throw error
  }
})
