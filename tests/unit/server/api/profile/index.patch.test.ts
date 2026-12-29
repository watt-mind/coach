import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requireAuth } from '../../../../../server/utils/auth-guard'

const {
  findUnique,
  updateMetrics,
  recordProfileMetrics,
  readBodyMock,
  applySportThresholdChanges,
  deleteSettings
} = vi.hoisted(() => ({
  applySportThresholdChanges: vi.fn(),
  deleteSettings: vi.fn(),
  findUnique: vi.fn(),
  updateMetrics: vi.fn(),
  recordProfileMetrics: vi.fn(),
  readBodyMock: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn().mockResolvedValue([]) }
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
  prisma: {
    user: { findUnique, update: vi.fn() },
    $transaction: (run: any) => run({ $queryRaw: vi.fn() })
  }
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: {
    updateMetrics,
    updateFuelingPlans: vi.fn(),
    applySportThresholdChanges
  }
}))
vi.mock('../../../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordProfileMetrics }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: vi.fn().mockResolvedValue([]),
    getDefault: vi.fn(),
    upsertSettings: vi.fn().mockResolvedValue([]),
    deleteSettings
  }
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

describe('PATCH /api/profile checks what was entered', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({ name: 'Ana', weight: 635, height: 180 })
  })

  it('measures the new weight before the fueling plans are recalculated', async () => {
    await patch({ weight: 71 })

    expect(recordProfileMetrics.mock.invocationCallOrder[0]).toBeLessThan(
      updateMetrics.mock.invocationCallOrder[0]!
    )
  })

  it.each([
    [{ weight: 610 }, 'Weight'],
    [{ weight: 6.1 }, 'Weight'],
    [{ weight: 1400, weightUnits: 'Pounds' }, 'Weight'],
    [{ height: 18 }, 'Height'],
    [{ height: -180 }, 'Height'],
    [{ dob: '2999-01-01' }, 'date of birth'],
    [{ dob: 'soon' }, 'date of birth'],
    [{ ftp: -200 }, 'FTP'],
    [{ restingHr: 5 }, 'Resting heart rate'],
    [{ weight: 71, sportSettings: [{ types: ['Ride'], maxHr: 999 }] }, 'Maximum heart rate'],
    [{ name: '' }, 'name'],
    [{ name: '   ' }, 'name'],
    [{ name: null }, 'name']
  ])('rejects %j and saves nothing', async (body, message) => {
    await expect(patch(body)).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining(message)
    })
    expect(updateMetrics).not.toHaveBeenCalled()
    expect(recordProfileMetrics).not.toHaveBeenCalled()
  })

  it('lets an old odd weight come back unchanged, and an account without a name stay so', async () => {
    findUnique.mockResolvedValue({ name: null, weight: 635, height: 180 })

    await expect(patch({ name: '', weight: 635 })).resolves.toBeUndefined()
    expect(updateMetrics).toHaveBeenCalled()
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

describe('PATCH /api/profile sport profile removal', () => {
  it('follows up on the thresholds after the profile is gone', async () => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({ weight: 70 })
    readBodyMock.mockResolvedValue({ deletedSportSettingIds: ['ride'] })
    const handler = (await import('../../../../../server/api/profile/index.patch')).default

    await handler({} as any)

    expect(deleteSettings).toHaveBeenCalledWith('user-1', ['ride'])
    expect(applySportThresholdChanges).toHaveBeenCalledOnce()
    expect(deleteSettings.mock.invocationCallOrder[0]!).toBeLessThan(
      applySportThresholdChanges.mock.invocationCallOrder[0]!
    )
  })
})

describe('PATCH /api/profile while a coach acts as the athlete', () => {
  const send = async (body: Record<string, unknown>) => {
    vi.mocked(requireAuth).mockResolvedValueOnce({
      id: 'user-1',
      visibility: 'Private',
      teamVisibility: 'COACHES'
    } as any)
    readBodyMock.mockResolvedValue(body)
    const handler = (await import('../../../../../server/api/profile/index.patch')).default as any
    return handler({ context: { session: { user: { isCoaching: true } } } })
  }

  it('leaves who sees the data to the athlete, and saves the rest', async () => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({ weight: 70 })

    await expect(send({ visibility: 'Public', name: 'New' })).rejects.toMatchObject({
      statusCode: 403
    })
    await expect(send({ teamVisibility: 'TEAMMATES' })).rejects.toMatchObject({ statusCode: 403 })
    await expect(send({ visibility: 'Private', name: 'New' })).resolves.toMatchObject({
      success: true
    })
  })
})
