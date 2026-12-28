import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { findMany, query } = vi.hoisted(() => ({ findMany: vi.fn(), query: vi.fn() }))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { athleteJourneyEvent: { findMany } }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: async () => 'America/Los_Angeles'
}))
vi.mock('../../../../../server/utils/repositories/dailyCheckinRepository', () => ({
  dailyCheckinRepository: { getHistoryDetailed: async () => [] }
}))
vi.mock('../../../../../server/utils/services/wellnessEventService', () => ({
  getWellnessEventOverlaysForUser: async () => []
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('getQuery', query)

describe('GET /api/recovery-context', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // The evening of 20 July in Los Angeles
    vi.setSystemTime(new Date('2026-07-21T04:30:00Z'))
    findMany.mockResolvedValue([])
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    [{ days: '1' }, '2026-07-20T07:00:00.000Z'],
    [{ days: '14' }, '2026-07-07T07:00:00.000Z'],
    [{ days: 'YTD' }, '2026-01-01T08:00:00.000Z']
  ])('covers whole days of the athlete up to tonight for %o', async (params, start) => {
    query.mockReturnValue(params)
    const handler = (await import('../../../../../server/api/recovery-context.get')).default as any
    await handler({})

    const { gte, lte } = findMany.mock.lastCall![0].where.timestamp
    expect(gte.toISOString()).toBe(start)
    expect(lte.toISOString()).toBe('2026-07-21T06:59:59.999Z')
  })
})
