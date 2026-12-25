export type TrendType = 'higher-is-better' | 'lower-is-better' | 'neutral'

export interface TrendResult {
  direction: 'up' | 'down' | 'flat'
  delta: number
  percent: number
  icon: string
  color: string
  /** Which `trend_*` text of the common texts names it. */
  label: 'better' | 'worse' | 'stable' | 'higher' | 'lower'
}

export function useTrend() {
  const calculateTrend = (
    current: number,
    previous: number | number[],
    type: TrendType = 'higher-is-better',
    thresholdPercent: number = 1 // 1% change required to be considered a trend
  ): TrendResult => {
    // Calculate previous value (single value or average of array)
    let prevValue: number
    if (Array.isArray(previous)) {
      if (previous.length === 0)
        prevValue = current // No history, assume flat
      else prevValue = previous.reduce((a, b) => a + b, 0) / previous.length
    } else {
      prevValue = previous
    }

    const delta = current - prevValue
    // Divide by the size of the old value, so a rise from a negative value stays a rise.
    const percent = (delta / (Math.abs(prevValue) || 1)) * 100
    const absPercent = Math.abs(percent)

    // Determine direction
    let direction: 'up' | 'down' | 'flat' = 'flat'
    if (absPercent >= thresholdPercent) {
      direction = delta > 0 ? 'up' : 'down'
    }

    // Determine styling based on type
    let icon = 'i-ph-minus-bold'
    let color = 'text-muted'
    let label: TrendResult['label'] = 'stable'

    if (direction === 'up') {
      icon = 'i-ph-trend-up-bold'
      if (type === 'higher-is-better') {
        color = 'text-success'
        label = 'better'
      } else if (type === 'lower-is-better') {
        color = 'text-error'
        label = 'higher'
      } else {
        color = 'text-info'
        label = 'higher'
      }
    } else if (direction === 'down') {
      icon = 'i-ph-trend-down-bold'
      if (type === 'higher-is-better') {
        color = 'text-error'
        label = 'worse'
      } else if (type === 'lower-is-better') {
        color = 'text-success'
        label = 'better'
      } else {
        color = 'text-info'
        label = 'lower'
      }
    }

    return {
      direction,
      delta,
      percent,
      icon,
      color,
      label
    }
  }

  return {
    calculateTrend
  }
}
