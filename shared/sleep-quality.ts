/** Ratings are out of ten. Older Fitbit imports stored efficiency percentages. */
export function sleepQualityPercent(quality: number | null | undefined): number | null {
  if (quality == null) return null
  return quality <= 10 ? quality * 10 : quality
}
