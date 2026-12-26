import { afterAll, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/nutrition/active-feed.get'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('prisma', { activityRecommendation: { findFirst: async () => null } })
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: vi.fn().mockResolvedValue('Europe/Budapest')
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { getMealTargetContext: vi.fn().mockResolvedValue({}) }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn() }
}))

describe('GET /api/nutrition/active-feed', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['2026-03-29', '2026-03-29T10:00:00.000Z'],
    ['2026-10-25', '2026-10-25T11:00:00.000Z']
  ])('reads a stored HH:mm as clock time on %s', async (date, instant) => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { id: 'n1', date: new Date(`${date}T00:00:00Z`), lunch: [{ name: 'Rice', date: '12:00' }] }
    ] as any)

    const result: any = await (handler as any)({})

    expect(result.recentItems[0].loggedAt.toISOString()).toBe(instant)
  })

  it("reads Yazio's time without an offset as the athlete's local time", async () => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      {
        id: 'n1',
        date: new Date('2026-07-21T00:00:00Z'),
        lunch: [{ name: 'Rice', logged_at: '2026-07-21 12:00:00' }]
      }
    ] as any)

    const result: any = await (handler as any)({})

    expect(result.recentItems[0].loggedAt.toISOString()).toBe('2026-07-21T10:00:00.000Z')
  })
})
