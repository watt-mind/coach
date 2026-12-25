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
