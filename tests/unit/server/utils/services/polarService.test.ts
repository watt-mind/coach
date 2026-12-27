import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { polarService } from '../../../../../server/utils/services/polarService'
import {
  fetchPolarSleep,
  listPolarExercises,
  listPolarNightlyRecharges,
  listPolarSleeps
} from '../../../../../server/utils/polar'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../../../../../server/utils/repositories/wellnessRepository'
import {
  IntegrationAuthError,
  IntegrationProviderError
} from '../../../../../server/utils/integration-errors'

const { calculateWorkoutStress, prismaMock } = vi.hoisted(() => ({
  calculateWorkoutStress: vi.fn(),
  prismaMock: {
    integration: {
      findFirst: vi.fn(),
      update: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({ calculateWorkoutStress }))

vi.mock('../../../../../server/utils/polar', () => ({
  listPolarExercises: vi.fn(),
  listPolarSleeps: vi.fn(),
  fetchPolarSleep: vi.fn(),
  isCompletePolarSleep: vi.fn((entry) => 'sleep_score' in entry),
  listPolarNightlyRecharges: vi.fn(),
  normalizePolarNightlyRecharge: vi.fn((recharge) => ({ ...recharge })),
  normalizePolarSleep: vi.fn((sleep: { date: string }) => ({ date: sleep.date })),
  normalizePolarExercise: vi.fn((exercise: { id: string; calories?: number }) => ({
    externalId: exercise.id,
    calories: exercise.calories,
    rawJson: exercise,
    elevationGain: null
  })),
  ensureValidToken: vi.fn((integration) => integration)
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn(),
    getByExternalId: vi.fn(),
    create: vi.fn(),
    upsert: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { upsert: vi.fn(), getByDate: vi.fn() }
}))

const baseIntegration = {
  id: 'int-polar-1',
  userId: 'user-1',
  provider: 'polar',
  accessToken: 'token-abc',
  refreshToken: null,
  expiresAt: null,
  externalUserId: null,
  scope: null,
  lastSyncAt: null,
  syncStatus: null,
  errorMessage: null,
  initialSyncCompleted: false,
  ingestWorkouts: true,
  settings: {}
}

describe('polarService.syncUser sync status lifecycle', () => {
  beforeEach(() => {
    prismaMock.integration.findFirst.mockReset()
    prismaMock.integration.update.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('throws when the Polar integration is missing an access token', async () => {
    prismaMock.integration.findFirst.mockResolvedValue(null)

    await expect(polarService.syncUser('user-1')).rejects.toThrow('Polar integration not found')

    expect(prismaMock.integration.update).not.toHaveBeenCalled()
  })

  it('marks the integration SYNCING before ingesting, then SUCCESS with lastSyncAt on completion', async () => {
    prismaMock.integration.findFirst.mockResolvedValue({
      ...baseIntegration,
      settings: { ingestWellness: false }
    })
    prismaMock.integration.update.mockResolvedValue({})

    const syncExercisesSpy = vi.spyOn(polarService, 'syncExercises').mockResolvedValue(3)
    const syncSleepSpy = vi.spyOn(polarService, 'syncSleep').mockResolvedValue(0)
    const syncNightlyRechargeSpy = vi
      .spyOn(polarService, 'syncNightlyRecharge')
      .mockResolvedValue(0)

    const results = await polarService.syncUser('user-1')

    expect(results).toEqual({ exercises: 3, sleeps: 0, recharges: 0 })

    // First update call marks the integration as actively syncing.
    expect(prismaMock.integration.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'int-polar-1' },
      data: { syncStatus: 'SYNCING' }
    })

    // Final update call marks success and stamps lastSyncAt, clearing any prior error.
    const lastCall =
      prismaMock.integration.update.mock.calls[prismaMock.integration.update.mock.calls.length - 1]
    expect(lastCall[0]).toEqual({
      where: { id: 'int-polar-1' },
      data: {
        lastSyncAt: expect.any(Date),
        syncStatus: 'SUCCESS',
        errorMessage: null
      }
    })

    expect(syncExercisesSpy).toHaveBeenCalled()
    expect(syncSleepSpy).not.toHaveBeenCalled()
    expect(syncNightlyRechargeSpy).not.toHaveBeenCalled()
  })

  it('marks the integration FAILED with the error message and rethrows on failure', async () => {
    prismaMock.integration.findFirst.mockResolvedValue({
      ...baseIntegration,
      settings: { ingestWellness: false }
    })
    prismaMock.integration.update.mockResolvedValue({})

    vi.spyOn(polarService, 'syncExercises').mockRejectedValue(new Error('Polar API exploded'))

    await expect(polarService.syncUser('user-1')).rejects.toThrow('Polar API exploded')

    expect(prismaMock.integration.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'int-polar-1' },
      data: { syncStatus: 'SYNCING' }
    })

    expect(prismaMock.integration.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'int-polar-1' },
      data: {
        syncStatus: 'FAILED',
        errorMessage: 'Polar API exploded'
      }
    })
  })

  it('marks the integration FAILED with a fallback message when a non-Error value is thrown', async () => {
    prismaMock.integration.findFirst.mockResolvedValue({
      ...baseIntegration,
      settings: { ingestWellness: false }
    })
    prismaMock.integration.update.mockResolvedValue({})

    vi.spyOn(polarService, 'syncExercises').mockRejectedValue('a string rejection')

    await expect(polarService.syncUser('user-1')).rejects.toBe('a string rejection')

    expect(prismaMock.integration.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'int-polar-1' },
      data: {
        syncStatus: 'FAILED',
        errorMessage: 'Unknown error'
      }
    })
  })
})

