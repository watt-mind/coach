import { isPlausibleHeartRate } from '../stream-plausibility'
import { lapSplitsForAthlete, providerLapSplits } from '../pacing'
import { lapEndTimes } from '../../../shared/lap-times'
import { measuredPower } from '../../../shared/power-gaps'
import { sampleCoverageSeconds } from '../../../shared/sample-clock'

export type LapMetricField = 'avgPower' | 'avgHr' | 'duration' | 'distance'

interface LapStreams {
  lapSplits?: unknown
  time?: unknown
  watts?: unknown
  heartrate?: unknown
  /** Tells where the power meter was off, see `measuredPower` */
  extrasMeta?: unknown
}

const LAP_KEYS: Record<LapMetricField, string[]> = {
  avgPower: ['avgPower', 'avg_power', 'averageWatts', 'average_watts'],
  avgHr: ['avgHr', 'avg_hr', 'averageHr', 'averageHeartRate', 'average_heartrate'],
  duration: ['time', 'duration', 'elapsedTime', 'elapsed_time', 'movingTime'],
  distance: ['distance', 'distanceMeters', 'distance_meters']
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function readLap(split: any, field: LapMetricField): number | null {
  for (const key of LAP_KEYS[field]) {
    const value = toNumber(split?.[key])
    if (value !== null && (field !== 'avgHr' || isPlausibleHeartRate(value))) return value
  }
  return null
}

/**
 * The streams of a workout with its splits in the unit of the athlete who reads the chart. Without
 * a recorded stream the splits of the provider, as on the workout page.
 */
export function withAthleteSplits(
  workout: { type?: string | null; streams?: any; rawJson?: unknown },
  distanceUnits?: string | null
) {
  const { streams } = workout
  if (!streams) {
    return { lapSplits: providerLapSplits(workout.rawJson, distanceUnits, workout.type) }
  }
  return { ...streams, lapSplits: lapSplitsForAthlete(streams, distanceUnits, workout.type) }
}

/**
 * One value per lap for the lap charts, or an empty array when no lap has one.
 *
 * Stored laps only carry distance, time and pace (see `calculateLapSplits`), so average power and
 * heart rate come from the streams, cut at the cumulative lap times.
 */
export function getLapMetricValues(
  streams: LapStreams | null | undefined,
  field: LapMetricField
): Array<number | null> {
  const splits = Array.isArray(streams?.lapSplits) ? streams.lapSplits : []
  const values = splits.map((split) => readLap(split, field))

  if ((field === 'avgPower' || field === 'avgHr') && values.includes(null)) {
    const series = field === 'avgPower' ? measuredPower(streams ?? {}) : streams?.heartrate
    const averages = averagePerLap(splits, streams?.time, series, field === 'avgHr')
    averages.forEach((average, index) => {
      values[index] ??= average
    })
  }

  return values.some((value) => value !== null) ? values : []
}

function averagePerLap(
  splits: unknown[],
  time: unknown,
  series: unknown,
  heartRate: boolean
): Array<number | null> {
  if (!Array.isArray(time) || !Array.isArray(series)) return splits.map(() => null)

  const length = Math.min(time.length, series.length)
  const ends = lapEndTimes(
    splits.map((split) => ({
      time: readLap(split, 'duration') ?? 0,
      endTime: toNumber((split as any)?.endTime) ?? undefined
    }))
  )
  // Sparse stretches of a recording stand for more time per sample than dense ones
  const covered = sampleCoverageSeconds(
    time.slice(0, length).map((second) => toNumber(second) ?? NaN)
  )
  let index = 0

  return splits.map((split, lap) => {
    if (readLap(split, 'duration') === null) return null
    const lapEnd = ends[lap]!

    let sum = 0
    let total = 0
    for (; index < length; index++) {
      const second = toNumber(time[index])
      if (second === null) continue
      // Also after the last lap: what follows it is too short for a lap of its own
      if (second > lapEnd) break

      const value = toNumber(series[index])
      if (value === null || (heartRate && !isPlausibleHeartRate(value))) continue
      sum += value * covered[index]!
      total += covered[index]!
    }

    return total > 0 ? Math.round(sum / total) : null
  })
}
