import { useTranslate } from '@tolgee/vue'

export const useScoreColor = () => {
  const { t } = useTranslate('workout')

  const getScoreColor = (score: number | null): 'error' | 'warning' | 'success' | 'neutral' => {
    if (!score) return 'neutral'
    if (score >= 8) return 'success'
    if (score >= 6) return 'warning'
    return 'error'
  }

  const getTrendColor = (trend: string): 'success' | 'info' | 'warning' | 'neutral' => {
    const colors: Record<string, 'success' | 'info' | 'warning' | 'neutral'> = {
      improving: 'success',
      stable: 'info',
      declining: 'warning',
      variable: 'neutral'
    }
    return colors[trend] || 'neutral'
  }

  const getTrendLabel = (trend: string): string => {
    const labels: Record<string, string> = {
      improving: 'trend_improving',
      stable: 'trend_stable',
      declining: 'trend_declining',
      variable: 'trend_variable'
    }
    const key = labels[trend]
    return key ? t.value(key) : trend
  }

  return {
    getScoreColor,
    getTrendColor,
    getTrendLabel
  }
}
