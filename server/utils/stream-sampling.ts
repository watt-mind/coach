/**
 * The average of a channel over groups of samples, each weighted by the seconds it stands for, for a
 * chart with fewer points. Taking every nth sample instead can hit the same phase of short intervals
 * each time and hide the others. A group reaches from its entry in `starts` to the next one.
 */
export function averageSamples(
  values: readonly (number | null)[],
  starts: readonly number[],
  seconds: readonly number[],
  { decimals = 0, isReading }: { decimals?: number; isReading?: (value: number) => boolean } = {}
): (number | null)[] {
  const factor = 10 ** decimals
  return starts.map((start, position) => {
    const end = Math.min(starts[position + 1] ?? values.length, values.length)
    let sum = 0
    let total = 0
    for (let i = start; i < end; i++) {
      const value = values[i]
      const weight = seconds[i] ?? 0
      if (typeof value !== 'number' || !Number.isFinite(value) || weight <= 0) continue
      if (isReading && !isReading(value)) continue
      sum += value * weight
      total += weight
    }
    return total > 0 ? Math.round((sum / total) * factor) / factor : (values[start] ?? null)
  })
}
