import { defineEventHandler, createError, getRouterParam } from 'h3'
import { prisma } from '../../../../utils/db'
import { attachStreamToWorkout } from '../../../../utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import { findShownFtp } from '../../../../utils/workout-ftp'
import {
  type Interval,
  detectIntervals,
  findPeakEfforts,
  calculateHeartRateRecovery,
  calculateAerobicDecoupling,
  calculateCoastingStats,
  detectSurgesAndFades,
  hasReadings,
  calculateRecoveryRateTrend,
  resolveHrWorkThreshold
} from '../../../../utils/interval-detection'
import {
  calculateWPrimeBalance,
  calculateEfficiencyFactorDecay,
  calculateQuadrantAnalysis,
  calculateFatigueSensitivity,
  calculateStabilityMetrics,
  MOVING_SPEED
} from '../../../../utils/performance-metrics'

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

  // Advanced metrics heavily rely on FTP
  // We use workout.ftp (snapshot) or user.ftp (current)
  const effectiveFtp = workout.ftp || (workout as any).user?.ftp

  // 1. Detect Intervals
  // Priority: Power > Pace (Velocity) > HR
  let detectedIntervals: Interval[] = []
  let detectionMetric = ''

  if (hasWatts) {
    // Detect based on Power
    detectionMetric = 'power'
    // Use FTP as threshold if available, otherwise auto-baseline
    detectedIntervals = detectIntervals(
      time,
      wattsStream!,
      'power',
      effectiveFtp || undefined,
      undefined,
      undefined,
      cadenceStream || undefined
    )
  } else if (
    hasReadings(velocityStream) &&
    (workout.type === 'Run' || workout.type === 'Swim' || workout.type === 'Walk')
  ) {
    // Detect based on Pace (Velocity)
    // Only for runs/swims typically
    detectionMetric = 'pace'
    detectedIntervals = detectIntervals(
      time,
      velocityStream!,
      'pace',
      undefined,
      undefined,
      undefined,
      cadenceStream || undefined
    )
  } else if (hasHr) {
    // Detect based on HR (least reliable for short intervals due to lag, but good for steady state)
    detectionMetric = 'heartrate'

    // This endpoint is authenticated by share token, not by session user, so the HR
    // references must come from the workout OWNER's profile - never from whoever is viewing
    // the link. `workout.userId` is the owner, and the sport settings are read server-side
    // only: they feed the detection engine and are NOT added to the response, so the shared
    // payload gains no athlete profile fields (see share-response-sanitize.test.ts).
    const ownerId = (workout as any).userId || (workout as any).user?.id
    const ownerSportSettings = ownerId
      ? await sportSettingsRepository.getForActivityType(ownerId, workout.type || '')
      : null

    // Profile first (sport settings, then the user record); `resolveHrWorkThreshold` prefers
    // 0.82 * LTHR and falls back to 0.7 * max HR, with this workout's own max HR only as an
    // explicit last resort. Scaling belongs to that helper alone (CW-383/CW-418).
    const hrRefs = {
      lthr: ownerSportSettings?.lthr ?? (workout as any).user?.lthr,
      maxHr: ownerSportSettings?.maxHr ?? (workout as any).user?.maxHr
    }
    const threshold = resolveHrWorkThreshold({
      ...hrRefs,
      sessionMaxHr: workout.maxHr
    })

    detectedIntervals = detectIntervals(
      time,
      hrStream!,
      'heartrate',
      threshold,
      undefined,
      undefined,
      cadenceStream || undefined,
      // Zone reference, kept separate from the work bar above (CW-400).
      hrRefs
    )
  }

  // 2. Find Peak Efforts
  const peakPower = hasWatts ? findPeakEfforts(time, wattsStream!, 'power') : []
  const peakHr = hasHr ? findPeakEfforts(time, hrStream!, 'heartrate') : []
  const peakPace = velocityStream ? findPeakEfforts(time, velocityStream!, 'pace') : []

  // 3. Heart Rate Recovery
  const hrRecovery = hasHr ? calculateHeartRateRecovery(time, hrStream!) : null

  // 4. Advanced Metrics (Drift, Coasting, Surges)
  const decoupling =
    workout.decoupling ??
    (hasWatts && hasHr
      ? (calculateAerobicDecoupling(time, wattsStream!, hrStream!) || 0) * 100
      : null)

  const coasting = hasWatts
    ? calculateCoastingStats(time, wattsStream!, cadenceStream || [], velocityStream || [])
    : null

  // The threshold of the sport: the workout's own if available, else that of the profile
  // Power-model metrics are left out when both are missing
  const calculationFtp = await findShownFtp(
    workoutRecord.userId,
    workoutRecord,
    workout.ftp || (workout as any).user?.ftp
  )

  const surges =
    hasWatts && calculationFtp ? detectSurgesAndFades(time, wattsStream!, calculationFtp) : []

  // 5. New Advanced Analytics (W' Bal, EF Decay, Quadrants)

  let wPrime = null
  if (hasWatts && calculationFtp) {
    try {
      wPrime = calculateWPrimeBalance(wattsStream!, time, calculationFtp, 20000)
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
      quadrants = calculateQuadrantAnalysis(wattsStream!, cadenceStream!, calculationFtp)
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
  const enrichedIntervals = detectedIntervals.map((interval) => {
    const startIdx = interval.start_index
    const endIdx = interval.end_index

    const stats: any = { ...interval }

    // Add avg Power if available and not already set
    if (hasWatts && detectionMetric !== 'power') {
      const vals = wattsStream!.slice(startIdx, endIdx + 1)
      stats.avg_power = vals.reduce((a, b) => a + b, 0) / vals.length
      stats.max_power = Math.max(...vals)
    }

    // Add avg HR if available
    if (hasHr) {
      // 0 means the sensor sent no reading
      const vals = hrStream!.slice(startIdx, endIdx + 1).filter((hr) => hr > 0)
      if (vals.length) {
        stats.avg_heartrate = vals.reduce((a, b) => a + b, 0) / vals.length
        stats.max_heartrate = Math.max(...vals)
      }
    }

    // Add avg Pace if available
    if (velocityStream) {
      const vals = velocityStream!.slice(startIdx, endIdx + 1)
      stats.avg_pace = vals.reduce((a, b) => a + b, 0) / vals.length
    }

    // Add avg Cadence if available
    if (hasCadence) {
      const vals = cadenceStream!.slice(startIdx, endIdx + 1)
      stats.avg_cadence = vals.reduce((a, b) => a + b, 0) / vals.length
    }

    return stats
  })

  // Sample data for chart (return ~500 points for performance)
  const sampleRate = Math.max(1, Math.floor(time.length / 500))
  const sample = (data: number[]) => (data ? data.filter((_, i) => i % sampleRate === 0) : [])

  const chartData = {
    time: sample(time),
    power: hasWatts ? sample(wattsStream!) : [],
    heartrate: hasHr ? sample(hrStream!) : [],
    pace: velocityStream ? sample(velocityStream!) : [],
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
