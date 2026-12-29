import { setImmediate as nextTurn } from 'node:timers/promises'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { getFailFastRedis } from '../shared-lock'
import { calculateBestPowers } from './best-power'

export const POWER_CURVE_DURATIONS = [5, 10, 30, 60, 120, 300, 600, 1200, 1800, 3600]

// Raise the number when calculateBestPowers gives other values for the same stream
const CACHE_VERSION = `v4:${POWER_CURVE_DURATIONS.join('-')}`
const CACHE_TTL_SECONDS = 30 * 24 * 60 * 60
// A batch is decoded in one go, which blocks the process: about 60 ms for ten long rides
const STREAM_BATCH_SIZE = 10

/** The last run per athlete in this process. */
const running = new Map<string, Promise<unknown>>()

/**
 * Best average power of each workout for POWER_CURVE_DURATIONS; workouts without power are left
 * out. Working this out takes about 15 ms per ride, so it is kept in Redis per workout until the
 * streams of that workout are written again.
 */
export async function getBestPowersByWorkout(
  userId: string,
  workoutIds: string[]
): Promise<Map<string, number[]>> {
  // A second request, e.g. after a change of the period, waits and then finds the stored values
  const previous = running.get(userId)
  const run = (async () => {
    await previous?.catch(() => {})
    return await readBestPowers(userId, workoutIds)
  })()
  running.set(userId, run)
  try {
    return await run
  } finally {
    if (running.get(userId) === run) running.delete(userId)
  }
}

async function readBestPowers(userId: string, workoutIds: string[]) {
  const key = `power-bests:${CACHE_VERSION}:${userId}`
  // Read before the streams: a stream written in between is then worked out again next time
  const versions = await workoutStreamRepository.findPowerVersionsByWorkoutIds(workoutIds)
  if (!versions.size) return new Map<string, number[]>()
  const ids = [...versions.keys()]
  const stored = await useCache((redis) => redis.hmget(key, ...ids))

  const result = new Map<string, number[]>()
  const missing: string[] = []
  for (const [index, workoutId] of ids.entries()) {
    const [storedVersion, watts] = stored?.[index]?.split('|') ?? []
    if (watts && storedVersion === versions.get(workoutId))
      result.set(workoutId, watts.split(',').map(Number))
    else missing.push(workoutId)
  }

  for (let start = 0; start < missing.length; start += STREAM_BATCH_SIZE) {
    const streams = await workoutStreamRepository.findWattsByWorkoutIds(
      missing.slice(start, start + STREAM_BATCH_SIZE),
      { numericJson: true }
    )
    const entries: Record<string, string> = {}
    for (const [workoutId, { watts, time, version }] of streams) {
      const bests = calculateBestPowers(watts, time, POWER_CURVE_DURATIONS)
      result.set(workoutId, bests)
      // A failed read falls back to the older stream: use it now, but do not keep it
      if (version === versions.get(workoutId)) entries[workoutId] = `${version}|${bests.join(',')}`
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
    console.warn('[WorkoutBestPowers] Redis is not available:', error)
    return null
  }
}
