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

  if (gaps.every((gap) => gap === gaps[0])) return gaps[0]!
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
  return pauseGapForCadence(sampleCadenceSeconds(times))
}

function pauseGapForCadence(step: number) {
  return Math.max(MIN_PAUSE_GAP_SEC, step * PAUSE_GAP_MULTIPLE)
}

/** False when the clock stands still or runs behind for more than a few samples. */
export function hasUsableClock(times: number[]): boolean {
  let latest = -Infinity
  let behind = 0
  let stalled = 0
  for (const value of times) {
    if (value > latest) {
      latest = value
      stalled = 0
      continue
    }
    if (value < latest) behind++
    if (++stalled > 10) return false
  }
  return behind <= times.length * 0.01
}

/**
 * The seconds each sample stands for, by the same rules as `findBestWindows`: the time since the
 * previous sample, one normal step for the first and for the one that ends a pause. `pauses` holds
 * the rest of the pause that ends at a sample, 0 for the others.
 */
export function sampleClock(times: number[]): { seconds: number[]; pauses: number[] } {
  const pauses = times.map(() => 0)
  const step = sampleCadenceSeconds(times)
  if (!hasUsableClock(times) || (step === 0 && times.length > 1)) {
    return { seconds: times.map(() => 1), pauses }
  }

  const first = step || 1
  const pauseAfter = pauseGapForCadence(step)
  let previous: number | null = null

  const seconds = times.map((time, i) => {
    if (!Number.isFinite(time) || (previous !== null && time <= previous)) return 0
    const gap: number = previous === null ? first : time - previous
    previous = time
    if (gap <= pauseAfter) return gap
    pauses[i] = gap - first
    return first
  })
  return { seconds, pauses }
}

/** The seconds each sample stands for, see `sampleClock`. */
export function sampleCoverageSeconds(times: number[]): number[] {
  return sampleClock(times).seconds
}

/** The average of samples that each stand for a number of seconds, or null without any. */
export function averageByTime(values: number[], seconds: number[]): number | null {
  let sum = 0
  let total = 0
  for (let i = 0; i < values.length; i++) {
    const weight = seconds[i] ?? 0
    if (!Number.isFinite(values[i]) || weight <= 0) continue
    sum += values[i]! * weight
    total += weight
  }
  return total > 0 ? sum / total : null
}
