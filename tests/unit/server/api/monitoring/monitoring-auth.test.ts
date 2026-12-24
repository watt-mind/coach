import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { collectSnapshot, listRuns } = vi.hoisted(() => ({
  collectSnapshot: vi.fn(),
  listRuns: vi.fn()
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getHeader', (event: any, name: string) => event.headers[name])
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
// The test transform resolves setResponseStatus to Nuxt's app composable.
vi.mock('#app/composables/ssr', () => ({
  setResponseStatus: (event: any, status: number) => (event.status = status)
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ listRecentTaskRuns: listRuns }))
vi.mock('../../../../../server/utils/worker-monitoring', () => ({
  collectWorkerMonitoringSnapshot: collectSnapshot,
  workerMonitoringHttpStatus: (status: string) => (status === 'critical' ? 503 : 200)
}))

const SECRET = 'test-monitoring-secret'
const INTERNAL = 'connect ECONNREFUSED internal-host'
const summary = (status: string) => ({ status, timestamp: expect.any(String) })

describe.each([
  {
    name: 'trigger',
    load: () => import('../../../../../server/api/monitoring/trigger.get'),
    source: listRuns,
    detail: 'recentFailures',
    failed: 'error'
  },
  {
    name: 'worker',
    load: () => import('../../../../../server/api/monitoring/worker.get'),
    source: collectSnapshot,
    detail: 'queues',
    failed: 'critical'
  }
])('GET /api/monitoring/$name', ({ load, source, detail, failed }) => {
  let warn: ReturnType<typeof vi.spyOn>

  const call = async (request: { headers?: object; query?: object } = {}) => {
    const event = { headers: {}, query: {}, status: 200, ...request }
    const body = await ((await load()).default as any)(event)
    return { status: event.status, body }
  }

  beforeEach(() => {
    vi.resetModules()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    listRuns.mockReset().mockResolvedValue([{ id: 'run-1', status: 'FAILED' }])
    collectSnapshot.mockReset().mockResolvedValue({
      status: 'ok',
      timestamp: '2026-03-10T00:00:00.000Z',
      queues: { webhook: 3 }
    })
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('MONITORING_SECRET', '')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('returns only status and timestamp in production without a secret', async () => {
    expect(await call()).toEqual({ status: 200, body: summary('ok') })
    await call()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('answers 503 without the internal message when the check fails', async () => {
    source.mockRejectedValue(new Error(INTERNAL))
    expect(await call()).toEqual({ status: 503, body: summary(failed) })
  })

  it('requires the configured secret', async () => {
    vi.stubEnv('MONITORING_SECRET', SECRET)
    for (const request of [
      {},
      { headers: { 'x-monitoring-secret': 'wrong' } },
      { query: { secret: 'wrong' } }
    ]) {
      await expect(call(request)).rejects.toMatchObject({ statusCode: 401 })
    }
    expect(source).not.toHaveBeenCalled()
  })

  it.each([{ headers: { 'x-monitoring-secret': SECRET } }, { query: { secret: SECRET } }])(
    'returns the full output for a correct secret (%o)',
    async (request) => {
      vi.stubEnv('MONITORING_SECRET', SECRET)
      expect((await call(request)).body).toHaveProperty(detail)
      expect(warn).not.toHaveBeenCalled()
    }
  )

  it('returns the full output in development without a secret', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect((await call()).body).toHaveProperty(detail)
  })
})

describe('GET /api/monitoring/worker', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('keeps the 503 of a critical status in the summary', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('MONITORING_SECRET', '')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    collectSnapshot.mockResolvedValue({ status: 'critical', timestamp: 'now', alerts: [INTERNAL] })
    const event = { headers: {}, query: {}, status: 200 }
    const { default: handler } = await import('../../../../../server/api/monitoring/worker.get')

    expect(await (handler as any)(event)).toEqual({ status: 'critical', timestamp: 'now' })
    expect(event.status).toBe(503)
  })
})
