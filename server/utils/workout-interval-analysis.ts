import { toStreamReadings } from '../../shared/stream-readings'
import {
  findPeakEfforts,
  calculateHeartRateRecovery,
  calculateAerobicDecoupling,
  decouplingWarmupMinutes,
  calculateCoastingStats,
  detectSurgesAndFades,
  hasReadings,
  calculateRecoveryRateTrend,
  sampleCoverageSeconds,
  smoothData
} from './interval-detection'
import {
  calculateWPrimeBalance,
  calculateEfficiencyFactorDecay,
  calculateQuadrantAnalysis,
  calculateFatigueSensitivity,
  calculateStabilityMetrics,
  DEFAULT_W_PRIME,
  MOVING_SPEED
} from './performance-metrics'
import {
  POWER_SMOOTHING_SAMPLES,
  getPlannedPowerSteps,
  resolveIntervalRefs
} from './workout-analysis-facts'
import { resolveWorkoutIntervals, withStreamAverages } from './workout-intervals'
import { averageSamples } from './stream-sampling'
import { measuredPower } from '../../shared/power-gaps'

type Thresholds = { ftp?: number | null; lthr?: number | null; maxHr?: number | null }

/** The stored aerobic decoupling in percent, or else the one of the recording. */
export function resolveDecoupling(
  stored: number | null | undefined,
  streams: { time?: number[] | null; watts?: number[] | null; heartrate?: number[] | null },
  sportSettings: { warmupTime?: number | null } | null | undefined
): number | null {
  if (stored != null) return stored
  const { time, watts, heartrate } = streams
  if (!time?.length || !hasReadings(watts) || !heartrate?.length) return null
  const drift = calculateAerobicDecoupling(time, watts!, heartrate, {
    skipSeconds: decouplingWarmupMinutes(sportSettings) * 60
  })
  return drift === null ? null : drift * 100
}

/**
 * The intervals of a workout with everything the page draws from them. The athlete's own page and
 * the shared one both use it, so that a link shows the same intervals as its owner sees.
 * `workout` needs its streams, its `rawJson` and its planned workout; `athlete` is its owner.
 * What is measured against the threshold needs the one of the sport, `shownFtp`. Intervals are found
 * with the same value as in the analysis, whatever the sport is. `isShared` keeps the values of the
 * owner's profile out of the result.
 */
