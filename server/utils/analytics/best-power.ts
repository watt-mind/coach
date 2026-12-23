/** Longest recording interval over which a power sample is held until the next one. */
const MAX_HELD_GAP_SEC = 10

/** False when the clock stands still or runs behind for more than a few samples. */
function hasUsableClock(time: number[]): boolean {
  let latest = -Infinity
  let behind = 0
  let stalled = 0
  for (const value of time) {
    if (value > latest) {
      latest = value
      stalled = 0
      continue
    }
    if (value < latest) behind++
    if (++stalled > MAX_HELD_GAP_SEC) return false
  }
  return behind <= time.length * 0.01
}

/**
 * Rebuilds a 1 Hz power series. A sample holds until the next one when they are
 * at most MAX_HELD_GAP_SEC apart; longer gaps are 0 W. Without a usable `time`
 * stream each sample is taken as one second.
 */
function resamplePower(
  watts: number[],
  time: number[] | null | undefined,
  maxZeroRun: number
): number[] {
  if (!Array.isArray(time) || time.length !== watts.length || !hasUsableClock(time)) {
    return watts.map((value) => value || 0)
  }

  const series: number[] = []
  let index = 0
  let previousGap = 1

  while (index < watts.length) {
    const start = Math.round(time[index]!)
    let next = index + 1
    // Skip samples whose timestamp does not move forward.
    while (next < watts.length && !(Math.round(time[next]!) > start)) next++

    // The last sample lasts as long as the interval before it.
    const gap = next < watts.length ? Math.round(time[next]!) - start : previousGap
    const held = gap <= MAX_HELD_GAP_SEC ? gap : 1
    for (let second = 0; second < held; second++) series.push(watts[index] || 0)
    // A pause longer than the longest window adds nothing, so cap the padding.
    for (let second = 0; second < Math.min(gap - held, maxZeroRun); second++) series.push(0)

    previousGap = held
    index = next
  }

  return series
}

function bestAverage(series: number[], durationSec: number): number {
  if (series.length < durationSec) return 0

  let maxAvg = 0
  let rolling = 0

  for (let i = 0; i < series.length; i++) {
    rolling += series[i]!

    if (i >= durationSec) {
      rolling -= series[i - durationSec]!
    }

    if (i >= durationSec - 1) {
      const avg = rolling / durationSec
      if (avg > maxAvg) maxAvg = avg
    }
  }

  return Math.round(maxAvg)
}

/** Best average power for each duration in seconds; 0 when the activity is too short. */
export function calculateBestPowers(
  watts: number[] | null | undefined,
  time: number[] | null | undefined,
  durations: number[]
): number[] {
  if (!Array.isArray(watts) || watts.length === 0) return durations.map(() => 0)

  const series = resamplePower(watts, time, Math.max(0, ...durations))
  return durations.map((duration) => bestAverage(series, duration))
}
