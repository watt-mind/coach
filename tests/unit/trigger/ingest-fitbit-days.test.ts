import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  fetchFitbitFoodLog,
  fetchFitbitSleepLog,
  fetchFitbitHrvSummary,
  getByDate,
  hasStoredFitbitData,
  saveDay,
  shouldIngestNutrition,
  shouldIngestWellness,
  writeSyncStatus
} = vi.hoisted(() => ({
  hasStoredFitbitData: vi.fn(() => false),
  saveDay: vi.fn(),
  fetchFitbitFoodLog: vi.fn(async (_integration: unknown, _date: string) => null),
  fetchFitbitSleepLog: vi.fn(async (_integration: unknown, _date: string) => null),
  fetchFitbitHrvSummary: vi.fn(async (_integration: unknown, _date: string) => null),
  getByDate: vi.fn(async () => ({ calories: 100, hrv: 50 })),
  shouldIngestNutrition: vi.fn(() => true),
  shouldIngestWellness: vi.fn(() => true),
  writeSyncStatus: vi.fn(async (..._args: unknown[]) => true)
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
  task: (definition: any) => definition,
  queue: (definition: any) => definition
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => ({ id: 'i1', settings: null, scope: '' })) }
  }
}))
vi.mock('../../../server/utils/integration-sync-status', () => ({
  integrationDisconnectedResult: vi.fn(),
  writeSyncStatus
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestNutrition,
  shouldIngestWellness
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getByDate,
    upsert: vi.fn(
      async (
        _user: string,
        date: Date,
        { weight, bodyFat }: { weight: number | null; bodyFat: number | null }
      ) => ({
        record: { id: 'day', date, weight, bodyFat }
      })
    )
  }
}))
vi.mock('../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordWellnessMetrics: vi.fn() }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))
vi.mock('../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({}))
}))
vi.mock('../../../server/utils/fitbit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../server/utils/fitbit')>()
  return {
    FitbitPermissionError: actual.FitbitPermissionError,
    isFitbitPermissionError: actual.isFitbitPermissionError,
    fetchFitbitFoodLog,
    fetchFitbitFoodGoals: vi.fn(async () => null),
    fetchFitbitWaterLog: vi.fn(async () => null),
    fetchFitbitSleepLog,
    fetchFitbitHrvSummary,
    fetchFitbitHeartRateSummary: vi.fn(),
    fetchFitbitHeartRateIntraday: vi.fn(),
    fetchFitbitWeightLog: vi.fn(),
    fetchFitbitBodyFatLog: vi.fn(),
    fetchFitbitSpO2Summary: vi.fn(),
    fetchFitbitBreathingRateSummary: vi.fn(),
    mainFitbitSleep: actual.mainFitbitSleep,
    normalizeFitbitWellness: actual.normalizeFitbitWellness,
    normalizeFitbitNutrition: (...args: unknown[]) => ({ date: new Date(`${args[4]}T00:00:00Z`) }),
    mergeFitbitNutritionWithExisting: vi.fn(),
    hasStoredFitbitData
  }
})
vi.mock('../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileAfterChange: vi.fn() }
}))
vi.mock('../../../server/utils/nutrition/import-save', () => ({
  saveImportedNutritionDay: saveDay
}))

