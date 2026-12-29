import { isPlannedNote } from '../../../shared/planned-note'
import { requireAuth } from '../../utils/auth-guard'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { prisma } from '../../utils/db'
import { activityRecommendationRepository } from '../../utils/repositories/activityRecommendationRepository'
import { isTaskRunningForUser } from '../../utils/task-dispatcher'

/** Time for a new recommendation to get its run. */
const START_GRACE_MS = 60_000

/** A run that is cancelled or times out has no chance to update its recommendation. */
async function hasLostItsRun(
  recommendation: { id: string; status: string; createdAt: Date },
  userId: string
) {
  if (recommendation.status !== 'PROCESSING') return false
  if (Date.now() - recommendation.createdAt.getTime() < START_GRACE_MS) return false
  try {
    return !(await isTaskRunningForUser(
      'recommend-today-activity',
      userId,
      `recommendation:${recommendation.id}`
    ))
  } catch {
    return false
  }
}

defineRouteMeta({
  openAPI: {
    tags: ['Recommendations'],
    summary: "Get today's recommendation",
    description: 'Returns the daily activity recommendation for the current date.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              nullable: true,
              properties: {
                id: { type: 'string' },
                date: { type: 'string', format: 'date-time' },
                recommendation: { type: 'string', nullable: true },
                confidence: { type: 'number' },
                reasoning: { type: 'string' },
                status: { type: 'string' },
                userAccepted: { type: 'boolean' },
                analysisJson: { type: 'object' },
                plannedWorkout: { type: 'object' }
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
  const user = await requireAuth(event, ['recommendation:read'])

  const userId = user.id

  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  // Find most recent recommendation for today
  let recommendation = await activityRecommendationRepository.findToday(userId, today)
  if (recommendation && (await hasLostItsRun(recommendation, userId))) {
    await activityRecommendationRepository.failUnfinished(recommendation.id, userId)
    recommendation = await activityRecommendationRepository.findToday(userId, today)
  }

  if (!recommendation) return null

  // Find associated LLM usage
  const llmUsage = await prisma.llmUsage.findFirst({
    where: {
      entityId: recommendation.id,
      entityType: 'ActivityRecommendation',
      success: true
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      feedback: true,
      feedbackText: true
    }
  })

  return {
    ...recommendation,
    plannedWorkout: recommendation.plannedWorkout
      ? { ...recommendation.plannedWorkout, isNote: isPlannedNote(recommendation.plannedWorkout) }
      : null,
    // Older rows of analyses that failed still hold advice.
    recommendation: recommendation.status === 'COMPLETED' ? recommendation.recommendation : null,
    llmUsageId: llmUsage?.id,
    feedback: llmUsage?.feedback,
    feedbackText: llmUsage?.feedbackText
  }
})
