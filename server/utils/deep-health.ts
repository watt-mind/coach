import { getRedisConnection } from './queue'
import { canUploadPublicAssets, isStorageConfigured } from './storage'
import { readWorkerHeartbeat } from './worker-heartbeat'

export type DependencyStatus = 'ok' | 'failed' | 'not_configured'

export interface DeepHealth {
  redis: { status: DependencyStatus }
  storage: { status: DependencyStatus }
  /** `unknown` when Redis can't be asked. */
  worker: { status: 'ok' | 'missing' | 'unknown'; commit: string | null }
}

const CACHE_MS = 5_000
const TIMEOUT_MS = 4_000

let cached: { expires: number; result: Promise<DeepHealth> } | null = null

/** Anyone may ask, so this holds no details, and many questions cost one check. */
export function getDeepHealth(): Promise<DeepHealth> {
  if (!cached || cached.expires <= Date.now()) {
    cached = { expires: Date.now() + CACHE_MS, result: check() }
  }
  return cached.result
}

async function check(): Promise<DeepHealth> {
  const [redis, storage] = await Promise.all([checkRedis(), checkStorage()])
  return { ...redis, storage: { status: storage } }
}

async function checkRedis(): Promise<Pick<DeepHealth, 'redis' | 'worker'>> {
  const unknown = { status: 'unknown', commit: null } as const
  if (!process.env.REDIS_URL) return { redis: { status: 'not_configured' }, worker: unknown }
  try {
    const heartbeat = await withTimeout(readWorkerHeartbeat(getRedisConnection()))
    return {
      redis: { status: 'ok' },
      worker: heartbeat
        ? { status: 'ok', commit: heartbeat.commit }
        : { status: 'missing', commit: null }
    }
  } catch (error) {
    console.error('[health] Redis check failed:', error)
    return { redis: { status: 'failed' }, worker: unknown }
  }
}

async function checkStorage(): Promise<DependencyStatus> {
  if (!isStorageConfigured()) return 'not_configured'
  try {
    if (await withTimeout(canUploadPublicAssets())) return 'ok'
    console.error('[health] The storage account may not upload to the bucket.')
  } catch (error) {
    console.error('[health] Storage check failed:', error)
  }
  return 'failed'
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}
