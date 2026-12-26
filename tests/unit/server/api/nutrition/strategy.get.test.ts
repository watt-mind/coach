import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => undefined)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ uiLanguage: 'de', language: 'English' })) }
  }
}))
vi.mock('../../../../../server/utils/services/remediationService', () => ({
  remediationService: { getActiveFuelingOverride: vi.fn(async () => null) }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlansForRange: vi.fn(async (_user: string, from: Date) => {
      const plan = { dailyTotals: { fuelState: 1, carbs: 200 }, windows: [] }
      return new Map(
        Array.from({ length: 7 }, (_, i) => {
          const day = new Date(from)
          day.setUTCDate(from.getUTCDate() + i)
          return [day.toISOString().slice(0, 10), { plan }]
        })
      )
    }),
    getWaveRange: vi.fn(async () => ({ currentHydrationDebtMl: 1500 }))
  }
}))

describe('GET /api/nutrition/strategy', () => {
  it("writes the summary in the athlete's language", async () => {
    const handler = (await import('../../../../../server/api/nutrition/strategy.get')).default
    const result: any = await handler({} as any)

    expect(result.summary).toContain(
      'Tage mit gezielter Energiezufuhr in deiner kommenden Woche: 0.'
    )
    expect(result.summary).toContain('Mäßiges Flüssigkeitsdefizit von 1500 ml.')
    expect(result.summary).not.toMatch(/upcoming week|fluid debt/i)
  })
})
