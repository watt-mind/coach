import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { overlays } = vi.hoisted(() => ({ overlays: vi.fn(async (..._args: any[]) => []) }))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../../../server/utils/services/wellnessEventService', () => ({
  getWellnessEventOverlaysForUser: overlays
}))

const startOf = async (days?: string) => {
  const { default: handler } = await import('../../../../../server/api/wellness/events.get')
  await (handler as any)({ query: { days } })
  return overlays.mock.lastCall![1].startDate.toISOString().slice(0, 10)
}

describe('GET /api/wellness/events days', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers().setSystemTime(new Date('2026-03-11T00:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('starts YTD on January 1 for an athlete already in the new year in Tokyo', async () => {
    const dates = await import('../../../../../server/utils/date')
    vi.setSystemTime(new Date('2026-12-31T16:00:00Z'))
    vi.mocked(dates.getUserTimezone).mockResolvedValueOnce('Asia/Tokyo')
    expect(await startOf('YTD')).toBe('2027-01-01')
    expect(overlays.mock.lastCall![1].endDate).toEqual(new Date('2027-01-01T23:59:59.999Z'))
  })

  it.each([
    [undefined, '2026-02-09'],
    ['abc', '2026-02-09'],
    ['7', '2026-03-04'],
    ['0', '2026-03-10'],
    ['-5', '2026-03-10'],
    ['1000000', '2016-03-13'],
    ['YTD', '2026-01-01']
  ])('days=%s starts on %s', async (days, expected) => {
    expect(await startOf(days)).toBe(expected)
  })
})

it('keeps the last 3650 days back from the requested end for long historical ranges', async () => {
  const { default: handler } = await import('../../../../../server/api/wellness/events.get')
  await (handler as any)({
    query: { startDate: '2000-01-01', endDate: '2025-03-11T23:59:59.999Z' }
  })
  expect(overlays.mock.lastCall![1]).toEqual({
    startDate: new Date('2015-03-14T00:00:00Z'),
    endDate: new Date('2025-03-11T23:59:59.999Z')
  })
})
it.each([
  ['2026-03-10', '2026-03-09'],
  ['2026-02-30', '2026-03-11']
])('rejects invalid boundaries %s to %s', async (startDate, endDate) => {
  const { default: handler } = await import('../../../../../server/api/wellness/events.get')
  await expect((handler as any)({ query: { startDate, endDate } })).rejects.toMatchObject({
    statusCode: 400
  })
})
