/**
 * The worker says in Redis which version it runs, so that a release can see from outside that
 * background jobs are being handled (scripts/deploy/vm/deploy.sh). The entry expires, because the
 * one of a stopped worker must not look alive.
 */
const KEY = 'worker:heartbeat'
const EXPIRES_SECONDS = 30
const INTERVAL_MS = 10_000

interface HeartbeatStore {
  status: string
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>
}

/** The first one comes after an interval, so a worker that dies while starting never reports. */
export function startWorkerHeartbeat(
  redis: HeartbeatStore,
  workers: { isRunning(): boolean }[]
): () => void {
  const timer = setInterval(() => {
    // Without a connection, ioredis would queue every one of these.
    if (redis.status !== 'ready' || !workers.every((worker) => worker.isRunning())) return
    const value = JSON.stringify({ commit: process.env.COMMIT_SHA || null })
    redis.set(KEY, value, 'EX', EXPIRES_SECONDS).catch((error) => {
      console.warn('[Worker] Heartbeat failed:', error)
    })
  }, INTERVAL_MS)
  return () => clearInterval(timer)
}

export async function readWorkerHeartbeat(redis: {
  get(key: string): Promise<string | null>
}): Promise<{ commit: string | null } | null> {
  const value = await redis.get(KEY)
  return value ? { commit: JSON.parse(value).commit ?? null } : null
}
