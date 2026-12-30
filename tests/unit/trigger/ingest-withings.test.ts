import { beforeEach, describe, expect, it, vi } from 'vitest'

import { bodyMeasurementService } from '../../../server/utils/services/bodyMeasurementService'
import { triggerReadinessCheckIfNeeded } from '../../../server/utils/services/wellness-analysis'
import { ingestWithingsTask } from '../../../trigger/ingest-withings'

const mocks = vi.hoisted(() => ({
  timezone: 'UTC',
  rows: new Map<string, any>(),
  measures: [] as any[],
  sleeps: [] as any[],
  workouts: [] as any[],
  intraday: {} as Record<string, { heart_rate: number }>,
  writeSyncStatus: vi.fn(async (..._args: any[]) => true),
  wellnessUpsert: vi.fn(),
  workoutUpsert: vi.fn(),
  streamUpsert: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/withings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/withings')>()),
  fetchWithingsMeasures: vi.fn(async () => mocks.measures),
  fetchWithingsSleep: vi.fn(async () => mocks.sleeps),
  fetchWithingsWorkouts: vi.fn(async () => mocks.workouts),
  fetchWithingsIntraday: vi.fn(async () => mocks.intraday)
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => ({ id: 'int-1', settings: {} })) },
    wellness: {
      findUnique: vi.fn(
        async ({ where }: any) => mocks.rows.get(where.userId_date.date.toISOString()) ?? null
      ),
      findMany: vi.fn(async ({ where }: any) =>
        [...mocks.rows]
          .map(([key, row]) => ({ ...row, date: new Date(key) }))
          .filter(({ date }) => date >= where.date.gte && date <= where.date.lte)
      )
    }
  }
}))
vi.mock('../../../server/utils/integration-sync-status', () => ({
  integrationDisconnectedResult: vi.fn(),
  writeSyncStatus: mocks.writeSyncStatus
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestWellness: () => true,
  shouldIngestActivities: () => true
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => mocks.timezone)
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { upsert: mocks.wellnessUpsert }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { upsert: mocks.workoutUpsert }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { upsert: mocks.streamUpsert }
}))
vi.mock('../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn(async () => ({ tss: null }))
}))
vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))
vi.mock('../../../server/utils/services/wellness-analysis', () => ({
  triggerReadinessCheckIfNeeded: vi.fn()
}))
vi.mock('../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { updateMetrics: vi.fn() }
}))
vi.mock('../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordWellnessMetrics: vi.fn(), recordEntry: vi.fn() }
}))

const at = (iso: string) => Date.parse(iso) / 1000
const weighIn = (grpid: number, iso: string, kg: number) => ({
  grpid,
  date: at(iso),
  created: at(iso),
  measures: [{ type: 1, value: kg, unit: 0 }]
})
const session = (id: number, iso: string) => ({
  id,
  category: 2,
  startdate: at(iso),
  enddate: at(iso) + 1800,
  data: {}
})
const run = (payload = {}) =>
  (ingestWithingsTask as any).run({
    userId: 'user-1',
    startDate: '2026-01-10T00:00:00.000Z',
    endDate: '2026-01-17T00:00:00.000Z',
    ...payload
  })
const day = (date: string) => mocks.rows.get(`${date}T00:00:00.000Z`)

