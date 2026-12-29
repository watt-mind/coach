import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { add, findFirst, logWebhookRequest, updateWebhookStatus } = vi.hoisted(() => ({
  add: vi.fn(),
  findFirst: vi.fn(),
  logWebhookRequest: vi.fn(async () => ({ id: 'log-1' })),
  updateWebhookStatus: vi.fn()
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('getRequestHeaders', () => ({}))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('prisma', { integration: { findFirst } })
vi.mock('../../../../../server/utils/webhook-logger', () => ({
  logWebhookRequest,
  updateWebhookStatus
}))
// The real dispatcher runs, so these tests see the options the queue gets.
vi.mock('../../../../../server/utils/queue', () => ({ mainTaskQueue: { add } }))

const START = '1773100800' // 2026-03-10T00:00:00Z
const END = '1773187200'

const notify = async (fields: Record<string, unknown> = {}) => {
  const { default: handler } =
    await import('../../../../../server/api/integrations/withings/webhook.post')
  return (handler as any)({
    method: 'POST',
    body: { userid: '11', appli: '1', startdate: START, enddate: END, ...fields }
  })
}
const keyOf = (call: number) => add.mock.calls[call]![2].deduplication.id

describe('POST /api/integrations/withings/webhook', () => {
  beforeEach(() => {
    vi.stubEnv('TASK_QUEUE_DRIVER', 'redis')
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation(() => {})
    }
    add.mockReset().mockResolvedValue({ id: 'job-1' })
    logWebhookRequest.mockClear()
    updateWebhookStatus.mockReset()
    findFirst
      .mockReset()
      .mockImplementation(async ({ where }: any) => ({ userId: `user-${where.externalUserId}` }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('merges categories of one window into a run that starts when the key ends', async () => {
    await notify({ appli: '1' })
    await notify({ appli: '44' })

    expect(add.mock.calls[0]![1].payload).toEqual({
      userId: 'user-11',
      startDate: '2026-03-09T00:00:00.000Z',
      endDate: '2026-03-12T00:00:00.000Z',
      fromWebhook: true
    })
    expect(add.mock.calls[0]![2]).toMatchObject({ delay: 60_000, deduplication: { ttl: 60_000 } })
    expect(keyOf(1)).toBe(keyOf(0))
    expect(updateWebhookStatus).toHaveBeenLastCalledWith('log-1', 'PROCESSED')
  })

  it('merges notifications without dates on the same day', async () => {
    vi.useFakeTimers({ now: new Date(2026, 2, 10, 9), toFake: ['Date'] })
    await notify({ startdate: undefined, enddate: undefined })
    vi.setSystemTime(new Date(2026, 2, 10, 9, 0, 30))
    await notify({ startdate: undefined, enddate: undefined })
    expect(keyOf(1)).toBe(keyOf(0))
  })

  it('reads one more day on both sides, and at most a month before the end', async () => {
    await notify()
    await notify({ startdate: '0' })
    await notify({ startdate: '0', enddate: '99999999999' })
    const ranges = add.mock.calls.map(([, job]) => {
      const { startDate, endDate } = job.payload ?? job
      return [startDate, endDate].map((date) => new Date(date).getTime())
    })
    const day = 24 * 60 * 60 * 1000
    expect(ranges[0]).toEqual([Number(START) * 1000 - day, Number(END) * 1000 + day])
    expect(ranges[1]).toEqual([Number(END) * 1000 - 32 * day, Number(END) * 1000 + day])
    expect(ranges[2]![1]! - ranges[2]![0]!).toBe(33 * day)
    expect(ranges[2]![1]).toBeLessThanOrEqual(Date.now() + 2 * day)
  })

  it('does not merge different athletes or windows', async () => {
    await notify()
    await notify({ userid: '22' })
    await notify({ enddate: '1773273600' })
    expect(new Set([keyOf(0), keyOf(1), keyOf(2)]).size).toBe(3)
  })

  it('asks for the notification again when the sync could not be started', async () => {
    add.mockRejectedValue(new Error('redis down'))
    await expect(notify()).rejects.toMatchObject({ statusCode: 503 })
    expect(updateWebhookStatus).toHaveBeenLastCalledWith('log-1', 'FAILED', 'redis down')
  })

  it.each([
    ['a non-numeric start', { startdate: 'yesterday' }],
    ['a non-numeric end', { enddate: '17731872x' }],
    ['an out-of-range end', { enddate: '9'.repeat(20) }],
    ['an end before the start', { startdate: END, enddate: START }]
  ])('marks %s as FAILED and still answers OK', async (_case, fields) => {
    await expect(notify(fields)).resolves.toBe('OK')
    expect(add).not.toHaveBeenCalled()
    expect(updateWebhookStatus).toHaveBeenCalledExactlyOnceWith(
      'log-1',
      'FAILED',
      'Invalid date range'
    )
  })

  it('logs incoming notifications as PROCESSING so the worker SQL poller does not claim them', async () => {
    await expect(notify()).resolves.toBe('OK')
    expect(logWebhookRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'withings',
        eventType: 'NOTIFICATION',
        status: 'PROCESSING'
      })
    )
  })
})
