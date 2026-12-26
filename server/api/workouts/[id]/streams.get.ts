import { measuredPower } from '../../../../shared/power-gaps'
import { requireAuth } from '../../../utils/auth-guard'
import { workoutStreamRepository } from '../../../utils/repositories/workoutStreamRepository'
import {
  analyzePacingStrategy,
  calculateSplitPaceVariability,
  withLapPaceUnits
} from '../../../utils/pacing'
import {
  calculateZoneSeconds,
  currentZoneTimes,
  DEFAULT_HR_ZONES,
  DEFAULT_POWER_ZONES
} from '../../../utils/training-metrics'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import { detectClimbs } from '../../../utils/climb-detection'
import { formatPromptPace } from '../../../utils/ai-prompt-format'
import { sampleCoverageSeconds } from '../../../utils/interval-detection'
import { averageSamples } from '../../../utils/stream-sampling'
import { resolveIntervalRefs, resolveWorkoutIntervals } from '../../../utils/workout-intervals'
import {
  buildWorkoutAnalysisFactsV2,
  type WorkoutAnalysisFactsV2
} from '../../../utils/workout-analysis-facts'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get workout stream details',
    description: 'Returns detailed stream data (pacing, HR, power) for a specific workout.',
    inputSchema: [
      {
        name: 'id',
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
                workoutId: { type: 'string' },
                time: { type: 'array', items: { type: 'number' } },
                watts: { type: 'array', items: { type: 'number' } },
                heartrate: { type: 'array', items: { type: 'number' } },
                cadence: { type: 'array', items: { type: 'number' } },
                hrZoneTimes: { type: 'array', items: { type: 'number' } },
                powerZoneTimes: { type: 'array', items: { type: 'number' } },
                pacingStrategy: { type: 'object' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' },
      404: { description: 'Workout not found or streams unavailable' }
    }
  }
})

/** Channels that go up and down between two points of a long recording. The others are positions. */
const AVERAGED_STREAMS: Record<string, Parameters<typeof averageSamples>[3]> = {
  watts: {},
  targetPower: {},
  torque: {},
  cadence: {},
  // 0 means the sensor sent no reading
  heartrate: { isReading: (hr) => hr > 0 },
  velocity: { decimals: 3 }
}

