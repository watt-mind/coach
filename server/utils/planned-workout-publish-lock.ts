import IORedis from 'ioredis'
import { acquireExclusiveLock } from './exclusive-lock'
import { getRedisRetryDelay } from './redis-connection'

const WAIT_MS = 20_000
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
    client.on('error', (error) => console.warn('[PublishLock] Redis error:', error.message))
  }
  return client
}

export class PublishLockBusyError extends Error {
  constructor() {
    super('This workout is being published right now. Try again in a moment.')
    this.name = 'PublishLockBusyError'
  }
}

/**
 * Runs one publication of a workout to Intervals.icu at a time, across all processes. Read the
 * workout inside `run`, so that it sends the latest saved state and finds an event that the
 * previous holder created. Without Redis it runs unlocked: a missing lock must not stop publishing.
 */
export async function withPlannedWorkoutPublishLock<T>(
  workoutId: string,
  run: () => Promise<T>
): Promise<T> {
  const release = await waitForLock(workoutId)
  try {
    return await run()
  } finally {
    await release?.()
  }
}

async function waitForLock(workoutId: string) {
  const redis = getLockClient()
  if (!redis) return null

  const deadline = Date.now() + WAIT_MS
  while (true) {
    let release: (() => Promise<void>) | null
    try {
      if (redis.status !== 'ready') {
        connecting ??= redis.connect().finally(() => {
          connecting = null
        })
        await connecting
      }
      release = await acquireExclusiveLock(redis, `intervals-publish:${workoutId}`)
    } catch (error) {
      console.warn('[PublishLock] Publishing without a lock:', error)
      return null
    }
    if (release) return release
    if (Date.now() >= deadline) throw new PublishLockBusyError()
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
