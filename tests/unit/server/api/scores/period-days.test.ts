import { beforeEach, describe, expect, it, vi } from 'vitest'

const { nutrition, workouts, queryRaw } = vi.hoisted(() => ({
  nutrition: vi.fn(async (): Promise<unknown[]> => []),
  workouts: vi.fn(async (): Promise<unknown[]> => []),
  queryRaw: vi.fn(async (_query: { values: unknown[] }) => [])
}))

vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: any) => fn,
  getQuery: () => ({ days: '7' })
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getQuery', () => ({ days: '7' }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'a@example.com' } }))
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    userNutritionSettings: { findUnique: vi.fn(async () => null) },
    $queryRaw: queryRaw,
    user: {
      findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'Pacific/Honolulu' }))
    }
  }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: nutrition }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: workouts, count: vi.fn(async () => 0) }
}))

vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn(async () => ({}))
}))
vi.mock('../../../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi.fn(async () => ({}))
}))
vi.stubGlobal('readBody', async () => ({ days: 7, summary: { total: 1 } }))

describe('a seven-day period', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // 25 December in Honolulu
    vi.setSystemTime(new Date('2026-12-25T20:00:00Z'))
    return () => vi.useRealTimers()
  })

  it('covers seven nutrition days, today included', async () => {
    const handler = (await import('../../../../../server/api/scores/nutrition-trends.get'))
      .default as any
    await handler({})

    expect(nutrition).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startDate: new Date('2026-12-19T00:00:00Z'),
        endDate: new Date('2026-12-25T00:00:00Z')
      })
    )
  })

  it('explains nutrition trends from logged days up to today', async () => {
    const handler = (
      await import('../../../../../server/api/scores/nutrition-trends-explanation.post')
    ).default as any
    await handler({})

    expect(nutrition).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({
        startDate: new Date('2026-12-19T00:00:00Z'),
        endDate: new Date('2026-12-25T00:00:00Z'),
        where: { OR: expect.arrayContaining([{ carbs: { gt: 0 } }]) }
      })
    )
  })

  it('has no average of nutrition scores that no day has (CW-1428)', async () => {
    const handler = (await import('../../../../../server/api/scores/nutrition-trends.get'))
      .default as any
    nutrition.mockResolvedValueOnce([
      { overallScore: 8, qualityScore: 6, hydrationScore: null },
      { overallScore: 6, qualityScore: null, hydrationScore: null }
    ])
    expect((await handler({})).summary).toMatchObject({
      total: 2,
      avgOverall: 7,
      avgQuality: 6,
      avgHydration: null
    })
    expect((await handler({})).summary).toMatchObject({ total: 0, avgOverall: null })
  })

  const firstMoment = new Date('2026-12-19T10:00:00Z')

  it("starts activity highlights at the athlete's midnight six days ago", async () => {
    workouts.mockResolvedValue(
      [firstMoment, new Date(firstMoment.getTime() - 1)].map((date) => ({ date, durationSec: 60 }))
    )
    const handler = (await import('../../../../../server/api/activity/highlights.get'))
      .default as any

    expect(JSON.stringify(await handler({}))).toContain('"workoutCount":1')
  })

  it("starts efficiency trends at the athlete's midnight six days ago", async () => {
    const handler = (await import('../../../../../server/api/scores/efficiency-trends.get'))
      .default as any
    await handler({})

    expect(queryRaw.mock.calls[0]![0].values).toContainEqual(firstMoment)
  })
})