export default defineEventHandler(async (event) => {
  try {
    const authUser = await requireAuth(event, ['workout:read'])

    const workoutId = getRouterParam(event, 'id')

    if (!workoutId) {
      throw createError({
        statusCode: 400,
        message: 'Workout ID is required'
      })
    }

    // Verify workout belongs to user
    const workout = await prisma.workout.findFirst({
      where: {
        id: workoutId,
        userId: authUser.id
      },
      include: {
        // The pacing verdict is gated on the same v2 analysis facts the AI prompt
        // uses (CW-436), so the facts builder needs the plan and athlete profile
        // fields alongside the stream.
        plannedWorkout: true,
        user: {
          select: {
            ftp: true,
            maxHr: true,
            lthr: true,
            distanceUnits: true,
            weight: true,
            weightUnits: true,
            language: true
          }
        }
      }
    })

    if (!workout) {
      throw createError({
        statusCode: 404,
        message: 'Workout not found'
      })
    }

    const user = workout.user

    const [workoutStream, sportSettings] = await Promise.all([
      workoutStreamRepository.findByWorkoutId(workoutId),
      sportSettingsRepository.getForActivityType(workout.userId, workout.type || '')
    ])

    // CW-436: the pacing card and the AI analysis must agree about whether this
    // session's pacing was gradeable at all, so both are gated on the same v2
    // analysis facts, built with the same builder the workout detail endpoint uses.
    //
    // Built lazily and memoised: the builder runs its own interval detection over
    // the full streams, so a request that has no splits to grade must not pay for
    // it. A failure here must never take the pacing card down -- returning
    // undefined leaves the verdict applicable, i.e. the pre-CW-436 behaviour.
    let analysisFactsV2Resolved = false
    let analysisFactsV2: WorkoutAnalysisFactsV2 | undefined
    const resolveAnalysisFactsV2 = async (): Promise<WorkoutAnalysisFactsV2 | undefined> => {
      if (analysisFactsV2Resolved) return analysisFactsV2
      analysisFactsV2Resolved = true
      try {
        analysisFactsV2 = buildWorkoutAnalysisFactsV2({
          workout: { ...workout, streams: workoutStream } as any,
          sportSettings,
          plannedWorkout: (workout as any).plannedWorkout,
          userProfile: user || undefined
        })
      } catch (factsError) {
        console.error('[API] streams.get: failed to build analysis facts v2:', factsError)
      }
      return analysisFactsV2
    }

    if (workoutStream) {
      // ON-THE-FLY ZONE CALCULATION (Backfill)
      let zonesUpdated = false
      const updates: any = {}
      const isValidHeartRate = (value: unknown): value is number =>
        typeof value === 'number' && Number.isFinite(value) && value > 0
      const getSampledIndices = (sourceLength: number, targetPoints: number) => {
        if (sourceLength <= targetPoints) return Array.from({ length: sourceLength }, (_, i) => i)

        // The last point is the last sample, so the finish is never cut off
        const step = (sourceLength - 1) / (targetPoints - 1)
        return Array.from({ length: targetPoints }, (_, i) => Math.round(i * step))
      }
      const buildDownsamplingDebug = (stream: Record<string, any>, targetPoints: number) => {
        const originalLengths = {
          time: Array.isArray(stream.time) ? stream.time.length : null,
          heartrate: Array.isArray(stream.heartrate) ? stream.heartrate.length : null,
          latlng: Array.isArray(stream.latlng) ? stream.latlng.length : null
        }
        const sampledIndices =
          typeof originalLengths.time === 'number'
            ? getSampledIndices(originalLengths.time, targetPoints)
            : []

        return {
          targetPoints,
          originalLengths,
          sampledIndexPreview: {
            first: sampledIndices.slice(0, 8),
            middle: sampledIndices.slice(
              Math.max(0, Math.floor(sampledIndices.length / 2) - 4),
              Math.floor(sampledIndices.length / 2) + 4
            ),
            last: sampledIndices.slice(-8)
          }
        }
      }

      // Check if HR zones are missing but we have HR data
      const hrZones = (sportSettings?.hrZones as any[]) || DEFAULT_HR_ZONES
      const powerZones = (sportSettings?.powerZones as any[]) || DEFAULT_POWER_ZONES

      // Check if HR zones are missing but we have HR data
      if (
        (!workoutStream.hrZoneTimes ||
          (Array.isArray(workoutStream.hrZoneTimes) && workoutStream.hrZoneTimes.length === 0)) &&
        workoutStream.heartrate &&
        Array.isArray(workoutStream.heartrate) &&
        workoutStream.heartrate.length > 0
      ) {
        if (hrZones.length > 0) {
          const hrZoneTimes = calculateZoneSeconds(
            workoutStream.time,
            workoutStream.heartrate as number[],
            hrZones,
            isValidHeartRate
          )
          workoutStream.hrZoneTimes = hrZoneTimes
          updates.hrZoneTimes = hrZoneTimes
          zonesUpdated = true
        }
      }

      // Check if Power zones are missing but we have Power data
      if (
        (!workoutStream.powerZoneTimes ||
          (Array.isArray(workoutStream.powerZoneTimes) &&
            workoutStream.powerZoneTimes.length === 0)) &&
        workoutStream.watts &&
        Array.isArray(workoutStream.watts) &&
        workoutStream.watts.length > 0
      ) {
        if (powerZones.length > 0) {
          const powerZoneTimes = calculateZoneSeconds(
            workoutStream.time,
            measuredPower(workoutStream),
            powerZones
          )
          workoutStream.powerZoneTimes = powerZoneTimes
          updates.powerZoneTimes = powerZoneTimes
          zonesUpdated = true
        }
      }

      const processedStream: any = { ...workoutStream }

      processedStream.hrZones = hrZones
      processedStream.powerZones = powerZones

      // Always from the current zones: the stored times are from the zones of that time.
      const current = currentZoneTimes(workoutStream, { hrZones, powerZones })
      for (const key of ['hrZoneTimes', 'powerZoneTimes'] as const) {
        processedStream[key] = current[key]
        if (JSON.stringify(workoutStream[key] || []) !== JSON.stringify(current[key] || [])) {
          updates[key] = current[key]
          zonesUpdated = true
        }
      }

      // Persist calculated zones if needed
      if (zonesUpdated) {
        // Run update in background to not block response
        workoutStreamRepository
          .updateMetadata(workout.id, updates)
          .catch((e) => console.error('Failed to backfill zones:', e))
      }

      if (Array.isArray(workoutStream.lapSplits)) {
        processedStream.pacingStrategy = analyzePacingStrategy(
          workoutStream.lapSplits,
          workoutStream.lapSplits.length ? await resolveAnalysisFactsV2() : undefined
        )
        processedStream.lapSplits = withLapPaceUnits(workoutStream.lapSplits, user.distanceUnits)
      }

      const time = Array.isArray(workoutStream.time) ? (workoutStream.time as number[]) : []
      if (!time.length) return processedStream
      const targetPoints = 2000
      const indices = getSampledIndices(time.length, targetPoints)
      if (time.length > targetPoints) {
        const metadata = new Set([
          'pacingStrategy',
          'lapSplits',
          'surges',
          'detectedIntervals',
          'detectedClimbs',
          'hrZones',
          'powerZones',
          'hrZoneTimes',
          'powerZoneTimes'
        ])
        // Each point stands for the samples closest to it
        const starts = indices.map((index, i) =>
          i === 0 ? 0 : Math.ceil((indices[i - 1]! + index) / 2)
        )
        const seconds = sampleCoverageSeconds(time)
        for (const [key, values] of Object.entries(processedStream)) {
          if (!Array.isArray(values) || metadata.has(key)) continue
          const averaging = AVERAGED_STREAMS[key]
          processedStream[key] =
            averaging && values.length === time.length
              ? averageSamples(values, starts, seconds, averaging)
              : indices.map((i) => values[i] ?? null)
        }
        processedStream._debugDownsampling = buildDownsamplingDebug(
          workoutStream as Record<string, any>,
          targetPoints
        )
      }

      const displayIndex = (index: number) =>
        Math.round((index * (indices.length - 1)) / Math.max(1, time.length - 1))
      const onDisplay = <T extends { start_index: number; end_index: number }>(segment: T) => ({
        ...segment,
        start_index: displayIndex(segment.start_index),
        end_index: displayIndex(segment.end_index)
      })
      const { intervals } = resolveWorkoutIntervals(
        { ...workout, streams: workoutStream },
        resolveIntervalRefs(workout, sportSettings, user)
      )
      processedStream.detectedIntervals = intervals
        .filter(({ start_index, end_index }) => start_index >= 0 && start_index < end_index)
        .filter(({ start_index }) => start_index < time.length)
        .map((interval) => ({
          ...interval,
          end_index: Math.min(interval.end_index, time.length - 1)
        }))
        .map(onDisplay)
      const altitude = workoutStream.altitude as number[]
      const distance = workoutStream.distance as number[]
      if (altitude?.length === time.length && distance?.length === time.length) {
        processedStream.detectedClimbs = detectClimbs(time, altitude, distance).map(onDisplay)
      }
      return processedStream
    }

    // Fallback: Extract pacing data from rawJson splits (for backwards compatibility)
    if (workout.rawJson && typeof workout.rawJson === 'object') {
      const rawData = workout.rawJson as any
      const splits = rawData.splits_metric || rawData.splits_standard

      if (splits && Array.isArray(splits) && splits.length > 0) {
        // Transform Strava splits into component-expected format
        const measured = splits.filter(
          (s: any) => s.distance > 0 && (s.moving_time || s.elapsed_time) > 0
        )
        const lapSplits = measured.map((split: any, index: number) => {
          const time = split.moving_time || split.elapsed_time
          const paceSeconds = split.distance > 0 ? time / (split.distance / 1000) : 0

          // Format pace respecting the athlete's distance unit preference
          const paceFormatted = formatPromptPace(paceSeconds, user.distanceUnits)

          return {
            lap: index + 1,
            distance: split.distance,
            time: time,
            pace: paceFormatted,
            paceSeconds: paceSeconds,
            averageHeartRate: split.average_heartrate,
            averageSpeed: split.average_speed
          }
        })

        // Calculate basic metrics from splits
        const totalDistance = measured.reduce((sum: number, s: any) => sum + s.distance, 0)
        const totalTime = measured.reduce(
          (sum: number, s: any) => sum + (s.moving_time || s.elapsed_time),
          0
        )
        const avgPaceMinPerKm = totalDistance > 0 ? totalTime / 60 / (totalDistance / 1000) : null

        const paceVariability = calculateSplitPaceVariability(lapSplits)

        // Use shared utility for consistent pacing analysis
        const pacingStrategy = analyzePacingStrategy(lapSplits, await resolveAnalysisFactsV2())

        return {
          workoutId: workout.id,
          dataSource: 'splits_fallback',
          lapSplits,
          avgPacePerKm: avgPaceMinPerKm,
          paceVariability: paceVariability,
          pacingStrategy,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      }
    }

    // No pacing data available at all
    throw createError({
      statusCode: 404,
      message:
        'Pacing data not available for this workout. Stream data may not have been ingested yet.'
    })
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error(`[API] Error in streams.get:`, error)
    throw createError({
      statusCode: 500,
      message: 'Internal Server Error'
    })
  }
})
