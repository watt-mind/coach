/** Fewer readings than this say nothing about what is usual. */
export const MIN_BASELINE_READINGS = 7

export interface UsualRange {
  mean: number
  low: number
  high: number
}

/** The usual value and range of the readings in a window. */
export function usualRange(values: number[], deviations = 1): UsualRange {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const spread =
    Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length) *
    deviations
  return { mean, low: Math.max(0, mean - spread), high: mean + spread }
}

export type RecoveryStatus = 'Optimal' | 'Balanced' | 'Strained'

export function recoveryStatus(value: number, range: UsualRange): RecoveryStatus {
  if (value > range.high) return 'Optimal'
  return value < range.low ? 'Strained' : 'Balanced'
}
