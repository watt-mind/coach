import { defineEventHandler, createError, getRouterParam } from 'h3'
import { prisma } from '../../../../utils/db'
import { attachStreamToWorkout } from '../../../../utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import { findShownFtp } from '../../../../utils/workout-ftp'
import {
  findPeakEfforts,
  calculateHeartRateRecovery,
  calculateAerobicDecoupling,
  calculateCoastingStats,
  detectSurgesAndFades,
  hasReadings,
  calculateRecoveryRateTrend,
  sampleCoverageSeconds
} from '../../../../utils/interval-detection'
import {
  calculateWPrimeBalance,
  calculateEfficiencyFactorDecay,
  calculateQuadrantAnalysis,
  calculateFatigueSensitivity,
  calculateStabilityMetrics,
  DEFAULT_W_PRIME,
  MOVING_SPEED
} from '../../../../utils/performance-metrics'
import {
  resolveIntervalRefs,
  resolveWorkoutIntervals,
  withStreamAverages
} from '../../../../utils/workout-intervals'
import { averageSamples } from '../../../../utils/stream-sampling'
import { measuredPower } from '../../../../../shared/power-gaps'

defineRouteMeta({
  openAPI: {
    tags: ['Public'],
    summary: 'Get public workout intervals',
    description: 'Detects and analyzes intervals for a publicly shared workout.',
    inputSchema: [
      {
        name: 'token',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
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
                advanced: { type: 'object' }
              }
            }
          }
        }
      },
      404: { description: 'Workout not found or link invalid' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')
  if (!token) {
    throw createError({
      statusCode: 400,
      message: 'Share token is required'
    })
  }

  // Find the share token
  const shareToken = await prisma.shareToken.findUnique({
    where: { token },
    include: {
      user: {
        select: { deactivatedAt: true }
      }
    }
  })

  if (!shareToken || shareToken.resourceType !== 'WORKOUT' || shareToken.user?.deactivatedAt) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found or link is invalid'
    })
  }

  // Check for expiration
  if (shareToken.expiresAt && new Date() > new Date(shareToken.expiresAt)) {
    throw createError({
      statusCode: 404,
      message: 'Share link has expired'
    })
  }

  // Get workout with streams by ID
  const workoutRecord = await (prisma as any).workout.findUnique({
    where: {
      id: shareToken.resourceId
    },
    include: {
      // Only to choose between the laps and the detected intervals. It is not returned.
      plannedWorkout: { select: { structuredWorkout: true } },
      user: {
        select: {
          id: true,
          ftp: true,
          maxHr: true,
          lthr: true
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

  const workout = await attachStreamToWorkout(workoutRecord)

  // Check if workout has stream data
  const streams = (workout as any).streams
  if (!streams) {
    return {
      hasData: false,
      message: 'No timeline data available for this workout',
      intervals: [],
      peaks: { power: [], heartrate: [], pace: [] },
      recovery: null,
      detectionMetric: null
    }
  }

  // Parse streams safely
  const getStreamData = (stream: any): number[] | null => {
    if (!stream) return null
    if (Array.isArray(stream)) return stream
    // Handle old format or Prisma Json type wrapping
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

  const hasWatts = hasReadings(wattsStream)
  const hasHr = !!(hrStream && hrStream.length > 0)
  const hasCadence = !!(cadenceStream && cadenceStream.length > 0)

  // This endpoint is authenticated by share token, not by session user, so the reference values must
  // come from the workout OWNER's profile - never from whoever is viewing the link. They are read
  // server-side only and are NOT added to the response (see share-response-sanitize.test.ts).
  const ownerId = workout.userId || workout.user?.id
  const ownerSportSettings = ownerId
    ? await sportSettingsRepository.getForActivityType(ownerId, workout.type || '')
    : null
  const intervalRefs = resolveIntervalRefs(workout, ownerSportSettings, workout.user)
  // Power-model metrics need the threshold of the sport, and are left out without one
  const calculationFtp = await findShownFtp(workoutRecord.userId, workoutRecord, intervalRefs.ftp)

  // 1. The intervals that the owner sees, without the texts of the plan and of the laps
  const { intervals, metric: detectionMetric } = resolveWorkoutIntervals(workout, intervalRefs)
  const detectedIntervals = intervals.map(
    ({ label: _label, planned_step_id: _stepId, ambiguity_note: _note, ...interval }) => interval
  )

  // 2. Find Peak Efforts
  const peakPower = hasWatts ? findPeakEfforts(time, wattsStream!, 'power') : []
  const peakHr = hasHr ? findPeakEfforts(time, hrStream!, 'heartrate') : []
  const peakPace = velocityStream ? findPeakEfforts(time, velocityStream!, 'pace') : []

  // 3. Heart Rate Recovery
  const hrRecovery = hasHr ? calculateHeartRateRecovery(time, hrStream!) : null

  // 4. Advanced Metrics (Drift, Coasting, Surges)
  const drift =
    workout.decoupling == null && hasWatts && hasHr
      ? calculateAerobicDecoupling(time, wattsStream!, hrStream!)
      : null
  const decoupling = workout.decoupling ?? (drift === null ? null : drift * 100)

  const coasting = hasWatts
    ? calculateCoastingStats(time, wattsStream!, cadenceStream || [], velocityStream || [])
    : null

  const surges =
    hasWatts && calculationFtp ? detectSurgesAndFades(time, wattsStream!, calculationFtp) : []

  // 5. New Advanced Analytics (W' Bal, EF Decay, Quadrants)

  let wPrime = null
  if (hasWatts && calculationFtp) {
    try {
      // The capacity from the profile stays private. The depletion is the same with any capacity
      wPrime = calculateWPrimeBalance(wattsStream!, time, calculationFtp, DEFAULT_W_PRIME)
    } catch (e) {
      console.error(`[Intervals API] Error calculating W' Bal:`, e)
    }
  }

  let efDecay = null
  if (hasWatts && hasHr) {
    try {
      efDecay = calculateEfficiencyFactorDecay(wattsStream!, hrStream!, time)
    } catch (e) {
      console.error(`[Intervals API] Error calculating EF Decay:`, e)
    }
  }

  let quadrants = null
  if (hasWatts && hasCadence && calculationFtp) {
    try {
      quadrants = calculateQuadrantAnalysis(
        measuredPower({ watts: wattsStream, time, extrasMeta: streams.extrasMeta }),
        cadenceStream!,
        calculationFtp,
        undefined,
        time
      )
    } catch (e) {
      console.error(`[Intervals API] Error calculating Quadrants:`, e)
    }
  }

  // 5. New Extended Advanced Metrics (Fatigue sensitivity, Stability, Recovery Trend)
  const fatigueSensitivity =
    hasWatts && hasHr ? calculateFatigueSensitivity(wattsStream!, hrStream!, time) : null

  const powerStability = hasWatts
    ? calculateStabilityMetrics(wattsStream!, detectedIntervals)
    : null

  const paceStability =
    velocityStream && velocityStream.length > 0
      ? calculateStabilityMetrics(velocityStream!, detectedIntervals, { activeAbove: MOVING_SPEED })
      : null

  const recoveryTrend = hasHr ? calculateRecoveryRateTrend(time, hrStream!, detectedIntervals) : []

  // Enrich intervals with stats from other streams
  const seconds = sampleCoverageSeconds(time)
  const enrichedIntervals = withStreamAverages(
    detectedIntervals,
    {
      watts: hasWatts ? wattsStream : null,
      heartrate: hrStream,
      velocity: velocityStream,
      cadence: cadenceStream
    },
    seconds
  )

  // Sample data for chart (return ~500 points for performance)
  const sampleRate = Math.max(1, Math.floor(time.length / 500))
  const sample = <T>(data: T[]) => data.filter((_, i) => i % sampleRate === 0)
  // Each point stands for the samples around it. Averaging the ones after it would move the line
  const sampleStarts = sample([...time.keys()]).map((i) => Math.max(0, i - ((sampleRate - 1) >> 1)))
  const average = (data: number[], options?: Parameters<typeof averageSamples>[3]) =>
    sampleRate === 1 ? data : averageSamples(data, sampleStarts, seconds, options)
  const hasPulse = (hr: number) => hr > 0

  const chartData = {
    time: sample(time),
    power: hasWatts ? average(wattsStream!) : [],
    heartrate: hasHr ? average(hrStream!, { isReading: hasPulse }) : [],
    pace: velocityStream ? average(velocityStream, { decimals: 3 }) : [],
    wPrime: wPrime ? sample(wPrime.wPrimeBalance) : [],
    ef: efDecay ? sample(efDecay.efStream) : []
  }

  return {
    hasData: true,
    detectionMetric,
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
      ftpUsed: calculationFtp,
      fatigueSensitivity,
      powerStability,
      paceStability,
      recoveryTrend
    },
    chartData
  }
})
