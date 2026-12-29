import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  analyticsRepository,
  type AnalyticsQueryOptions
} from '../../server/utils/repositories/analyticsRepository'
import { getTssLoad } from '../../shared/training-load'

const west = 'analytics-west'
const east = 'analytics-east'
const ids = { in: [west, east] }

const workout = (userId: string, id: string, date: string, data: object = {}) => ({
  id,
  userId,
  date: new Date(date),
  title: id,
  durationSec: 3600,
  source: 'manual',
  externalId: id,
  ...data
})

// Each workout has another set of loads. The first two are Sunday evening and Monday morning in Los Angeles.
const loads = [
  { id: 'tss', date: '2026-11-09T05:00:00Z', tss: 50, trainingLoad: 90, workAboveFtp: 12500 },
  { id: 'load', date: '2026-11-09T18:00:00Z', trainingLoad: 40.5, hrLoad: 70, workAboveFtp: 500 },
  { id: 'heart', date: '2026-11-10T18:00:00Z', trainingLoad: 0, hrLoad: 30.25, trimp: 99 },
  { id: 'trimp', date: '2026-11-11T18:00:00Z', trimp: 20 },
  { id: 'rest', date: '2026-11-12T18:00:00Z', tss: 0, trainingLoad: 60 },
  { id: 'none', date: '2026-11-13T18:00:00Z' }
]

const query = (
  metrics: AnalyticsQueryOptions['metrics'],
  options: Partial<AnalyticsQueryOptions> = {}
) =>
  analyticsRepository.query(west, {
    source: 'workouts',
    scope: { target: 'self' },
    timeRange: {
      startDate: new Date('2026-11-02T00:00:00.000Z'),
      endDate: new Date('2026-11-22T23:59:59.999Z')
    },
    grouping: 'weekly',
    metrics,
    ...options
  })
const values = (chart: Awaited<ReturnType<typeof query>>) =>
  chart.datasets.map((dataset: any) => dataset.data)

