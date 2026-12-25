import IORedis from 'ioredis'
import { acquireExclusiveLock } from './exclusive-lock'
import { getRedisRetryDelay } from './redis-connection'

const POLL_MS = 250

let client: IORedis | null = null
let connecting: Promise<void> | null = null

/** Fails at once while Redis is away, unlike the connection of the queues. */
function getLockClient() {
  if (!process.env.REDIS_URL || process.env.TASK_QUEUE_DRIVER?.toLowerCase() === 'inline') {
    return null
  }
  if (!client) {
    client = new IORedis(process.env.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3_000,
      commandTimeout: 3_000,
      retryStrategy: (times) => getRedisRetryDelay(times)
    })
    client.on('error', (error) => console.warn('[SharedLock] Redis error:', error.message))
  }
  return client
}

/**
 * Waits for a lock across all processes and returns the function that gives it back, or null when
 * there is no Redis to hold it: a missing lock must not stop the work. Throws `busyError` when
 * another run holds it for longer than `waitMs`.
 */
export async function waitForSharedLock(
  key: string,
  { waitMs, busyError }: { waitMs: number; busyError: () => Error }
): Promise<(() => Promise<void>) | null> {
  const redis = getLockClient()
  if (!redis) return null

  const deadline = Date.now() + waitMs
  while (true) {
    let release: (() => Promise<void>) | null
    try {
      if (redis.status !== 'ready') {
        connecting ??= redis.connect().finally(() => {
          connecting = null
        })
        await connecting
      }
      release = await acquireExclusiveLock(redis, key)
    } catch (error) {
      console.warn(`[SharedLock] Continuing without the lock ${key}:`, error)
      return null
    }
    if (release) return release
    if (Date.now() >= deadline) throw busyError()
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
