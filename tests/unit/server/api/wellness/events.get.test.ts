import { beforeEach, describe, expect, it, vi } from 'vitest'

const { overlays } = vi.hoisted(() => ({ overlays: vi.fn(async (..._args: any[]) => []) }))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(async () => 'UTC'),
  getUserLocalDate: vi.fn(() => new Date('2026-03-11T00:00:00Z')),
  getStartOfYearUTC: vi.fn(() => new Date('2026-01-01T00:00:00Z'))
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
  beforeEach(() => vi.clearAllMocks())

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
