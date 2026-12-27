import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { tasks } from '@trigger.dev/sdk/v3'

const prismaMock = vi.hoisted(() => ({
  integration: {
    findUnique: vi.fn(),
    findFirst: vi.fn()
  }
}))

const resolveProviderSyncBlockMock = vi.hoisted(() => vi.fn())
const resolveSyncAllBlockMock = vi.hoisted(() => vi.fn())

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).data = err.data
  return error
})
vi.stubGlobal('prisma', prismaMock)

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDate: vi.fn(() => new Date('2026-03-10T00:00:00.000Z'))
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  tasks: {
    trigger: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

vi.mock('../../../../../server/utils/integration-sync-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../../server/utils/integration-sync-guard')>()
  return {
    ...actual,
    resolveProviderSyncBlock: resolveProviderSyncBlockMock,
    resolveSyncAllBlock: resolveSyncAllBlockMock
  }
})

const getHandler = async () => {
  const mod = await import('../../../../../server/api/integrations/sync.post')
  return mod.default
}

describe('POST /api/integrations/sync', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-03-10T12:00:00.000Z'), toFake: ['Date'] })
    vi.clearAllMocks()
    process.env.TASK_QUEUE_DRIVER = 'trigger'
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(tasks.trigger).mockResolvedValue({ id: 'job-1' } as any)
    resolveProviderSyncBlockMock.mockResolvedValue({ blocked: false })
    resolveSyncAllBlockMock.mockResolvedValue({ blocked: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns 409 when the provider integration is actively syncing', async () => {
    const handler = await getHandler()

    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'integration-1',
      provider: 'strava',
      syncStatus: 'SYNCING'
    })
    resolveProviderSyncBlockMock.mockResolvedValue({
      blocked: true,
      provider: 'strava',
      reason: 'provider'
    })

    await expect(
      handler({
        body: { provider: 'strava' }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('strava sync is already in progress'),
      data: {
        code: 'SYNC_IN_PROGRESS',
        provider: 'strava',
        reason: 'provider'
      }
    })

    expect(tasks.trigger).not.toHaveBeenCalled()
  })

  it('returns 409 for sync-all when any integration is actively syncing', async () => {
    const handler = await getHandler()

    resolveSyncAllBlockMock.mockResolvedValue({
      blocked: true,
      provider: 'oura',
      reason: 'provider'
    })

    await expect(
      handler({
        body: { provider: 'all' }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('oura sync is already in progress'),
      data: {
        code: 'SYNC_IN_PROGRESS',
        provider: 'oura',
        reason: 'provider'
      }
    })

    expect(tasks.trigger).not.toHaveBeenCalled()
  })

  it('returns 409 for sync-all when ingest-all is already running', async () => {
    const handler = await getHandler()

    resolveSyncAllBlockMock.mockResolvedValue({
      blocked: true,
      provider: 'oura',
      reason: 'ingest-all'
    })

    await expect(
      handler({
        body: { provider: 'all' }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('all connected apps'),
      data: {
        code: 'SYNC_IN_PROGRESS',
        provider: 'oura',
        reason: 'ingest-all'
      }
    })

    expect(tasks.trigger).not.toHaveBeenCalled()
  })

  it('starts a new run for another range or an immediate retry after completion', async () => {
    const handler = await getHandler()
    const retained = new Map<string, string>()
    let jobs = 0
    vi.mocked(tasks.trigger).mockImplementation(async (_task, _payload, options: any) => {
      const key = options?.idempotencyKey
      if (key && retained.has(key)) return { id: retained.get(key) } as any
      const id = 'run_' + ++jobs
      if (key) retained.set(key, id)
      return { id } as any
    })
    const sync = (days: number) => handler({ body: { provider: 'all', days } } as any)
    const a = await sync(7),
      b = await sync(30),
      retry = await sync(30)
    expect(a.jobId).not.toBe(b.jobId)
    expect(b.jobId).not.toBe(retry.jobId)
  })
  it('shares concurrent dispatches only for the same range', async () => {
    const handler = await getHandler()
    const pending = Promise.withResolvers<any>()
    vi.mocked(tasks.trigger).mockReturnValue(pending.promise)
    const sync = (days: number) => handler({ body: { provider: 'all', days } } as any)
    const requests = [sync(7), sync(7), sync(30)]
    await vi.waitFor(() => expect(tasks.trigger).toHaveBeenCalledTimes(2))
    pending.resolve({ id: 'job-1' })
    await Promise.all(requests)
    expect(tasks.trigger).toHaveBeenCalledTimes(2)
  })
  it('starts sync-all after stale sync status is cleared', async () => {
    const handler = await getHandler()

    resolveSyncAllBlockMock.mockResolvedValue({ blocked: false })

    const response = await handler({
      body: { provider: 'all' }
    } as any)

    expect(response).toMatchObject({
      success: true,
      provider: 'all'
    })
    expect(tasks.trigger).toHaveBeenCalledWith(
      'ingest-all',
      expect.objectContaining({ userId: 'user-1', manualSync: true }),
      expect.any(Object)
    )
  })

  it('dispatches the Liftosaur ingestion task with the default date window', async () => {
    const handler = await getHandler()
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'integration-liftosaur',
      provider: 'liftosaur',
      syncStatus: 'SUCCESS'
    })

    const response = await handler({ body: { provider: 'liftosaur' } } as any)

    expect(response).toMatchObject({ success: true, provider: 'liftosaur' })
    expect(tasks.trigger).toHaveBeenCalledWith(
      'ingest-liftosaur',
      expect.objectContaining({
        userId: 'user-1',
        startDate: '2025-12-10T00:00:00.000Z',
        endDate: '2026-03-10T12:00:00.000Z'
      }),
      expect.any(Object)
    )
  })

  it.each([
    ['strava', '2026-03-10T12:00:00.000Z'],
    ['whoop', '2026-03-10T12:00:00.000Z'],
    ['yazio', '2026-03-10T00:00:00.000Z'],
    ['oura', '2026-03-11T00:00:00.000Z'],
    ['intervals', '2026-04-09T00:00:00.000Z']
  ])('ends a sync of %s at %s', async (provider, endDate) => {
    const handler = await getHandler()
    prismaMock.integration.findUnique.mockResolvedValue({ id: 'integration-1', provider })

    await handler({ body: { provider } } as any)

    expect(vi.mocked(tasks.trigger).mock.calls[0]![1]).toMatchObject({ endDate })
  })

  it('sends Withings to its shared queue without a per-user concurrency key', async () => {
    const handler = await getHandler()
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'integration-withings',
      provider: 'withings',
      syncStatus: 'SUCCESS'
    })

    await handler({ body: { provider: 'withings' } } as any)

    expect(vi.mocked(tasks.trigger).mock.calls[0]![2]).not.toHaveProperty('concurrencyKey')
  })

  describe('Garmin ad-hoc pull compliance (CW-90)', () => {
    it('dispatches Garmin with the default 1-day recovery window when no override is given', async () => {
      const handler = await getHandler()
      prismaMock.integration.findUnique.mockResolvedValue({
        id: 'integration-garmin',
        provider: 'garmin',
        syncStatus: 'SUCCESS',
        lastSyncAt: null
      })

      const response = await handler({ body: { provider: 'garmin' } } as any)

      expect(response).toMatchObject({ success: true, provider: 'garmin' })
      expect(tasks.trigger).toHaveBeenCalledWith(
        'ingest-garmin',
        expect.objectContaining({
          userId: 'user-1',
          startDate: '2026-03-09T00:00:00.000Z',
          endDate: '2026-03-10T12:00:00.000Z'
        }),
        expect.any(Object)
      )
    })

    it('rejects a Garmin ad-hoc sync with 429 when the last sync is inside the cooldown window', async () => {
      const handler = await getHandler()
      const recentSync = new Date(Date.now() - 5 * 60 * 1000) // 5 minutes ago
      prismaMock.integration.findUnique.mockResolvedValue({
        id: 'integration-garmin',
        provider: 'garmin',
        syncStatus: 'SUCCESS',
        lastSyncAt: recentSync
      })

      await expect(handler({ body: { provider: 'garmin' } } as any)).rejects.toMatchObject({
        statusCode: 429,
        data: expect.objectContaining({ code: 'GARMIN_ADHOC_COOLDOWN', provider: 'garmin' })
      })

      expect(tasks.trigger).not.toHaveBeenCalled()
    })

    it('allows a Garmin ad-hoc sync once the cooldown window has elapsed', async () => {
      const handler = await getHandler()
      const oldSync = new Date(Date.now() - 20 * 60 * 1000) // 20 minutes ago, past the 15-minute cooldown
      prismaMock.integration.findUnique.mockResolvedValue({
        id: 'integration-garmin',
        provider: 'garmin',
        syncStatus: 'SUCCESS',
        lastSyncAt: oldSync
      })

      const response = await handler({ body: { provider: 'garmin' } } as any)

      expect(response).toMatchObject({ success: true, provider: 'garmin' })
      expect(tasks.trigger).toHaveBeenCalledTimes(1)
    })

    it('clamps a caller-supplied `days` override so Garmin ad-hoc pull cannot exceed the recovery-only window', async () => {
      const handler = await getHandler()
      prismaMock.integration.findUnique.mockResolvedValue({
        id: 'integration-garmin',
        provider: 'garmin',
        syncStatus: 'SUCCESS',
        lastSyncAt: null
      })

      const response = await handler({ body: { provider: 'garmin', days: 30 } } as any)

      expect(response).toMatchObject({ success: true, provider: 'garmin' })
      // Requested 30 days back, but the recovery-only bound caps it at 3 days
      // before "now" (2026-03-10T00:00:00.000Z per the mocked getUserLocalDate).
      expect(tasks.trigger).toHaveBeenCalledWith(
        'ingest-garmin',
        expect.objectContaining({
          userId: 'user-1',
          startDate: '2026-03-07T00:00:00.000Z',
          endDate: '2026-03-10T12:00:00.000Z'
        }),
        expect.any(Object)
      )
    })
  })

  it.each([
    [false, '2025-03-10T00:00:00.000Z'],
    [true, '2026-03-03T00:00:00.000Z']
  ])(
    'asks Intervals.icu for the first import until it succeeded (%s)',
    async (initialSyncCompleted, startDate) => {
      const handler = await getHandler()
      prismaMock.integration.findUnique.mockResolvedValue({
        id: 'integration-intervals',
        provider: 'intervals',
        initialSyncCompleted
      })

      await handler({ body: { provider: 'intervals' } } as any)

      expect(tasks.trigger).toHaveBeenCalledWith(
        'ingest-intervals',
        expect.objectContaining({ startDate }),
        expect.any(Object)
      )
    }
  )

  it('keeps a range the athlete picked during the first import', async () => {
    const handler = await getHandler()
    prismaMock.integration.findUnique.mockResolvedValue({
      id: 'integration-intervals',
      provider: 'intervals',
      initialSyncCompleted: false
    })

    await handler({ body: { provider: 'intervals', days: 30 } } as any)

    expect(tasks.trigger).toHaveBeenCalledWith(
      'ingest-intervals',
      expect.objectContaining({ startDate: '2026-02-08T00:00:00.000Z' }),
      expect.any(Object)
    )
  })
})