describe('polarService.syncUser with a failing part', () => {
  const failure = (statusCode: number) =>
    new IntegrationProviderError({
      provider: 'polar',
      integrationId: 'int-polar-1',
      statusCode,
      message: `Polar API error: ${statusCode}`
    })
  const lastStatus = () => prismaMock.integration.update.mock.lastCall![0].data

  beforeEach(() => {
    prismaMock.integration.findFirst.mockReset().mockResolvedValue(baseIntegration)
    prismaMock.integration.update.mockReset().mockResolvedValue({})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(polarService, 'syncExercises').mockResolvedValue(1)
    vi.spyOn(polarService, 'syncSleep').mockResolvedValue(1)
    vi.spyOn(polarService, 'syncNightlyRecharge').mockResolvedValue(1)
  })
  afterEach(() => vi.restoreAllMocks())

  it('imports the other parts and reports the failure', async () => {
    vi.mocked(polarService.syncExercises).mockRejectedValue(failure(429))

    await expect(polarService.syncUser('user-1')).rejects.toThrow('429')
    expect(polarService.syncNightlyRecharge).toHaveBeenCalled()
    expect(lastStatus()).toEqual({ syncStatus: 'FAILED', errorMessage: 'Polar API error: 429' })
  })

  it('accepts one part without consent, but not all of them', async () => {
    vi.mocked(polarService.syncSleep).mockRejectedValue(failure(403))
    await expect(polarService.syncUser('user-1')).resolves.toMatchObject({ exercises: 1 })
    expect(lastStatus()).toMatchObject({ syncStatus: 'SUCCESS' })

    vi.mocked(polarService.syncExercises).mockRejectedValue(failure(403))
    vi.mocked(polarService.syncNightlyRecharge).mockRejectedValue(failure(403))
    await expect(polarService.syncUser('user-1')).rejects.toBeInstanceOf(IntegrationAuthError)
    expect(lastStatus()).toMatchObject({ syncStatus: 'FAILED' })
  })
})

describe('polarService.syncSleep', () => {
  it('saves complete nights of the list and fetches only linked ones', async () => {
    vi.mocked(listPolarSleeps).mockResolvedValue([
      { date: '2026-01-01', sleep_score: 80 },
      { date: '2026-01-02', url: 'https://example.test/sleep' }
    ] as any)
    vi.mocked(fetchPolarSleep).mockResolvedValue({ date: '2026-01-02' } as any)

    await expect(polarService.syncSleep(baseIntegration as any)).resolves.toBe(2)
    expect(fetchPolarSleep).toHaveBeenCalledTimes(1)
    expect(vi.mocked(wellnessRepository.upsert).mock.calls.map((call) => call[1])).toEqual([
      '2026-01-01',
      '2026-01-02'
    ])
  })

  it('propagates auth and provider failures from fetchPolarSleep instead of swallowing them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(listPolarSleeps).mockResolvedValue([
      { date: '2026-01-02', url: 'https://example.test/sleep' }
    ] as any)

    vi.mocked(fetchPolarSleep).mockRejectedValueOnce(
      new IntegrationAuthError({
        provider: 'polar',
        integrationId: 'int-polar-1',
        statusCode: 401,
        message: 'Polar authorization expired'
      })
    )
    await expect(polarService.syncSleep(baseIntegration as any)).rejects.toBeInstanceOf(
      IntegrationAuthError
    )

    vi.mocked(fetchPolarSleep).mockRejectedValueOnce(
      new IntegrationProviderError({
        provider: 'polar',
        integrationId: 'int-polar-1',
        statusCode: 503,
        message: 'Polar API error: 503'
      })
    )
    await expect(polarService.syncSleep(baseIntegration as any)).rejects.toBeInstanceOf(
      IntegrationProviderError
    )
  })

  it('imports the other nights when one of them cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(listPolarSleeps).mockResolvedValue([
      { date: '2026-01-02', url: 'https://example.test/bad' },
      { date: '2026-01-03', url: 'https://example.test/good' }
    ] as any)
    vi.mocked(fetchPolarSleep)
      .mockRejectedValueOnce(new Error('unreadable'))
      .mockResolvedValueOnce({ date: '2026-01-03' } as any)

    await expect(polarService.syncSleep(baseIntegration as any)).resolves.toBe(1)
  })
})

