import { isPlannedNote } from '../../../shared/planned-note'
import { requireAuth } from '../../utils/auth-guard'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { prisma } from '../../utils/db'
import { failRecommendation } from '../../utils/recommendation-failure'
import { isTodaysAdviceObsolete } from '../../utils/recommendation-inputs'
import {
  buildAcceptedWorkoutFields,
  hasSuggestedChanges,
  OPEN_PLANNED_WORKOUT_WHERE,
  type RecommendationTargetSnapshot,
  validateAdviceSchedule
} from '../../utils/recommendation-guardrails'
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
    description:
      'Returns the daily activity recommendation for the current date. Null when there is none, when it was dismissed, or when what it was made for has changed.',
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
                canAccept: { type: 'boolean' },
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
    await failRecommendation(userId, recommendation.id, today)
    recommendation = await activityRecommendationRepository.findToday(userId, today)
  }

  // Clients take any other status for an analysis that runs or failed.
  if (!recommendation || recommendation.status === 'DISMISSED') return null
  if (recommendation.status === 'COMPLETED' && (await isTodaysAdviceObsolete(userId, today))) {
    return null
  }

  let canAccept = false
  let offersChanges = true
  const analysis = recommendation.analysisJson as {
    suggested_modifications?: unknown
    guardrails?: {
      targetPlannedWorkout?: RecommendationTargetSnapshot
      plannedWorkoutCandidateCount?: number
    }
  } | null
  if (
    recommendation.status === 'COMPLETED' &&
    !recommendation.userAccepted &&
    analysis?.suggested_modifications
  ) {
    const targetSnapshot = analysis.guardrails?.targetPlannedWorkout
    const id = recommendation.plannedWorkoutId || targetSnapshot?.id
    const [currentWorkout, activeWorkoutCountForDate] = await Promise.all([
      id
        ? prisma.plannedWorkout.findFirst({
            where: { id, userId },
            include: {
              completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 }
            }
          })
        : null,
      prisma.plannedWorkout.count({ where: { userId, date: today, ...OPEN_PLANNED_WORKOUT_WHERE } })
    ])
    const advice = { ...analysis, recommendation: recommendation.recommendation }
    const hasChanges = hasSuggestedChanges(advice, currentWorkout)
    canAccept =
      hasChanges &&
      Boolean(currentWorkout || buildAcceptedWorkoutFields(advice, null).type) &&
      validateAdviceSchedule({
        plannedWorkoutId: recommendation.plannedWorkoutId,
        recommendationDate: today,
        currentWorkout,
        targetSnapshot,
        activeWorkoutCountForDate,
        plannedWorkoutCandidateCount: analysis.guardrails?.plannedWorkoutCandidateCount
      }).ok
    // The app offers to accept whatever has changes, also when the session is done, or rest whose
    // session was skipped or moved.
    const isDone = !!currentWorkout?.completed || !!currentWorkout?.completedWorkouts?.length
    offersChanges =
      hasChanges && (canAccept || (recommendation.recommendation !== 'rest' && !isDone))
  }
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
    ...(!offersChanges && {
      analysisJson: { ...analysis, suggested_modifications: undefined }
    }),
    canAccept,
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
