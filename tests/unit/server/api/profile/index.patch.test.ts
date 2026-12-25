import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getUserTimezone, invalidateUserTimezoneCache } from '../../../../../server/utils/date'

const { findUnique, updateUser, updateMetrics, recordProfileMetrics, readBodyMock } = vi.hoisted(
  () => ({
    findUnique: vi.fn(),
    updateUser: vi.fn(),
    updateMetrics: vi.fn(),
    recordProfileMetrics: vi.fn(),
    readBodyMock: vi.fn()
  })
)

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', readBodyMock)
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))
vi.stubGlobal('prisma', { user: { findUnique, update: updateUser } })
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique, update: updateUser } }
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
    invalidateUserTimezoneCache()
    findUnique.mockResolvedValue({ weight: 70, weightUnits: 'Pounds', timezone: 'Europe/Budapest' })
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

  it('clears the cached user timezone when timezone changes', async () => {
    expect(await getUserTimezone('user-1')).toBe('Europe/Budapest')
    expect(findUnique).toHaveBeenCalledTimes(1)

    await patch({ timezone: 'America/New_York' })

    findUnique.mockResolvedValue({ timezone: 'America/New_York' })
    expect(await getUserTimezone('user-1')).toBe('America/New_York')
    expect(updateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({ timezone: 'America/New_York' })
      })
    )
  })
})
