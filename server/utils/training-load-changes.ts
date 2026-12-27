import { randomUUID } from 'node:crypto'
import { getRedisConnection } from './queue'
import { getTaskDriver } from './task-dispatcher'

/** Much longer than the queue keeps retrying, so that a later run still finds the days. */
const TTL_SEC = 30 * 24 * 60 * 60

const changesKey = (userId: string) => `cw:training-load-changes:${userId}`

/**
 * Remembers a day from which the stored fitness is out of date. The debounced recalculation keeps
 * only the data of its last request, so the days are kept beside it, each change on its own: a run
 * then removes only what it has seen, never a change that came in meanwhile.
 */
export async function recordLoadChange(userId: string, from: Date): Promise<void> {
  if (getTaskDriver() !== 'redis') return
  const redis = getRedisConnection()
  await redis.sadd(changesKey(userId), `${from.toISOString()}|${randomUUID()}`)
  await redis.expire(changesKey(userId), TTL_SEC)
}

/**
 * How to ask for a recalculation from a day on. Without Redis the job itself carries the day. Trigger
 * keeps the data of the first request of a debounce key, so each month has its own key and starts at
 * its first day.
 */
export function loadRecalculationRequest(userId: string, from: Date) {
  if (getTaskDriver() === 'redis') return { payload: { userId }, key: userId }
  const month = from.toISOString().slice(0, 7)
  return { payload: { userId, from: `${month}-01T00:00:00.000Z` }, key: `${userId}:${month}` }
}

/** The earliest recorded day. Call `settle` once everything from there on is recalculated. */
export async function readLoadChanges(
  userId: string
): Promise<{ earliest: Date | null; settle: () => Promise<void> }> {
  if (getTaskDriver() !== 'redis') return { earliest: null, settle: async () => {} }
  const redis = getRedisConnection()
  const changes = await redis.smembers(changesKey(userId))
  const times = changes.map((change) => Date.parse(change.split('|')[0]!))
  return {
    earliest: times.length > 0 ? new Date(times.reduce((a, b) => Math.min(a, b))) : null,
    settle: async () => {
      for (let i = 0; i < changes.length; i += 1000) {
        await redis.srem(changesKey(userId), ...changes.slice(i, i + 1000))
      }
    }
  }
}
