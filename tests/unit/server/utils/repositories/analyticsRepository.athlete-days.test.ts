import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  analyticsRepository,
  type AnalyticsQueryOptions
} from '../../../../../server/utils/repositories/analyticsRepository'

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(async (_sql: any) => []),
  user: vi.fn(),
  users: vi.fn(),
  days: vi.fn(),
  initial: vi.fn(),
  summary: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    customFieldDefinition: { findMany: async () => [] },
    bodyMeasurementEntry: { findMany: async () => [] },
    user: { findUnique: mocks.user, findMany: mocks.users }
  }
}))
vi.mock('../../../../../server/utils/training-stress', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/training-stress')>()),
  calculatePMCForDateRange: mocks.days,
  getInitialPMCValues: mocks.initial,
  getCurrentFitnessSummary: mocks.summary
}))

const options = (
  source: AnalyticsQueryOptions['source'],
  fields: string[],
  grouping: AnalyticsQueryOptions['grouping'] = 'daily'
): AnalyticsQueryOptions => ({
  source,
  scope: { target: 'self' },
  timeRange: {
    startDate: new Date('2026-11-08T00:00:00.000Z'),
    endDate: new Date('2026-11-09T23:59:59.999Z')
  },
  grouping,
  metrics: fields.map((field) => ({ field, aggregation: 'avg' }))
})

const day = (date: string, ctl: number) => ({
  date: new Date(`${date}T00:00:00Z`),
  ctl,
  atl: ctl + 10,
  tsb: -10
})

