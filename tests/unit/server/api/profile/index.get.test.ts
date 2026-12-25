import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { bodyMetricResolver } from '../../../../../server/utils/services/bodyMetricResolver'

const { prismaMock } = vi.hoisted(() => {
  const prismaObj = {
    user: {
      findUnique: vi.fn()
    }
  }
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('createError', (err: any) => err)
  vi.stubGlobal('prisma', prismaObj)
  return { prismaMock: prismaObj }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn()
  }
}))

describe('GET /api/profile', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('selects dashboardSettings and passes it to bodyMetricResolver in parallel with sportSettings', async () => {
    const dashboardSettings = { bodyMetrics: { preferredSources: { weight: 'withings' } } }
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      name: 'Athlete',
      email: 'athlete@example.com',
      weight: 70,
      weightUnits: 'Kilograms',
      weightSourceMode: 'AUTO',
      dashboardSettings,
      dob: null,
      accounts: [],
      integrations: [],
      personalBests: []
    })
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([
      { isDefault: true, ftp: 280, maxHr: 190, lthr: 170, restingHr: 50 }
    ] as any)
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({
      value: 69.5,
      source: { type: 'wellness', source: 'withings', label: 'Withings', date: null }
    } as any)

    const handler = (await import('../../../../../server/api/profile/index.get')).default as any
    const result = await handler({})

    expect(bodyMetricResolver.resolveEffectiveWeight).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        weight: 70,
        weightSourceMode: 'AUTO',
        weightUnits: 'Kilograms',
        dashboardSettings
      })
    )
    expect(result.profile.effectiveWeight).toBe(69.5)
    expect(result.profile.ftp).toBe(280)
  })
})
