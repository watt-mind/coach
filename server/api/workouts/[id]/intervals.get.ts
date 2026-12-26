import { defineEventHandler, createError, getRouterParam, getQuery } from 'h3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { attachStreamToWorkout } from '../../../utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { findShownFtp } from '../../../utils/workout-ftp'
import {
  findPeakEfforts,
  calculateHeartRateRecovery,
  calculateAerobicDecoupling,
  calculateCoastingStats,
  detectSurgesAndFades,
  calculateRecoveryRateTrend,
  sampleCoverageSeconds,
  smoothData
} from '../../../utils/interval-detection'
import {
  calculateWPrimeBalance,
  calculateEfficiencyFactorDecay,
  calculateQuadrantAnalysis,
  calculateFatigueSensitivity,
  calculateStabilityMetrics,
  DEFAULT_W_PRIME,
  MOVING_SPEED
} from '../../../utils/performance-metrics'
import {
  POWER_SMOOTHING_SAMPLES,
  getPlannedPowerSteps
} from '../../../utils/workout-analysis-facts'
import {
  resolveIntervalRefs,
  resolveWorkoutIntervals,
  withStreamAverages
} from '../../../utils/workout-intervals'
import { averageSamples } from '../../../utils/stream-sampling'
import { measuredPower } from '../../../../shared/power-gaps'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get workout intervals',
    description:
      'Detects and analyzes intervals within a workout based on power, pace, or heart rate.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      },
      {
        name: 'includeSeries',
        in: 'query',
        schema: { type: 'boolean', default: true },
        description:
          'Include full W prime balance and efficiency factor series alongside the chart samples.'
      },
      { name: 'debug', in: 'query', required: false, schema: { type: 'boolean' } }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                hasData: { type: 'boolean' },
                detectionMetric: { type: 'string', nullable: true },
                intervals: { type: 'array' },
                peaks: { type: 'object' },
                recovery: { type: 'object', nullable: true },
                advanced: { type: 'object' },
                chartData: { type: 'object' },
                audit: { type: 'object', nullable: true },
                message: { type: 'string', nullable: true }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const workoutId = getRouterParam(event, 'id')
  const query = getQuery(event)
  const isDebug = query.debug === 'true' || query.debug === true

  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  // Get user with integration profile settings if needed
  const user = await prisma.user.findUnique({
    where: { email: session.user.email },
    select: {
      id: true,
      ftp: true,
      maxHr: true,
      lthr: true,
      email: true
    }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  const workoutRecord = await prisma.workout.findFirst({
    where: {
      id: workoutId,
      userId: user.id
    },
    select: {
      id: true,
      userId: true,
      type: true,
      source: true,
      date: true,
      ftp: true,
      maxHr: true,
      averageHr: true,
      averageWatts: true,
      normalizedPower: true,
      durationSec: true,
      decoupling: true,
      wPrime: true,
      rawJson: true,
      plannedWorkout: {
        select: {
          id: true,
          title: true,
          type: true,
          durationSec: true,
          tss: true,
          structuredWorkout: true
        }
      }
    }
  })

  if (!workoutRecord) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found'
    })
  }

  const [workout, sportSettings] = await Promise.all([
    attachStreamToWorkout(workoutRecord),
    sportSettingsRepository.getForActivityType(user.id, workoutRecord.type || '')
  ])

  // Check if workout has stream data
  if (!workout.streams) {
    console.log(`[Intervals API] Workout ${workoutId} has no streams relation`)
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

  const hasWatts = !!(wattsStream && wattsStream.length > 0)
  const hasHr = !!(hrStream && hrStream.length > 0)
  const hasCadence = !!(cadenceStream && cadenceStream.length > 0)

  // The analysis finds its intervals with the same values, so that both see the same ones (CW-384).
  const intervalRefs = resolveIntervalRefs(workout, sportSettings, user)
  const calculationFtp = intervalRefs.ftp || null
  const calculationThresholdPace = intervalRefs.thresholdPace || null
  // What is measured against the threshold needs the one of the sport.
  const shownFtp = await findShownFtp(user.id, workoutRecord, calculationFtp)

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
  const drift =
    workout.decoupling == null && hasWatts && hasHr
      ? calculateAerobicDecoupling(time, wattsStream!, hrStream!)
      : null
  const decoupling = workout.decoupling ?? (drift === null ? null : drift * 100)
  const coasting = hasWatts
    ? calculateCoastingStats(time, wattsStream!, cadenceStream || [], velocityStream || [])
    : null
  const surges = hasWatts && shownFtp ? detectSurgesAndFades(time, wattsStream!, shownFtp) : []

  let wPrime = null
  if (hasWatts && shownFtp) {
    try {
      wPrime = calculateWPrimeBalance(
        wattsStream!,
        time,
        shownFtp,
        workout.wPrime || sportSettings?.wPrime || DEFAULT_W_PRIME
      )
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
        measuredPower({ watts: wattsStream, time, extrasMeta: streams.extrasMeta }),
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
        watts: wattsStream,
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
    wPrime: number[]
    ef: number[]
    plannedPower?: (number | null)[]
  } = {
    time: sample(time),
    power: hasWatts ? average(wattsStream!) : [],
    // The same line the interval detection works on
    smoothedPower: hasWatts ? sample(smoothData(wattsStream!, POWER_SMOOTHING_SAMPLES)) : [],
    heartrate: hasHr ? average(hrStream!, { isReading: hasPulse }) : [],
    pace: velocityStream ? average(velocityStream, { decimals: 3 }) : [],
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
      wPrime:
        query.includeSeries === 'false' && wPrime
          ? { ...wPrime, wPrimeBalance: undefined }
          : wPrime,
      efDecay:
        query.includeSeries === 'false' && efDecay ? { ...efDecay, efStream: undefined } : efDecay,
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
})
