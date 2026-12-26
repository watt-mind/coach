import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('getQuery', () => ({}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn(async () => [
      { id: 'n1', date: new Date('2026-12-26T00:00:00Z'), fuelingPlan: null, waterMl: 500 }
    ])
  }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ nutritionTrackingEnabled: true })) },
    llmUsage: { findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlansForRange: vi.fn(
      async () =>
        new Map([
          [
            '2026-12-26',
            { plan: { dailyTotals: { calories: 2500, protein: 140, carbs: 300, fat: 70 } } }
          ]
        ])
    )
  }
}))

describe('GET /api/nutrition', () => {
  it('gives a day that began with water its targets', async () => {
    const handler = (await import('../../../../../server/api/nutrition/index.get')).default
    const result: any = await handler({} as any)

    expect(result.nutrition[0]).toMatchObject({
      date: '2026-12-26',
      waterMl: 500,
      caloriesGoal: 2500,
      carbsGoal: 300
    })
  })
})
