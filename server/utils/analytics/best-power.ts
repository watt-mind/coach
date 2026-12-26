import { findBestWindows } from '../interval-detection'
import { replaceImplausiblePower } from '../stream-plausibility'

/** Best average power for each duration in seconds; 0 when the activity is too short. */
export function calculateBestPowers(
  watts: number[] | null | undefined,
  time: number[] | null | undefined,
  durations: number[]
): number[] {
  if (!Array.isArray(watts) || watts.length === 0) return durations.map(() => 0)

  const plausible = replaceImplausiblePower(watts)
  const regular = regularBestPowers(plausible, time, durations)
  if (regular) return regular

  return findBestWindows(time, plausible, durations, { pauses: 'zero' }).map((best) =>
    Math.round(best?.average ?? 0)
  )
}

export function regularBestPowers(
  watts: number[],
  time: number[] | null | undefined,
  durations: number[]
) {
  if (
    !Array.isArray(time) ||
    time.length !== watts.length ||
    !durations.every((d) => Number.isSafeInteger(d) && d > 0)
  )
    return null
  const sums = new Float64Array(watts.length + 1)
  for (let i = 0; i < watts.length; i++) {
    const w = watts[i]!
    if (
      !Number.isSafeInteger(time[i]) ||
      time[i] !== time[0]! + i ||
      !Number.isSafeInteger(w) ||
      w < 0
    )
      return null
    sums[i + 1] = sums[i]! + w
    if (!Number.isSafeInteger(sums[i + 1])) return null
  }
  return durations.map((d) => {
    let best = 0
    for (let end = d; end < sums.length; end++) best = Math.max(best, sums[end]! - sums[end - d]!)
    return Math.round(best / d)
  })
}