describe('analytics query on Postgres (CW-1405)', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { id: ids } })
    await prisma.user.createMany({
      data: [
        { id: west, email: 'west@example.test', timezone: 'America/Los_Angeles' },
        { id: east, email: 'east@example.test', timezone: 'Pacific/Auckland' }
      ]
    })
    await prisma.workout.createMany({
      data: [
        ...loads.map(({ id, date, ...data }) => workout(west, id, date, data)),
        // Monday morning in Auckland
        workout(east, 'far', '2026-11-08T18:00:00Z', { tss: 10 })
      ]
    })
    await prisma.wellness.createMany({
      data: [
        { userId: west, date: new Date('2026-11-08'), weight: 70, ctl: 50, atl: 60 },
        { userId: west, date: new Date('2026-11-09'), weight: 72, ctl: 51, atl: 65 },
        // One provider stores the hours, another the seconds only
        { userId: east, date: new Date('2026-11-08'), sleepHours: 6 },
        { userId: east, date: new Date('2026-11-09'), sleepSecs: 28800 }
      ]
    })
    await prisma.nutrition.createMany({
      data: [
        { userId: west, date: new Date('2026-11-09'), calories: 2000 },
        // Finalized days without a log, and a day with a real zero
        ...[3, 4, 5].map((n) => ({
          userId: west,
          date: new Date(`2026-11-0${n}`),
          ...{ calories: 0, protein: 0, carbs: 0, fat: 0, waterMl: 0 }
        })),
        {
          userId: west,
          date: new Date('2026-11-06'),
          ...{ calories: 1500, protein: 100, carbs: 0, fat: 100, waterMl: 1000 }
        },
        { userId: west, date: new Date('2026-11-07'), carbs: 120, calories: 0, protein: 0, fat: 0 }
      ]
    })
  })

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: ids } })
    await prisma.$disconnect()
  })

  it('averages food over the days it was logged on (CW-1602)', async () => {
    const field = (name: string, aggregation: 'avg' | 'min' | 'sum' | 'count' = 'avg') => ({
      field: name,
      aggregation
    })
    const timeRange = {
      startDate: new Date('2026-11-02T00:00:00.000Z'),
      endDate: new Date('2026-11-08T23:59:59.999Z')
    }
    const weekly = await query(
      [
        field('calories'),
        field('carbs'),
        field('carbs', 'min'),
        field('waterMl'),
        field('calories', 'sum'),
        field('calories', 'count')
      ],
      { source: 'nutrition', timeRange }
    )
    expect(values(weekly)).toEqual([[1500], [60], [0], [1000], [1500], [1]])

    const low = await query([field('calories', 'count')], {
      source: 'nutrition',
      timeRange,
      filters: [{ field: 'calories', operator: 'lt', value: 1800 }]
    })
    expect(values(low)).toEqual([[1]])
  })

  it('adds up the same load as the shared definition, in weeks of the athlete', async () => {
    const chart = await query([
      { field: 'tss', aggregation: 'sum' },
      { field: 'tss', aggregation: 'count' },
      { field: 'workAboveFtp', aggregation: 'sum' },
      { field: 'workAboveFtp', aggregation: 'max' }
    ])

    const inWeek = loads.slice(1).reduce((sum, load) => sum + getTssLoad(load), 0)
    expect(chart.labels).toEqual(['2026-11-02', '2026-11-09', '2026-11-16'])
    expect(values(chart)).toEqual([
      [50, inWeek, 0],
      // The load from TRIMP alone is no TSS
      [1, 3, 0],
      [12.5, 0.5, 0],
      [12.5, 0.5, null]
    ])
  })

  it('files the workouts of each athlete under their own days', async () => {
    const chart = await query([{ field: 'tss', aggregation: 'sum' }], {
      scope: { target: 'athletes', targetIds: [west, east] },
      grouping: 'daily',
      timeRange: {
        startDate: new Date('2026-11-08T00:00:00.000Z'),
        endDate: new Date('2026-11-09T23:59:59.999Z')
      }
    })

    expect(chart.labels).toEqual(['2026-11-08', '2026-11-09'])
    expect(values(chart)).toEqual([
      [50, 40.5],
      [0, 10]
    ])
  })

  it('compares the work above threshold in the unit that the chart shows', async () => {
    const chart = await query([{ field: 'workAboveFtp', aggregation: 'count' }], {
      filters: [{ field: 'workAboveFtp', operator: 'gt', value: 0.75 }]
    })

    expect(values(chart)).toEqual([[1, 0, 0]])
  })

  it('joins the calculated fitness with the stored weight', async () => {
    const chart = await query(
      [
        { field: 'weight', aggregation: 'avg' },
        { field: 'ctl', aggregation: 'max' }
      ],
      { source: 'wellness' }
    )

    expect(chart.labels).toEqual(['2026-11-02', '2026-11-09', '2026-11-16'])
    expect(values(chart)[0]).toEqual([70, 72, null])
    expect(values(chart)[1]!.every((ctl: number) => ctl > 0)).toBe(true)
  })

  it('reads the days of wellness and nutrition as they are stored', async () => {
    const daily = {
      grouping: 'daily' as const,
      timeRange: {
        startDate: new Date('2026-11-08T00:00:00.000Z'),
        endDate: new Date('2026-11-10T23:59:59.999Z')
      }
    }
    const wellness = await query(
      [
        { field: 'weight', aggregation: 'avg' },
        { field: 'tsb', aggregation: 'count' }
      ],
      { source: 'wellness', ...daily }
    )
    const nutrition = await query([{ field: 'calories', aggregation: 'avg' }], {
      source: 'nutrition',
      ...daily
    })

    expect(wellness.labels).toEqual(['2026-11-08', '2026-11-09', '2026-11-10'])
    expect(values(wellness)).toEqual([
      [70, 72, null],
      [1, 1, 0]
    ])
    expect(nutrition.labels).toEqual(wellness.labels)
    expect(values(nutrition)).toEqual([[null, 2000, null]])
  })

  it('counts a night that is stored in seconds only', async () => {
    const chart = await analyticsRepository.query(east, {
      source: 'wellness',
      scope: { target: 'self' },
      timeRange: {
        startDate: new Date('2026-11-07T00:00:00.000Z'),
        endDate: new Date('2026-11-10T23:59:59.999Z')
      },
      grouping: 'monthly',
      metrics: [{ field: 'sleepHours', aggregation: 'avg' }]
    })

    expect(values(chart)).toEqual([[7]])
  })

  it('leaves out text that a custom metric held before its key was defined as a number', async () => {
    await prisma.customFieldDefinition.create({
      data: {
        ownerId: west,
        entityType: 'WORKOUT',
        fieldKey: 'surface',
        label: 'Surface',
        dataType: 'NUMBER'
      }
    })
    const set = (id: string, surface: unknown) =>
      prisma.workout.update({ where: { id }, data: { customMetrics: { surface } as object } })
    await Promise.all([
      set('tss', 'gravel'),
      set('load', 4),
      set('heart', '-1.5'),
      set('trimp', '')
    ])

    const chart = await query([
      { field: 'custom.surface', aggregation: 'sum' },
      { field: 'custom.surface', aggregation: 'count' }
    ])

    expect(values(chart)).toEqual([
      [0, 2.5, 0],
      [0, 2, 0]
    ])
  })

  it('leaves a sensor that sent nothing out of an average', async () => {
    await prisma.workout.createMany({
      data: [150, 150, 0].map((averageHr, i) =>
        workout(west, `hr-${i}`, '2026-10-06T18:00:00Z', { averageHr })
      )
    })

    const chart = await query([{ field: 'averageHr', aggregation: 'avg' }], {
      timeRange: {
        startDate: new Date('2026-10-05T00:00:00.000Z'),
        endDate: new Date('2026-10-11T23:59:59.999Z')
      }
    })
    await prisma.workout.deleteMany({ where: { id: { startsWith: 'hr-' } } })

    expect(values(chart)).toEqual([[150]])
  })

  it('filters on the calculated fitness that the chart shows', async () => {
    const wellness = (filters?: AnalyticsQueryOptions['filters']) =>
      query([{ field: 'ctl', aggregation: 'max' }], {
        source: 'wellness',
        grouping: 'daily',
        filters
      })

    const all = await wellness()
    const filtered = await wellness([{ field: 'ctl', operator: 'gt', value: 0 }])

    const positive = (all.datasets[0]!.data as number[]).filter((value) => value > 0)
    expect(positive.length).toBeGreaterThan(2)
    expect((filtered.datasets[0]!.data as (number | null)[]).filter((v) => v !== null)).toEqual(
      positive
    )

    // A filter on a stored value picks its days by that value
    const byWeight = await query([{ field: 'ctl', aggregation: 'max' }], {
      source: 'wellness',
      grouping: 'daily',
      filters: [{ field: 'weight', operator: 'gt', value: 71 }]
    })
    expect(byWeight.datasets[0]!.data.filter((v: unknown) => v !== null)).toHaveLength(1)

    // And a stored value can be filtered by the calculated one
    const weights = await query([{ field: 'weight', aggregation: 'avg' }], {
      source: 'wellness',
      grouping: 'daily',
      filters: [{ field: 'ctl', operator: 'gt', value: 1000 }]
    })
    expect(weights.labels).toEqual([])
  })
})
