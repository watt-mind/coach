import { averageByTime, resolveProviderIntervalTypes, type Interval } from './interval-detection'
import {
  buildDetectedIntervalCandidate,
  getActualIntervalsSourceForAnalysis,
  getRawIntervals,
  getStructuredSteps,
  intervalMovingSeconds,
  speedShowsEffort
} from './workout-analysis-facts'

type IntervalRefs = NonNullable<Parameters<typeof buildDetectedIntervalCandidate>[2]>

/**
 * The athlete's reference values for finding intervals: the workout's own FTP, then the settings of
 * the sport, then the profile. The highest heart rate of the workout itself is no reference, it would
 * drift from session to session.
 */
export function resolveIntervalRefs(workout: any, sportSettings: any, user: any): IntervalRefs {
  return {
    ftp: Number(workout?.ftp || sportSettings?.ftp || user?.ftp || 0),
    lthr: Number(sportSettings?.lthr ?? user?.lthr ?? 0),
    maxHr: Number(sportSettings?.maxHr ?? user?.maxHr ?? 0),
    // In m/s
    thresholdPace: Number(sportSettings?.thresholdPace || 0),
    hrZones: sportSettings?.hrZones || [],
    powerZones: sportSettings?.powerZones || [],
    paceZones: sportSettings?.paceZones || []
  }
}

/** The laps of the provider, with the indices of the recording. */
function mapSyncedIntervals(workout: any): Interval[] {
  const laps = getRawIntervals(workout)
  if (laps.length === 0) return []

  const time: number[] = Array.isArray(workout?.streams?.time) ? workout.streams.time : []
  // Providers (Intervals.icu especially) label almost every lap WORK, so the
  // recovery jogs of an interval session would otherwise render as reps.
  const types = resolveProviderIntervalTypes(
    laps.map((lap) => ({
      type: lap.type,
      intensity: Number(lap.intensity),
      avgPower: Number(lap.average_watts),
      avgSpeed: Number(lap.average_speed)
    })),
    { speedShowsEffort: speedShowsEffort(workout?.type) }
  )
  return laps.map((lap, index) => {
    const start_time = lap.start_time ?? time[lap.start_index]
    const end_time = lap.end_time ?? time[lap.end_index]
    const duration = lap.duration || lap.elapsed_time || end_time - start_time
    const moving = intervalMovingSeconds(lap)
    return {
      start_index: lap.start_index ?? time.findIndex((at) => at >= start_time),
      end_index: lap.end_index ?? time.findLastIndex((at) => at <= end_time),
      start_time,
      end_time,
      duration,
      ...(moving > 0 && moving !== duration ? { moving_duration: moving } : {}),
      type: (types[index] ?? lap.type) as Interval['type'],
      avg_power: lap.average_watts,
      max_power: lap.max_watts,
      avg_heartrate: lap.average_heartrate,
      max_heartrate: lap.max_heartrate,
      avg_pace: lap.average_speed,
      avg_cadence: lap.average_cadence,
      distance: lap.distance,
      label: lap.label
    }
  })
}

export interface WorkoutIntervals {
  intervals: Interval[]
  /** What the intervals come from: the provider, or the stream they were found in. */
  metric: string
  source: 'raw' | 'detected'
  synced: Interval[]
  detected: Interval[]
  detectedMetric: string
  /** The outcome when both the provider and the detection had intervals, otherwise null. */
  arbitrated: 'raw' | 'detected' | 'none' | null
}

/**
 * The intervals of an activity, the same for every view of it. The laps of the provider count, unless
 * a plan is linked that the intervals found in the recording match better. The analysis decides with
 * the same function (CW-430). Detection is skipped when it cannot change the answer.
 */
export function resolveWorkoutIntervals(
  workout: any,
  refs: IntervalRefs,
  { alwaysDetect = false }: { alwaysDetect?: boolean } = {}
): WorkoutIntervals {
  const { plannedWorkout } = workout
  const hasPlan = getStructuredSteps(plannedWorkout?.structuredWorkout).length > 0
  const synced = mapSyncedIntervals(workout)
  const candidate =
    synced.length === 0 || hasPlan || alwaysDetect
      ? buildDetectedIntervalCandidate(workout, plannedWorkout, refs)
      : { intervals: [], metric: null }
  const detected = candidate.intervals

  const arbitrated =
    synced.length > 0 && detected.length > 0
      ? hasPlan
        ? getActualIntervalsSourceForAnalysis(workout, plannedWorkout, refs, detected)
        : 'raw'
      : null
  const source =
    synced.length === 0 || arbitrated === 'detected' ? ('detected' as const) : ('raw' as const)
  const detectedMetric = candidate.metric ?? ''

  return {
    intervals: source === 'detected' ? detected : synced,
    metric: source === 'detected' ? detectedMetric : 'intervals.icu',
    source,
    synced,
    detected,
    detectedMetric,
    arbitrated
  }
}

/** Adds the averages that an interval does not have yet, each reading weighted by its time. */
export function withStreamAverages(
  intervals: Interval[],
  streams: {
    watts?: number[] | null
    heartrate?: number[] | null
    velocity?: number[] | null
    cadence?: number[] | null
  },
  seconds: number[]
): Interval[] {
  return intervals.map((interval) => {
    const from = interval.start_index
    const to = interval.end_index + 1
    const weights = seconds.slice(from, to)
    const stats = { ...interval }
    const average = (values: number[]) => averageByTime(values, weights) ?? undefined
    const highest = (values: number[]) => values.reduce((max, value) => Math.max(max, value))

    const watts = streams.watts?.slice(from, to)
    if (!stats.avg_power && watts?.length) {
      stats.avg_power = average(watts)
      stats.max_power = highest(watts)
    }
    if (!stats.avg_heartrate) {
      // 0 means the sensor sent no reading
      const hr = streams.heartrate?.slice(from, to).map((value) => (value > 0 ? value : NaN)) ?? []
      const readings = hr.filter(Number.isFinite)
      if (readings.length) {
        stats.avg_heartrate = average(hr)
        stats.max_heartrate ??= highest(readings)
      }
    }
    const velocity = streams.velocity?.slice(from, to)
    if (!stats.avg_pace && velocity?.length) stats.avg_pace = average(velocity)
    const cadence = streams.cadence?.slice(from, to)
    if (!stats.avg_cadence && cadence?.length) stats.avg_cadence = average(cadence)
    return stats
  })
}