describe('polarService.syncExercises', () => {
  beforeEach(() => {
    vi.mocked(listPolarExercises).mockResolvedValue([{ id: 'a' }, { id: 'b' }] as any)
    vi.mocked(workoutRepository.getForUser).mockReset().mockResolvedValue([])
    vi.mocked(workoutRepository.getByExternalId).mockReset().mockResolvedValue(null)
    vi.mocked(workoutRepository.create).mockReset()
  })

  it('calculates the training load, and imports the rest if that fails (CW-1212)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    calculateWorkoutStress.mockReset().mockRejectedValueOnce(new Error('timeout'))
    vi.mocked(workoutRepository.create).mockResolvedValue({ id: 'workout-1' } as any)

    await expect(polarService.syncExercises(baseIntegration as any)).resolves.toBe(2)
    expect(calculateWorkoutStress).toHaveBeenCalledTimes(2)
    expect(calculateWorkoutStress).toHaveBeenCalledWith('workout-1', 'user-1')
  })

  it('checks one batch of unchanged summaries and reads repeated IDs again after processing them', async () => {
    const exercises = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }))
    vi.mocked(listPolarExercises).mockResolvedValue([...exercises, exercises[0]] as any)
    vi.mocked(workoutRepository.getByExternalId).mockImplementation(
      async (_, __, id) => ({ rawJson: { id } }) as any
    )
    vi.mocked(workoutRepository.getForUser).mockImplementation(async (_, options) => {
      expect(options?.where?.source).toBe('polar')
      expect(options?.includeDuplicates).toBe(true)
      return (options?.where?.externalId as any).in.map((id: string) => ({
        externalId: id,
        rawJson: { id }
      }))
    })
    await expect(polarService.syncExercises(baseIntegration as any)).resolves.toBe(0)
    expect(workoutRepository.getByExternalId).not.toHaveBeenCalled()
    expect(workoutRepository.getForUser).toHaveBeenCalledTimes(2)
  })

  it('updates only changed summaries through the edit-preserving upsert', async () => {
    const changed = { id: 'a', calories: 200 }
    vi.mocked(listPolarExercises).mockResolvedValue([changed, { id: 'b', calories: 300 }] as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { externalId: 'a', id: 'wa', rawJson: { id: 'a', calories: 100 } },
      {
        externalId: 'b',
        id: 'wb',
        calories: 42,
        manuallyEditedFields: ['calories'],
        rawJson: { calories: 300, id: 'b' }
      }
    ] as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValueOnce({
      record: { id: 'wa' },
      isNew: false
    } as any)
    await expect(polarService.syncExercises(baseIntegration as any)).resolves.toBe(1)
    expect(workoutRepository.upsert).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      'polar',
      'a',
      expect.anything(),
      { externalId: 'a', calories: 200, rawJson: changed }
    )
    expect(workoutRepository.create).not.toHaveBeenCalled()
    expect(calculateWorkoutStress).toHaveBeenCalledWith('wa', 'user-1')
  })

  it('skips an exercise created concurrently and imports the rest', async () => {
    vi.mocked(workoutRepository.create).mockResolvedValue({ id: 'workout-1' } as any)
    vi.mocked(workoutRepository.create).mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
    )

    await expect(polarService.syncExercises(baseIntegration as any)).resolves.toBe(1)
    expect(workoutRepository.create).toHaveBeenCalledTimes(2)
  })

  it('rethrows other create errors', async () => {
    vi.mocked(workoutRepository.create).mockRejectedValueOnce(
      Object.assign(new Error('Connection lost'), { code: 'P1001' })
    )

    await expect(polarService.syncExercises(baseIntegration as any)).rejects.toThrow(
      'Connection lost'
    )
    expect(workoutRepository.create).toHaveBeenCalledTimes(1)
  })
})

describe('polarService.syncNightlyRecharge', () => {
  it('keeps the score of the night and fills in a missing one', async () => {
    vi.mocked(listPolarNightlyRecharges).mockResolvedValue([
      { date: '2026-01-01', sleepScore: 95 },
      { date: '2026-01-02', sleepScore: 85 }
    ] as any)
    vi.mocked(wellnessRepository.getByDate)
      .mockResolvedValueOnce({ sleepScore: 81 } as any)
      .mockResolvedValueOnce(null)
    vi.mocked(wellnessRepository.upsert).mockClear()

    await polarService.syncNightlyRecharge(baseIntegration as any)

    const scores = vi.mocked(wellnessRepository.upsert).mock.calls.map(([, , data]) => data)
    expect(scores).toMatchObject([{ sleepScore: null }, { sleepScore: 85 }])
  })
})

it('revises a Polar recharge estimate if no sleep score arrived', async () => {
  vi.mocked(listPolarNightlyRecharges).mockResolvedValue([
    { date: '2026-01-02', sleepScore: 30 }
  ] as any)
  vi.mocked(wellnessRepository.getByDate).mockResolvedValueOnce({
    sleepScore: 75,
    rawJson: { sleep_charge_status: 'OK' }
  } as any)
  await polarService.syncNightlyRecharge(baseIntegration as any)
  expect(vi.mocked(wellnessRepository.upsert).mock.calls.at(-1)?.[3].sleepScore).toBe(30)
})
