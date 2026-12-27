import type { Recommendation } from '@prisma/client'
import { prisma } from './db'

/**
 * The stored `history` holds either the earlier versions of the text (an array) or, for a detected
 * threshold, one object with the old and new value. API clients get these as separate fields.
 */
export function toRecommendationResponse(recommendation: Recommendation) {
  const { history } = recommendation
  const isThresholdChange = typeof history === 'object' && history !== null && 'newValue' in history

  return {
    ...recommendation,
    history: Array.isArray(history) ? history : [],
    thresholdChange: isThresholdChange ? history : null
  }
}

/**
 * Adds the athlete's rating. It belongs to the AI call, so all recommendations of one generation
 * share it.
 */
export async function withRatings<T extends { llmUsageId: string | null }>(
  userId: string,
  recommendations: T[]
) {
  const ids = [...new Set(recommendations.flatMap(({ llmUsageId }) => llmUsageId || []))]
  if (ids.length === 0) return recommendations

  const usages = await prisma.llmUsage.findMany({
    where: { id: { in: ids }, userId },
    select: { id: true, feedback: true, feedbackText: true }
  })
  const ratings = new Map(usages.map(({ id, ...rating }) => [id, rating]))
  return recommendations.map((recommendation) => ({
    ...recommendation,
    ...ratings.get(recommendation.llmUsageId ?? '')
  }))
}
