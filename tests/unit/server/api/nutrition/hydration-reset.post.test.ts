import { describe, expect, it, vi } from 'vitest'

import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { calculateEnergyTimeline } from '../../../../../server/utils/nutrition-domain/metabolic-simulation'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { upsert: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    getMetabolicStateForDate: vi.fn(async () => ({
      startingGlycogen: 70,
      startingFluid: 1500
    }))
  }
}))

describe('hydration reset', () => {
  it('stores the moment of the reset on today', async () => {
    const handler = (await import('../../../../../server/api/nutrition/hydration-reset.post'))
      .default as any

    await handler({})

    const [, , create, update] = vi.mocked(nutritionRepository.upsert).mock.calls[0]!
    expect(create.hydrationResetAt).toBeInstanceOf(Date)
    expect(update.hydrationResetAt).toBeInstanceOf(Date)
    // The hours before the reset keep their debt
    expect(create.startingFluidDeficit).toBe(1500)
    expect(update.startingFluidDeficit).toBe(1500)
  })

  it('drops the debt carried into the day from the moment of the reset', () => {
    const simulate = (hydrationResetAt: Date | null) =>
      calculateEnergyTimeline(
        { date: '2026-07-20', carbsGoal: 300, hydrationResetAt },
        [],
        { weight: 70 },
        'UTC',
        undefined,
        { startingFluidDeficit: 10000, now: new Date('2026-07-21T00:00:00Z') }
      )

    const without = simulate(null)
    const reset = simulate(new Date('2026-07-20T06:05:00Z'))
    const atSix = (points: typeof reset) => points.find((p) => p.time === '06:00')!.fluidDeficit
    const later = reset.find((p) => p.time === '06:15')!.fluidDeficit

    expect(atSix(reset)).toBe(atSix(without))
    expect(later).toBe(0)
    expect(reset.at(-1)!.fluidDeficit).toBeLessThan(100)
    expect(without.at(-1)!.fluidDeficit).toBeGreaterThan(1000)
  })
})
