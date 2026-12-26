import { afterAll, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/coaching', () => ({
  getEffectiveUserId: vi.fn(async () => 'user-1')
}))

const window = (hoursFromNow: number, meal?: number) => ({
  dateKey: '2026-03-10',
  endTime: new Date(Date.now() + hoursFromNow * 3600000).toISOString(),
  targetCarbs: 57,
  targetProtein: 30,
  isLocked: meal !== undefined,
  planMealId: meal === undefined ? null : `meal-${hoursFromNow}`,
  lockedMeal: meal === undefined ? null : { totals: { carbs: meal, protein: 20 } }
})

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    getUpcomingFuelingWindows: vi.fn(async () => [
      window(-6, 40),
      window(-3),
      window(2, 50),
      window(5)
    ])
  }
}))

describe('GET /api/nutrition/upcoming-plan', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the figures of the whole day after windows have ended', async () => {
    const handler = (await import('../../../../../server/api/nutrition/upcoming-plan.get')).default

    const result = await handler({} as any)

    expect(result.windows).toHaveLength(2)
    expect(result.days).toEqual([
      {
        dateKey: '2026-03-10',
        totalCarbs: 228,
        totalProtein: 120,
        plannedCarbs: 90,
        plannedProtein: 40
      }
    ])
  })

  it('counts a window on the day it is eaten', async () => {
    const { metabolicService } =
      await import('../../../../../server/utils/services/metabolicService')
    vi.mocked(metabolicService.getUpcomingFuelingWindows).mockResolvedValueOnce([
      window(1),
      { ...window(2, 40), dateKey: '2026-03-11', eatingDateKey: '2026-03-10' }
    ] as any)
    const handler = (await import('../../../../../server/api/nutrition/upcoming-plan.get')).default

    const { days } = await handler({} as any)

    expect(days).toMatchObject([{ dateKey: '2026-03-10', totalCarbs: 114, plannedCarbs: 40 }])
  })
})
