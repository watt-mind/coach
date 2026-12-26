import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findUnique, updateMetrics, recordProfileMetrics, readBodyMock } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMetrics: vi.fn(),
  recordProfileMetrics: vi.fn(),
  readBodyMock: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/userRepository', () => ({
  userRepository: { update: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn(async (_id, { weight }) => ({
      value: weight,
      source: { type: 'profile' }
    }))
  }
}))
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', readBodyMock)
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))
vi.stubGlobal('prisma', { user: { findUnique, update: vi.fn() } })
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique, update: vi.fn() } }
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { updateMetrics }
}))
vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordProfileMetrics }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn().mockResolvedValue([]) }
}))

async function patch(body: Record<string, unknown>) {
  readBodyMock.mockResolvedValue(body)
  const handler = (await import('../../../../../server/api/profile/index.patch')).default
  await handler({} as any)
  return updateMetrics.mock.calls[0]![1].weight
}

describe('PATCH /api/profile weight', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({ weight: 70, weightUnits: 'Pounds' })
  })

  it('logs weight on the day in the newly selected zone', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-29T04:00Z') })
    try {
      await patch({ timezone: 'Asia/Tokyo', weight: 71 })
      expect(updateMetrics.mock.calls[0]![1].date).toEqual(new Date('2026-03-29'))
    } finally {
      vi.useRealTimers()
    }
  })
  it('returns the newly resolved effective weight after a save', async () => {
    readBodyMock.mockResolvedValue({ weight: 160, weightUnits: 'Pounds' })
    findUnique.mockResolvedValueOnce({ weight: 70 }).mockResolvedValueOnce({ weight: 72.57 })
    const handler = (await import('../../../../../server/api/profile/index.patch')).default
    expect((await handler({} as any)).profile).toMatchObject({
      effectiveWeight: 72.57,
      effectiveWeightSource: { type: 'profile' }
    })
  })
  it('reads a weight without a unit as kilograms, whatever the display preference', async () => {
    expect(await patch({ weight: 71 })).toBe(71)
  })

  it('converts a weight sent in pounds', async () => {
    expect(await patch({ weight: 160, weightUnits: 'Pounds' })).toBeCloseTo(72.57, 2)
  })

  it('records no measurement for the stored weight sent back', async () => {
    expect(await patch({ weight: 154.324, weightUnits: 'Pounds' })).toBeUndefined()
    expect(recordProfileMetrics).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/profile sport settings', () => {
  it('rejects the edit of a deleted profile before saving anything (CW-1349)', async () => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({ weight: 70, weightUnits: 'Kilograms' })

    await expect(
      patch({ weight: 71, sportSettings: [{ id: 'deleted', types: ['Ride'] }] })
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(updateMetrics).not.toHaveBeenCalled()
  })
})
