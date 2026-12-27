/** Fewer readings than this say nothing about what is usual. */
export const minimumBaselineReadings = (days: number) => Math.min(7, Math.ceil(days * 0.7))

/** The first of the `days` calendar days that end with `day`, that day included. */
export function baselineStart(day: number, days: number): number {
  return day - (days - 1) * 86_400_000
}

/**
 * The records that say what is usual: those of the last `days` calendar days, however many of them
 * have a reading.
 */
export function inBaselineWindow<T extends { date: string | Date }>(
  records: T[],
  today: Date,
  days: number
): T[] {
  const from = baselineStart(today.getTime(), days)
  return records.filter(({ date }) => new Date(date).getTime() >= from)
}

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