describe('Fitbit days to sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    shouldIngestNutrition.mockReturnValue(true)
    shouldIngestWellness.mockReturnValue(true)
    hasStoredFitbitData.mockReturnValue(false)
    // 21:00 on 21 July in New York
    vi.useFakeTimers({ now: new Date('2026-07-22T01:00:00Z'), toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("stops at the athlete's today and keeps the whole range before it", async () => {
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')

    await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-20T12:00:00Z',
      endDate: '2026-07-23T12:00:00Z'
    })

    expect(fetchFitbitFoodLog.mock.calls.map((call) => call[1])).toEqual([
      '2026-07-21',
      '2026-07-20'
    ])
  })

  it('fetches an older day that holds only food logged elsewhere (CW-1391)', async () => {
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')
    const run = async (date = '2026-07-16') => {
      fetchFitbitFoodLog.mockClear()
      await (ingestFitbitTask as any).run({
        userId: 'u1',
        startDate: `${date}T12:00:00Z`,
        endDate: `${date}T12:00:00Z`
      })
      return fetchFitbitFoodLog.mock.calls.length
    }

    expect(await run()).toBe(1)
    // A sync of three months must not use up the requests of an hour each time
    expect(await run('2026-07-10')).toBe(0)
    hasStoredFitbitData.mockReturnValue(true)
    expect(await run()).toBe(0)
  })

  it('merges an empty day only when Fitbit data is stored for it', async () => {
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')
    const run = () =>
      (ingestFitbitTask as any).run({
        userId: 'u1',
        startDate: '2026-07-21T12:00:00Z',
        endDate: '2026-07-21T12:00:00Z'
      })

    await run()
    expect(saveDay).not.toHaveBeenCalled()

    hasStoredFitbitData.mockReturnValue(true)
    await run()
    expect(saveDay).toHaveBeenCalledWith('u1', new Date('2026-07-21T00:00:00Z'), expect.anything())
  })

  it('uses the previous evening and wake morning for overnight heart rate', async () => {
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')
    const { prisma } = await import('../../../server/utils/db')
    const { wellnessRepository } =
      await import('../../../server/utils/repositories/wellnessRepository')
    const { fetchFitbitHeartRateIntraday } = await import('../../../server/utils/fitbit')
    shouldIngestNutrition.mockReturnValue(false)
    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({
      id: 'i1',
      scope: 'heartrate'
    } as any)
    fetchFitbitSleepLog.mockResolvedValueOnce({
      sleep: [
        {
          isMainSleep: true,
          minutesAsleep: 420,
          startTime: '2026-07-20T23:00:00.000',
          endTime: '2026-07-21T06:00:00.000'
        }
      ]
    } as any)
    vi.mocked(fetchFitbitHeartRateIntraday).mockImplementation(async (_, date) => ({
      'activities-heart-intraday': {
        dataset:
          date === '2026-07-20'
            ? [{ time: '23:30:00', value: 40 }]
            : [
                { time: '01:00:00', value: 60 },
                { time: '23:30:00', value: 130 }
              ]
      }
    }))
    vi.stubEnv('FITBIT_ENABLE_INTRADAY_HEART_RATE', 'true')
    try {
      await (ingestFitbitTask as any).run({
        userId: 'u1',
        startDate: '2026-07-21T12:00:00Z',
        endDate: '2026-07-21T12:00:00Z'
      })
      expect(vi.mocked(wellnessRepository.upsert).mock.calls[0]?.[2].avgSleepingHr).toBe(50)
    } finally {
      vi.unstubAllEnvs()
      vi.mocked(fetchFitbitHeartRateIntraday).mockReset()
    }
  })

  it.each([
    [70, 15, null, 15],
    [72, 12, 72, null],
    [70, 12, null, null]
  ])(
    'records only the Fitbit measurements retained after corrections to %i kg and %i%%',
    async (weight, bodyFat, keptWeight, keptFat) => {
      const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')
      const { fetchFitbitWeightLog } = await import('../../../server/utils/fitbit')
      const { wellnessRepository } =
        await import('../../../server/utils/repositories/wellnessRepository')
      const { bodyMeasurementService } =
        await import('../../../server/utils/services/bodyMeasurementService')
      shouldIngestNutrition.mockReturnValue(false)
      vi.mocked(fetchFitbitWeightLog).mockResolvedValueOnce({ weight: [{ weight: 72, fat: 15 }] })
      const record = { id: 'day', date: new Date('2026-07-21'), weight, bodyFat }
      vi.mocked(wellnessRepository.upsert).mockResolvedValueOnce({ record } as any)
      await (ingestFitbitTask as any).run({
        userId: 'u1',
        startDate: '2026-07-21T12:00:00Z',
        endDate: '2026-07-21T12:00:00Z'
      })
      if (keptWeight == null && keptFat == null) {
        expect(bodyMeasurementService.recordWellnessMetrics).not.toHaveBeenCalled()
      } else {
        expect(bodyMeasurementService.recordWellnessMetrics).toHaveBeenCalledWith(
          'u1',
          expect.objectContaining({ weight: keptWeight, bodyFat: keptFat, stored: record }),
          'fitbit'
        )
      }
    }
  )

  it('records Fitbit body metrics against the saved wellness day', async () => {
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')
    const { fetchFitbitWeightLog } = await import('../../../server/utils/fitbit')
    const { bodyMeasurementService } =
      await import('../../../server/utils/services/bodyMeasurementService')
    shouldIngestNutrition.mockReturnValue(false)
    vi.mocked(fetchFitbitWeightLog).mockResolvedValueOnce({ weight: [{ weight: 71.4, fat: 15 }] })
    await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-21T12:00:00Z',
      endDate: '2026-07-21T12:00:00Z'
    })
    const date = new Date('2026-07-21T00:00:00Z')
    expect(bodyMeasurementService.recordWellnessMetrics).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        id: 'day',
        date,
        weight: 71.4,
        bodyFat: 15,
        stored: { id: 'day', date, weight: 71.4, bodyFat: 15 }
      }),
      'fitbit'
    )
  })

  it('still syncs Fitbit wellness when nutrition ingestion is disabled', async () => {
    shouldIngestNutrition.mockReturnValue(false)
    shouldIngestWellness.mockReturnValue(true)
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')

    await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-21T12:00:00Z',
      endDate: '2026-07-21T12:00:00Z'
    })

    expect(fetchFitbitFoodLog).not.toHaveBeenCalled()
    expect(fetchFitbitSleepLog).toHaveBeenCalledWith(expect.anything(), '2026-07-21')
  })

  it('skips Fitbit wellness fetches when wellness ingestion is disabled', async () => {
    shouldIngestNutrition.mockReturnValue(true)
    shouldIngestWellness.mockReturnValue(false)
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')

    await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-21T12:00:00Z',
      endDate: '2026-07-21T12:00:00Z'
    })

    expect(fetchFitbitFoodLog).toHaveBeenCalledWith(expect.anything(), '2026-07-21')
    expect(fetchFitbitSleepLog).not.toHaveBeenCalled()
  })

  it('fetches older dates when forceRefresh is set for webhook events', async () => {
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')

    await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-10T12:00:00Z',
      endDate: '2026-07-10T12:00:00Z',
      forceRefresh: true
    })

    expect(fetchFitbitFoodLog).toHaveBeenCalledWith(expect.anything(), '2026-07-10')
    expect(fetchFitbitSleepLog).toHaveBeenCalledWith(expect.anything(), '2026-07-10')
  })

  it('aborts on wellness rate limits and auth errors without advancing lastSyncAt', async () => {
    const { IntegrationAuthError } = await import('../../../server/utils/integration-errors')
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')

    fetchFitbitSleepLog.mockRejectedValueOnce(new Error('FITBIT_RATE_LIMITED_RESET_1200'))
    const rateLimited = await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-21T12:00:00Z',
      endDate: '2026-07-21T12:00:00Z'
    })
    expect(rateLimited.success).toBe(false)
    expect(fetchFitbitHrvSummary).not.toHaveBeenCalled()
    expect(writeSyncStatus.mock.lastCall?.[1]).toMatchObject({ syncStatus: 'RATE_LIMITED' })
    expect(writeSyncStatus.mock.lastCall?.[1]).not.toHaveProperty('lastSyncAt')

    fetchFitbitSleepLog.mockRejectedValueOnce(
      new IntegrationAuthError({
        provider: 'fitbit',
        integrationId: 'i1',
        statusCode: 400,
        message: 'Fitbit authorization expired or was revoked. Please reconnect Fitbit.'
      })
    )
    const authFailed = await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-21T12:00:00Z',
      endDate: '2026-07-21T12:00:00Z'
    })
    expect(authFailed.success).toBe(false)
    expect(writeSyncStatus.mock.lastCall?.[1]).toMatchObject({ syncStatus: 'FAILED' })
    expect(writeSyncStatus.mock.lastCall?.[1]).not.toHaveProperty('lastSyncAt')
  })

  it('continues other endpoints on 403 permission error, but fails without advancing lastSyncAt on 503', async () => {
    const { FitbitPermissionError } = await import('../../../server/utils/fitbit')
    const { IntegrationProviderError } = await import('../../../server/utils/integration-errors')
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')

    fetchFitbitSleepLog.mockRejectedValueOnce(new FitbitPermissionError('i1', '/sleep'))
    const permittedResult = await (ingestFitbitTask as any).run({
      userId: 'u1',
      startDate: '2026-07-21T12:00:00Z',
      endDate: '2026-07-21T12:00:00Z'
    })
    expect(permittedResult.success).toBe(true)
    expect(fetchFitbitHrvSummary).toHaveBeenCalledWith(expect.anything(), '2026-07-21')

    fetchFitbitSleepLog.mockRejectedValueOnce(
      new IntegrationProviderError({
        provider: 'fitbit',
        integrationId: 'i1',
        statusCode: 503,
        message: 'Fitbit API unavailable: 503 Service Unavailable'
      })
    )
    await expect(
      (ingestFitbitTask as any).run({
        userId: 'u1',
        startDate: '2026-07-21T12:00:00Z',
        endDate: '2026-07-21T12:00:00Z'
      })
    ).rejects.toThrow('Fitbit API unavailable')
    expect(writeSyncStatus.mock.lastCall?.[1]).toMatchObject({ syncStatus: 'FAILED' })
    expect(writeSyncStatus.mock.lastCall?.[1]).not.toHaveProperty('lastSyncAt')
  })

  it('leaves the stored food alone when Fitbit cannot deliver the food log', async () => {
    const { IntegrationProviderError } = await import('../../../server/utils/integration-errors')
    const { ingestFitbitTask } = await import('../../../trigger/ingest-fitbit')
    hasStoredFitbitData.mockReturnValueOnce(true)
    saveDay.mockClear()
    fetchFitbitFoodLog.mockRejectedValueOnce(
      new IntegrationProviderError({
        provider: 'fitbit',
        integrationId: 'i1',
        statusCode: 503,
        message: 'Fitbit API unavailable: 503 Service Unavailable'
      })
    )

    await expect(
      (ingestFitbitTask as any).run({
        userId: 'u1',
        startDate: '2026-07-21T12:00:00Z',
        endDate: '2026-07-21T12:00:00Z'
      })
    ).rejects.toThrow('Fitbit API unavailable')
    expect(saveDay).not.toHaveBeenCalled()
  })
})
