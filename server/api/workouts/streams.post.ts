import { sampleCoverageSeconds } from '../../utils/interval-detection'
import { z } from 'zod'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { lapSplitsForAthlete } from '../../utils/pacing'
import { currentZoneTimes } from '../../utils/training-metrics'
import { sportSettingsRepository } from '../../utils/repositories/sportSettingsRepository'
import {
  workoutStreamRepository,
  type WorkoutStreamOptionalField,
  type WorkoutStreamSeriesField
} from '../../utils/repositories/workoutStreamRepository'

// The calendar, the largest caller, sends the completed workouts of up to six weeks.
const MAX_WORKOUTS = 500
const DEFAULT_POINTS = 2000
const MAX_POINTS = 10000

type StreamKey =
  Exclude<WorkoutStreamSeriesField, 'extrasMeta'> | 'moving' | 'paceZones' | 'grade_smooth'

/** Requested keys that the repository reads only on demand. */
const OPTIONAL_STREAM_FIELDS: readonly (WorkoutStreamOptionalField & StreamKey)[] = [
  'distance',
  'cadence',
  'altitude',
  'grade',
  'moving',
  'lapSplits',
  'paceZones'
]

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get workout streams',
    description: 'Returns stream data (HR, power, cadence, etc.) for a list of workout IDs.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['workoutIds'],
            properties: {
              workoutIds: { type: 'array', items: { type: 'string' }, maxItems: 500 },
              points: {
                type: 'number',
                description:
                  'Target number of points for downsampling (default 2000, at most 10000)'
              },
              zonesOnly: {
                type: 'boolean',
                description: 'Select only zone totals and their fallback series, overriding keys.'
              },
              keys: {
                type: 'array',
                items: { type: 'string' },
                description: 'Specific stream keys to return'
              }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  workoutId: { type: 'string' },
                  time: { type: 'array' },
                  watts: { type: 'array' },
                  heartrate: { type: 'array' },
                  cadence: { type: 'array' },
                  hrZoneTimes: { type: 'array' },
                  powerZoneTimes: { type: 'array' },
                  displayHrZoneTimes: {
                    type: 'array',
                    description: 'With zonesOnly: times in the zones of the Default sport profile.'
                  },
                  displayPowerZoneTimes: {
                    type: 'array',
                    description: 'With zonesOnly: times in the zones of the Default sport profile.'
                  },
                  sampleSeconds: { type: 'array', items: { type: 'number' } }
                }
              }
            }
          }
        }
      },
      400: { description: 'Too many workout IDs' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const body = (await readBody(event)) ?? {}
  const { workoutIds, points, keys } = body

  if (!workoutIds || !Array.isArray(workoutIds) || workoutIds.length === 0) {
    return []
  }

  if (workoutIds.length > MAX_WORKOUTS) {
    throw createError({
      statusCode: 400,
      message: `At most ${MAX_WORKOUTS} workouts per request`
    })
  }

  // Verify workouts belong to user
  const workouts = await prisma.workout.findMany({
    where: {
      id: { in: workoutIds },
      userId: (session.user as any).id
    },
    select: {
      id: true,
      type: true,
      user: { select: { distanceUnits: true } }
    }
  })

  const verifiedIds = workouts.map((w) => w.id)
  const distanceUnits = workouts[0]?.user?.distanceUnits
  const types = new Map(workouts.map((w) => [w.id, w.type]))

  if (verifiedIds.length === 0) {
    return []
  }

  // Define allowed keys to prevent leaking sensitive or internal fields
  const allowedKeys: StreamKey[] = [
    'time',
    'watts',
    'heartrate',
    'cadence',
    'velocity',
    'altitude',
    'distance',
    'grade_smooth',
    'latlng',
    'moving',
    'grade',
    'hrZoneTimes',
    'powerZoneTimes',
    'lapSplits',
    'paceZones'
  ]

  // Default keys if none specified (optimized for bulk fetching)
  const defaultKeys: StreamKey[] = [
    'time',
    'watts',
    'heartrate',
    'cadence',
    'hrZoneTimes',
    'powerZoneTimes'
  ]

  const zoneKeys = ['hrZoneTimes', 'powerZoneTimes', 'heartrate', 'watts', 'time'] as const
  const requestedKeys: StreamKey[] =
    body.zonesOnly === true
      ? [...zoneKeys]
      : keys && Array.isArray(keys)
        ? keys.filter((k) => allowedKeys.includes(k))
        : defaultKeys

  const streamMap = await readStreams(
    verifiedIds,
    requestedKeys,
    distanceUnits,
    body.zonesOnly === true
  )
  const wantsZoneTimes =
    requestedKeys.includes('hrZoneTimes') || requestedKeys.includes('powerZoneTimes')
  const sportSettings = wantsZoneTimes
    ? await sportSettingsRepository.getByUserId((session.user as any).id)
    : []
  const defaultSettings = sportSettings.find((settings: any) => settings.isDefault)
  const typeById = new Map(workouts.map((w) => [w.id, w.type]))

  const streams = Array.from(streamMap.values()).map((storedStream) => {
    const type = typeById.get(storedStream.workoutId) || ''
    // Counted here, on every sample: the samples sent below are too few for exact times.
    const stream = wantsZoneTimes
      ? {
          ...storedStream,
          ...currentZoneTimes(
            storedStream,
            sportSettingsRepository.forActivityType(sportSettings, type),
            type
          )
        }
      : storedStream
    const filtered: Record<string, unknown> = { id: stream.id, workoutId: stream.workoutId }
    for (const k of requestedKeys) {
      filtered[k] =
        k === 'lapSplits'
          ? lapSplitsForAthlete(stream, distanceUnits, types.get(stream.workoutId))
          : (stream as any)[k]
    }
    if (body.zonesOnly === true && defaultSettings) {
      // Sports have zones of their own. A total over several sports needs the same ones for all.
      const shown = currentZoneTimes(
        { ...storedStream, hrZoneTimes: null, powerZoneTimes: null },
        defaultSettings,
        type
      )
      filtered.displayHrZoneTimes = shown.hrZoneTimes
      filtered.displayPowerZoneTimes = shown.powerZoneTimes
    }
    return filtered
  })

  // Downsample streams to prevent large payloads (Fixes COACH-WATTS-A)
  const TARGET_POINTS =
    typeof points === 'number' && points > 0
      ? Math.min(MAX_POINTS, Math.max(1, Math.floor(points)))
      : DEFAULT_POINTS
  const keysToSample: StreamKey[] = [
    'time',
    'watts',
    'heartrate',
    'cadence',
    'velocity',
    'altitude',
    'distance',
    'grade_smooth',
    'latlng',
    'grade'
  ]

  return streams.map((stream: any) => {
    // If time stream is short enough, return as is (but only with selected keys)
    if (!stream.time || !Array.isArray(stream.time) || stream.time.length <= TARGET_POINTS) {
      return stream
    }

    const processedStream = { ...stream }
    // The last point is the last sample, so the finish is never cut off
    const step = (stream.time.length - 1) / Math.max(1, TARGET_POINTS - 1)

    if (body.zonesOnly === true) {
      // Weight each displayed point by its original samples, excluding pauses.
      const seconds = new Array(TARGET_POINTS).fill(0)
      sampleCoverageSeconds(stream.time).forEach((duration, index) => {
        const bucket = TARGET_POINTS === 1 ? 0 : Math.round(index / step)
        seconds[bucket] += duration
      })
      processedStream.sampleSeconds = seconds
    }
    keysToSample.forEach((key) => {
      // Only sample if key was requested
      if (!requestedKeys.includes(key)) return

      const data = processedStream[key]
      if (data && Array.isArray(data)) {
        const sampled: any[] = []
        for (let i = 0; i < TARGET_POINTS; i++) {
          const index = Math.round(i * step)
          if (index < data.length) {
            sampled.push(data[index])
          }
        }
        processedStream[key] = sampled
      }
    })

    return processedStream
  })
})

