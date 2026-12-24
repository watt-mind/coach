/**
 * Fastest threshold pace, in m/s, that can be real. A faster stored value is a unit or parsing
 * mistake: threshold paces typed into an older mobile app could be saved many times too fast.
 */
const MAX_SWIM_MPS = 3
const MAX_RUN_MPS = 7

interface PaceProfile {
  isDefault?: boolean | null
  types?: string[] | null
  thresholdPace?: number | null
}

export function isImplausibleThresholdPace(profile: PaceProfile) {
  const pace = profile.thresholdPace
  if (!pace) return false

  const types = profile.types ?? []
  if (types.some((type) => /swim/i.test(type))) return pace > MAX_SWIM_MPS
  if (profile.isDefault || types.some((type) => /run/i.test(type))) return pace > MAX_RUN_MPS
  return false
}
