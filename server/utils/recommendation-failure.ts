import { activityRecommendationRepository } from './repositories/activityRecommendationRepository'
import { resumeOvertakenRun } from './recommendation-renewal'

/**
 * Ends a recommendation that the athlete asked for and will not get, and starts the automatic run
 * again that had stopped for it. Only the call that ends it does so.
 */
export async function failRecommendation(userId: string, recommendationId: string, day?: Date) {
  const { count } = await activityRecommendationRepository.failUnfinished(recommendationId, userId)
  if (!count) return
  try {
    const date =
      day ?? (await activityRecommendationRepository.findById(recommendationId, userId))?.date
    if (date) await resumeOvertakenRun(userId, recommendationId, date)
  } catch (error) {
    console.error('Failed to resume the run that a failed recommendation had stopped:', error)
  }
}
