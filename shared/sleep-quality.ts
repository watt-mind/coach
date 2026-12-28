/**
 * The column is out of 10: the athlete's rating, or the sleep efficiency of Fitbit. Older Fitbit imports
 * stored percent. A night with an efficiency of 10% or less is not recorded as sleep, so the value tells.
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

/** A 0 means no recorded night, unless the athlete entered it. */
export const toSleepHours = (
  sleepHours: number | null | undefined,
  sleepSecs: number | null | undefined,
  source?: string | null
) => {
  if (sleepHours != null && sleepHours > 0) return sleepHours
  if (sleepSecs != null && sleepSecs > 0) return Math.round((sleepSecs / 3600) * 10) / 10
  return source === 'manual' && (sleepHours ?? sleepSecs) === 0 ? 0 : null
}
