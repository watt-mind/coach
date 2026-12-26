import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  fetchFitbitFoodLog,
  fetchFitbitSleepLog,
  getByDate,
  hasStoredFitbitData,
  saveDay,
  shouldIngestNutrition,
  shouldIngestWellness
} = vi.hoisted(() => ({
  hasStoredFitbitData: vi.fn(() => false),
  saveDay: vi.fn(),
  fetchFitbitFoodLog: vi.fn(async (_integration: unknown, _date: string) => null),
  fetchFitbitSleepLog: vi.fn(async (_integration: unknown, _date: string) => null),
  getByDate: vi.fn(async () => ({ calories: 100, hrv: 50 })),
  shouldIngestNutrition: vi.fn(() => true),
  shouldIngestWellness: vi.fn(() => true)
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
  writeSyncStatus: vi.fn(async () => true)
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestNutrition,
  shouldIngestWellness
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getByDate }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))
vi.mock('../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({}))
}))
vi.mock('../../../server/utils/fitbit', () => ({
  fetchFitbitFoodLog,
  fetchFitbitFoodGoals: vi.fn(async () => null),
  fetchFitbitWaterLog: vi.fn(async () => null),
  fetchFitbitSleepLog,
  fetchFitbitHrvSummary: vi.fn(),
  fetchFitbitHeartRateSummary: vi.fn(),
  fetchFitbitHeartRateIntraday: vi.fn(),
  fetchFitbitWeightLog: vi.fn(),
  fetchFitbitBodyFatLog: vi.fn(),
  fetchFitbitSpO2Summary: vi.fn(),
  fetchFitbitBreathingRateSummary: vi.fn(),
  normalizeFitbitWellness: () => null,
  normalizeFitbitNutrition: (...args: unknown[]) => ({ date: new Date(`${args[4]}T00:00:00Z`) }),
  mergeFitbitNutritionWithExisting: vi.fn(),
  hasStoredFitbitData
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
})
