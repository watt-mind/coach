import { findBestWindows } from '../interval-detection'
import { replaceImplausiblePower } from '../stream-plausibility'

/** Best average power for each duration in seconds; 0 when the activity is too short. */
export function calculateBestPowers(
  watts: number[] | null | undefined,
  time: number[] | null | undefined,
  durations: number[]
): number[] {
  if (!Array.isArray(watts) || watts.length === 0) return durations.map(() => 0)

  return findBestWindows(time, replaceImplausiblePower(watts), durations, { pauses: 'zero' }).map(
    (best) => Math.round(best?.average ?? 0)
  )
}
