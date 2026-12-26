import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  timezone: 'America/Los_Angeles',
  weightValues: [] as Array<{ date: string; value: string }>,
  bodyFatValues: [] as Array<{ date: string; value: string }>,
  wellnessUpsert: vi.fn(),
  recordWellnessMetrics: vi.fn(),
  updateMetrics: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../trigger/queues', () => ({
  userIngestionQueue: {}
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findUnique: vi.fn(async () => ({
        id: 'int-liftosaur',
        accessToken: 'key-1',
        ingestWorkouts: false,
        settings: { ingestMeasurements: true }
      })),
      update: vi.fn(async () => ({}))
    }
  }
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestActivities: () => false
}))
vi.mock('../../../server/utils/liftosaur', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/liftosaur')>()),
  fetchAllLiftosaurHistory: vi.fn(async () => []),
  fetchLiftosaurMeasurementPage: vi.fn(async (_key: string, metric: 'weight' | 'bodyfat') => ({
    data: {
      values: metric === 'weight' ? mocks.weightValues : mocks.bodyFatValues,
      hasMore: false
    }
  }))
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => mocks.timezone)
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { upsert: mocks.wellnessUpsert }
}))
vi.mock('../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordWellnessMetrics: mocks.recordWellnessMetrics }
}))
vi.mock('../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { updateMetrics: mocks.updateMetrics }
}))

describe('Liftosaur measurement day bucketing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.timezone = 'America/Los_Angeles'
    mocks.weightValues = []
    mocks.bodyFatValues = []
    mocks.wellnessUpsert.mockImplementation(async (_userId: string, date: Date, data: any) => ({
      record: { id: 'w-1', date, ...data }
    }))
  })

  it('stores evening weigh-ins on the athlete local calendar day rather than the UTC day', async () => {
    const { ingestLiftosaurTask } = await import('../../../trigger/ingest-liftosaur')
    // 20:30 PDT on 2026-06-15 is 03:30 UTC on 2026-06-16
    mocks.weightValues = [{ date: '2026-06-16T03:30:00.000Z', value: '75kg' }]

    await (ingestLiftosaurTask as any).run({
      userId: 'user-1',
      startDate: '2026-06-14T00:00:00.000Z',
      endDate: '2026-06-17T00:00:00.000Z'
    })

    expect(mocks.wellnessUpsert).toHaveBeenCalledTimes(1)
    const storedDate = mocks.wellnessUpsert.mock.calls[0]![1] as Date
    expect(storedDate.toISOString()).toBe('2026-06-15T00:00:00.000Z')
  })
})