function readStreams(
  ids: string[],
  keys: StreamKey[],
  distanceUnits: string | null | undefined,
  zonesOnly: boolean
) {
  const mileSplits = distanceUnits === 'Miles' && keys.includes('lapSplits')
  const series = new Set<WorkoutStreamSeriesField>()
  for (const key of keys) {
    if (key === 'grade_smooth') continue
    // The baseline read also restores compact GPS and its power gap metadata together.
    if (key === 'latlng' || key === 'moving' || key === 'paceZones') {
      const fields: WorkoutStreamOptionalField[] = OPTIONAL_STREAM_FIELDS.filter(
        (field) => keys.includes(field) || (field === 'distance' && mileSplits)
      )
      if (keys.includes('powerZoneTimes')) fields.push('extrasMeta')
      return workoutStreamRepository.findManyByWorkoutIds(
        ids,
        fields.length ? { fields } : { baselineOnly: true }
      )
    }
    series.add(key)
  }
  if (mileSplits || keys.includes('hrZoneTimes') || keys.includes('powerZoneTimes')) {
    series.add('time')
  }
  if (mileSplits) series.add('distance')
  if (keys.includes('hrZoneTimes')) series.add('heartrate')
  if (keys.includes('powerZoneTimes')) {
    series.add('watts')
    series.add('extrasMeta')
  }

  return zonesOnly
    ? workoutStreamRepository.findSeriesByWorkoutIds(ids, [...series], { numericJson: true })
    : workoutStreamRepository.findManyByWorkoutIds(ids, { series: [...series] })
}
