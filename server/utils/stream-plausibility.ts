/** Track sprinters peak at about 2,500 W for a moment; more is a sensor error. */
export const MAX_PLAUSIBLE_WATTS = 3000

/**
 * What stored speeds and distances have on top of a whole number, see `sanitizeFloatStreamArray`.
 * A recorded speed of 0 reads back as this value.
 */
export const WHOLE_NUMBER_OFFSET = 1e-9

/** The same band as in the heart rate checks of workout-analysis-facts. */
const MIN_PLAUSIBLE_BPM = 30
const MAX_PLAUSIBLE_BPM = 230

/** For a longer stretch of errors, in samples, nothing tells what the athlete did. */
const MAX_REPLACED_SAMPLES = 30

/**
 * Replaces samples above `max` by the lower of the readings around them, so that every sample keeps
 * its time and no effort is made up. Returns the same array when there is nothing to replace.
 */
function replaceAbove<T>(values: T[], max: number): T[] {
  const isImplausible = (value: T | undefined) => Number(value) > max
  if (!values.some(isImplausible)) return values

  const cleaned: unknown[] = [...values]
  for (let start = 0; start < values.length; start++) {
    if (!isImplausible(values[start])) continue
    let end = start
    while (end < values.length && isImplausible(values[end])) end++
    const around = [values[start - 1], values[end]].filter((value) => value !== undefined)
    const replacement =
      around.length === 0 || end - start > MAX_REPLACED_SAMPLES
        ? 0
        : Math.min(...around.map((value) => Number(value) || 0))
    cleaned.fill(replacement, start, end)
    start = end
  }
  return cleaned as T[]
}

/** Power without values that nobody can reach. Real zeros stay. */
export const replaceImplausiblePower = <T>(watts: T[]): T[] =>
  replaceAbove(watts, MAX_PLAUSIBLE_WATTS)

/** Power as every best effort is measured on: a negative reading is no work, so it counts as 0. */
export const powerForBestEfforts = (watts: number[]): number[] =>
  replaceImplausiblePower(watts.some((w) => w < 0) ? watts.map((w) => (w < 0 ? 0 : w)) : watts)

/** Heart rate without static of the strap. A zero is a gap, as everywhere. */
export const replaceImplausibleHeartRate = <T>(bpm: T[]): T[] =>
  replaceAbove(bpm, MAX_PLAUSIBLE_BPM)

/** Whether a sample is a heart rate, and not a gap (0) or static of the strap. */
export function isPlausibleHeartRate(value: number): boolean {
  return value >= MIN_PLAUSIBLE_BPM && value <= MAX_PLAUSIBLE_BPM
}
