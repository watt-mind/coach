import { describe, expect, it, vi } from 'vitest'

const stored: Record<string, unknown> = {
  id: 'n1',
  date: new Date('2026-12-26T00:00:00Z'),
  fuelingPlan: null,
  waterMl: 500,
  notes: 'Felt hungry after the long ride',
  notesUpdatedAt: new Date('2026-12-26T18:00:00Z')
}

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)
vi.stubGlobal('getQuery', () => ({}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    // Like the database: only the selected columns come back.
    getForUser: vi.fn(async (_userId: string, { select }: any) => [
      Object.fromEntries(Object.entries(stored).filter(([key]) => !select || select[key]))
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
  it('returns the day notes, which the mobile app edits from this list', async () => {
    const handler = (await import('../../../../../server/api/nutrition/index.get')).default
    const result: any = await handler({} as any)

    expect(result.nutrition[0]).toMatchObject({
      notes: stored.notes,
      notesUpdatedAt: stored.notesUpdatedAt
    })
  })
})
