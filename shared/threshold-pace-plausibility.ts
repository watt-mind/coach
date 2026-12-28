/**
 * Fastest threshold pace, in m/s, that can be real. A faster stored value is a unit or parsing
 * mistake: threshold paces typed into an older mobile app could be saved many times too fast.
 */
const MAX_SWIM_MPS = 3
const MAX_RUN_MPS = 7
/** Other sports, such as rowing or cycling, can be much faster than a runner. */
const MAX_OTHER_MPS = 15
/** Slower than 55 minutes per kilometre is not a threshold pace. */
export const MIN_THRESHOLD_PACE_MPS = 0.3

interface PaceProfile {
  isDefault?: boolean | null
  types?: string[] | null
  thresholdPace?: number | null
}

export function maxThresholdPaceMps(profile: PaceProfile) {
  const types = profile.types ?? []
  // A profile that also covers another sport may hold that sport's pace.
  if (types.length && types.every((type) => /swim/i.test(type))) return MAX_SWIM_MPS
  if (profile.isDefault || types.some((type) => /run/i.test(type))) return MAX_RUN_MPS
  return MAX_OTHER_MPS
}

/** For an entered pace, which is checked in every sport and also for being too slow. */
export function isImpossibleThresholdPace(profile: PaceProfile) {
  const pace = profile.thresholdPace
  return !!pace && !(pace >= MIN_THRESHOLD_PACE_MPS && pace <= maxThresholdPaceMps(profile))
}

export function isImplausibleThresholdPace(profile: PaceProfile) {
  const pace = profile.thresholdPace
  if (!pace) return false

  // Only swim and run bounds are tight enough to call a stored value wrong.
  const max = maxThresholdPaceMps(profile)
  return max !== MAX_OTHER_MPS && pace > max
}
