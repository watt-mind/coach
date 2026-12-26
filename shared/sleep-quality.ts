/**
 * One column holds two measures: the 1-10 rating of the athlete, and the sleep efficiency of Fitbit in
 * percent. A night with an efficiency of 10% or less is not recorded as sleep, so the value tells.
 */
export function isSleepEfficiency(value: number) {
  return value > 10
}

export function formatSleepQuality(value: number) {
  return isSleepEfficiency(value) ? `${value}%` : `${value}/10`
}

/** Ratings are out of ten. Older Fitbit imports stored efficiency percentages. */
export function sleepQualityPercent(quality: number | null | undefined): number | null {
  if (quality == null) return null
  return isSleepEfficiency(quality) ? quality : quality * 10
}