describe('analytics query by athlete days', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-20T12:00:00Z'))
    vi.clearAllMocks()
    mocks.user.mockResolvedValue({
      timezone: 'America/Los_Angeles',
      dashboardSettings: { trainingLoad: { displayMode: 'intervals' } }
    })
    mocks.users.mockResolvedValue([{ id: 'u1', timezone: 'America/Los_Angeles' }])
    mocks.queryRaw.mockResolvedValue([])
    mocks.initial.mockResolvedValue({ ctl: 40, atl: 50 })
    mocks.days.mockResolvedValue([day('2026-11-08', 70), day('2026-11-09', 80)])
  })
  afterEach(() => vi.useRealTimers())

  it('charts the own fitness as the Performance page calculates it', async () => {
    const chart = await analyticsRepository.query('u1', options('wellness', ['ctl', 'atl', 'tsb']))

    expect(mocks.queryRaw).not.toHaveBeenCalled()
    expect(mocks.days.mock.calls[0]![6]).toEqual({
      timezone: 'America/Los_Angeles',
      exactProviderLoads: true
    })
    expect(chart.labels).toEqual(['2026-11-08', '2026-11-09'])
    expect(chart.datasets.map((dataset) => dataset.data)).toEqual([
      [70, 80],
      [80, 90],
      [-10, -10]
    ])
  })

  it('averages the days of a week', async () => {
    mocks.days.mockResolvedValue([day('2026-11-09', 60), day('2026-11-10', 80)])

    const chart = await analyticsRepository.query('u1', options('wellness', ['ctl'], 'weekly'))

    expect(chart.labels).toEqual(['2026-11-09'])
    expect(chart.datasets[0]!.data).toEqual([70])
  })

  it('bounds and groups workouts by the athlete calendar day', async () => {
    await analyticsRepository.query('u1', options('workouts', ['tss'], 'weekly'))

    const sql = mocks.queryRaw.mock.calls[0]![0] as { sql: string; values: unknown[] }
    expect(sql.sql).toContain(`("date" AT TIME ZONE 'UTC') AT TIME ZONE ?::text`)
    expect(sql.values).toContain('America/Los_Angeles')
    expect(sql.values).toContainEqual(new Date('2026-11-08T08:00:00.000Z'))
    expect(sql.values).toContainEqual(new Date('2026-11-10T07:59:59.999Z'))
  })

  it('joins the calculated fitness with stored wellness values by day', async () => {
    mocks.queryRaw.mockResolvedValue([
      { bucket: new Date('2026-11-09T00:00:00Z'), metric_0: 71.5 }
    ] as any)

    const chart = await analyticsRepository.query('u1', options('wellness', ['weight', 'ctl']))

    expect(lastSql().sql).not.toContain('"ctl"')
    expect(chart.labels).toEqual(['2026-11-08', '2026-11-09'])
    expect(chart.datasets.map((dataset) => dataset.data)).toEqual([
      [null, 71.5],
      [70, 80]
    ])
  })

  it('has every week of the range, with sums at zero and measurements empty', async () => {
    mocks.queryRaw.mockResolvedValue([
      { bucket: new Date('2026-10-26T00:00:00Z'), metric_0: 80, metric_1: 140 },
      { bucket: new Date('2026-11-16T00:00:00Z'), metric_0: 0, metric_1: null }
    ] as any)
    const query = options('workouts', ['tss', 'averageHr'], 'weekly')
    query.metrics[0]!.aggregation = 'sum'
    query.timeRange = {
      startDate: new Date('2026-10-21T00:00:00.000Z'),
      endDate: new Date('2026-11-18T23:59:59.999Z')
    }

    const chart = await analyticsRepository.query('u1', query)

    expect(chart.labels).toEqual([
      '2026-10-19',
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16'
    ])
    expect(chart.datasets.map((dataset) => dataset.data)).toEqual([
      [0, 80, 0, 0, 0],
      [null, 140, null, null, null]
    ])
  })

  it('starts a range over many years at the first data', async () => {
    mocks.queryRaw.mockResolvedValue([
      { bucket: new Date('2026-09-01T00:00:00Z'), metric_0: 5 }
    ] as any)
    const query = options('workouts', ['averageHr'], 'monthly')
    query.timeRange.startDate = new Date('2000-01-01T00:00:00.000Z')

    const chart = await analyticsRepository.query('u1', query)

    expect(chart.labels).toEqual(['2026-09-01', '2026-10-01', '2026-11-01'])
  })

  it('sums the TSS of a workout without TRIMP, and work above threshold in kJ', async () => {
    await analyticsRepository.query('u1', options('workouts', ['tss', 'workAboveFtp']))

    expect(lastSql().sql.replace(/\s+/g, ' ')).toContain(
      'COALESCE(CASE WHEN "tss" <> 0 OR \'tss\' = ANY("manuallyEditedFields") OR ("source" = \'manual\' AND "tss" IS DISTINCT FROM "tssEstimate") THEN "tss" END, CASE WHEN "trainingLoad" > 0 THEN "trainingLoad" END, ' +
        'CASE WHEN "hrLoad" > 0 THEN "hrLoad" END)'
    )
    expect(lastSql().sql).toContain('("workAboveFtp" / 1000.0)')
    expect(
      analyticsRepository.readWorkoutMetricValue({ workAboveFtp: 30000 } as any, 'workAboveFtp')
    ).toBe(30)
  })

  const lastSql = () => mocks.queryRaw.mock.calls[0]![0] as { sql: string; values: unknown[] }

  it('derives the form of another athlete from fitness and fatigue', async () => {
    await analyticsRepository.query('coach', {
      ...options('wellness', ['tsb']),
      scope: { target: 'athlete', targetId: 'u1' }
    })

    expect(lastSql().sql).toContain('AVG(("ctl" - "atl"))')
  })

  it('bounds a rolling wellness range by calendar days', async () => {
    await analyticsRepository.query('coach', {
      ...options('wellness', ['hrv']),
      scope: { target: 'athlete', targetId: 'u1' },
      timeRange: {
        startDate: new Date('2026-11-08T05:00:00Z'),
        endDate: new Date('2026-11-10T05:00:00Z')
      }
    })

    expect(lastSql().values).toContainEqual(new Date('2026-11-07T00:00:00Z'))
    expect(lastSql().values).toContainEqual(new Date('2026-11-09T00:00:00Z'))
  })

  it('buckets the workouts of each athlete of a team by their own timezone', async () => {
    mocks.users.mockResolvedValue([
      { id: 'u1', timezone: 'America/Los_Angeles' },
      { id: 'u2', timezone: 'Not/AZone' }
    ])

    await analyticsRepository.executeAggregatedQuery(
      'coach',
      ['u1', 'u2'],
      options('workouts', ['tss'])
    )

    expect(lastSql().sql).toContain('CASE WHEN "userId" IN (?) THEN ?::text')
    expect(lastSql().values).toEqual(expect.arrayContaining(['America/Los_Angeles', 'UTC']))
    expect(lastSql().values).not.toContain('Not/AZone')
  })
})
