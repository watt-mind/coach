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
