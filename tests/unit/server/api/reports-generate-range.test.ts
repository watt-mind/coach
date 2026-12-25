import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const create = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('readBody', async (event: any) => event.body)
  return vi.fn(async (_args: any) => ({ id: 'report-1' }))
})
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../server/utils/db', () => ({ prisma: { report: { create } } }))
vi.mock('../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: async () => ({ id: 'run-1' })
}))
vi.mock('../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

describe('custom report of the last N days', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('counts today as one of them', async () => {
    const { default: handler } = await import('../../../../server/api/reports/generate.post')

    await handler({
      body: { type: 'CUSTOM', config: { timeframeType: 'days', days: 1 } }
    } as any)

    expect(create.mock.calls[0]![0].data.dateRangeStart).toEqual(new Date('2026-12-25T00:00:00Z'))
  })

  it.each([
    ['LAST_3_NUTRITION', '2026-12-23T00:00:00Z'],
    ['LAST_7_NUTRITION', '2026-12-19T00:00:00Z']
  ])('starts %s with today among its days', async (type, start) => {
    create.mockClear()
    const { default: handler } = await import('../../../../server/api/reports/generate.post')

    await handler({ body: { type } } as any)

    expect(create.mock.calls[0]![0].data.dateRangeStart).toEqual(new Date(start))
  })
})
