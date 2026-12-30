import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  analyticsRepository,
  type AnalyticsQueryOptions
} from '../../../../server/utils/repositories/analyticsRepository'

const { queryRaw, findCustomFields } = vi.hoisted(() => ({
  queryRaw: vi.fn(async (_sql: any) => []),
  findCustomFields: vi.fn(async (_args: any) => [{ fieldKey: 'mood' }])
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: queryRaw,
    customFieldDefinition: { findMany: findCustomFields },
    bodyMeasurementEntry: { findMany: async () => [] },
    user: { findMany: async () => [{ id: 'user-1', timezone: 'UTC' }] }
  }
}))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))

type Filters = AnalyticsQueryOptions['filters']

const run = (filters?: Filters, source: AnalyticsQueryOptions['source'] = 'workouts') =>
  analyticsRepository.query('user-1', {
    source,
    scope: { target: 'self' },
    timeRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
    grouping: 'weekly',
    metrics: [
      {
        field: { workouts: 'tss', wellness: 'weight', nutrition: 'fat' }[source],
        aggregation: 'sum'
      }
    ],
    filters
  })
const sql = () => queryRaw.mock.calls[0]![0] as { sql: string; values: unknown[] }
const where = () => sql().sql.replace(/\s+/g, ' ')

describe('analytics query filters', () => {
  beforeEach(() => vi.clearAllMocks())

  it('adds no predicate without filters', async () => {
    await run()
    const unfiltered = where()
    queryRaw.mockClear()
    await run([])

    expect(where()).toBe(unfiltered)
    expect(unfiltered).not.toContain('::double precision')
  })

  it('applies every filter before aggregating, with bound values', async () => {
    await run([
      { field: 'tss', operator: 'gt', value: 100 },
      { field: 'averageHr', operator: 'lt', value: 150.5 },
      { field: 'durationSec', operator: 'equals', value: 3600 },
      { field: 'calories', operator: 'in', value: [500, 700] }
    ])

    expect(where()).toContain(
      '"isDuplicate" = false AND (COALESCE(CASE WHEN "tss" <> 0 OR \'tss\' = ANY("manuallyEditedFields") OR ("source" = \'manual\' AND "tss" IS DISTINCT FROM "tssEstimate") THEN "tss" END, CASE WHEN "trainingLoad" > 0 THEN "trainingLoad" END,' +
        ' CASE WHEN "hrLoad" > 0 THEN "hrLoad" END))' +
        '::double precision > ?::double precision' +
        ' AND (NULLIF("averageHr", 0))::double precision < ?::double precision' +
        ' AND ("durationSec")::double precision = ?::double precision' +
        ' AND ("calories")::double precision IN (?::double precision,?::double precision)' +
        ' GROUP BY'
    )
    expect(where()).toContain('"userId" IN (?) AND "date" >= ? AND "date" <= ?')
    expect(sql().values.slice(-5)).toEqual([100, 150.5, 3600, 500, 700])
  })

  it.each(['wellness', 'nutrition'] as const)('filters %s rows', async (source) => {
    const field = source === 'wellness' ? 'hrv' : 'protein'
    await run([{ field, operator: 'gt', value: 1 }], source)

    // A zero of a day without any macro is no value
    const value =
      source === 'wellness'
        ? '"hrv"'
        : `CASE WHEN GREATEST("protein", "protein", "carbs", "fat") > 0 THEN "protein" END`
    expect(where()).toContain(`(${value})::double precision > ?`)
  })

  it('filters an owned custom field through a bound key', async () => {
    await run([{ field: 'custom.mood', operator: 'gt', value: 3 }])

    expect(where()).toContain(
      `CASE WHEN ("customMetrics"->>?) ~ ? THEN ("customMetrics"->>?)::double precision END`
    )
    const values = sql().values.slice(-4)
    expect([values[0], ...values.slice(2)]).toEqual(['mood', 'mood', 3])
    expect(findCustomFields.mock.calls[0]![0].where).toMatchObject({ ownerId: 'user-1' })
  })

  it('matches nothing for an empty membership list', async () => {
    await run([{ field: 'tss', operator: 'in', value: [] }])

    expect(where()).toContain('AND FALSE')
  })

  it.each<NonNullable<Filters>[number]>([
    { field: 'title', operator: 'equals', value: 1 },
    { field: 'tss" > 0 OR "1', operator: 'gt', value: 1 },
    { field: 'custom.other', operator: 'gt', value: 1 },
    { field: 'tss', operator: 'gt', value: '100' },
    { field: 'tss', operator: 'gt', value: null },
    { field: 'tss', operator: 'equals', value: [1] },
    { field: 'tss', operator: 'in', value: 1 },
    { field: 'tss', operator: 'in', value: [1, '2'] }
  ])('rejects $field $operator $value', async (filter) => {
    await expect(run([filter])).rejects.toMatchObject({ statusCode: 400 })
    expect(queryRaw).not.toHaveBeenCalled()
  })

  it('rejects filters on a workout comparison', async () => {
    await expect(
      analyticsRepository.query('user-1', {
        comparison: { type: 'workouts', mode: 'summary', workoutIds: ['a', 'b'] },
        metrics: [{ field: 'tss', aggregation: 'sum' }],
        filters: [{ field: 'tss', operator: 'gt', value: 1 }]
      } as unknown as AnalyticsQueryOptions)
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('compares the load that is displayed, keeping an explicit zero (CW-1423)', () => {
    const tss = (workout: any) => analyticsRepository.readWorkoutMetricValue(workout, 'tss')

    expect(tss({ tss: null, trainingLoad: 80 })).toBe(80)
    expect(tss({ tss: 0, trainingLoad: 80 })).toBe(0)
    expect(tss({ tss: null })).toBeNull()
    // TRIMP is a metric of its own
    expect(tss({ tss: null, trimp: 60 })).toBeNull()
  })
})
