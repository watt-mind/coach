import { setImmediate as nextTurn } from 'node:timers/promises'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { getFailFastRedis } from '../shared-lock'

const CACHE_TTL_SECONDS = 30 * 24 * 60 * 60
// A batch is decoded in one go, which blocks the process: about 60 ms for ten long rides
const STREAM_BATCH_SIZE = 10

interface BestsSource<Stream extends { version?: string }> {
  /** Names the stored values: change it when `measure` gives others for the same stream. */
  cacheName: string
  series: 'watts' | 'distance'
  read: (workoutIds: string[]) => Promise<Map<string, Stream>>
  measure: (stream: Stream) => number[]
}

/**
 * Reads the best efforts of each workout; workouts without the series are left out. Working them
 * out takes about 15 ms per workout, so they are kept in Redis per workout until the streams of that
 * workout are written again.
 */
export function createBestsReader<Stream extends { version?: string }>(
  source: BestsSource<Stream>
) {
  /** The last run per athlete in this process. */
  const running = new Map<string, Promise<unknown>>()

  return async (userId: string, workoutIds: string[]): Promise<Map<string, number[]>> => {
    // A second request, e.g. after a change of the period, waits and then finds the stored values
    const previous = running.get(userId)
    const run = (async () => {
      await previous?.catch(() => {})
      return await readBests(source, userId, workoutIds)
    })()
    running.set(userId, run)
    try {
      return await run
    } finally {
      if (running.get(userId) === run) running.delete(userId)
    }
  }
}

async function readBests<Stream extends { version?: string }>(
  { cacheName, series, read, measure }: BestsSource<Stream>,
  userId: string,
  workoutIds: string[]
) {
  const key = `${cacheName}:${userId}`
  // Read before the streams: a stream written in between is then worked out again next time
  const versions = await workoutStreamRepository.findSeriesVersionsByWorkoutIds(workoutIds, series)
  if (!versions.size) return new Map<string, number[]>()
  const ids = [...versions.keys()]
  const stored = await useCache((redis) => redis.hmget(key, ...ids))

  const result = new Map<string, number[]>()
  const missing: string[] = []
  for (const [index, workoutId] of ids.entries()) {
    const [storedVersion, bests] = stored?.[index]?.split('|') ?? []
    if (bests && storedVersion === versions.get(workoutId))
      result.set(workoutId, bests.split(',').map(Number))
    else missing.push(workoutId)
  }

  for (let start = 0; start < missing.length; start += STREAM_BATCH_SIZE) {
    const streams = await read(missing.slice(start, start + STREAM_BATCH_SIZE))
    const entries: Record<string, string> = {}
    for (const [workoutId, stream] of streams) {
      const bests = measure(stream)
      result.set(workoutId, bests)
      // A failed read falls back to the older stream: use it now, but do not keep it
      if (stream.version === versions.get(workoutId))
        entries[workoutId] = `${stream.version}|${bests.join(',')}`
      // Years of rides take many seconds: let other requests in between
      await nextTurn()
    }
    if (Object.keys(entries).length > 0) await useCache((redis) => redis.hset(key, entries))
  }
  if (result.size > 0) await useCache((redis) => redis.expire(key, CACHE_TTL_SECONDS))

  return result
}

/** Null when there is no Redis or it fails: the values are then worked out. */
async function useCache<T>(
  action: (redis: NonNullable<Awaited<ReturnType<typeof getFailFastRedis>>>) => Promise<T>
): Promise<T | null> {
  try {
    const redis = await getFailFastRedis()
    return redis ? await action(redis) : null
  } catch (error) {
    console.warn('[WorkoutBests] Redis is not available:', error)
    return null
  }
}
