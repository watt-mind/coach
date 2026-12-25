import { randomUUID } from 'node:crypto'

/** Short, so that the lock of a worker that died does not hold up the athlete for long. */
const EXPIRES_MS = 60_000
const RENEW_MS = 20_000

/** Both leave the lock alone when it expired and another worker has it now. */
const RENEW = `local owner = redis.call('get', KEYS[1]) if owner == ARGV[1] or not owner then redis.call('set', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1 end return 0`
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`

export interface LockStore {
  set(key: string, value: string, px: 'PX', ms: number, nx: 'NX'): Promise<unknown>
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>
}

/**
 * Takes a lock that all worker processes share, for example the old and the new one during a
 * release. Returns the function that gives it back, or null when another run holds it.
 */
export async function acquireExclusiveLock(
  redis: LockStore,
  key: string
): Promise<(() => Promise<void>) | null> {
  const lockKey = `task-lock:${key}`
  const owner = randomUUID()
  if (!(await redis.set(lockKey, owner, 'PX', EXPIRES_MS, 'NX'))) return null

  const timer = setInterval(() => {
    redis
      .eval(RENEW, 1, lockKey, owner, EXPIRES_MS)
      .then((renewed) => {
        if (!renewed) console.warn(`[Worker] Another run took the lock ${lockKey}`)
      })
      .catch((error) => {
        console.warn('[Worker] Could not renew a task lock:', error)
      })
  }, RENEW_MS)
  return async () => {
    clearInterval(timer)
    await redis.eval(RELEASE, 1, lockKey, owner).catch((error) => {
      // It expires by itself.
      console.warn('[Worker] Could not release a task lock:', error)
    })
  }
}
