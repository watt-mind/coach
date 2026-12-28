const metrics = [
  'time',
  'watts',
  'heartrate',
  'velocity',
  'altitude',
  'cadence',
  'grade',
  'distance',
  'moving',
  'torque',
  'temp',
  'respiration',
  'hrv',
  'leftRightBalance',
  'targetPower',
  'target_power'
]
export function sampleTimeline(recording: Record<string, unknown> | null) {
  const time = recording?.time
  if (!recording || !Array.isArray(time) || time.length <= 2000) return recording
  const step = (time.length - 1) / 1999
  const indices = Array.from({ length: 2000 }, (_, i) => Math.round(i * step))
  const sampled: Record<string, unknown> = {}
  for (const key of metrics) {
    const values = recording[key]
    if (Array.isArray(values) && values.length) sampled[key] = indices.map((i) => values[i] ?? null)
  }
  return sampled
}

const CHART_BUCKETS = 500

/**
 * The samples to draw of long series on one clock: in every stretch the lowest and the highest
 * value of each series, so that a short effort stays visible. All of them when there are few.
 */
export function extremaIndices(length: number, series: (number | null)[][]): number[] {
  if (length <= CHART_BUCKETS * 4) return Array.from({ length }, (_, i) => i)
  const kept = new Set([0, length - 1])
  for (let bucket = 0; bucket < CHART_BUCKETS; bucket++) {
    const from = Math.floor((bucket * length) / CHART_BUCKETS)
    const to = Math.floor(((bucket + 1) * length) / CHART_BUCKETS)
    kept.add(from)
    for (const values of series) {
      let low = -1
      let high = -1
      for (let i = from; i < to; i++) {
        const value = values[i]
        if (typeof value !== 'number') continue
        if (low < 0 || value < values[low]!) low = i
        if (high < 0 || value > values[high]!) high = i
      }
      if (low >= 0) kept.add(low).add(high)
    }
  }
  return [...kept].sort((a, b) => a - b)
}
