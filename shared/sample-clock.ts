/** A gap this short is never a recording pause, whatever the sample rate. */
export const MIN_PAUSE_GAP_SEC = 30
const PAUSE_GAP_MULTIPLE = 4

/** The stream's normal sample spacing: the median step forward, 0 when there is none. */
export function sampleCadenceSeconds(times: number[]): number {
  const gaps: number[] = []
  for (let i = 1; i < times.length; i++) {
    const current = times[i]
    const previous = times[i - 1]
    if (!Number.isFinite(current) || !Number.isFinite(previous)) continue
    const delta = (current as number) - (previous as number)
    if (delta > 0) gaps.push(delta)
  }

  if (gaps.length === 0) return 0

  gaps.sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)] ?? 0
}

/**
 * Seconds after which a gap between two consecutive samples is a recording
 * pause rather than a slow sample rate.
 *
 * Derived from the stream itself so that files recorded at 1Hz, with Garmin
 * "smart recording", or at a fixed coarse interval are all judged against their
 * own normal spacing instead of a single hardcoded number.
 */
export function estimatePauseGapSeconds(times: number[]): number {
  return Math.max(MIN_PAUSE_GAP_SEC, sampleCadenceSeconds(times) * PAUSE_GAP_MULTIPLE)
}
