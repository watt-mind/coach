import { useTranslate } from '@tolgee/vue'

/** What a recommendation is about, such as "Workout / Recovery". The metric is written by the AI. */
export function useRecommendationTopic() {
  const { t } = useTranslate('recommendations')

  const recommendationTopic = (recommendation: {
    sourceType?: string | null
    metric?: string | null
  }) => {
    const { sourceType, metric } = recommendation
    const source =
      sourceType === 'nutrition' || sourceType === 'workout'
        ? t.value(`source_${sourceType}`)
        : enumLabel(sourceType)
    const isSame = metric?.toLowerCase() === sourceType?.toLowerCase()
    return [source, isSame ? '' : metricLabel(metric)].filter(Boolean).join(' / ')
  }

  return { recommendationTopic }
}
