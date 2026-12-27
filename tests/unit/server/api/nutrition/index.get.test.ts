import { describe, expect, it, vi } from 'vitest'

const stored: Record<string, unknown> = {
  id: 'nutrition-1',
  userId: 'user-1',
  date: new Date('2026-12-26T00:00:00Z'),
  calories: 2400,
  notes: 'Felt hungry after the long ride',
  notesUpdatedAt: new Date('2026-12-26T18:00:00Z')
}

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', (event: any) => event.query)
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { llmUsage: { findMany: vi.fn(async () => []) } }
}))
vi.mock('../../../../../server/utils/nutrition/canonical-targets', () => ({
  applyCanonicalNutritionTargets: (row: any) => row
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    // Like the database: only the selected columns come back.
    getForUser: vi.fn(async (_userId: string, { select }: any) => [
      Object.fromEntries(Object.entries(stored).filter(([key]) => !select || select[key]))
    ])
  }
}))

describe('GET /api/nutrition', () => {
  it('returns the day notes, which the mobile app edits from this list', async () => {
    const { default: handler } = await import('../../../../../server/api/nutrition/index.get')
    const { nutrition } = await (handler as any)({ query: {} })

    expect(nutrition[0]).toMatchObject({
      date: '2026-12-26',
      notes: stored.notes,
      notesUpdatedAt: stored.notesUpdatedAt
    })
  })
})
