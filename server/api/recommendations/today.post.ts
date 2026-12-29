import { createHash, randomUUID } from 'node:crypto'
import { requireAuth } from '../../utils/auth-guard'
import { getUserTimezone, getUserLocalDate } from '../../utils/date'
import { prisma } from '../../utils/db'
import { dispatchTask } from '../../utils/task-dispatcher'
import { failRecommendation } from '../../utils/recommendation-failure'
import { runDayTag } from '../../utils/run-day-tag'
import { activityRecommendationRepository } from '../../utils/repositories/activityRecommendationRepository'
import { checkQuota } from '../../utils/quotas/engine'
import { FINISHED_STATUSES, logManualRecommendation } from '../../utils/recommendation-inputs'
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

/** As long as a generation with its retries can take. */
const FEEDBACK_CLAIM_SEC = 35 * 60

async function releaseClaim(key: string) {
  try {
    await (await getFailFastRedis())?.del(key)
  } catch (error) {
    console.warn('Failed to release a request for a recommendation:', error)
  }
}

/**
 * The advice that feedback is about: the one the athlete saw, or the newest of the day for clients
 * that do not send it. Refuses feedback on advice of another day or that was replaced.
 */
async function findAdviceOfFeedback(userId: string, today: Date, shownId?: string) {
  const newest = await prisma.activityRecommendation.findFirst({
    where: { userId, date: today, status: { in: FINISHED_STATUSES } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true }
  })
  if (!shownId) return newest?.id
  const shown = await prisma.activityRecommendation.findFirst({
    where: { id: shownId, userId },
    select: { id: true, date: true, createdAt: true }
  })
  if (!shown) {
    throw createError({ statusCode: 404, message: 'Recommendation not found' })
  }
  if (shown.date.getTime() !== today.getTime()) {
    throw createError({
      statusCode: 409,
      message:
        'This advice was for a day that is over, so your feedback was not used. Check the advice for today first.'
    })
  }
  if (newest && newest.createdAt > shown.createdAt) {
    throw createError({
      statusCode: 409,
      message:
        'There is newer advice for today, so your feedback was not used. Read it first, then send your feedback again.'
    })
  }
  return shown.id
}

/**
 * Whether the same feedback on the same advice is being worked on already. Otherwise `id` takes the
 * key. A request whose advice failed or is finished does not stand in the way of another one.
 */
async function isRepeatedFeedback(userId: string, key: string, id: string) {
  try {
    const redis = await getFailFastRedis()
    if (!redis || (await redis.set(key, id, 'EX', FEEDBACK_CLAIM_SEC, 'NX'))) return false
    const earlierId = await redis.get(key)
    const earlier =
      earlierId &&
      (await prisma.activityRecommendation.findFirst({
        where: { id: earlierId, userId },
        select: { status: true }
      }))
    // The other request has claimed the key, but not stored its recommendation yet.
    if (!earlier || earlier.status === 'PROCESSING') return true
    await redis.set(key, id, 'EX', FEEDBACK_CLAIM_SEC)
    return false
  } catch (error) {
    console.warn('Failed to look for the same feedback:', error)
    return false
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
      401: { description: 'Unauthorized' },
      409: { description: 'The feedback is about advice of another day or that was replaced' }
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

    const recommendationId = randomUUID()
    let feedbackKey: string | null = null
    try {
      const timezone = await getUserTimezone(userId)
      const today = getUserLocalDate(timezone)

      if (typeof userFeedback === 'string' && userFeedback.trim()) {
        const adviceId = await findAdviceOfFeedback(
          userId,
          today,
          typeof body.recommendationId === 'string' ? body.recommendationId : undefined
        )
        const text = createHash('sha256').update(userFeedback.trim()).digest('hex')
        const key = `recommendation-feedback:${userId}:${adviceId ?? today.toISOString()}:${text}`
        if (await isRepeatedFeedback(userId, key, recommendationId)) {
          return { success: true, duplicate: true }
        }
        feedbackKey = key
      }

      // Quota Check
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

      await logManualRecommendation(userId, today, recommendationId)

      // Create a PENDING recommendation record immediately
      const recommendation = await activityRecommendationRepository.createProcessingPlaceholder(
        userId,
        today,
        recommendationId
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
          tags: [`user:${userId}`, `recommendation:${recommendation.id}`, runDayTag(today)]
        }
      ).catch(async (error) => {
        await failRecommendation(userId, recommendation.id, today)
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
      if (followUpKey) await releaseClaim(followUpKey)
      if (feedbackKey) await releaseClaim(feedbackKey)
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
