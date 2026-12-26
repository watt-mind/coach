import { averageByTime } from './interval-detection'
import { sampleSeconds } from './power-metrics'

/**
 * The average of a recorded channel, each reading weighted by the time until the next sample: smart
 * recording leaves several seconds between some samples and one between others. A pause does not
 * count (see `sampleSeconds`). Without a matching `time` every sample counts the same. Null without
 * readings.
 *
 * For power use `summarizePowerFromWatts`, which weights by time as well.
 */
export function averageOverTime(
  values: readonly unknown[],
  time?: readonly number[] | null,
  isReading: (value: number) => boolean = () => true
): number | null {
  const readings = values.map((value) =>
    typeof value === 'number' && Number.isFinite(value) && isReading(value) ? value : NaN
  )
  const seconds = time?.length === values.length ? sampleSeconds([...time]) : readings.map(() => 1)
  return averageByTime(readings, seconds)
}
