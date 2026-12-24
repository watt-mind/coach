import type { Recommendation } from '@prisma/client'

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