export function analyzeWorkoutIntervals(
  workout: any,
  sportSettings: any,
  athlete: Thresholds,
  {
    shownFtp,
    isDebug = false,
    isShared = false
  }: { shownFtp: number | null; isDebug?: boolean; isShared?: boolean }
) {
  // Check if workout has stream data
  if (!workout.streams) {
    return {
      hasData: false,
      message: 'No timeline data available for this workout',
      intervals: [],
      peaks: { power: [], heartrate: [], pace: [] },
      recovery: null,
      detectionMetric: null
    }
  }

  const streams = workout.streams

  // Parse streams safely
  const getStreamData = (stream: any): number[] | null => {
    if (!stream) return null
    if (Array.isArray(stream)) return stream
    if (stream.data && Array.isArray(stream.data)) return stream.data
    return null
  }

  const time = getStreamData(streams.time)

  if (!time || time.length === 0) {
    return {
      hasData: false,
      message: 'No time stream available',
      intervals: [],
      peaks: { power: [], heartrate: [], pace: [] },
      recovery: null,
      detectionMetric: null
    }
  }

  const wattsStream = getStreamData(streams.watts)
  const hrStream = getStreamData(streams.heartrate)
  const cadenceStream = getStreamData(streams.cadence)
  const velocityStream = getStreamData(streams.velocity)

  // Null where the power meter was off
  const measuredWatts = measuredPower({
    watts: wattsStream,
    time,
    extrasMeta: streams.extrasMeta
  })
  const hasWatts = hasReadings(wattsStream)
  const hasHr = !!(hrStream && hrStream.length > 0)
  const hasCadence = !!(cadenceStream && cadenceStream.length > 0)

  // The analysis finds its intervals with the same values, so that both see the same ones (CW-384).
  const intervalRefs = resolveIntervalRefs(workout, sportSettings, athlete)
  const calculationFtp = intervalRefs.ftp || null
  const calculationThresholdPace = intervalRefs.thresholdPace || null

  // 1. INTERVALS
  const resolved = resolveWorkoutIntervals(workout, intervalRefs, { alwaysDetect: isDebug })
  const finalIntervals = resolved.intervals
  const plannedSteps = isDebug ? getPlannedPowerSteps(workout.plannedWorkout, intervalRefs) : []

  // 2. PEAKS & RECOVERY
  const peakPower = hasWatts ? findPeakEfforts(time, wattsStream!, 'power') : []
  const peakHr = hasHr ? findPeakEfforts(time, hrStream!, 'heartrate') : []
  const peakPace = velocityStream ? findPeakEfforts(time, velocityStream!, 'pace') : []
  const hrRecovery = hasHr ? calculateHeartRateRecovery(time, hrStream!) : null

  // 3. ADVANCED METRICS
  const decoupling = resolveDecoupling(
    workout.decoupling,
    { time, watts: wattsStream, heartrate: hrStream },
    sportSettings
  )
  const coasting = hasWatts
    ? calculateCoastingStats(time, measuredWatts, cadenceStream || [], velocityStream || [])
    : null
  const surges = hasWatts && shownFtp ? detectSurgesAndFades(time, measuredWatts, shownFtp) : []

  let wPrime = null
  if (hasWatts && shownFtp) {
    try {
      // The capacity from the profile stays private. The depletion is the same with any capacity
      const capacity = isShared ? null : workout.wPrime || sportSettings?.wPrime
      wPrime = calculateWPrimeBalance(measuredWatts, time, shownFtp, capacity || DEFAULT_W_PRIME)
    } catch {
      // Calculation optional
    }
  }

  let efDecay = null
  if (hasWatts && hasHr) {
    try {
      efDecay = calculateEfficiencyFactorDecay(wattsStream!, hrStream!, time)
    } catch {
      // Calculation optional
    }
  }

  let quadrants = null
  if (hasWatts && hasCadence && shownFtp) {
    try {
      quadrants = calculateQuadrantAnalysis(
        measuredWatts,
        cadenceStream!,
        shownFtp,
        undefined,
        time
      )
    } catch {
      // Calculation optional
    }
  }

  const fatigueSensitivity =
    hasWatts && hasHr ? calculateFatigueSensitivity(wattsStream!, hrStream!, time) : null
  const powerStability = hasWatts ? calculateStabilityMetrics(wattsStream!, finalIntervals) : null
  const paceStability =
    velocityStream && velocityStream.length > 0
      ? calculateStabilityMetrics(velocityStream!, finalIntervals, { activeAbove: MOVING_SPEED })
      : null
  const recoveryTrend = hasHr ? calculateRecoveryRateTrend(time, hrStream!, finalIntervals) : []

  // 4. ENRICHMENT
  const seconds = sampleCoverageSeconds(time)
  const enrich = (intervals: typeof finalIntervals) =>
    withStreamAverages(
      intervals,
      {
        watts: hasWatts ? wattsStream : null,
        heartrate: hrStream,
        velocity: velocityStream,
        cadence: cadenceStream
      },
      seconds
    )

  const enrichedIntervals = enrich(finalIntervals)

  // 5. CHART DATA
  const sampleRate = Math.max(1, Math.floor(time.length / 500))
  const sample = <T>(data: T[]) => data.filter((_, i) => i % sampleRate === 0)
  // Each point stands for the samples around it. Averaging the ones after it would move the line
  const sampleStarts = sample([...time.keys()]).map((i) => Math.max(0, i - ((sampleRate - 1) >> 1)))
  const average = (data: number[], options?: Parameters<typeof averageSamples>[3]) =>
    sampleRate === 1 ? data : averageSamples(data, sampleStarts, seconds, options)
  const hasPulse = (hr: number) => hr > 0

  const chartData: {
    time: number[]
    power: (number | null)[]
    smoothedPower: number[]
    heartrate: (number | null)[]
    pace: (number | null)[]
    wPrime: (number | null)[]
    ef: number[]
    plannedPower?: (number | null)[]
  } = {
    time: sample(time),
    power: hasWatts ? average(wattsStream!) : [],
    // The same line the interval detection works on
    smoothedPower: hasWatts ? sample(smoothData(wattsStream!, POWER_SMOOTHING_SAMPLES)) : [],
    // Without a reading a channel stays empty, so that the page draws another one
    heartrate: hasReadings(hrStream)
      ? toStreamReadings(average(hrStream!, { isReading: hasPulse }), 'heartrate')
      : [],
    pace: hasReadings(velocityStream) ? average(velocityStream!, { decimals: 3 }) : [],
    wPrime: wPrime ? sample(wPrime.wPrimeBalance) : [],
    ef: efDecay ? sample(efDecay.efStream) : []
  }

  // 6. DEBUG AUDIT OBJECT
  let audit = null
  if (isDebug) {
    let plannedTime = 0
    const plannedIntervals = plannedSteps.map((step) => {
      const start = plannedTime
      const end = start + step.durationSeconds
      plannedTime = end
      const startIndex = time.findIndex((at) => at >= start)
      const endIndex = time.findLastIndex((at) => at < end)
      const isRecorded = startIndex >= 0 && endIndex >= startIndex
      return {
        type: step.type,
        label: step.label,
        start_time: start,
        end_time: end,
        duration: step.durationSeconds,
        avg_power: step.watts ?? undefined,
        // Null when the recording has no sample from this step
        start_index: isRecorded ? startIndex : null,
        end_index: isRecorded ? endIndex : null
      }
    })

    audit = {
      detected: enrich(resolved.detected),
      synced: resolved.synced, // Already enriched from rawJson usually
      planned: plannedIntervals,
      plannedRaw: workout.plannedWorkout?.structuredWorkout ?? undefined,
      plannedTitle: workout.plannedWorkout?.title || null,
      calculationFtp,
      calculationThresholdPace,
      autoDetectionMetric: resolved.detectedMetric,
      // Provenance of the segmentation the athlete is actually looking at (CW-430).
      // Debug-only on purpose: divergence between the two candidates is never surfaced to
      // athletes, it is only inspectable here when troubleshooting.
      intervalSource: {
        // What the chart rendered: provider laps ('raw') or our engine ('detected').
        chosen: resolved.source,
        // What the arbitration returned, or null when there was nothing to arbitrate
        // because one of the two candidate sets was empty.
        arbitrated: resolved.arbitrated,
        syncedCount: resolved.synced.length,
        detectedCount: resolved.detected.length,
        // Arbitration can only score the candidates when a plan is linked; without one it
        // returns 'raw' by definition.
        planAvailable: plannedSteps.length > 0,
        plannedStepCount: plannedSteps.length,
        detectionMetric: resolved.metric
      }
    }

    if (plannedIntervals.some((step) => step.avg_power !== undefined)) {
      const plannedPower = new Array<number | null>(time.length).fill(null)
      for (const { avg_power, start_index, end_index } of plannedIntervals) {
        if (avg_power === undefined || start_index === null) continue
        plannedPower.fill(avg_power, start_index, end_index! + 1)
      }
      chartData.plannedPower = sample(plannedPower)
    }
  }

  return {
    hasData: true,
    workoutType: workout.type,
    detectionMetric: resolved.metric,
    timeLength: time.length,
    sampleRate,
    intervals: enrichedIntervals,
    peaks: {
      power: peakPower,
      heartrate: peakHr,
      pace: peakPace
    },
    recovery: hrRecovery,
    advanced: {
      decoupling,
      coasting,
      surges,
      wPrime,
      efDecay,
      quadrants,
      ftpUsed: shownFtp,
      fatigueSensitivity,
      powerStability,
      paceStability,
      recoveryTrend
    },
    chartData,
    audit
  }
}
