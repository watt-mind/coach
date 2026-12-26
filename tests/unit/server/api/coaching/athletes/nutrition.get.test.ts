import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { enabled, plan } = vi.hoisted(() => ({ enabled: vi.fn(), plan: vi.fn() }))

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
})
vi.stubGlobal('getValidatedRouterParams', async () => ({ id: 'athlete-1' }))

vi.mock('../../../../../../server/utils/coaching-auth', () => ({
  requireCoachAccessToAthlete: vi.fn()
}))
vi.mock('../../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({ sodiumTarget: 750 }))
}))
vi.mock('../../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: enabled
}))
vi.mock('../../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlansForRange: plan }
}))

const get = async () => {
  const handler = (
    await import('../../../../../../server/api/coaching/athletes/[id]/nutrition.get')
  ).default as (event: unknown) => Promise<any>
  return handler({})
}

describe('GET coaching athlete nutrition', () => {
  afterAll(() => vi.unstubAllGlobals())
  beforeEach(() => {
    vi.clearAllMocks()
    plan.mockResolvedValue(new Map())
  })

  it('calculates nothing for an athlete with nutrition tracking off', async () => {
    enabled.mockResolvedValue(false)

    await expect(get()).resolves.toMatchObject({
      nutritionTrackingEnabled: false,
      targets: null,
      upcomingFuelingPlan: []
    })
    expect(plan).not.toHaveBeenCalled()
  })

  it('names the sodium target as a concentration and batches the 7-day fueling lookup', async () => {
    enabled.mockResolvedValue(true)

    await expect(get()).resolves.toMatchObject({ targets: { sodiumTargetMgPerLiter: 750 } })
    expect(plan).toHaveBeenCalledTimes(1)
  })
})