describe('Withings ingest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.timezone = 'UTC'
    mocks.rows.clear()
    mocks.measures = []
    mocks.sleeps = []
    mocks.workouts = []
    mocks.intraday = {}
    mocks.wellnessUpsert.mockImplementation(async (_userId, date: Date, data) => {
      const key = date.toISOString()
      const record = { ...mocks.rows.get(key), ...data, id: key, date, updatedAt: new Date() }
      mocks.rows.set(key, record)
      return { record }
    })
    mocks.workoutUpsert.mockImplementation(async (_user, _source, externalId) => ({
      record: { id: externalId }
    }))
  })

  it('renews the advice of the day only after a webhook (CW-1557)', async () => {
    await run()
    expect(triggerReadinessCheckIfNeeded).not.toHaveBeenCalled()

    await run({ fromWebhook: true })
    expect(triggerReadinessCheckIfNeeded).toHaveBeenCalledExactlyOnceWith('user-1')
  })

  it('stores sleep under the fields of the wellness record', async () => {
    mocks.sleeps = [{ date: '2026-01-12', data: { total_sleep_time: 25200, sleep_score: 80 } }]

    await run()

    expect(day('2026-01-12')).toMatchObject({ sleepSecs: 25200, sleepHours: 7, sleepScore: 80 })
    expect(day('2026-01-12')).not.toHaveProperty('sleepSeconds')
  })

  it('writes heart rate streams apart from the workout', async () => {
    mocks.workouts = [session(1, '2026-01-12T08:00:00Z')]
    mocks.intraday = { [at('2026-01-12T08:01:00Z')]: { heart_rate: 130 } }

    await run()

    expect(mocks.workoutUpsert.mock.calls[0]![3]).not.toHaveProperty('streams')
    expect(mocks.streamUpsert).toHaveBeenCalledWith('withings-1', {
      time: [60],
      heartrate: [130]
    })
  })

  it('records body composition only where cleared values are left out', async () => {
    const scale = weighIn(1, '2026-01-12T07:00:00Z', 70)
    mocks.measures = [{ ...scale, measures: [...scale.measures, { type: 6, value: 20, unit: 0 }] }]

    await run()

    expect(bodyMeasurementService.recordWellnessMetrics).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        rawJson: { withings: expect.objectContaining({ fatRatio: 20 }) },
        stored: day('2026-01-12')
      }),
      'withings'
    )
    expect(bodyMeasurementService.recordEntry).not.toHaveBeenCalled()
  })

  it('stores the body fat of a weigh-in in the wellness record', async () => {
    const scale = weighIn(1, '2026-01-12T07:00:00Z', 70)
    mocks.measures = [{ ...scale, measures: [...scale.measures, { type: 6, value: 19, unit: 0 }] }]

    await run()

    expect(day('2026-01-12')).toMatchObject({ weight: 70, bodyFat: 19 })
  })

  it('finishes the run when a single record cannot be saved', async () => {
    mocks.workouts = [session(1, '2026-01-12T08:00:00Z'), session(2, '2026-01-13T08:00:00Z')]
    mocks.workoutUpsert.mockRejectedValueOnce(new Error('invalid input'))

    await expect(run()).resolves.toMatchObject({ success: true, counts: { workouts: 1 } })
  })

  it('finishes the run when the only new night cannot be saved', async () => {
    mocks.sleeps = [{ date: '2026-01-12', data: { total_sleep_time: 25200 } }]
    mocks.wellnessUpsert.mockRejectedValueOnce(new Error('invalid input'))

    await expect(run()).resolves.toMatchObject({ success: true, counts: { sleep: 0 } })
  })

  it('imports sleep when a measurement cannot be saved', async () => {
    mocks.measures = [weighIn(1, '2026-01-11T07:00:00Z', 70)]
    mocks.sleeps = [{ date: '2026-01-12', data: { total_sleep_time: 25200 } }]
    mocks.wellnessUpsert.mockRejectedValueOnce(new Error('invalid input'))

    await expect(run()).resolves.toMatchObject({ counts: { wellness: 0, sleep: 1 } })
  })

  it('fails the run when no workout can be saved', async () => {
    mocks.workouts = [session(1, '2026-01-12T08:00:00Z'), session(2, '2026-01-13T08:00:00Z')]
    mocks.workoutUpsert.mockRejectedValue(new Error('invalid input'))

    await expect(run()).rejects.toThrow('None of 2 Withings workouts could be saved')

    expect(mocks.workoutUpsert).toHaveBeenCalledTimes(2)
    expect(mocks.writeSyncStatus).toHaveBeenLastCalledWith(
      'int-1',
      expect.objectContaining({ syncStatus: 'FAILED' }),
      { ingestionFailed: true }
    )
  })

  it('keeps the latest weight of a day in any order', async () => {
    mocks.measures = [
      weighIn(2, '2026-01-12T17:00:00Z', 71),
      weighIn(1, '2026-01-12T07:00:00Z', 70)
    ]
    await run()
    mocks.measures = [weighIn(1, '2026-01-12T07:00:00Z', 70)]
    await run()

    expect(day('2026-01-12').weight).toBe(71)
  })

  it('files a measurement under the local day', async () => {
    mocks.timezone = 'Asia/Tokyo'
    mocks.measures = [weighIn(1, '2026-01-11T21:15:00Z', 70)]

    await run()

    expect(day('2026-01-12').weight).toBe(70)
    expect(day('2026-01-11')).toBeUndefined()
  })

  it('leaves measurements stored under the UTC day where they are', async () => {
    mocks.timezone = 'Asia/Tokyo'
    // Two readings of one morning, of which the earlier import kept only the last
    mocks.measures = [
      weighIn(1, '2026-01-11T21:00:00Z', 70),
      weighIn(2, '2026-01-11T21:15:00Z', 71)
    ]
    mocks.rows.set('2026-01-11T00:00:00.000Z', {
      weight: 71,
      rawJson: { withings: { grpid: 2 } },
      updatedAt: new Date('2026-01-11T22:00:00Z')
    })

    await run()

    expect([...mocks.rows.keys()]).toEqual(['2026-01-11T00:00:00.000Z'])
    expect(day('2026-01-11').weight).toBe(71)
  })

  it('leaves measurements on their day after a change of the timezone', async () => {
    mocks.timezone = 'Asia/Tokyo'
    mocks.measures = [
      weighIn(1, '2026-01-11T21:00:00Z', 70),
      weighIn(2, '2026-01-11T21:15:00Z', 71)
    ]
    await run()
    mocks.timezone = 'UTC'
    await run()

    expect([...mocks.rows.keys()]).toEqual(['2026-01-12T00:00:00.000Z'])
    expect(day('2026-01-12').weight).toBe(71)
  })

  it('does not swallow IntegrationAuthError thrown while fetching sleep', async () => {
    const { fetchWithingsSleep } = await import('../../../server/utils/withings')
    const { IntegrationAuthError } = await import('../../../server/utils/integration-errors')
    vi.mocked(fetchWithingsSleep).mockRejectedValueOnce(
      new IntegrationAuthError({
        provider: 'withings',
        integrationId: 'int-1',
        statusCode: 401,
        message: 'Withings authorization expired'
      })
    )

    const result = await run()
    expect(result.success).toBe(false)
    expect(result.message).toContain('Withings authorization expired')
  })

  it('does not swallow IntegrationAuthError thrown while fetching workouts or intraday', async () => {
    const { fetchWithingsWorkouts, fetchWithingsIntraday } =
      await import('../../../server/utils/withings')
    const { IntegrationAuthError } = await import('../../../server/utils/integration-errors')

    vi.mocked(fetchWithingsWorkouts).mockRejectedValueOnce(
      new IntegrationAuthError({
        provider: 'withings',
        integrationId: 'int-1',
        statusCode: 401,
        message: 'Withings authorization expired'
      })
    )
    const workoutAuth = await run()
    expect(workoutAuth.success).toBe(false)
    expect(mocks.writeSyncStatus.mock.lastCall?.[1]).not.toMatchObject({ syncStatus: 'SUCCESS' })

    mocks.workouts = [session(1, '2026-01-12T08:00:00Z')]
    vi.mocked(fetchWithingsIntraday).mockRejectedValueOnce(
      new IntegrationAuthError({
        provider: 'withings',
        integrationId: 'int-1',
        statusCode: 401,
        message: 'Withings authorization expired'
      })
    )
    const intradayAuth = await run()
    expect(intradayAuth.success).toBe(false)
    expect(mocks.writeSyncStatus.mock.lastCall?.[1]).not.toMatchObject({ syncStatus: 'SUCCESS' })
  })

  it('reports temporary sleep or workout fetch errors without advancing lastSyncAt, while skipping 403 scopes', async () => {
    const { fetchWithingsSleep, fetchWithingsWorkouts } =
      await import('../../../server/utils/withings')

    vi.mocked(fetchWithingsSleep).mockRejectedValueOnce(new Error('Withings API error: Status 403'))
    mocks.workouts = [session(1, '2026-01-12T08:00:00Z')]
    await expect(run()).resolves.toMatchObject({ success: true, counts: { workouts: 1 } })

    vi.mocked(fetchWithingsWorkouts).mockRejectedValueOnce(
      new Error('Withings API error: Status 503')
    )
    await expect(run()).rejects.toThrow('Status 503')
    expect(mocks.writeSyncStatus.mock.lastCall?.[1]).toMatchObject({ syncStatus: 'FAILED' })
    expect(mocks.writeSyncStatus.mock.lastCall?.[1]).not.toHaveProperty('lastSyncAt')
  })
})
