/**
 * The smallest and largest value, or null without any. For recordings: `Math.max(...values)` throws
 * from about 100,000 samples on.
 */
export function valueRange(values: readonly number[]): { min: number; max: number } | null {
  if (values.length === 0) return null
  let min = Infinity
  let max = -Infinity
  for (const value of values) {
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  return { min, max }
}
